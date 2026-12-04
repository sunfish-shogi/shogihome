// WorkerPool のテスト用のワーカー。ファイル名で動作を切り替える。
import { parentPort } from "node:worker_threads";

parentPort.on("message", (request) => {
  const name = request.absPath;
  if (name === "hang") {
    return; // 応答しない
  }
  if (name === "crash") {
    process.exit(3);
  }
  if (name === "error") {
    parentPort.postMessage({ id: request.id, error: "parse error" });
    return;
  }
  if (name === "io-error") {
    parentPort.postMessage({ id: request.id, error: "EIO", retryable: true });
    return;
  }
  parentPort.postMessage({
    id: request.id,
    game: {
      hashes: new BigUint64Array([1n]),
      plies: new Uint16Array([0]),
      nextMoves: new Uint16Array([0xffff]),
      result: 0,
      date: 0xffffffff,
      black: name,
      white: "",
      tournament: "",
      startDatetime: "",
    },
  });
});
