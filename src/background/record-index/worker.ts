// 棋譜ファイルを読み込むワーカー (worker_threads)。インデクスホストのワーカープールが起動する。
// WebAssembly のインスタンスを 1 つ持ち、要求されたファイルを 1 つずつ読み込む。

import { parentPort, workerData } from "node:worker_threads";
import { RecordIndexWasm, IndexedGame } from "./wasm.js";
import { indexFile, RetryableIndexError } from "./indexer.js";
import { WorkerParsingNotice, WorkerRequest, WorkerResponse } from "./worker-protocol.js";

const { wasmPath } = workerData as { wasmPath: string };
let wasm: RecordIndexWasm | undefined;

function getWasm(): RecordIndexWasm {
  if (!wasm) {
    wasm = new RecordIndexWasm(wasmPath);
  }
  return wasm;
}

parentPort!.on("message", async (request: WorkerRequest) => {
  let response: WorkerResponse;
  try {
    const result: IndexedGame | Error = await indexFile(getWasm(), request.absPath, {
      autoDetect: request.autoDetect,
      onParsing: () =>
        parentPort!.postMessage({ id: request.id, parsing: true } satisfies WorkerParsingNotice),
    });
    response =
      result instanceof Error
        ? {
            id: request.id,
            error: result.message,
            retryable: result instanceof RetryableIndexError,
          }
        : { id: request.id, game: result };
  } catch (e) {
    // トラップしたインスタンスは使えないため作り直す
    wasm = undefined;
    response = { id: request.id, error: e instanceof Error ? e.message : String(e) };
  }
  parentPort!.postMessage(response);
});
