// 棋譜インデクスホストの utility プロセスのエントリ。
//
// background が utilityProcess.fork() で起動する (process.ts)。RecordIndexService を動かし、
// メソッドの呼び出しと状態の通知を parentPort 経由で中継する。
// 棋譜の読み込みはワーカー (worker.ts) で行い、このプロセスのメインスレッドは検索と更新の管理に使う。

import { RecordIndexService } from "./service.js";
import { WorkerPool } from "./pool.js";
import { RecordIndexWasm } from "./wasm.js";
import { resolveRelPath } from "./indexer.js";
import {
  RecordIndexErrorResult,
  RecordIndexHostConfig,
  RecordIndexHostRequest,
  RecordIndexHostResponse,
} from "./protocol.js";

const port = process.parentPort;

function post(message: RecordIndexHostResponse): void {
  port.postMessage(message);
}

/** 自動更新を確かめる間隔 (前例タブを表示していなくても、一定の間隔で完全スキャンするため) */
const AUTO_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

let service: RecordIndexService | undefined;
let pool: WorkerPool | undefined;
const timers: NodeJS.Timeout[] = [];

function start(config: RecordIndexHostConfig): void {
  const wasm = new RecordIndexWasm(config.wasmPath);
  pool = new WorkerPool({
    workerPath: config.workerPath,
    wasmPath: config.wasmPath,
    size: config.concurrency,
  });
  const workerPool = pool;
  service = new RecordIndexService({
    baseDir: config.baseDir,
    versions: {
      zobristVersion: wasm.zobristVersion,
      parserVersion: wasm.parserVersion,
      textDecodingRule: config.textDecodingRule,
    },
    autoDetect: config.autoDetect,
    createIndexer: (rootPath) => (relPath) =>
      workerPool.index(resolveRelPath(rootPath, relPath), config.autoDetect),
    concurrency: config.concurrency,
    sortEntries: (data) => wasm.sortEntries(data),
    hashSFEN: (sfen) => wasm.hashSFEN(sfen),
    onStatus: (status) => post({ type: "status", status }),
    onLog: (level, message) => post({ type: "log", level, message }),
  });
  service.start();
  const s = service;
  timers.push(setTimeout(() => s.scheduleAutoUpdates(), config.startupDelayMs));
  timers.push(
    setInterval(
      () => s.scheduleAutoUpdates(AUTO_UPDATE_CHECK_INTERVAL_MS),
      AUTO_UPDATE_CHECK_INTERVAL_MS,
    ),
  );
}

async function call(id: number, method: string, args: unknown[]): Promise<void> {
  try {
    if (!service) {
      throw new Error("record index host is not started");
    }
    const fn = (service as unknown as Record<string, (...a: unknown[]) => unknown>)[method];
    if (typeof fn !== "function") {
      throw new Error(`unknown method: ${method}`);
    }
    const result = await fn.apply(service, args);
    post({
      type: "result",
      id,
      result:
        result instanceof Error
          ? ({ recordIndexError: result.message } satisfies RecordIndexErrorResult)
          : result,
    });
  } catch (e) {
    post({ type: "error", id, message: e instanceof Error ? e.message : String(e) });
  }
}

async function close(): Promise<void> {
  for (const timer of timers) {
    clearTimeout(timer);
  }
  await service?.close();
  await pool?.close();
  post({ type: "closed" });
  process.exit(0);
}

process.on("uncaughtException", (e) => {
  post({ type: "log", level: "error", message: `uncaught exception: ${e.stack || e}` });
});

port.on("message", (event) => {
  const request = event.data as RecordIndexHostRequest;
  switch (request.type) {
    case "start":
      try {
        start(request.config);
      } catch (e) {
        post({ type: "log", level: "error", message: `failed to start: ${e}` });
      }
      break;
    case "call":
      void call(request.id, request.method, request.args);
      break;
    case "close":
      void close();
      break;
  }
});
