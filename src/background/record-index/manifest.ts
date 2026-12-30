// 棋譜インデクスのマニフェスト (manifest.<世代>.json)。ルートごとに 1 つの系列を持つ。
// 小さく保ち、更新のたびに新しい世代として書く (specs/record-index.md の「マニフェスト」「一貫性と同時実行」)。

import fs from "node:fs";
import path from "node:path";

export const MANIFEST_FORMAT_VERSION = 1;

export type ManifestSegment = {
  /** セグメントファイルの名前 (seg-<n>.idx) */
  name: string;
  games: number;
  entries: number;
};

/** 読み込みに失敗したファイル */
export type ManifestError = {
  relPath: string;
  /** bigint を文字列で保持する */
  size: string;
  mtimeNs: string;
  message: string;
  parserVersion: number;
  /** ファイルの内容と関係なく起きたエラー (RetryableIndexError) で、次のスキャンで読み直すもの */
  retryable?: boolean;
};

export type Manifest = {
  formatVersion: number;
  zobristVersion: number;
  parserVersion: number;
  /** 作成時の文字コードの設定 (AppSettings の textDecodingRule) */
  textDecodingRule: string;
  generation: number;
  nextGameId: number;
  nextSegmentNumber: number;
  segments: ManifestSegment[];
  /** 無効になった gameId (昇順) */
  deletedGameIds: number[];
  /** ディレクトリの相対パス ("" はルート) → mtime (ns、文字列)。最後に完了したスキャンの時点のもの */
  directories: Record<string, string>;
  /**
   * 最後に完了したスキャンで対象にした拡張子 (昇順)。directories と同時に置き換える。
   * 記録が無い場合は、対応形式が増える前のバージョンで作られたインデクスである。
   */
  scannedExtensions?: string[];
  /** 読み込みに失敗したファイル (相対パスの順) */
  errors: ManifestError[];
  /** 最後に完了したスキャンの時刻 (ms) */
  lastScanTime?: number;
  /** 最後に完了した完全スキャンの時刻 (ms) */
  lastFullScanTime?: number;
};

export type ManifestVersions = {
  zobristVersion: number;
  parserVersion: number;
  textDecodingRule: string;
};

const MANIFEST_PATTERN = /^manifest\.([0-9]+)\.json$/;

export function manifestFileName(generation: number): string {
  return `manifest.${generation}.json`;
}

export function segmentFileName(n: number): string {
  return `seg-${n}.idx`;
}

export function newManifest(versions: ManifestVersions): Manifest {
  return {
    formatVersion: MANIFEST_FORMAT_VERSION,
    zobristVersion: versions.zobristVersion,
    parserVersion: versions.parserVersion,
    textDecodingRule: versions.textDecodingRule,
    generation: 0,
    nextGameId: 0,
    nextSegmentNumber: 0,
    segments: [],
    deletedGameIds: [],
    directories: {},
    errors: [],
  };
}

/** ディレクトリにあるマニフェストの世代を新しい順に返す。 */
export function listManifestGenerations(dir: string): number[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const generations: number[] = [];
  for (const name of names) {
    const m = MANIFEST_PATTERN.exec(name);
    if (m) {
      generations.push(Number(m[1]));
    }
  }
  return generations.sort((a, b) => b - a);
}

export function readManifest(dir: string, generation: number): Manifest {
  const data = fs.readFileSync(path.join(dir, manifestFileName(generation)), "utf-8");
  const manifest = JSON.parse(data) as Manifest;
  if (manifest.generation !== generation) {
    throw new Error(`manifest generation mismatch: ${manifest.generation} != ${generation}`);
  }
  return manifest;
}

/**
 * 最新の読めるマニフェストを返す。無い場合は undefined を返す。
 * 書き込み途中で異常終了した世代 (壊れたファイル) は読み飛ばす。
 */
export function readLatestManifest(dir: string): Manifest | undefined {
  for (const generation of listManifestGenerations(dir)) {
    try {
      return readManifest(dir, generation);
    } catch {
      // 壊れたマニフェストは読み飛ばす
    }
  }
  return undefined;
}

/**
 * マニフェストを書く。一時ファイルに書いてから名前を変えるため、途中で異常終了しても
 * 中途半端な内容のマニフェストは残らない。
 */
export function writeManifest(dir: string, manifest: Manifest): void {
  const file = path.join(dir, manifestFileName(manifest.generation));
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, JSON.stringify(manifest));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

/** マニフェストの形式とバージョンが現在のものと一致するか */
export function isCompatibleManifest(manifest: Manifest, versions: ManifestVersions): boolean {
  return (
    manifest.formatVersion === MANIFEST_FORMAT_VERSION &&
    manifest.zobristVersion === versions.zobristVersion &&
    manifest.textDecodingRule === versions.textDecodingRule
  );
}
