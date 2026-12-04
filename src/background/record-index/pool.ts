// 棋譜を読み込むワーカーのプール。
// 1 ファイルあたりの処理時間を監視し、時間を超えたワーカーは終了して作り直す
// (specs/record-index.md の「不正なファイルへの対処」)。

import { Worker } from "node:worker_threads";
import { IndexedGame } from "./wasm.js";
import { WorkerRequest, WorkerResponse } from "./worker-protocol.js";
import { RetryableIndexError } from "./indexer.js";

/** 1 ファイルあたりの処理時間の上限 */
export const DEFAULT_FILE_TIMEOUT_MS = 10_000;

export type WorkerPoolOptions = {
  workerPath: string;
  wasmPath: string;
  size: number;
  timeoutMs?: number;
};

type Slot = {
  worker?: Worker;
  busy: boolean;
};

type Job = {
  request: Omit<WorkerRequest, "id">;
  resolve: (result: IndexedGame | Error) => void;
};

export class WorkerPool {
  private slots: Slot[];
  private queue: Job[] = [];
  private nextId = 0;
  private closed = false;

  constructor(private options: WorkerPoolOptions) {
    this.slots = Array.from({ length: Math.max(1, options.size) }, () => ({ busy: false }));
  }

  get size(): number {
    return this.slots.length;
  }

  /** ファイルを読み込む。ワーカーが異常終了した場合や時間を超えた場合も Error を返す。 */
  index(absPath: string, autoDetect: boolean): Promise<IndexedGame | Error> {
    if (this.closed) {
      return Promise.resolve(new RetryableIndexError("worker pool is closed"));
    }
    return new Promise((resolve) => {
      this.queue.push({ request: { absPath, autoDetect }, resolve });
      this.dispatch();
    });
  }

  private dispatch(): void {
    for (const slot of this.slots) {
      if (this.queue.length === 0) {
        return;
      }
      if (!slot.busy) {
        this.run(slot, this.queue.shift()!);
      }
    }
  }

  private spawn(): Worker {
    const worker = new Worker(this.options.workerPath, {
      workerData: { wasmPath: this.options.wasmPath },
    });
    worker.unref();
    return worker;
  }

  private run(slot: Slot, job: Job): void {
    slot.busy = true;
    const worker = slot.worker || (slot.worker = this.spawn());
    const id = this.nextId++;
    let done = false;
    const finish = (result: IndexedGame | Error, broken: boolean) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      worker.off("message", onMessage);
      worker.off("error", onError);
      worker.off("exit", onExit);
      if (broken) {
        slot.worker = undefined;
        void worker.terminate();
      }
      slot.busy = false;
      job.resolve(result);
      this.dispatch();
    };
    const onMessage = (response: WorkerResponse) => {
      if (response.id !== id) {
        return;
      }
      finish(
        "game" in response
          ? response.game
          : response.retryable
            ? new RetryableIndexError(response.error)
            : new Error(response.error),
        false,
      );
    };
    const onError = (e: Error) => finish(new Error(`worker error: ${e.message}`), true);
    const onExit = (code: number) => finish(new Error(`worker exited: ${code}`), true);
    const timer = setTimeout(
      () => finish(new Error("timed out"), true),
      this.options.timeoutMs ?? DEFAULT_FILE_TIMEOUT_MS,
    );
    worker.on("message", onMessage);
    worker.on("error", onError);
    worker.on("exit", onExit);
    worker.postMessage({ id, ...job.request } satisfies WorkerRequest);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue.splice(0)) {
      job.resolve(new RetryableIndexError("worker pool is closed"));
    }
    await Promise.all(this.slots.map((slot) => slot.worker?.terminate()));
    for (const slot of this.slots) {
      slot.worker = undefined;
    }
  }
}
