// 棋譜ファイルを読み込み、インデクスに入れる情報を作る (ワーカーの中で動かす処理)。
// 文字コードの変換はアプリと同じ decodeRecordFileContent で行う (specs/record-index.md の「役割分担」)。

import fs from "node:fs";
import path from "node:path";
import { decodeRecordFileContent, RecordFileFormat } from "@/common/file/record.js";
import { IndexedGame, RecordIndexFormat, RecordIndexWasm } from "./wasm.js";

/** 読み込むファイルの大きさの上限 (specs/record-index.md の「不正なファイルへの対処」) */
export const MAX_FILE_SIZE = 10 * 1024 * 1024;

/** 対応している拡張子と形式。対応形式は KIF・KI2・CSA・JKF の順に増やす */
const FORMATS: Record<string, { file: RecordFileFormat; index: RecordIndexFormat }> = {
  ".kif": { file: RecordFileFormat.KIF, index: RecordIndexFormat.KIF },
  ".kifu": { file: RecordFileFormat.KIFU, index: RecordIndexFormat.KIF },
  ".ki2": { file: RecordFileFormat.KI2, index: RecordIndexFormat.KI2 },
  ".ki2u": { file: RecordFileFormat.KI2U, index: RecordIndexFormat.KI2 },
  ".csa": { file: RecordFileFormat.CSA, index: RecordIndexFormat.CSA },
};

export const SUPPORTED_EXTENSIONS = Object.keys(FORMATS);

/**
 * ファイルの内容と関係なく起きた (一時的な可能性がある) エラー。ファイルシステムのエラーなど。
 * 解析の失敗と違い、ファイルやパーサーのバージョンが変わらなくても次のスキャンで読み直す。
 */
export class RetryableIndexError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RetryableIndexError";
  }
}

export type IndexFileOptions = {
  /** アプリ設定の textDecodingRule が自動判定かどうか */
  autoDetect: boolean;
  maxFileSize?: number;
  /** ファイルを読み終えて、解析を始めるときに呼ぶ */
  onParsing?: () => void;
};

/** ファイルを読み込み、インデクスに入れる情報を返す。読み込めない場合は Error を返す。 */
export async function indexFile(
  wasm: RecordIndexWasm,
  absPath: string,
  options: IndexFileOptions,
): Promise<IndexedGame | Error> {
  const format = FORMATS[path.extname(absPath).toLowerCase()];
  if (!format) {
    return new Error(`unsupported file format: ${absPath}`);
  }
  let data: Buffer;
  try {
    const maxFileSize = options.maxFileSize ?? MAX_FILE_SIZE;
    const stat = await fs.promises.stat(absPath);
    if (stat.size > maxFileSize) {
      return new Error(`file is too large: ${stat.size} bytes`);
    }
    data = await fs.promises.readFile(absPath);
  } catch (e) {
    return new RetryableIndexError(e instanceof Error ? e.message : String(e), { cause: e });
  }
  options.onParsing?.();
  const text = decodeRecordFileContent(data, format.file, { autoDetect: options.autoDetect });
  return wasm.indexRecord(format.index, text);
}

/** ルートからの相対パス ("/" 区切り) を絶対パスにする。 */
export function resolveRelPath(rootPath: string, relPath: string): string {
  return path.join(rootPath, ...relPath.split("/"));
}
