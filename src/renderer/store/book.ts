import {
  BookFormat,
  BookMove,
  BookMoveEx,
  BookPositionEntry,
  BookPositionProperties,
  defaultBookSession,
} from "@/common/book.js";
import { reactive, UnwrapNestedRefs } from "vue";
import { useStore } from ".";
import api from "@/renderer/ipc/api.js";
import { useErrorStore } from "./error.js";
import { useBusyState } from "./busy.js";
import { useConfirmationStore } from "./confirm.js";
import { useMessageStore } from "./message.js";
import { useAppSettings } from "./settings.js";
import { BookImportSettings } from "@/common/settings/book.js";
import { t } from "@/common/i18n/index.js";
import { ImmutableRecord } from "tsshogi";
import { flippedSFEN, flippedUSIMove } from "@/common/helpers/sfen.js";

export class BookStore {
  private _moves: BookMoveEx[] = [];
  private _positionProperties: BookPositionProperties = {};
  // 表示している内容に対応する局面の SFEN
  private loadedSfen?: string;
  private _format: BookFormat = "yane2016";
  // 最後に始めた検索の番号
  private lastSearchID = 0;
  private _reactive: UnwrapNestedRefs<BookStore>;

  // 定跡ビューの表示状態
  visible = false;

  constructor(private record: ImmutableRecord) {
    this._reactive = reactive(this);
  }

  get reactive(): UnwrapNestedRefs<BookStore> {
    return this._reactive;
  }

  get moves(): BookMoveEx[] {
    return this._moves;
  }

  get positionProperties(): BookPositionProperties {
    return this._positionProperties;
  }

  get format(): BookFormat {
    return this._format;
  }

  // 表示している内容が現在の局面のものであれば true を返す。
  // 局面を変えてから検索が終わるまでの間は false になる。
  get isLoaded(): boolean {
    return this.loadedSfen === this.record.position.sfen;
  }

  async reloadBookMoves() {
    const searchID = ++this.lastSearchID;
    const sfen = this.record.position.sfen;
    try {
      const { entry } = await this.searchEntry(sfen);
      // 検索中に局面が変わった場合などに、前の検索結果で上書きしない。
      if (searchID !== this.lastSearchID) {
        return;
      }
      this.loadedSfen = sfen;
      this._positionProperties = entry
        ? {
            comment: entry.comment,
            minPly: entry.minPly,
            games: entry.games,
            wonBlack: entry.wonBlack,
            wonWhite: entry.wonWhite,
            sbkEvals: entry.sbkEvals,
          }
        : {};
      this._moves = (entry?.moves ?? []).map((bookMove) => {
        const position = this.record.position.clone();
        const move = position.createMoveByUSI(bookMove.usi);
        let repetition = 0;
        if (move) {
          position.doMove(move);
          repetition = this.record.getRepetitionCount(position);
        }
        return {
          ...bookMove,
          repetition,
        } as BookMoveEx;
      });
    } catch (e) {
      // 検索に失敗した場合 (処理の異常終了で定跡が閉じられた場合など) に古い内容が残らないよう表示を空にする
      if (searchID === this.lastSearchID) {
        this.loadedSfen = sfen;
        this._positionProperties = {};
        this._moves = [];
      }
      useErrorStore().add(e);
    }
  }

  onChangePosition(record: ImmutableRecord) {
    this.record = record;
    this.reloadBookMoves();
  }

  reset(format?: BookFormat) {
    if (useBusyState().isBusy) {
      return;
    }
    useConfirmationStore().show({
      message: t.anyUnsavedDataWillBeLostDoYouReallyWantToResetBookData,
      onOk: () => {
        useBusyState().retain();
        api
          .clearBook(defaultBookSession, format)
          .then(() => {
            this._format = format || "yane2016";
            return this.reloadBookMoves();
          })
          .catch((e) => {
            useErrorStore().add(e);
          })
          .finally(() => {
            useBusyState().release();
          });
      },
    });
  }

  openBookFile() {
    useBusyState().retain();
    api
      .showOpenBookDialog()
      .then(async (path) => {
        if (!path) {
          return;
        }
        await api.openBook(defaultBookSession, path, {
          yaneOnTheFlyThresholdMB: useAppSettings().yaneBookOnTheFlyThresholdMB,
          aperyOnTheFlyThresholdMB: useAppSettings().aperyBookOnTheFlyThresholdMB,
          sbkOnTheFlyThresholdMB: useAppSettings().sbkOnTheFlyThresholdMB,
          ybbOnTheFlyThresholdMB: useAppSettings().ybbOnTheFlyThresholdMB,
        });
        this._format = await api.getBookFormat(defaultBookSession);
        await this.reloadBookMoves();
        // 定跡ファイルを開いたら定跡ビューを表示する。
        this.visible = true;
      })
      .catch((e) => {
        useErrorStore().add(e);
      })
      .finally(() => {
        useBusyState().release();
      });
  }

  saveBookFile() {
    if (useBusyState().isBusy) {
      return;
    }
    useBusyState().retain();
    api
      .showSaveBookDialog(defaultBookSession)
      .then(async (path) => {
        if (path) {
          await api.saveBook(defaultBookSession, path);
        }
      })
      .catch((e) => {
        useErrorStore().add(e);
        // 保存中に処理が異常終了した場合は定跡が閉じられているため、表示を読み込み直す
        this.reloadBookMoves();
      })
      .finally(() => {
        useBusyState().release();
      });
  }

  exportBookFile(targetFormat: BookFormat) {
    if (useBusyState().isBusy) {
      return;
    }
    const doExport = () => {
      useBusyState().retain();
      api
        .showSaveBookDialog(defaultBookSession, targetFormat)
        .then(async (path) => {
          if (path) {
            await api.exportBook(defaultBookSession, path, targetFormat);
          }
        })
        .catch((e) => {
          useErrorStore().add(e);
        })
        .finally(() => {
          useBusyState().release();
        });
    };
    useConfirmationStore().show({
      message: t.memoryShortageOnBookConversionMayLoseUnsavedData,
      onOk: doExport,
    });
  }

  async updateMove(sfen: string, move: BookMove) {
    useBusyState().retain();
    return this.resolveEditTarget(sfen)
      .then(({ sfen, toBookUSI }) =>
        api.updateBookMove(defaultBookSession, sfen, {
          ...move,
          usi: toBookUSI(move.usi),
          ...(move.usi2 && { usi2: toBookUSI(move.usi2) }),
        }),
      )
      .then(() => this.reloadBookMoves())
      .finally(() => {
        useBusyState().release();
      });
  }

  removeMove(sfen: string, usi: string) {
    useBusyState().retain();
    this.resolveEditTarget(sfen)
      .then(({ sfen, toBookUSI }) => api.removeBookMove(defaultBookSession, sfen, toBookUSI(usi)))
      .then(() => this.reloadBookMoves())
      .catch((e) => {
        useErrorStore().add(e);
      })
      .finally(() => {
        useBusyState().release();
      });
  }

  updateMoveOrder(sfen: string, usi: string, order: number) {
    useBusyState().retain();
    this.resolveEditTarget(sfen)
      .then(({ sfen, toBookUSI }) =>
        api.updateBookMoveOrder(defaultBookSession, sfen, toBookUSI(usi), order),
      )
      .then(() => this.reloadBookMoves())
      .catch((e) => {
        useErrorStore().add(e);
      })
      .finally(() => {
        useBusyState().release();
      });
  }

  async searchMoves(sfen: string): Promise<BookMove[]> {
    const { entry } = await this.searchEntry(sfen);
    return entry?.moves ?? [];
  }

  // 定跡局面を検索する。flippedBook が有効な場合は反転局面の定跡も検索するため、
  // 実際に定跡が見つかった局面の SFEN を entry と合わせて返す。
  private async searchEntry(
    sfen: string,
  ): Promise<{ entry: BookPositionEntry | null; sfen: string }> {
    const entry = await api.searchBookEntry(defaultBookSession, sfen);
    if (entry?.moves.length) {
      return { entry, sfen };
    }
    const appSettings = useAppSettings();
    if (!appSettings.flippedBook) {
      return { entry, sfen };
    }
    const flippedSfen = flippedSFEN(sfen);
    const flippedEntry = await api.searchBookEntry(defaultBookSession, flippedSfen);
    if (!flippedEntry?.moves.length) {
      return { entry, sfen };
    }
    return {
      entry: {
        ...flippedEntry,
        moves: flippedEntry.moves.map((move) => {
          move.usi = flippedUSIMove(move.usi);
          if (move.usi2) {
            move.usi2 = flippedUSIMove(move.usi2);
          }
          return move;
        }),
        wonBlack: flippedEntry.wonWhite,
        wonWhite: flippedEntry.wonBlack,
      },
      sfen: flippedSfen,
    };
  }

  // 編集の対象とする局面と、指し手をその局面の表記に変換する関数を返す。
  // 反転局面の定跡を表示している時に元の局面へ書き込むと、反転局面の定跡が表示されなくなるため、
  // 表示と同じ条件で対象を決める。
  private async resolveEditTarget(
    sfen: string,
  ): Promise<{ sfen: string; toBookUSI: (usi: string) => string }> {
    const { sfen: resolvedSfen } = await this.searchEntry(sfen);
    return {
      sfen: resolvedSfen,
      toBookUSI: resolvedSfen === sfen ? (usi) => usi : flippedUSIMove,
    };
  }

  async updatePositionComment(comment: string) {
    useBusyState().retain();
    return this.resolveEditTarget(this.record.position.sfen)
      .then(({ sfen }) => api.updateBookPositionComment(defaultBookSession, sfen, comment))
      .then(() => this.reloadBookMoves())
      .finally(() => {
        useBusyState().release();
      });
  }

  importBookMoves(settings: BookImportSettings) {
    useBusyState().retain();
    api
      .saveBookImportSettings(settings)
      .then(() => api.importBookMoves(defaultBookSession, settings))
      .then((summary) => {
        const items = [
          {
            text: t.file,
            children: [
              `${t.success}: ${summary.successFileCount}`,
              `${t.failed}: ${summary.errorFileCount}`,
              `${t.skipped}: ${summary.skippedFileCount}`,
            ],
          },
        ];
        if (summary.entryCount !== undefined && summary.duplicateCount !== undefined) {
          items.push({
            text: t.moveEntry,
            children: [
              `${t.new}: ${summary.entryCount}`,
              `${t.duplicated}: ${summary.duplicateCount}`,
            ],
          });
        }
        useMessageStore().enqueue({
          text: t.bookMovesWereImported,
          attachments: [{ type: "list", items }],
          withCopyButton: true,
        });
        return this.reloadBookMoves();
      })
      .catch((e) => {
        useErrorStore().add(e);
      })
      .finally(() => {
        useBusyState().release();
      });
  }
}

export function createBookStore(): UnwrapNestedRefs<BookStore> {
  const store = useStore();
  const bookStore = new BookStore(store.record).reactive;
  store.addEventListener("changePosition", () => {
    bookStore.onChangePosition(store.record);
  });
  return bookStore;
}

let store: UnwrapNestedRefs<BookStore>;

export function useBookStore(): UnwrapNestedRefs<BookStore> {
  if (!store) {
    store = createBookStore();
  }
  return store;
}
