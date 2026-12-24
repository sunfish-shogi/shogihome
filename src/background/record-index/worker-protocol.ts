// インデクスホストと棋譜を読み込むワーカーの間のメッセージ。

import { IndexedGame } from "./wasm.js";

export type WorkerRequest = {
  id: number;
  absPath: string;
  autoDetect: boolean;
};

/** ファイルを読み終えて解析を始めることの通知 (WorkerResponse より前に送る) */
export type WorkerParsingNotice = { id: number; parsing: true };

export type WorkerResponse =
  | { id: number; game: IndexedGame }
  | {
      id: number;
      error: string;
      /** RetryableIndexError かどうか */
      retryable?: boolean;
    };
