// ルートのインデクスの更新 (初回の作成と差分更新)。
// スキャンした実ファイルとインデクスを突き合わせ、追加・変更されたファイルを読み込んでセグメントを書き、
// 削除・変更されたファイルの gameId を無効にする。仕様は specs/record-index.md の「ファイルの増減の扱い」。

import { BigIntStats } from "node:fs";
import { ManifestError } from "./manifest.js";
import { baseOf, compareDirs, comparePaths, compareStrings, dirOf } from "./paths.js";
import { CommitChange, IndexedFile, RootIndex } from "./root.js";
import {
  checkRoot,
  RootUnavailableError,
  ScannedDirectory,
  ScannedFile,
  scanFile,
  scanRoot,
  ScanCanceledError,
} from "./scan.js";
import { SegmentBuilder } from "./segment.js";
import { IndexedGame } from "./wasm.js";
import { RetryableIndexError } from "./indexer.js";

/** 1 つのセグメントに入れる棋譜の数の上限 (この数ごとにセグメントを書いてマニフェストに反映する) */
export const DEFAULT_BATCH_SIZE = 10000;

/** ファイルを読み込んでインデクスに入れる情報を返す。読み込めない場合は Error を返す。 */
export type FileIndexer = (relPath: string) => Promise<IndexedGame | Error>;

export type UpdateOptions = {
  rootPath: string;
  index: RootIndex;
  indexer: FileIndexer;
  /** 同時に読み込むファイルの数 */
  /** 同時に読み込むファイルの数。関数の場合は更新の途中でも変えられる (エンジンを使い始めた場合など) */
  concurrency: number | (() => number);
  extensions: string[];
  /**
   * 簡易スキャン (前回からディレクトリの mtime が変わっていないディレクトリを列挙しない)。
   * 対象の拡張子が前回のスキャンと違う場合は、完全スキャンになる。
   */
  quick: boolean;
  /**
   * 指定した場合は、スキャンをせずにこれらのファイルだけを更新する (保存時の通知)。
   * 短い間隔で上書きすると、大きさが同じで mtime も変わらない場合があるため、
   * 大きさと mtime が変わっていなくても読み直す。
   */
  files?: Set<string>;
  parserVersion: number;
  zobristVersion: number;
  sortEntries: (data: Uint8Array) => void;
  batchSize?: number;
  isCanceled?: () => boolean;
  onProgress?: (progress: UpdateProgress) => void;
  now?: () => number;
};

export type UpdateProgress = {
  scannedDirectories: number;
  indexedFiles: number;
  pendingFiles: number;
};

export type UpdateResult = {
  added: number;
  removed: number;
  errors: number;
};

type PendingFile = {
  file: ScannedFile;
  /**
   * 変更されたファイルの場合の、置き換える古い棋譜の gameId。
   * 新しい内容を読み終えた (成功・失敗を問わず) ときにだけ無効にする。
   * 読む前に中断した場合は古い棋譜を残す (中身だけを上書きしたファイルはディレクトリの mtime が変わらず、
   * 次の簡易スキャンで拾われないため、先に無効にすると完全スキャンまで検索結果から消えてしまう)。
   */
  replaces?: number;
};

type Pending = {
  files: PendingFile[];
  /** 削除されたファイルの gameId (読み込みを待たずに無効にする) */
  deletedGameIds: number[];
};

/** インデクス側のファイルを、ディレクトリごとにまとめて読む。 */
class IndexedFileGroups {
  private next: IndexedFile | undefined;

  constructor(private it: Generator<IndexedFile>) {
    this.next = it.next().value || undefined;
  }

  /**
   * 読み取りを終える。途中で終えた場合も、元のジェネレーターの finally を実行させて
   * 参照しているインデクスの世代 (セグメントのファイル) を解放するため。
   */
  close(): void {
    this.it.return(undefined);
    this.next = undefined;
  }

  /** 先頭のグループのディレクトリ (無ければ undefined) */
  peekDir(): string | undefined {
    return this.next && dirOf(this.next.relPath);
  }

  /** 先頭のディレクトリのファイルをすべて取り出す。 */
  takeGroup(): IndexedFile[] {
    const dir = this.peekDir();
    const group: IndexedFile[] = [];
    while (this.next && dirOf(this.next.relPath) === dir) {
      group.push(this.next);
      this.next = this.it.next().value || undefined;
    }
    return group;
  }
}

/** 読み込んだ棋譜をセグメントに加える。 */
function addGame(builder: SegmentBuilder, gameId: number, file: ScannedFile, game: IndexedGame) {
  builder.addGame(
    {
      gameId,
      relPath: file.relPath,
      size: file.size,
      mtimeNs: file.mtimeNs,
      result: game.result,
      date: game.date,
      black: game.black,
      white: game.white,
      tournament: game.tournament,
      startDatetime: game.startDatetime,
    },
    game,
  );
}

function buildSegment(builder: SegmentBuilder, options: UpdateOptions): CommitChange["segment"] {
  return builder.gameCount > 0
    ? {
        data: builder.build(options.zobristVersion, options.sortEntries),
        games: builder.gameCount,
        entries: builder.size,
      }
    : undefined;
}

/** ファイルを読み込む。例外も Error として返す。 */
async function indexScannedFile(
  options: UpdateOptions,
  file: ScannedFile,
): Promise<IndexedGame | Error> {
  try {
    return await options.indexer(file.relPath);
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

/**
 * 指定したファイルだけを更新する。他のファイルの変更は反映しない。
 * スキャンはしないため、スキャンの日時は変更しない。
 * ディレクトリの表も、一時的に読めなかったファイルのディレクトリを除いて変更しない。
 */
async function updateFiles(options: UpdateOptions, relPaths: Set<string>): Promise<UpdateResult> {
  const { index } = options;
  const result: UpdateResult = { added: 0, removed: 0, errors: 0 };
  const rootStat = await checkRoot(options.rootPath);
  const files = new Map<string, ScannedFile>();
  /** 古い棋譜やエラーを取り除く相対パス */
  const targets = new Set<string>();
  // ディレクトリ名に "__proto__" などがあっても自身のプロパティになるように、プロトタイプの無いオブジェクトを使う
  const directories: Record<string, string> = Object.assign(
    Object.create(null),
    index.manifest.directories,
  );
  let hasUnavailable = false;
  for (const relPath of relPaths) {
    let file: ScannedFile | undefined;
    try {
      file = await scanFile(options.rootPath, relPath, options.extensions);
    } catch {
      // 一時的に読めない場合は前回の内容を残す。上書き保存ではディレクトリの mtime が変わらないため、
      // 次の簡易スキャンで必ず列挙するように印を付ける (名前の大文字と小文字が違う可能性がある)
      const dir = dirOf(relPath).toLowerCase();
      const relDirs = Object.keys(directories);
      const matched = relDirs.filter((relDir) => relDir.toLowerCase() === dir);
      // シンボリックリンクを通したパスなどで実際のディレクトリが分からない場合は、全てのディレクトリに印を付ける
      for (const relDir of matched.length > 0 ? matched : relDirs) {
        directories[relDir] = UNAVAILABLE_DIRECTORY_MTIME;
        hasUnavailable = true;
      }
      continue;
    }
    // 存在しない場合や、ファイルシステム上の名前が違う場合は、元の名前の棋譜を取り除く
    targets.add(relPath);
    if (file) {
      targets.add(file.relPath);
      files.set(file.relPath, file);
    }
  }
  const deletedGameIds: number[] = [];
  for (const file of index.files()) {
    if (file.gameId !== undefined && targets.has(file.relPath)) {
      deletedGameIds.push(file.gameId);
      result.removed++;
    }
  }
  const errors = index.manifest.errors.filter((e) => !targets.has(e.relPath));
  if (
    !hasUnavailable &&
    files.size === 0 &&
    deletedGameIds.length === 0 &&
    errors.length === index.manifest.errors.length
  ) {
    return result;
  }
  const builder = new SegmentBuilder();
  let nextGameId = index.manifest.nextGameId;
  for (const file of files.values()) {
    if (options.isCanceled?.()) {
      throw new ScanCanceledError();
    }
    const game = await indexScannedFile(options, file);
    if (game instanceof Error) {
      const retryable = game instanceof RetryableIndexError;
      insertError(errors, file, game.message, options.parserVersion, retryable);
      result.errors++;
    } else {
      addGame(builder, nextGameId++, file, game);
      result.added++;
    }
  }
  // 存在しなかった理由や読めなかった理由が、ルートを利用できないためではないことを確かめる
  await checkRoot(options.rootPath, rootStat);
  if (options.isCanceled?.()) {
    throw new ScanCanceledError();
  }
  index.commit({
    segment: buildSegment(builder, options),
    deletedGameIds,
    nextGameId,
    errors,
    directories: hasUnavailable ? directories : undefined,
  });
  return result;
}

export async function updateRoot(options: UpdateOptions): Promise<UpdateResult> {
  if (options.files) {
    return updateFiles(options, options.files);
  }
  const { index } = options;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const now = options.now ?? Date.now;
  const result: UpdateResult = { added: 0, removed: 0, errors: 0 };
  const errors: ManifestError[] = [];
  const scannedExtensions = [...options.extensions].sort();
  // 対象の拡張子が前回のスキャンから変わった場合 (アプリの更新で対応形式が増えた場合など) は、
  // mtime が変わっていないディレクトリにも新しく対象になったファイルがあり得るため、完全スキャンにする
  const extensionsChanged = !isSameArray(scannedExtensions, index.manifest.scannedExtensions ?? []);
  const quick = options.quick && !extensionsChanged;
  /**
   * 読み込みに失敗したファイルの、置き換える古い棋譜の gameId。
   * エラーの一覧はスキャンが完了したときだけ保存するため、古い棋譜もそのときまで無効にしない
   * (途中で中断した場合に、古い棋譜もエラーの記録も無くなって、簡易スキャンで拾えなくなるのを防ぐ)。
   */
  const replacedByErrors: number[] = [];
  // ディレクトリ名に "__proto__" などがあっても自身のプロパティになるように、プロトタイプの無いオブジェクトを使う
  const directories: Record<string, string> = Object.create(null);
  let pending: Pending = { files: [], deletedGameIds: [] };
  let scannedDirectories = 0;
  let indexedFiles = 0;
  /** スキャンを始めた時点のルート */
  let rootStat: BigIntStats | undefined;

  const progress = () => {
    options.onProgress?.({
      scannedDirectories,
      indexedFiles,
      pendingFiles: pending.files.length,
    });
  };

  const remove = (file: IndexedFile) => {
    if (file.gameId !== undefined) {
      pending.deletedGameIds.push(file.gameId);
      result.removed++;
    }
  };

  /** 保留しているファイルを読み込み、セグメントを書いてマニフェストに反映する。 */
  const flush = async (final: boolean) => {
    const batch = pending;
    pending = { files: [], deletedGameIds: [] };
    const builder = new SegmentBuilder();
    let nextGameId = index.manifest.nextGameId;
    let cursor = 0;
    const batchErrors: { file: ScannedFile; message: string; retryable: boolean }[] = [];
    const replacedGameIds: number[] = [];
    const concurrency = () =>
      Math.max(
        1,
        typeof options.concurrency === "function" ? options.concurrency() : options.concurrency,
      );
    const maxWorkers = Math.max(
      1,
      typeof options.concurrency === "function"
        ? Math.max(options.concurrency(), 4)
        : options.concurrency,
    );
    const worker = async (workerIndex: number) => {
      while (cursor < batch.files.length) {
        if (options.isCanceled?.()) {
          return;
        }
        // 同時に読み込む数が減った場合は、超えた分のワーカーは待つ
        if (workerIndex >= concurrency()) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          continue;
        }
        const pendingFile = batch.files[cursor++];
        const file = pendingFile.file;
        const game = await indexScannedFile(options, file);
        if (game instanceof Error) {
          batchErrors.push({
            file,
            message: game.message,
            retryable: game instanceof RetryableIndexError,
          });
        } else {
          addGame(builder, nextGameId++, file, game);
          result.added++;
        }
        // 新しい内容を読み終えたので、置き換える古い棋譜を無効にする
        // (読み込みに失敗した場合は、エラーを保存するスキャンの完了時に無効にする)
        if (pendingFile.replaces !== undefined) {
          (game instanceof Error ? replacedByErrors : replacedGameIds).push(pendingFile.replaces);
          result.removed++;
        }
        indexedFiles++;
        progress();
      }
    };
    await Promise.all(Array.from({ length: maxWorkers }, (_, i) => worker(i)));
    // エラーは相対パスの順に並べる必要があるため、バッチの分を並べ替えてから一覧に加える
    // (バッチのファイルは相対パスの順に保留されている)
    const order = new Map(batch.files.map((f, i) => [f.file.relPath, i]));
    batchErrors.sort((a, b) => order.get(a.file.relPath)! - order.get(b.file.relPath)!);
    for (const e of batchErrors) {
      insertError(errors, e.file, e.message, options.parserVersion, e.retryable);
      result.errors++;
    }
    // 途中でルートを利用できなくなった場合は、読み終えた棋譜だけを反映し、スキャンを完了したものとして扱わない。
    // - マウントを解除すると、エラーにならずに空のディレクトリとして列挙される場合があるため、削除を反映しない
    // - 読めなかったファイルをエラーとして記録して、古い棋譜を無効にしない
    let unavailable: RootUnavailableError | undefined;
    try {
      await checkRoot(options.rootPath, rootStat);
    } catch (e) {
      unavailable = e as RootUnavailableError;
    }
    const canceled = options.isCanceled?.() ?? false;
    const completed = final && !canceled && !unavailable;
    index.commit({
      segment: buildSegment(builder, options),
      deletedGameIds: [
        ...(unavailable ? [] : batch.deletedGameIds),
        ...replacedGameIds,
        ...(completed ? replacedByErrors : []),
      ],
      nextGameId,
      // エラーとディレクトリの表は、スキャンが完了したときだけ置き換える
      errors: completed ? errors : undefined,
      directories: completed ? directories : undefined,
      scannedExtensions: completed ? scannedExtensions : undefined,
      lastScanTime: completed ? now() : undefined,
      lastFullScanTime: completed && !quick ? now() : undefined,
    });
    if (canceled) {
      throw new ScanCanceledError();
    }
    if (unavailable) {
      throw unavailable;
    }
  };

  // 1 つのディレクトリに多くのファイルがある場合も、上限に達するたびにセグメントを書き出す
  const flushIfFull = async () => {
    if (pending.files.length >= batchSize) {
      await flush(false);
    }
  };

  const groups = new IndexedFileGroups(index.files());
  const handleDirectory = async (dir: ScannedDirectory) => {
    scannedDirectories++;
    // 走査しなかったディレクトリ (削除されたディレクトリ) のファイルは削除する
    while (groups.peekDir() !== undefined && compareDirs(groups.peekDir()!, dir.relDir) < 0) {
      for (const file of groups.takeGroup()) {
        remove(file);
      }
    }
    if (dir.unavailable) {
      // 読めなかったディレクトリ (一時的なエラーの場合もある) は、その下も含めて前回の内容を残す
      for (const [relDir, mtimeNs] of Object.entries(index.manifest.directories)) {
        if (isSameOrUnder(relDir, dir.relDir)) {
          // 対象の拡張子が変わった場合は、その下のディレクトリも新しい拡張子では調べていないため、
          // 読めるようになったときに mtime によらず列挙する
          directories[relDir] = extensionsChanged ? UNAVAILABLE_DIRECTORY_MTIME : mtimeNs;
        }
      }
      // 読めなかったディレクトリ自身は、どの mtime とも一致しない値で記録し、次の簡易スキャンで必ず列挙する
      // (新しく見つかったディレクトリの場合も、ディレクトリの表に載せて簡易スキャンで辿れるようにする)
      directories[dir.relDir] = UNAVAILABLE_DIRECTORY_MTIME;
      while (groups.peekDir() !== undefined && isSameOrUnder(groups.peekDir()!, dir.relDir)) {
        for (const file of dedupe(groups.takeGroup(), remove)) {
          if (file.error) {
            errors.push(file.error);
          }
        }
      }
      return;
    }
    directories[dir.relDir] = dir.mtimeNs.toString();
    const group = groups.peekDir() === dir.relDir ? dedupe(groups.takeGroup(), remove) : [];
    if (dir.unchanged) {
      for (const file of group) {
        if (file.error) {
          errors.push(file.error);
        }
      }
      return;
    }
    let i = 0;
    let j = 0;
    while (i < group.length || j < dir.files.length) {
      const indexed = group[i];
      const scanned = dir.files[j];
      const c =
        !indexed || !scanned
          ? indexed
            ? -1
            : 1
          : compareStrings(baseOf(indexed.relPath), baseOf(scanned.relPath));
      if (c < 0) {
        remove(indexed);
        i++;
      } else if (c > 0) {
        pending.files.push({ file: scanned });
        j++;
        await flushIfFull();
      } else {
        const same = indexed.size === scanned.size && indexed.mtimeNs === scanned.mtimeNs;
        // 一時的な可能性があるエラーと、古いパーサーでのエラーは読み直す
        const retryError =
          indexed.error !== undefined &&
          (indexed.error.retryable === true || indexed.error.parserVersion < options.parserVersion);
        if (same && !retryError) {
          if (indexed.error) {
            errors.push(indexed.error);
          }
        } else {
          // 古い棋譜は、新しい内容を読み終えたときに無効にする
          pending.files.push({ file: scanned, replaces: indexed.gameId });
          await flushIfFull();
        }
        i++;
        j++;
      }
    }
    await flushIfFull();
    progress();
  };

  try {
    return await scanAndFlush();
  } finally {
    groups.close();
  }

  /**
   * 簡易スキャンでも列挙するディレクトリ。
   * - 古いパーサーで読み込みに失敗したファイルのディレクトリ (アプリの更新でパーサーを直した場合に、
   *   ディレクトリの mtime が変わっていなくても読み直すため)
   * - 一時的な可能性があるエラーで読めなかったファイルのディレクトリ (読めるようになっても
   *   ディレクトリの mtime は変わらないため)
   */
  function forceDirectories(): Set<string> {
    const dirs = new Set<string>();
    for (const error of index.manifest.errors) {
      if (error.retryable || error.parserVersion < options.parserVersion) {
        dirs.add(dirOf(error.relPath));
      }
    }
    return dirs;
  }

  async function scanAndFlush(): Promise<UpdateResult> {
    rootStat = await checkRoot(options.rootPath);
    try {
      for await (const dir of scanRoot(options.rootPath, {
        extensions: options.extensions,
        previousDirectories: quick ? index.manifest.directories : undefined,
        forceDirectories: forceDirectories(),
        isCanceled: options.isCanceled,
      })) {
        await handleDirectory(dir);
      }
    } catch (e) {
      if (e instanceof ScanCanceledError) {
        // 処理済みの分は反映しておく (次回の突き合わせで未処理のファイルだけを処理して再開できる)
        await flush(false).catch(() => undefined);
      }
      throw e;
    }
    // 残りのファイルは削除されたもの
    while (groups.peekDir() !== undefined) {
      for (const file of groups.takeGroup()) {
        remove(file);
      }
    }
    await flush(true);
    return result;
  }
}

function isSameArray(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** ディレクトリの表で、読めなかったディレクトリに記録する値 (実際の mtime とは一致しない) */
const UNAVAILABLE_DIRECTORY_MTIME = "unavailable";

/** relDir が dir 自身またはその下のディレクトリかどうか */
function isSameOrUnder(relDir: string, dir: string): boolean {
  // "" (ルート) は全てのディレクトリの祖先
  return dir === "" || relDir === dir || relDir.startsWith(`${dir}/`);
}

/**
 * 同じ相対パスが複数ある場合 (途中で中断した更新の名残) は、最も新しい gameId の棋譜だけを残す。
 * 古い棋譜は無効にし、読み込みエラーは捨てる。
 */
function dedupe(group: IndexedFile[], remove: (file: IndexedFile) => void): IndexedFile[] {
  const result: IndexedFile[] = [];
  for (const file of group) {
    const last = result[result.length - 1];
    if (!last || last.relPath !== file.relPath) {
      result.push(file);
      continue;
    }
    const keepNew =
      last.gameId === undefined || (file.gameId !== undefined && file.gameId > last.gameId);
    if (keepNew) {
      remove(last);
      result[result.length - 1] = file;
    } else {
      remove(file);
    }
  }
  return result;
}

/** エラーの一覧に、相対パスの順を保って追加する。 */
function insertError(
  errors: ManifestError[],
  file: ScannedFile,
  message: string,
  parserVersion: number,
  retryable: boolean,
): void {
  const error: ManifestError = {
    relPath: file.relPath,
    size: file.size.toString(),
    mtimeNs: file.mtimeNs.toString(),
    message,
    parserVersion,
    ...(retryable ? { retryable } : {}),
  };
  let i = errors.length;
  while (i > 0 && comparePaths(errors[i - 1].relPath, file.relPath) > 0) {
    i--;
  }
  errors.splice(i, 0, error);
}
