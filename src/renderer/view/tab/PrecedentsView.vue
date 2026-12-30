<template>
  <div class="column root" :style="{ width: `${size.width}px`, height: `${size.height}px` }">
    <div v-if="!recordIndexStore.isLoaded" class="list-area message">
      {{ t.processingPleaseWait }}
    </div>
    <div v-else-if="!recordIndexStore.hasRoots" class="list-area message column">
      <span>{{ t.noRecordDatabaseFolders }}</span>
      <div>
        <button
          :disabled="store.appState !== AppState.NORMAL"
          @click="store.showRecordIndexDialog()"
        >
          {{ t.addFolder }}
        </button>
      </div>
    </div>
    <template v-else>
      <div class="row headers">
        <div class="header">
          <span v-if="displayed">
            {{ t.nGames(displayed.total) }}
            ({{ t.blackWin }} {{ displayed.blackWin }} / {{ t.whiteWin }} {{ displayed.whiteWin }} /
            {{ t.draw }} {{ displayed.draw }} / {{ t.unknown }} {{ displayed.unknown }})
          </span>
        </div>
        <div v-if="updatingLabel" class="header">
          <span>{{ updatingLabel }}</span>
        </div>
        <div class="grow" />
        <button :disabled="store.appState !== AppState.NORMAL" @click="onManage">
          <Icon :icon="IconType.SETTINGS" />
          <span>{{ t.settings }}</span>
        </button>
      </div>
      <div class="column list-area">
        <!-- 現在の局面の検索結果を待っている間は、前の局面の結果の代わりにメッセージを表示する -->
        <div v-if="waiting" class="waiting">{{ t.processingPleaseWait }}</div>
        <div v-if="displayed && displayed.nextMoves.length" class="next-moves">
          <span v-for="(m, i) of nextMoves" :key="i" class="next-move">
            <span>{{ m.label }}</span>
            <span class="next-move-stats">{{ t.nGames(m.count) }}</span>
          </span>
        </div>
        <div v-if="displayed && displayed.total === 0" class="message">{{ t.noPrecedents }}</div>
        <template v-if="displayed && displayed.total > 0">
          <div class="row list-header">
            <span class="date">{{ t.gameDate }}</span>
            <span class="black">{{ t.sente }}</span>
            <span class="white">{{ t.gote }}</span>
            <span class="result">{{ t.result }}</span>
            <span class="tournament">{{ t.tournament }}</span>
            <span class="path">{{ t.file }}</span>
          </div>
          <div ref="listElement" class="list" @scroll="onScroll">
            <div class="list-inner" :style="{ height: `${displayed.total * rowHeight}px` }">
              <div
                v-for="row of visibleRows"
                :key="row.index"
                class="row list-item"
                :style="{ top: `${row.index * rowHeight}px`, height: `${rowHeight}px` }"
                @click="openPrecedent(row.index)"
              >
                <template v-if="row.item">
                  <span class="date">{{ formatDate(row.item.date) }}</span>
                  <span class="black">{{ row.item.black }}</span>
                  <span class="white">{{ row.item.white }}</span>
                  <span class="result">{{ formatResult(row.item.result) }}</span>
                  <span class="tournament">{{ row.item.tournament }}</span>
                  <span class="path">{{ row.item.relPath }}</span>
                </template>
              </div>
            </div>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { formatMove } from "tsshogi";
import { t } from "@/common/i18n";
import { RectSize } from "@/common/assets/geometry.js";
import { AppState } from "@/common/control/state.js";
import {
  PrecedentGameResult,
  PrecedentItem,
  PrecedentSearchSummary,
  RecordIndexRootState,
} from "@/common/record-index.js";
import api from "@/renderer/ipc/api.js";
import { issueDOMID } from "@/renderer/helpers/unique.js";
import { useStore } from "@/renderer/store/index.js";
import { useRecordIndexStore } from "@/renderer/store/record_index.js";
import { useErrorStore } from "@/renderer/store/error.js";
import Icon from "@/renderer/view/primitive/Icon.vue";
import { IconType } from "@/renderer/assets/icons.js";

const props = defineProps({
  size: {
    type: RectSize,
    required: true,
  },
});

const rowHeight = 24;
const pageSize = 100;
/** 局面が変わってから検索するまでの時間 */
const debounceMs = 300;

const store = useStore();
// 前例の部品ごとの ID (カスタムレイアウトでは 1 つのウィンドウに複数置ける)
const paneID = issueDOMID();
const recordIndexStore = useRecordIndexStore();
const summary = ref<PrecedentSearchSummary>();
/** summary がどの局面の検索結果か (検索に失敗した場合も、その局面を設定する) */
const resultSFEN = ref<string>();
/** 現在の局面の検索結果を待っているかどうか */
const waiting = computed(() => resultSFEN.value !== store.record.position.sfen);
/** 表示する検索結果 (前の局面の結果は表示しない) */
const displayed = computed(() => (waiting.value ? undefined : summary.value));
// 読み込んだページ。どの検索のものかを searchId で区別する
// (前の検索のページを新しい検索のものとして扱わないようにするため)
const pages = ref({ searchId: 0, items: new Map<number, PrecedentItem[]>() });
const loadingPages = new Set<string>();
const scrollTop = ref(0);
const listElement = ref<HTMLElement>();
/** 一覧の領域の実際の高さ (見えている行の範囲を求めるのに使う) */
const listHeight = ref(0);
// ResizeObserver が無い環境 (単体テストの jsdom) ではタブの高さを使う
const listResizeObserver =
  typeof ResizeObserver !== "undefined"
    ? new ResizeObserver((entries) => {
        listHeight.value = entries[0]?.contentRect.height ?? 0;
      })
    : undefined;
watch(listElement, (element, previous) => {
  if (previous) {
    listResizeObserver?.unobserve(previous);
  }
  if (element) {
    listResizeObserver?.observe(element);
    listHeight.value = element.clientHeight;
  }
});
let requestNo = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

// タブの領域が最小化されている場合など、表示されていないときは検索しない
const visible = computed(() => props.size.height > rowHeight && props.size.width > 0);

const updatingLabel = computed(() => {
  const updating = recordIndexStore.status.roots.find(
    (root) => root.state === RecordIndexRootState.UPDATING,
  );
  if (!updating) {
    return "";
  }
  const progress = updating.progress;
  return progress ? `${t.updating} (${progress.indexedFiles})` : t.updating;
});

const nextMoves = computed(() => {
  const position = store.record.position;
  return (displayed.value?.nextMoves || []).slice(0, 50).map((m) => {
    let label = t.endOfGame;
    if (m.usi) {
      const move = position.createMoveByUSI(m.usi);
      label = move ? formatMove(position, move) : m.usi;
    }
    return { label, count: m.count };
  });
});

const visibleRows = computed(() => {
  if (!summary.value) {
    return [];
  }
  // 一覧の高さがまだ分からない場合はタブの高さを使う
  const height = Math.max(listHeight.value || props.size.height, rowHeight);
  const first = Math.max(0, Math.floor(scrollTop.value / rowHeight) - 5);
  const last = Math.min(summary.value.total, Math.ceil((scrollTop.value + height) / rowHeight) + 5);
  const rows: { index: number; item?: PrecedentItem }[] = [];
  for (let index = first; index < last; index++) {
    const page =
      pages.value.searchId === summary.value.searchId
        ? pages.value.items.get(Math.floor(index / pageSize))
        : undefined;
    rows.push({ index, item: page?.[index % pageSize] });
  }
  return rows;
});

const loadPages = () => {
  const s = summary.value;
  if (!s) {
    return;
  }
  const searchId = s.searchId;
  if (pages.value.searchId !== searchId) {
    pages.value = { searchId, items: new Map() };
  }
  for (const row of visibleRows.value) {
    const page = Math.floor(row.index / pageSize);
    const key = `${searchId}:${page}`;
    if (pages.value.items.has(page) || loadingPages.has(key)) {
      continue;
    }
    loadingPages.add(key);
    api
      .getPrecedentPage(searchId, page * pageSize, pageSize)
      .then((items) => {
        // 表示中の検索のページだけを保持する
        if (pages.value.searchId === searchId) {
          pages.value.items.set(page, items);
        }
      })
      .catch((e) => useErrorStore().add(e))
      .finally(() => loadingPages.delete(key));
  }
};

const search = async () => {
  timer = undefined;
  const current = ++requestNo;
  const sfen = store.record.position.sfen;
  if (!visible.value || !recordIndexStore.hasRoots) {
    summary.value = undefined;
    resultSFEN.value = sfen;
    await api.cancelPrecedentSearch(paneID).catch(() => undefined);
    return;
  }
  try {
    const result = await api.searchPrecedents(sfen, paneID);
    // 応答の順番が前後した場合は古い結果を捨てる
    if (current !== requestNo || !result) {
      return;
    }
    summary.value = result;
    resultSFEN.value = sfen;
    scrollTop.value = 0;
    if (listElement.value) {
      listElement.value.scrollTop = 0;
    }
    loadPages();
  } catch (e) {
    if (current === requestNo) {
      summary.value = undefined;
      resultSFEN.value = sfen;
      useErrorStore().add(e);
    }
  }
};

const scheduleSearch = () => {
  if (timer) {
    clearTimeout(timer);
  }
  timer = setTimeout(search, debounceMs);
};

// 局面・表示状態・ルートの有無が変わったときだけ検索する
// (配列を返すと状態の通知のたびに別の値と見なされ、検索し直してしまうため文字列にする)
watch(
  () => `${store.record.position.sfen}|${visible.value}|${recordIndexStore.hasRoots}`,
  scheduleSearch,
);
// インデクスが更新された場合と、インデクスホストが起動し直して検索結果が失われた場合は検索し直す
watch(
  () =>
    [
      recordIndexStore.status.instanceId,
      ...recordIndexStore.status.roots.map(
        (root) => `${root.id}:${root.gameCount}:${root.lastScanTime}`,
      ),
    ].join(","),
  scheduleSearch,
);
watch(visibleRows, loadPages);

const onScroll = (event: Event) => {
  scrollTop.value = (event.target as HTMLElement).scrollTop;
};

// 前例の棋譜を、該当する手数で新しい ShogiHome で開く
const openPrecedent = (index: number) => {
  if (!summary.value) {
    return;
  }
  api.openPrecedent(summary.value.searchId, index).catch((e) => {
    useErrorStore().add(e);
  });
};

const onManage = () => {
  store.showRecordIndexDialog();
};

const formatDate = (date?: number) => {
  if (date === undefined) {
    return t.unknown;
  }
  const d = new Date(date * 24 * 60 * 60 * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}/${mm}/${dd}`;
};

const formatResult = (result: PrecedentGameResult) => {
  switch (result) {
    case PrecedentGameResult.BLACK_WIN:
      return t.blackWin;
    case PrecedentGameResult.WHITE_WIN:
      return t.whiteWin;
    case PrecedentGameResult.DRAW:
      return t.draw;
    default:
      return t.unknown;
  }
};

onMounted(() => {
  recordIndexStore.refresh().then(() => {
    // 前例タブを表示したときの自動更新 (前回のスキャンから一定時間が経っていれば簡易スキャン)
    if (recordIndexStore.hasRoots) {
      api.requestRecordIndexAutoUpdate().catch(() => undefined);
    }
    scheduleSearch();
  });
});

onBeforeUnmount(() => {
  listResizeObserver?.disconnect();
  if (timer) {
    clearTimeout(timer);
  }
  requestNo++;
  api.cancelPrecedentSearch(paneID).catch(() => undefined);
});
</script>

<style scoped>
/* 読み筋・思考のタブ (EngineAnalyticsElement.vue) に合わせる */
.root {
  background-color: var(--active-tab-bg-color);
}
button {
  margin: 0px 0px 1px 0px;
  padding: 1px 5px 1px 2px;
  height: 22px;
  border-radius: 7px;
  vertical-align: middle;
}
.icon {
  height: 18px;
}
button span {
  line-height: 19px;
}
.headers {
  flex: none;
  width: 100%;
  height: 22px;
  text-align: left;
}
.header {
  margin: 2px 2px 0 2px;
  padding: 0 5px 0 5px;
  color: var(--text-color);
  background-color: var(--text-bg-color);
  border-right: 1px solid var(--text-separator-color);
  border-radius: 5px 5px 0 0;
}
.header span {
  font-size: 12px;
  white-space: nowrap;
}
.grow {
  flex: 1;
}
.list-area {
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  color: var(--text-color);
  background-color: var(--text-bg-color);
  font-size: 12px;
}
.waiting {
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.message {
  padding: 8px;
  gap: 8px;
  text-align: left;
}
.next-moves {
  /* 折り返さず、右端からはみ出す分は「...」で省略する */
  flex: none;
  padding: 2px 8px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}
.next-move {
  margin-right: 12px;
}
/* 指し手そのもの以外 (局数・勝率) は小さくし、指し手と下揃え (ベースライン) にする */
.next-move-stats {
  margin-left: 3px;
  font-size: 10px;
  vertical-align: baseline;
}
.list-header {
  flex: none;
  box-sizing: border-box;
  height: 18px;
  line-height: 16px;
  border-top: 1px solid var(--text-separator-color);
  border-bottom: 1px solid var(--text-separator-color);
}
.list {
  /* 残りの高さに収め、はみ出した分はこの中でスクロールする */
  flex: 1 1 0;
  min-height: 0;
  overflow-y: scroll;
}
.list-inner {
  position: relative;
}
.list-item {
  position: absolute;
  left: 0;
  right: 0;
  box-sizing: border-box;
  line-height: 23px;
  border-bottom: 1px solid var(--text-separator-color);
  cursor: pointer;
}
.list-item:hover {
  background-color: var(--text-bg-color-selected);
}
.list-header > span,
.list-item > span {
  box-sizing: border-box;
  padding-left: 8px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}
.list-header > span:not(:last-child),
.list-item > span:not(:last-child) {
  border-right: 1px solid var(--text-separator-color);
}
.date {
  flex: none;
  width: 7.5em;
}
.black,
.white {
  flex: none;
  width: 9em;
}
.result {
  flex: none;
  width: 6em;
}
.tournament {
  flex: none;
  width: 11em;
}
.path {
  flex: 1;
  min-width: 0;
}
</style>
