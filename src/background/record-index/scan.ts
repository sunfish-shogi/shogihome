// ルートのディレクトリを深さ優先 (行きがけ順・名前順) にたどり、棋譜ファイルを列挙する。
// 仕様は specs/record-index.md の「スキャンの種類」「追加」を参照。

import fs from "node:fs";
import path from "node:path";
import { compareStrings, joinRelPath } from "./paths.js";

export type ScannedFile = {
  relPath: string;
  size: bigint;
  mtimeNs: bigint;
};

export type ScannedDirectory = {
  /** ルートからの相対パス ("" はルート) */
  relDir: string;
  mtimeNs: bigint;
  /**
   * 簡易スキャンで mtime が前回と同じだったため列挙しなかったかどうか。
   * true の場合、files は空で、直下のファイルは前回から変わっていないものとして扱う。
   */
  unchanged: boolean;
  /**
   * 権限や I/O のエラーで読めなかったかどうか (存在しない場合は含めない)。
   * true の場合、files は空で、このディレクトリとその下は辿らない。
   * 一時的に読めないだけの場合もあるため、インデクス側では前回の内容を残す。
   */
  unavailable: boolean;
  /** 直下の棋譜ファイル (名前順) */
  files: ScannedFile[];
};

export type ScanOptions = {
  /** 対象とする拡張子 (小文字、"." 付き) */
  extensions: string[];
  /**
   * 簡易スキャンで使う、前回のスキャンの時点のディレクトリの mtime の表。
   * 省略した場合は完全スキャンになる。
   */
  previousDirectories?: Record<string, string>;
  /** 簡易スキャンでも、mtime が変わっていなくても列挙するディレクトリ */
  forceDirectories?: Set<string>;
  /** 中断の確認 */
  isCanceled?: () => boolean;
};

export class RootUnavailableError extends Error {
  constructor(rootPath: string, cause?: unknown) {
    super(`root directory is not available: ${rootPath}`, { cause });
    this.name = "RootUnavailableError";
  }
}

export class ScanCanceledError extends Error {
  constructor() {
    super("scan canceled");
    this.name = "ScanCanceledError";
  }
}

/** 辿らないディレクトリ (名前が "." で始まるものと OS のシステムディレクトリ) */
export function isExcludedDirectory(name: string): boolean {
  return (
    name.startsWith(".") ||
    name === "$RECYCLE.BIN" ||
    name === "System Volume Information" ||
    name === "$Recycle.Bin" ||
    name === "lost+found"
  );
}

const STAT_CONCURRENCY = 32;

/** 前回のディレクトリの表から、指定したディレクトリの直下のサブディレクトリの名前を返す。 */
function knownSubdirectories(previous: Record<string, string>, relDir: string): string[] {
  const prefix = relDir ? `${relDir}/` : "";
  const names: string[] = [];
  for (const dir of Object.keys(previous)) {
    if (dir !== "" && dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) {
      names.push(dir.slice(prefix.length));
    }
  }
  return names;
}

/** 存在しないことを表すエラーかどうか (それ以外は権限や I/O のエラー) */
function isNotFoundError(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * ルートを利用できることを確かめて stat の結果を返す。利用できない場合は RootUnavailableError を投げる。
 * @param initial スキャンを始めた時点の結果。指定した場合は、同じファイルシステムにあることも確かめる
 *   (マウントを解除すると、マウント先が空のディレクトリとして見える場合があるため)
 */
export async function checkRoot(
  rootPath: string,
  initial?: fs.BigIntStats,
): Promise<fs.BigIntStats> {
  let stat: fs.BigIntStats;
  try {
    stat = await fs.promises.stat(rootPath, { bigint: true });
  } catch (e) {
    throw new RootUnavailableError(rootPath, e);
  }
  if (!stat.isDirectory() || (initial && stat.dev !== initial.dev)) {
    throw new RootUnavailableError(rootPath);
  }
  return stat;
}

/** ファイルを stat する。存在しない場合は undefined、それ以外のエラーの場合は "failed" を返す。 */
async function statFile(file: string): Promise<fs.BigIntStats | undefined | "failed"> {
  try {
    return await fs.promises.stat(file, { bigint: true });
  } catch (e) {
    return isNotFoundError(e) ? undefined : "failed";
  }
}

/**
 * スキャンの対象になるファイルを 1 つだけ調べる。スキャンで見つけた場合と同じ結果を返す。
 * 相対パスはファイルシステム上の名前にするため、大文字と小文字の違いなどで引数と異なる場合がある。
 * @returns 存在しない場合や、スキャンの対象にならない場合は undefined
 */
export async function scanFile(
  rootPath: string,
  relPath: string,
  extensions: string[],
): Promise<ScannedFile | undefined> {
  try {
    const realRoot = await fs.promises.realpath(rootPath);
    const realPath = await fs.promises.realpath(path.join(rootPath, ...relPath.split("/")));
    const names = path.relative(realRoot, realPath).split(path.sep);
    // シンボリックリンクの先がルートの外側にある場合
    if (names[0] === ".." || path.isAbsolute(names.join(path.sep))) {
      return undefined;
    }
    if (
      names.slice(0, -1).some(isExcludedDirectory) ||
      !extensions.includes(path.extname(realPath).toLowerCase())
    ) {
      return undefined;
    }
    const stat = await fs.promises.stat(realPath, { bigint: true });
    return stat.isFile()
      ? { relPath: names.join("/"), size: stat.size, mtimeNs: stat.mtimeNs }
      : undefined;
  } catch (e) {
    if (isNotFoundError(e)) {
      return undefined;
    }
    throw e;
  }
}

/**
 * ディレクトリを深さ優先 (行きがけ順・名前順) にたどる。
 * この順序は paths.ts の compareDirs の順と一致する。
 *
 * ディレクトリやファイルが存在しない場合は、削除されたのか、ドライブの取り外しなどでルートごと
 * 利用できなくなったのかを確かめ、後者の場合は RootUnavailableError を投げる
 * (残りの棋譜を全て削除されたものとして扱わないため)。
 */
export async function* scanRoot(
  rootPath: string,
  options: ScanOptions,
): AsyncGenerator<ScannedDirectory> {
  const rootStat = await checkRoot(rootPath);
  const extensions = new Set(options.extensions.map((e) => e.toLowerCase()));
  const previous = options.previousDirectories;
  const stack: string[] = [""];
  while (stack.length > 0) {
    if (options.isCanceled?.()) {
      throw new ScanCanceledError();
    }
    const relDir = stack.pop()!;
    const absDir = path.join(rootPath, ...relDir.split("/").filter((s) => s));
    let dirStat: fs.BigIntStats;
    try {
      dirStat = relDir === "" ? rootStat : await fs.promises.stat(absDir, { bigint: true });
    } catch (e) {
      if (isNotFoundError(e)) {
        // 走査の途中で削除されたディレクトリ
        await checkRoot(rootPath, rootStat);
        continue;
      }
      yield unavailableDirectory(relDir);
      continue;
    }
    if (!dirStat.isDirectory()) {
      continue;
    }
    const mtimeNs = dirStat.mtimeNs;
    let subdirs: string[];
    if (
      previous &&
      previous[relDir] === mtimeNs.toString() &&
      !options.forceDirectories?.has(relDir)
    ) {
      subdirs = knownSubdirectories(previous, relDir);
      yield { relDir, mtimeNs, unchanged: true, unavailable: false, files: [] };
    } else {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(absDir, { withFileTypes: true });
      } catch (e) {
        if (relDir === "") {
          throw new RootUnavailableError(rootPath, e);
        }
        if (isNotFoundError(e)) {
          await checkRoot(rootPath, rootStat);
        } else {
          yield unavailableDirectory(relDir);
        }
        continue;
      }
      subdirs = [];
      const fileNames: string[] = [];
      for (const entry of entries) {
        // シンボリックリンクとジャンクションは辿らない
        if (entry.isSymbolicLink()) {
          continue;
        }
        if (entry.isDirectory()) {
          if (!isExcludedDirectory(entry.name)) {
            subdirs.push(entry.name);
          }
        } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
          fileNames.push(entry.name);
        }
      }
      fileNames.sort(compareStrings);
      const files: ScannedFile[] = [];
      let failed = false;
      let missing = false;
      for (let i = 0; i < fileNames.length && !failed; i += STAT_CONCURRENCY) {
        const names = fileNames.slice(i, i + STAT_CONCURRENCY);
        const stats = await Promise.all(names.map((n) => statFile(path.join(absDir, n))));
        for (const [j, stat] of stats.entries()) {
          if (stat === "failed") {
            failed = true;
          } else if (!stat) {
            missing = true;
          } else if (stat.isFile()) {
            files.push({
              relPath: joinRelPath(relDir, names[j]),
              size: stat.size,
              mtimeNs: stat.mtimeNs,
            });
          }
        }
      }
      if (missing) {
        await checkRoot(rootPath, rootStat);
      }
      if (failed) {
        // 削除以外の理由で stat できないファイルがある場合は、削除と区別できるように
        // ディレクトリごと読めなかったものとして扱い、前回の内容を残す
        yield unavailableDirectory(relDir);
        continue;
      }
      yield { relDir, mtimeNs, unchanged: false, unavailable: false, files };
    }
    // 行きがけ順・名前順にするため、名前の逆順に積む
    subdirs.sort(compareStrings);
    for (let i = subdirs.length - 1; i >= 0; i--) {
      stack.push(joinRelPath(relDir, subdirs[i]));
    }
  }
}

function unavailableDirectory(relDir: string): ScannedDirectory {
  return { relDir, mtimeNs: 0n, unchanged: false, unavailable: true, files: [] };
}
