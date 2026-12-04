// インデクスホストと棋譜を読み込むワーカーの間のメッセージ。

import { IndexedGame } from "./wasm.js";

export type WorkerRequest = {
  id: number;
  absPath: string;
  autoDetect: boolean;
};

export type WorkerResponse =
  | { id: number; game: IndexedGame }
  | {
      id: number;
      error: string;
      /** RetryableIndexError かどうか */
      retryable?: boolean;
    };
