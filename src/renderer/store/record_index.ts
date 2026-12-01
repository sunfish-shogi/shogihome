import { reactive, UnwrapNestedRefs } from "vue";
import { RecordIndexStatus } from "@/common/record-index.js";
import api, { isNative } from "@/renderer/ipc/api.js";
import { useErrorStore } from "./error.js";

// 棋譜インデクス (前例検索) の状態。background から届く (ipc/setup.ts)。
export class RecordIndexStore {
  private _status: RecordIndexStatus = { writable: true, roots: [] };
  private loaded = false;

  get status(): RecordIndexStatus {
    return this._status;
  }

  /** ルートが 1 つ以上登録されているかどうか */
  get hasRoots(): boolean {
    return this._status.roots.length > 0;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  updateStatus(status: RecordIndexStatus): void {
    this._status = status;
    this.loaded = true;
  }

  async refresh(): Promise<void> {
    if (!isNative()) {
      return;
    }
    try {
      this.updateStatus(await api.getRecordIndexStatus());
    } catch (e) {
      useErrorStore().add(e);
    }
  }
}

export function createRecordIndexStore(): UnwrapNestedRefs<RecordIndexStore> {
  return reactive(new RecordIndexStore());
}

let store: UnwrapNestedRefs<RecordIndexStore>;

export function useRecordIndexStore(): UnwrapNestedRefs<RecordIndexStore> {
  if (!store) {
    store = createRecordIndexStore();
  }
  return store;
}
