// background と棋譜インデクスホスト (host.ts) の間のメッセージ。

import { RecordIndexStatus } from "@/common/record-index.js";
import { RecordIndexService } from "./service.js";

export type RecordIndexHostConfig = {
  /** record-index ディレクトリ */
  baseDir: string;
  wasmPath: string;
  workerPath: string;
  /** アプリ設定の textDecodingRule */
  textDecodingRule: string;
  autoDetect: boolean;
  /** ワーカーの数 */
  concurrency: number;
  /** 起動後の自動更新を始めるまでの時間 (ms) */
  startupDelayMs: number;
};

/** インデクスホストで呼び出せるメソッド (RecordIndexService の公開メソッド) */
export type RecordIndexMethod =
  | "getStatus"
  | "getErrors"
  | "addRoot"
  | "removeRoot"
  | "setRootOptions"
  | "rescan"
  | "scheduleAutoUpdates"
  | "notifySaved"
  | "notifyDirectoryWritten"
  | "setEngineBusy"
  | "search"
  | "getPage"
  | "getLocation"
  | "cancelSearch";

export type RecordIndexMethodArgs<M extends RecordIndexMethod> = Parameters<RecordIndexService[M]>;

export type RecordIndexMethodResult<M extends RecordIndexMethod> = Awaited<
  ReturnType<RecordIndexService[M]>
>;

export type RecordIndexHostRequest =
  | { type: "start"; config: RecordIndexHostConfig }
  | { type: "call"; id: number; method: RecordIndexMethod; args: unknown[] }
  | { type: "close" };

/**
 * メソッドが Error を返した場合に、結果の代わりに送る値。
 * Error は構造化複製で情報が欠けるため、メッセージだけを渡す。
 * (結果の型に error というフィールドを持つものがあるため、専用の名前にする)
 */
export type RecordIndexErrorResult = { recordIndexError: string };

export function isRecordIndexErrorResult(value: unknown): value is RecordIndexErrorResult {
  return !!value && typeof value === "object" && "recordIndexError" in value;
}

export type RecordIndexHostResponse =
  | { type: "result"; id: number; result: unknown }
  | { type: "error"; id: number; message: string }
  | { type: "status"; status: RecordIndexStatus }
  | { type: "log"; level: "info" | "warn" | "error"; message: string }
  | { type: "closed" };
