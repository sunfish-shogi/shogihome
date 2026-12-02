<template>
  <DialogFrame limited @cancel="onClose">
    <div class="title">{{ t.recordDatabase }}</div>
    <div v-if="!status.writable" class="form-group warning">
      {{ t.recordDatabaseIsReadOnly }}
    </div>
    <div class="form-group scroll roots">
      <div v-if="status.roots.length === 0">{{ t.noRecordDatabaseFolders }}</div>
      <table v-else>
        <colgroup>
          <col />
          <col class="col-time" />
          <col class="col-toggle" />
          <col class="col-buttons" />
        </colgroup>
        <thead>
          <tr>
            <th>{{ t.folder }}</th>
            <th>{{ t.lastUpdatedAt }}</th>
            <th class="center">{{ t.automaticUpdate }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="root of status.roots" :key="root.id">
            <td class="path">
              <div class="row path-cell">
                <!-- 長いパスは末尾 (フォルダ名) が見えるように先頭側を省略する -->
                <span class="path-text" :title="root.path"
                  ><bdi>{{ root.path }}</bdi></span
                >
                <button
                  class="thin icon-button"
                  :title="t.openDirectory"
                  @click="api.openExplorer(root.path)"
                >
                  <Icon :icon="IconType.OPEN_FOLDER" />
                </button>
              </div>
            </td>
            <td class="nowrap">{{ formatTime(root.lastScanTime) }}</td>
            <td class="center">
              <ToggleButton
                :value="root.options.autoUpdate"
                :height="toggleHeight"
                @update:value="(v) => setOptions(root, { autoUpdate: v })"
              />
            </td>
            <td class="buttons">
              <button
                class="thin icon-button"
                :title="t.rescan"
                :disabled="!status.writable"
                @click="rescan(root)"
              >
                <Icon :icon="IconType.REFRESH" />
              </button>
              <button
                class="thin icon-button"
                :title="t.remove"
                :disabled="!status.writable"
                @click="remove(root)"
              >
                <Icon :icon="IconType.TRASH" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="main-buttons">
      <button :disabled="!status.writable" @click="addFolder">{{ t.addFolder }}</button>
      <button data-hotkey="Escape" @click="onClose">{{ t.close }}</button>
    </div>
  </DialogFrame>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import { t } from "@/common/i18n";
import {
  AddRecordIndexRootErrorType,
  AddRecordIndexRootResult,
  defaultRecordIndexRootOptions,
  RecordIndexRootOptions,
  RecordIndexRootStatus,
} from "@/common/record-index.js";
import api from "@/renderer/ipc/api.js";
import { useStore } from "@/renderer/store/index.js";
import { useRecordIndexStore } from "@/renderer/store/record_index.js";
import { useErrorStore } from "@/renderer/store/error.js";
import { useConfirmationStore } from "@/renderer/store/confirm.js";
import { useBusyState } from "@/renderer/store/busy.js";
import DialogFrame from "./DialogFrame.vue";
import ToggleButton from "@/renderer/view/primitive/ToggleButton.vue";
import Icon from "@/renderer/view/primitive/Icon.vue";
import { IconType } from "@/renderer/assets/icons.js";

const store = useStore();
const recordIndexStore = useRecordIndexStore();
const status = computed(() => recordIndexStore.status);
/** トグルの高さ (文字の高さに合わせる) */
const toggleHeight = 14;

onMounted(() => {
  recordIndexStore.refresh();
});

const formatTime = (time?: number) => {
  if (time === undefined) {
    return "-";
  }
  const d = new Date(time);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** API を呼び出して状態を更新する。ビジー状態の間は他の操作をできないようにする。 */
const run = async (fn: () => Promise<void>) => {
  useBusyState().retain();
  try {
    await fn();
    await recordIndexStore.refresh();
  } catch (e) {
    useErrorStore().add(e);
  } finally {
    useBusyState().release();
  }
};

/** フォルダの登録の結果をメッセージにする。成功した場合は undefined */
const resultMessage = (result: AddRecordIndexRootResult): string | undefined => {
  if (result.ok) {
    return;
  }
  const paths = (result.conflictPaths || []).join(", ");
  switch (result.error) {
    case AddRecordIndexRootErrorType.ALREADY_REGISTERED:
      return t.folderAlreadyRegistered;
    case AddRecordIndexRootErrorType.INSIDE_EXISTING_ROOT:
      return t.folderIsInsideRegisteredFolder(paths);
    case AddRecordIndexRootErrorType.NOT_DIRECTORY:
      return t.folderNotFound;
    case AddRecordIndexRootErrorType.READ_ONLY:
      return t.recordDatabaseIsReadOnly;
    default:
      return t.folderContainsRegisteredFolders(paths);
  }
};

const addFolder = async () => {
  let path: string;
  try {
    path = await api.showSelectDirectoryDialog();
  } catch (e) {
    // Web 版ではここでエラーになる
    useErrorStore().add(e);
    return;
  }
  if (!path) {
    return;
  }
  await run(async () => {
    const result = await api.addRecordIndexRoot(path, defaultRecordIndexRootOptions, false);
    if (
      !result.ok &&
      result.error === AddRecordIndexRootErrorType.CONTAINS_EXISTING_ROOT &&
      result.conflictPaths
    ) {
      // 内側のルートを削除して外側を登録するかを確認する
      useConfirmationStore().show({
        message: t.folderContainsRegisteredFolders(result.conflictPaths.join(", ")),
        onOk: () => {
          run(async () => {
            const replaced = await api.addRecordIndexRoot(
              path,
              defaultRecordIndexRootOptions,
              true,
            );
            const message = resultMessage(replaced);
            if (message) {
              useErrorStore().add(message);
            }
          });
        },
      });
      return;
    }
    const message = resultMessage(result);
    if (message) {
      useErrorStore().add(message);
    }
  });
};

const setOptions = (root: RecordIndexRootStatus, update: Partial<RecordIndexRootOptions>) => {
  if (!status.value.writable) {
    useErrorStore().add(t.recordDatabaseIsReadOnly);
    return;
  }
  run(() => api.setRecordIndexRootOptions(root.id, { ...root.options, ...update }));
};

const rescan = (root: RecordIndexRootStatus) => {
  run(() => api.rescanRecordIndexRoot(root.id));
};

const remove = (root: RecordIndexRootStatus) => {
  useConfirmationStore().show({
    message: t.areYouSureWantToRemoveRecordDatabaseFolder(root.path),
    onOk: () => {
      run(() => api.removeRecordIndexRoot(root.id));
    },
  });
};

const onClose = () => {
  store.closeModalDialog();
};
</script>

<style scoped>
.roots {
  width: 860px;
  max-width: calc(100vw - 80px);
  min-height: 120px;
  max-height: 60vh;
}
.warning {
  color: var(--text-color-danger);
}
table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
}
.col-time {
  width: 9.5em;
}
.col-toggle {
  width: 8em;
}
.col-buttons {
  width: 5em;
}
th {
  padding: 0 8px 5px 0;
  text-align: left;
  vertical-align: bottom;
  font-size: 0.9em;
}
td {
  vertical-align: middle;
  border-top: 1px dashed var(--dialog-border-color);
  padding: 5px 8px 5px 0;
  text-align: left;
  overflow: hidden;
}
th:last-child,
td:last-child {
  padding-right: 0;
}
.center {
  text-align: center;
}
.nowrap {
  white-space: nowrap;
}
.path-cell {
  align-items: center;
  gap: 4px;
}
.path-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: left;
}
/* アイコンのボタンは文字と同じくらいの高さにする */
.icon-button {
  min-width: 0;
  width: 2em;
  height: 1.5em;
  padding: 0;
  vertical-align: middle;
}
.icon-button .icon {
  width: auto;
  height: 100%;
}
.buttons {
  white-space: nowrap;
  text-align: right;
}
.buttons > button:not(:first-child) {
  margin-left: 4px;
}
</style>
