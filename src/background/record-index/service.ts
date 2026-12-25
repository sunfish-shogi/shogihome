// 棋譜インデクスホストの本体。ルートの登録・更新の順番待ち・検索セッション・書き込みロックを扱う。
// 通信方法 (utilityProcess のメッセージ) には依存しない。host.ts がメッセージとの対応を行う。
// 仕様は specs/record-index.md を参照。

import fs from "node:fs";
import path from "node:path";
import lockfile from "proper-lockfile";
import {
  AddRecordIndexRootErrorType,
  AddRecordIndexRootResult,
  PrecedentGameResult,
  PrecedentItem,
  PrecedentLocation,
  PrecedentNextMoveStat,
  PrecedentSearchSummary,
  RecordIndexFileError,
  RecordIndexRootOptions,
  RecordIndexRootState,
  RecordIndexRootStatus,
  RecordIndexStatus,
} from "@/common/record-index.js";
import { ManifestVersions } from "./manifest.js";
import { RootIndex, RootSnapshot } from "./root.js";
import { FileIndexer, updateRoot } from "./update.js";
import { RootUnavailableError, ScanCanceledError } from "./scan.js";
import { NextMoveStat, searchAsync, SearchCanceledError, SearchSession } from "./search.js";
import { SUPPORTED_EXTENSIONS, resolveRelPath } from "./indexer.js";
import { DATE_UNKNOWN, NEXT_MOVE_NONE, NEXT_MOVE_SPECIAL } from "./wasm.js";

export type RootConfig = {
  id: string;
  path: string;
  realPath: string;
  options: RecordIndexRootOptions;
};

type RootsFile = {
  nextId: number;
  roots: RootConfig[];
};

/** roots.json の内容が壊れている (読み直しても直らない) ことを表すエラー */
class InvalidRootsFileError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "InvalidRootsFileError";
  }
}

function isRootsFile(data: unknown): data is RootsFile {
  const file = data as RootsFile | null;
  return (
    typeof file === "object" &&
    file !== null &&
    Number.isInteger(file.nextId) &&
    Array.isArray(file.roots) &&
    file.roots.every(
      (root) =>
        typeof root?.id === "string" &&
        typeof root.path === "string" &&
        typeof root.realPath === "string" &&
        typeof root.options === "object" &&
        root.options !== null,
    )
  );
}

/**
 * roots.json を読む。存在しない場合 (初回) は空の一覧を返す。
 * それ以外の理由で読めない場合は例外を投げる (空の一覧とみなして上書きすると、登録情報が失われるため)。
 */
function readRootsFile(file: string): RootsFile {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { nextId: 0, roots: [] };
    }
    throw e;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new InvalidRootsFileError(`roots.json is broken: ${e}`, { cause: e });
  }
  if (!isRootsFile(data)) {
    throw new InvalidRootsFileError("roots.json is broken: unexpected structure");
  }
  return data;
}

export type ServiceOptions = {
  /** record-index ディレクトリ (roots.json・index.lock・<rootId>/ を置く) */
  baseDir: string;
  versions: ManifestVersions;
  /** アプリ設定の textDecodingRule が自動判定かどうか */
  autoDetect: boolean;
  /** ファイルを読み込む関数を作る */
  createIndexer: (rootPath: string) => FileIndexer;
  /** 同時に読み込むファイルの数 (ワーカーの数) */
  concurrency: number;
  sortEntries: (data: Uint8Array) => void;
  hashSFEN: (sfen: string) => bigint | Error;
  onStatus?: (status: RecordIndexStatus) => void;
  onLog?: (level: "info" | "warn" | "error", message: string) => void;
  /** 一定の間隔で行う完全スキャンの間隔 (ms) */
  fullScanIntervalMs?: number;
  now?: () => number;
};

const DEFAULT_FULL_SCAN_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/** 1 回の更新の後に行うセグメントの統合の回数の上限 */
const MAX_COMPACTIONS_PER_TASK = 16;
/** 更新されなくなった書き込みロックを、期限切れとみなすまでの時間 */
const LOCK_STALE_MS = 10_000;
/**
 * 書き込みロックを取り直す間隔。異常終了したインデクスホストのロックは残るため、
 * 起動し直したホストが期限切れの後すぐに書き込み側に戻り、中断した更新を再開できるようにする。
 */
const LOCK_RETRY_INTERVAL_MS = 15_000;

type Task = {
  rootId: string;
  /** 完全スキャンにするかどうか */
  full: boolean;
  /** 自動更新かどうか (エンジンを使っている間は一時停止する) */
  auto: boolean;
  /** 指定した場合は、スキャンをせずにこれらのファイルだけを更新する (保存時の通知) */
  files?: Set<string>;
};

type RootRuntime = {
  config: RootConfig;
  index?: RootIndex;
  state: RecordIndexRootState;
  progress?: RecordIndexRootStatus["progress"];
  rebuilding: boolean;
  cancel: boolean;
};

type Session = {
  id: number;
  owner: string;
  sfen: string;
  session?: SearchSession;
  /** 検索を始めた時点のルートの設定と世代 (検索セッションを破棄するときに release する) */
  roots: { config: RootConfig; snapshot: RootSnapshot }[];
  canceled: boolean;
  /** 検索の処理中 (この間は世代を解放しない) */
  searching: boolean;
  released: boolean;
};

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" || process.platform === "darwin"
    ? resolved.toLowerCase()
    : resolved;
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(normalizeForCompare(parent), normalizeForCompare(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function usiOfNextMove(code: number): string | undefined {
  if (code === NEXT_MOVE_NONE || code & NEXT_MOVE_SPECIAL) {
    return undefined;
  }
  const to = code & 0x7f;
  const from = (code >> 7) & 0x7f;
  const promote = (code >> 14) & 1;
  const square = (index: number) =>
    `${9 - (index % 9)}${String.fromCharCode("a".charCodeAt(0) + Math.floor(index / 9))}`;
  const pieces = ["", "P", "L", "N", "S", "G", "B", "R"];
  const fromStr = from < 81 ? square(from) : `${pieces[from - 81]}*`;
  return `${fromStr}${square(to)}${promote ? "+" : ""}`;
}

/**
 * 次の指し手の集計を renderer に返す形にする。終局 (特殊な手と、次の手が無い場合) は 1 つにまとめる。
 */
function mergeEndings(stats: NextMoveStat[]): PrecedentNextMoveStat[] {
  const result: PrecedentNextMoveStat[] = [];
  let ending: PrecedentNextMoveStat | undefined;
  for (const s of stats) {
    const usi = usiOfNextMove(s.nextMove);
    if (usi) {
      result.push({ usi, end: false, ...pickCounts(s), count: s.count });
      continue;
    }
    if (!ending) {
      ending = { end: true, count: 0, blackWin: 0, whiteWin: 0, draw: 0, unknown: 0 };
      result.push(ending);
    }
    ending.count += s.count;
    ending.blackWin += s.blackWin;
    ending.whiteWin += s.whiteWin;
    ending.draw += s.draw;
    ending.unknown += s.unknown;
  }
  return result.sort((a, b) => b.count - a.count);
}

function pickCounts(s: NextMoveStat) {
  return { blackWin: s.blackWin, whiteWin: s.whiteWin, draw: s.draw, unknown: s.unknown };
}

export class RecordIndexService {
  private roots: RootRuntime[] = [];
  private nextRootId = 0;
  private releaseLock?: () => void;
  private lockTimer?: NodeJS.Timeout;
  private queue: Task[] = [];
  private running?: Promise<void>;
  private sessions = new Map<number, Session>();
  private ownerSessions = new Map<string, number>();
  /** インデクスホストの起動ごとに変わる番号 */
  private readonly instanceId = Date.now();
  /** ホストを起動し直した後の検索が、前のホストの検索結果と取り違えられないように、起動ごとに違う番号から始める */
  private nextSearchId = this.instanceId * 1000 + 1;
  private engineBusy = false;
  private closed = false;

  constructor(private options: ServiceOptions) {}

  private get rootsFile(): string {
    return path.join(this.options.baseDir, "roots.json");
  }

  get writable(): boolean {
    return this.releaseLock !== undefined;
  }

  private log(level: "info" | "warn" | "error", message: string): void {
    this.options.onLog?.(level, message);
  }

  /** 書き込みロックを取り、ルートを開く。ロックを取れない場合は読み取り専用で開く。 */
  start(): void {
    fs.mkdirSync(this.options.baseDir, { recursive: true });
    if (!this.tryBecomeWriter()) {
      this.reloadRoots();
      this.startLockTimer();
    }
    this.emitStatus();
  }

  private startLockTimer(): void {
    clearInterval(this.lockTimer);
    this.lockTimer = setInterval(() => this.retryLock(), LOCK_RETRY_INTERVAL_MS);
    this.lockTimer.unref?.();
  }

  /**
   * 書き込みロックを取り、登録情報を読んでルートを書き込み用に開く。
   * 登録情報を読めない場合は、上書きして失わないように、ロックを解放して読み取り専用のままにする。
   * @returns 書き込み側になったかどうか
   */
  private tryBecomeWriter(): boolean {
    if (!this.tryLock()) {
      return false;
    }
    let file: RootsFile;
    try {
      file = this.readRootsForWriter();
    } catch (e) {
      this.log("error", `record index: failed to read the registered folders: ${e}`);
      this.unlock();
      return false;
    }
    this.closeIndexes();
    this.applyRoots(file);
    return true;
  }

  private tryLock(): boolean {
    try {
      this.releaseLock = lockfile.lockSync(this.options.baseDir, {
        lockfilePath: path.join(this.options.baseDir, "index.lock"),
        stale: LOCK_STALE_MS,
        update: 5_000,
        realpath: false,
        onCompromised: (e) => this.onLockCompromised(e),
      });
      return true;
    } catch {
      this.releaseLock = undefined;
      return false;
    }
  }

  private unlock(): void {
    try {
      this.releaseLock?.();
    } catch {
      // ロックが既に解放されている
    }
    this.releaseLock = undefined;
  }

  /** 書き込み側が終了してロックが解放されたら、書き込み側になる。 */
  private retryLock(): void {
    if (this.closed || this.writable || !this.tryBecomeWriter()) {
      return;
    }
    clearInterval(this.lockTimer);
    this.lockTimer = undefined;
    this.log("info", "record index: acquired the write lock");
    this.scheduleAutoUpdates();
    this.emitStatus();
  }

  /**
   * 書き込みロックを失った場合に呼ばれる。スリープなどでロックを更新できない間に、
   * 別のアプリが期限切れとみなしてロックを取った場合など。
   * 2 つのアプリが同時に書き込まないように、実行中の更新を中断して読み取り専用に切り替える。
   */
  private onLockCompromised(e: Error): void {
    this.releaseLock = undefined;
    // 実行中の更新は index を保持しているため、閉じるだけではなく書き込みも禁止する
    for (const root of this.roots) {
      root.index?.setReadOnly();
    }
    if (this.closed) {
      return;
    }
    this.log("warn", `record index: lost the write lock: ${e.message}`);
    this.queue = [];
    for (const root of this.roots) {
      root.rebuilding = false;
      if (root.state === RecordIndexRootState.WAITING) {
        root.state = RecordIndexRootState.IDLE;
      }
    }
    // roots.json を読めない場合も検索できるように、前回の登録情報で開き直してから読み直す
    this.closeIndexes();
    for (const root of this.roots) {
      this.tryOpenIndex(root);
    }
    this.reloadRoots();
    this.startLockTimer();
    this.emitStatus();
  }

  private closeIndexes(): void {
    for (const root of this.roots) {
      root.index?.close();
      root.index = undefined;
    }
  }

  /** 書き込み側として登録情報を読む。壊れている場合は、ファイルを残すために名前を変えてから空の一覧を返す。 */
  private readRootsForWriter(): RootsFile {
    try {
      return readRootsFile(this.rootsFile);
    } catch (e) {
      if (!(e instanceof InvalidRootsFileError)) {
        throw e;
      }
      const backup = `${this.rootsFile}.broken-${Date.now()}`;
      fs.renameSync(this.rootsFile, backup);
      this.log("error", `record index: ${e.message}: moved to ${backup}`);
      return { nextId: 0, roots: [] };
    }
  }

  /** 読み取り専用の場合に登録情報を読み直す。読めない場合は前回の内容のままにして、次の機会に読み直す。 */
  private reloadRoots(): void {
    let file: RootsFile;
    try {
      file = readRootsFile(this.rootsFile);
    } catch {
      return;
    }
    this.applyRoots(file);
  }

  private applyRoots(file: RootsFile): void {
    this.nextRootId = file.nextId;
    const existing = new Map(this.roots.map((r) => [r.config.id, r]));
    // 別のアプリが登録を解除したルートのインデクスを閉じる (読み取り専用で読み直した場合)
    const ids = new Set(file.roots.map((config) => config.id));
    for (const root of this.roots) {
      if (!ids.has(root.config.id)) {
        root.index?.close();
        root.index = undefined;
      }
    }
    this.roots = file.roots.map((config) => {
      const root: RootRuntime = existing.get(config.id) || {
        config,
        state: RecordIndexRootState.IDLE,
        rebuilding: false,
        cancel: false,
      };
      root.config = config;
      this.tryOpenIndex(root);
      return root;
    });
  }

  private openIndex(root: RootRuntime): void {
    if (root.index) {
      return;
    }
    const dir = path.join(this.options.baseDir, root.config.id);
    if (this.writable) {
      const { index, reset } = RootIndex.open(dir, this.options.versions);
      root.index = index;
      root.rebuilding = reset;
    } else {
      root.index = RootIndex.openReadOnly(dir, this.options.versions);
    }
  }

  /**
   * インデクスを開く。開けない場合 (ディスクの空きが無い場合や権限が無い場合など) は、ログに残して false を返す。
   * 1 つのルートを開けないだけで他のルートまで使えなくなったり、登録情報を失ったりしないように、
   * ルートの登録は残したまま、自動更新や再スキャンの機会に開き直す。
   */
  private tryOpenIndex(root: RootRuntime): boolean {
    try {
      this.openIndex(root);
      return true;
    } catch (e) {
      this.log("error", `record index: failed to open the index of ${root.config.path}: ${e}`);
      return false;
    }
  }

  private saveRoots(): void {
    const file: RootsFile = { nextId: this.nextRootId, roots: this.roots.map((r) => r.config) };
    const tmp = `${this.rootsFile}.tmp`;
    // 名前を変えた後に電源が切れても中身が失われないように、先にディスクへ書き出す
    fs.writeFileSync(tmp, JSON.stringify(file, undefined, 2), { flush: true });
    fs.renameSync(tmp, this.rootsFile);
  }

  /** 新しいルートの ID を割り当てる。登録情報を失って残っているインデクスのディレクトリとは重ならないようにする。 */
  private allocateRootId(): string {
    while (fs.existsSync(path.join(this.options.baseDir, `${this.nextRootId}`))) {
      this.nextRootId++;
    }
    return `${this.nextRootId++}`;
  }

  /** 状態を返す。読み取り専用の場合は、書き込み側のアプリによる変更を読み直してから返す。 */
  getStatus(): RecordIndexStatus {
    this.reloadIfReadOnly();
    return this.currentStatus();
  }

  /**
   * 読み取り専用の場合に、書き込み側のアプリが行ったルートの追加・削除と、インデクスの更新を反映する。
   * (読み取り専用のアプリには変更の通知が届かないため、状態の取得・自動更新の予約・検索のたびに読み直す)
   */
  private reloadIfReadOnly(): void {
    if (this.writable) {
      return;
    }
    this.reloadRoots();
    for (const root of this.roots) {
      root.index?.reloadIfUpdated();
    }
  }

  private currentStatus(): RecordIndexStatus {
    return {
      instanceId: this.instanceId,
      writable: this.writable,
      roots: this.roots.map((root) => ({
        id: root.config.id,
        path: root.config.path,
        options: root.config.options,
        // インデクスを開けなかったルートは、更新も検索もできない
        state: root.index ? root.state : RecordIndexRootState.UNAVAILABLE,
        progress: root.progress,
        gameCount: root.index?.gameCount ?? 0,
        errorCount: root.index?.manifest.errors.length ?? 0,
        lastScanTime: root.index?.manifest.lastScanTime,
        diskUsage: root.index?.diskUsage() ?? 0,
        rebuilding: root.rebuilding,
        paused:
          this.engineBusy &&
          root.state === RecordIndexRootState.WAITING &&
          this.queue.some((t) => t.rootId === root.config.id && t.auto),
      })),
    };
  }

  private emitStatus(): void {
    this.options.onStatus?.(this.currentStatus());
  }

  getErrors(rootId: string): RecordIndexFileError[] {
    const root = this.findRoot(rootId);
    return (root?.index?.manifest.errors || []).map((e) => ({
      relPath: e.relPath,
      message: e.message,
    }));
  }

  private findRoot(rootId: string): RootRuntime | undefined {
    return this.roots.find((r) => r.config.id === rootId);
  }

  /**
   * ルートを登録して初回の作成を始める。
   * @param replaceInner 既存のルートを含む場合に、内側のルートを削除して登録する
   */
  addRoot(
    rootPath: string,
    options: RecordIndexRootOptions,
    replaceInner = false,
  ): AddRecordIndexRootResult {
    if (!this.writable) {
      return { ok: false, error: AddRecordIndexRootErrorType.READ_ONLY };
    }
    let realPath: string;
    try {
      realPath = fs.realpathSync(rootPath);
      if (!fs.statSync(realPath).isDirectory()) {
        return { ok: false, error: AddRecordIndexRootErrorType.NOT_DIRECTORY };
      }
    } catch {
      return { ok: false, error: AddRecordIndexRootErrorType.NOT_DIRECTORY };
    }
    for (const root of this.roots) {
      if (normalizeForCompare(root.config.realPath) === normalizeForCompare(realPath)) {
        return {
          ok: false,
          error: AddRecordIndexRootErrorType.ALREADY_REGISTERED,
          conflictPaths: [root.config.path],
        };
      }
      if (isInside(realPath, root.config.realPath)) {
        return {
          ok: false,
          error: AddRecordIndexRootErrorType.INSIDE_EXISTING_ROOT,
          conflictPaths: [root.config.path],
        };
      }
    }
    const inner = this.roots.filter((r) => isInside(r.config.realPath, realPath));
    if (inner.length > 0) {
      if (!replaceInner) {
        return {
          ok: false,
          error: AddRecordIndexRootErrorType.CONTAINS_EXISTING_ROOT,
          conflictPaths: inner.map((r) => r.config.path),
        };
      }
    }
    const id = this.allocateRootId();
    const root: RootRuntime = {
      config: { id, path: rootPath, realPath, options },
      state: RecordIndexRootState.IDLE,
      rebuilding: false,
      cancel: false,
    };
    // 開けない場合は例外を投げて登録しない。内側のルートも残すため、一覧を変更する前に開く
    try {
      this.openIndex(root);
    } catch (e) {
      try {
        fs.rmSync(path.join(this.options.baseDir, id), { recursive: true, force: true });
      } catch (removeError) {
        // 登録できない理由を伝えるため、後始末の失敗はログに残すだけにする
        this.log(
          "warn",
          `record index: failed to remove the index directory ${id}: ${removeError}`,
        );
      }
      throw e;
    }
    for (const r of inner) {
      this.removeRoot(r.config.id);
    }
    this.roots.push(root);
    this.saveRoots();
    this.enqueue({ rootId: id, full: true, auto: false });
    return { ok: true, id };
  }

  /** ルートを削除する。更新中の場合は中断してから削除する。 */
  removeRoot(rootId: string): void {
    const root = this.findRoot(rootId);
    if (!root || !this.writable) {
      return;
    }
    this.queue = this.queue.filter((t) => t.rootId !== rootId);
    this.roots = this.roots.filter((r) => r !== root);
    this.saveRoots();
    const remove = () => {
      root.index?.close();
      root.index = undefined;
      fs.rmSync(path.join(this.options.baseDir, rootId), { recursive: true, force: true });
    };
    if (root.state === RecordIndexRootState.UPDATING) {
      // 更新中のルートは、中断が完了してから削除する
      root.cancel = true;
      void this.running?.finally(remove);
    } else {
      remove();
    }
    this.emitStatus();
  }

  setRootOptions(rootId: string, options: RecordIndexRootOptions): void {
    const root = this.findRoot(rootId);
    if (!root || !this.writable) {
      return;
    }
    root.config = { ...root.config, options };
    this.saveRoots();
    this.emitStatus();
  }

  /** 手動の再スキャン (完全スキャン)。インデクスを開けない場合は、理由を伝えるために例外を投げる。 */
  rescan(rootId: string): void {
    const root = this.findRoot(rootId);
    if (root && this.writable) {
      this.openIndex(root);
    }
    this.enqueue({ rootId, full: true, auto: false });
  }

  /**
   * 自動更新を予約する (起動後・前例タブの表示)。
   * 前回の完全スキャンから一定の間隔が経っていれば完全スキャンにする。
   * 完全スキャンが一度も完了していないルートは、自動更新が無効でも更新する。
   * 初回の作成や、形式の更新などによる作り直しの途中 (または始める前) でアプリが終了した場合に、
   * 手動の再スキャンまで空や途中のままにしないため。
   * @param minIntervalMs 前回のスキャンからこの時間が経っていないルートは更新しない
   */
  scheduleAutoUpdates(minIntervalMs = 0): void {
    if (!this.writable) {
      // 読み取り専用では更新しないが、書き込み側のアプリによる変更を状態に反映する
      this.reloadIfReadOnly();
      this.emitStatus();
      return;
    }
    this.reopenIndexes();
    const now = (this.options.now ?? Date.now)();
    const fullInterval = this.options.fullScanIntervalMs ?? DEFAULT_FULL_SCAN_INTERVAL_MS;
    for (const root of this.roots) {
      if (!root.index) {
        continue;
      }
      const manifest = root.index.manifest;
      if (!root.config.options.autoUpdate && manifest.lastFullScanTime !== undefined) {
        continue;
      }
      if (manifest.lastScanTime !== undefined && now - manifest.lastScanTime < minIntervalMs) {
        continue;
      }
      const full =
        manifest.lastFullScanTime === undefined || now - manifest.lastFullScanTime >= fullInterval;
      this.enqueue({ rootId: root.config.id, full, auto: true });
    }
  }

  /** 開けなかったインデクスを開き直す。 */
  private reopenIndexes(): void {
    let reopened = false;
    for (const root of this.roots) {
      if (!root.index && this.tryOpenIndex(root)) {
        reopened = true;
      }
    }
    if (reopened) {
      this.emitStatus();
    }
  }

  /** ShogiHome 自身が棋譜ファイルを書き込んだことの通知 */
  notifySaved(absPath: string): void {
    for (const root of this.roots) {
      if (!isInside(absPath, root.config.realPath) && !isInside(absPath, root.config.path)) {
        continue;
      }
      const base = isInside(absPath, root.config.realPath)
        ? root.config.realPath
        : root.config.path;
      const relPath = path.relative(base, absPath).split(path.sep).join("/");
      this.enqueue({
        rootId: root.config.id,
        full: false,
        auto: false,
        files: new Set([relPath]),
      });
    }
  }

  /**
   * ShogiHome 自身がディレクトリに多くの棋譜ファイルを書き込んだことの通知 (一括変換)。
   * そのディレクトリを含むルート (またはそのディレクトリの内側のルート) を完全スキャンする。
   */
  notifyDirectoryWritten(absDir: string): void {
    for (const root of this.roots) {
      const affected = [root.config.realPath, root.config.path].some(
        (rootPath) =>
          normalizeForCompare(rootPath) === normalizeForCompare(absDir) ||
          isInside(absDir, rootPath) ||
          isInside(rootPath, absDir),
      );
      if (affected) {
        this.enqueue({ rootId: root.config.id, full: true, auto: false });
      }
    }
  }

  /** エンジンを使っているかどうか。使っている間は自動更新を一時停止し、手動の更新は 1 並列にする。 */
  setEngineBusy(busy: boolean): void {
    this.engineBusy = busy;
    if (!busy) {
      this.run();
    }
    this.emitStatus();
  }

  /** 実行中のタスク (エンジンを使い始めたときに自動更新を中断するため) */
  private runningTask?: Task;

  private enqueue(task: Task): void {
    if (!this.writable || this.closed) {
      return;
    }
    const root = this.findRoot(task.rootId);
    // インデクスを開けていないルートは更新できない (開き直せた後のスキャンで反映する)
    if (!root || !root.index) {
      return;
    }
    // 同じルートの順番待ちのタスクとまとめる。
    // 保存時の通知はエンジンを使っている間も処理するため、スキャンとはまとめない
    // (まとめると、一時停止している自動更新のスキャンが対局中に始まってしまう)。
    const existing = this.queue.find((t) => t.rootId === task.rootId && !t.files === !task.files);
    if (existing) {
      existing.full = existing.full || task.full;
      existing.auto = existing.auto && task.auto;
      for (const file of task.files || []) {
        existing.files?.add(file);
      }
    } else if (task.files) {
      // 負荷が小さいため、順番待ちのスキャンより先に処理する
      this.queue.unshift(task);
    } else {
      this.queue.push(task);
    }
    if (root.state === RecordIndexRootState.IDLE) {
      root.state = RecordIndexRootState.WAITING;
    }
    this.emitStatus();
    this.run();
  }

  /** 順番待ちのタスクを 1 つずつ実行する。 */
  private run(): void {
    if (this.running || this.closed) {
      return;
    }
    const i = this.queue.findIndex((t) => !(t.auto && this.engineBusy));
    if (i < 0) {
      return;
    }
    const task = this.queue.splice(i, 1)[0];
    this.runningTask = task;
    this.running = this.runTask(task).finally(() => {
      this.running = undefined;
      this.runningTask = undefined;
      this.run();
    });
  }

  /** 実行中と順番待ちのタスクがすべて終わるまで待つ (テスト用)。 */
  async waitForIdle(): Promise<void> {
    while (this.running) {
      await this.running;
    }
  }

  private async runTask(task: Task): Promise<void> {
    const root = this.findRoot(task.rootId);
    if (!root || !root.index) {
      return;
    }
    root.state = RecordIndexRootState.UPDATING;
    root.cancel = false;
    root.progress = undefined;
    this.emitStatus();
    let lastEmit = 0;
    const now = this.options.now ?? Date.now;
    const index = root.index;
    try {
      const result = await updateRoot({
        rootPath: root.config.path,
        index,
        indexer: this.options.createIndexer(root.config.path),
        // エンジンを使っている間は 1 並列にする (実行中に使い始めた場合も反映する)
        concurrency: () => (this.engineBusy ? 1 : this.options.concurrency),
        extensions: SUPPORTED_EXTENSIONS,
        quick: !task.full,
        files: task.files,
        parserVersion: this.options.versions.parserVersion,
        zobristVersion: this.options.versions.zobristVersion,
        sortEntries: this.options.sortEntries,
        // 自動更新はエンジンを使い始めたら中断し、順番待ちに戻す (書き出し済みの分から再開できる)
        // 書き込みロックを失った場合も中断する (index が読み取り専用になる)
        isCanceled: () =>
          index.readOnly || root.cancel || this.closed || (task.auto && this.engineBusy),
        onProgress: (progress) => {
          root.progress = progress;
          if (now() - lastEmit >= 500) {
            lastEmit = now();
            this.emitStatus();
          }
        },
        now,
      });
      root.state = RecordIndexRootState.IDLE;
      root.rebuilding = root.rebuilding && !!task.files;
      this.log(
        "info",
        `record index: updated ${root.config.path}: added=${result.added} removed=${result.removed} errors=${result.errors}`,
      );
    } catch (e) {
      if (e instanceof RootUnavailableError) {
        root.state = RecordIndexRootState.UNAVAILABLE;
      } else if (e instanceof ScanCanceledError || index.readOnly) {
        root.state = RecordIndexRootState.IDLE;
        if (task.auto && this.engineBusy && !index.readOnly && !root.cancel && !this.closed) {
          this.queue.unshift(task);
          root.state = RecordIndexRootState.WAITING;
        }
      } else {
        root.state = RecordIndexRootState.IDLE;
        this.log("error", `record index: failed to update ${root.config.path}: ${e}`);
      }
    } finally {
      root.progress = undefined;
      // セグメントを統合する (エンジンを使っている間は行わない)
      try {
        for (let i = 0; i < MAX_COMPACTIONS_PER_TASK; i++) {
          if (this.engineBusy || this.closed || root.cancel) {
            break;
          }
          if (!index.compact(this.options.versions.zobristVersion, this.options.sortEntries)) {
            break;
          }
        }
      } catch (e) {
        this.log("warn", `record index: failed to compact segments: ${e}`);
      }
      try {
        index.collectGarbage();
      } catch (e) {
        this.log("warn", `record index: failed to collect garbage: ${e}`);
      }
      // 一時停止している自動更新などが残っている場合
      if (
        root.state === RecordIndexRootState.IDLE &&
        this.queue.some((t) => t.rootId === task.rootId)
      ) {
        root.state = RecordIndexRootState.WAITING;
      }
      this.emitStatus();
    }
  }

  /**
   * 局面を検索する。同じ owner (前例タブ) の前の検索は中断して破棄する。
   * @returns 中断された場合は undefined
   */
  async search(owner: string, sfen: string): Promise<PrecedentSearchSummary | undefined | Error> {
    this.cancelSearch(owner);
    const hash = this.options.hashSFEN(sfen);
    if (hash instanceof Error) {
      return hash;
    }
    const id = this.nextSearchId++;
    this.reloadIfReadOnly();
    const roots = this.roots
      .filter((r) => r.index)
      .map((r) => ({ config: r.config, snapshot: r.index!.acquireSnapshot() }));
    const entry: Session = {
      id,
      owner,
      sfen,
      roots,
      canceled: false,
      searching: true,
      released: false,
    };
    this.sessions.set(id, entry);
    this.ownerSessions.set(owner, id);
    try {
      const session = await searchAsync(
        roots.map((root, rootNo) => ({ rootNo, index: root.snapshot })),
        hash,
        () => entry.canceled || this.closed,
      );
      entry.session = session;
      const summary = session.summary;
      return {
        searchId: id,
        total: summary.total,
        blackWin: summary.blackWin,
        whiteWin: summary.whiteWin,
        draw: summary.draw,
        unknown: summary.unknown,
        nextMoves: mergeEndings(summary.nextMoves),
      };
    } catch (e) {
      this.deleteSession(id);
      if (e instanceof SearchCanceledError) {
        return undefined;
      }
      throw e;
    } finally {
      entry.searching = false;
      // 検索中に破棄された場合は、ここで世代を解放する
      if (entry.canceled) {
        this.releaseSession(entry);
      }
    }
  }

  getPage(searchId: number, offset: number, limit: number): PrecedentItem[] {
    const entry = this.sessions.get(searchId);
    if (!entry || !entry.session) {
      return [];
    }
    return entry.session.getPage(offset, limit).map((item, i) => ({
      index: offset + i,
      ply: item.ply,
      result: item.result as number as PrecedentGameResult,
      date: item.date === DATE_UNKNOWN ? undefined : item.date,
      rootPath: entry.roots[item.rootNo].config.path,
      relPath: item.relPath,
      black: item.black,
      white: item.white,
      tournament: item.tournament,
      startDatetime: item.startDatetime,
    }));
  }

  /** 検索結果の位置から、棋譜ファイルのパスと手数を返す (前例ビューアで開くため)。 */
  getLocation(searchId: number, index: number): PrecedentLocation | undefined {
    const entry = this.sessions.get(searchId);
    const item = entry?.session?.getPage(index, 1)[0];
    if (!entry || !item) {
      return undefined;
    }
    return {
      path: resolveRelPath(entry.roots[item.rootNo].config.path, item.relPath),
      ply: item.ply,
      sfen: entry.sfen,
    };
  }

  /** owner (前例タブ) の検索を中断して破棄する。 */
  cancelSearch(owner: string): void {
    const id = this.ownerSessions.get(owner);
    if (id !== undefined) {
      this.deleteSession(id);
    }
  }

  private deleteSession(id: number): void {
    const entry = this.sessions.get(id);
    if (!entry) {
      return;
    }
    entry.canceled = true;
    this.sessions.delete(id);
    if (this.ownerSessions.get(entry.owner) === id) {
      this.ownerSessions.delete(entry.owner);
    }
    // 検索の処理中は、読んでいる途中のセグメントを閉じないように、処理が止まってから解放する
    if (!entry.searching) {
      this.releaseSession(entry);
    }
  }

  private releaseSession(entry: Session): void {
    if (entry.released) {
      return;
    }
    entry.released = true;
    for (const root of entry.roots) {
      root.snapshot.release();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.lockTimer);
    for (const root of this.roots) {
      root.cancel = true;
    }
    await this.running?.catch(() => undefined);
    for (const root of this.roots) {
      root.index?.close();
      root.index = undefined;
    }
    for (const id of [...this.sessions.keys()]) {
      this.deleteSession(id);
    }
    this.unlock();
  }
}
