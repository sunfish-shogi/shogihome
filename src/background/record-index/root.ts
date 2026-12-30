// ルート (登録したディレクトリ) 1 つ分のインデクス。マニフェストとセグメントを開いて保持する。
// 書き込みはインデクスホストだけが行う (specs/record-index.md の「一貫性と同時実行」)。

import fs from "node:fs";
import path from "node:path";
import {
  isCompatibleManifest,
  listManifestGenerations,
  Manifest,
  ManifestError,
  ManifestVersions,
  manifestFileName,
  newManifest,
  readLatestManifest,
  segmentFileName,
  writeManifest,
} from "./manifest.js";
import { SegmentBuilder, SegmentGame, SegmentReader } from "./segment.js";
import { comparePaths } from "./paths.js";

/** 古い世代を削除するまでの猶予 (ms) */
export const DEFAULT_GENERATION_RETENTION_MS = 10 * 60 * 1000;

/** インデクスに入っているファイル、または読み込みに失敗したファイル */
export type IndexedFile = {
  relPath: string;
  size: bigint;
  mtimeNs: bigint;
  /** インデクスに入っている場合の gameId。読み込みに失敗したファイルでは undefined */
  gameId?: number;
  /** 読み込みに失敗したファイルの場合の情報 */
  error?: ManifestError;
};

export type CommitChange = {
  /** 追加するセグメントの内容 */
  segment?: { data: Uint8Array; games: number; entries: number };
  /** 無効にする gameId */
  deletedGameIds?: number[];
  nextGameId?: number;
  /** 置き換える読み込みエラーの一覧 (相対パスの順) */
  errors?: ManifestError[];
  /** 置き換えるディレクトリの mtime の表 (スキャンが完了したときだけ渡す) */
  directories?: Record<string, string>;
  /** スキャンの対象にした拡張子 (スキャンが完了したときだけ渡す) */
  scannedExtensions?: string[];
  lastScanTime?: number;
  lastFullScanTime?: number;
  /** マニフェストから外すセグメント (統合した元のセグメント) */
  removeSegments?: string[];
  /** 無効な gameId の一覧から取り除く gameId (外したセグメントにしか無かったもの) */
  pruneDeletedGameIds?: number[];
};

/** セグメントの数がこれを超えたら、小さいものから統合する */
export const MAX_SEGMENTS = 8;
/** 1 回の統合で扱うエントリーの数の上限 (メモリの使用量を抑えるため。16 byte × 400 万件 = 約 64MB) */
export const MAX_COMPACTION_ENTRIES = 4_000_000;
/** 無効な棋譜の割合がこれ以上のセグメントは、単独でも書き直す */
const REWRITE_DELETED_RATIO = 0.5;

export type CompactionCandidate = {
  index: number;
  /** 棋譜の数 */
  games: number;
  /** 有効な棋譜の数 */
  live: number;
  /** 有効な棋譜のエントリーの数 (見積もり) */
  liveEntries: number;
};

/**
 * 統合するセグメントを選ぶ (specs/record-index.md の「セグメントの統合」)。統合が不要なら空の配列を返す。
 * - 全ての棋譜が無効になったセグメント
 * - セグメントが MAX_SEGMENTS を超えた場合は、小さいものから (エントリーの合計が上限を超えない範囲で 2 つ以上)
 * - 無効な棋譜の割合が高いセグメント
 */
export function selectCompactionTargets(
  segments: CompactionCandidate[],
  maxEntries = MAX_COMPACTION_ENTRIES,
): number[] {
  const empty = segments.filter((s) => s.live === 0).map((s) => s.index);
  if (empty.length > 0) {
    return empty;
  }
  if (segments.length > MAX_SEGMENTS) {
    const targets: number[] = [];
    let total = 0;
    for (const s of [...segments].sort((a, b) => a.liveEntries - b.liveEntries)) {
      if (total + s.liveEntries > maxEntries) {
        break;
      }
      targets.push(s.index);
      total += s.liveEntries;
    }
    // 2 つ以上が上限に収まらない場合は統合しない (セグメントの数は減らないため)
    if (targets.length >= 2) {
      return targets;
    }
  }
  const sparse = segments.find(
    (s) =>
      s.games > 0 &&
      (s.games - s.live) / s.games >= REWRITE_DELETED_RATIO &&
      s.liveEntries <= maxEntries,
  );
  return sparse ? [sparse.index] : [];
}

export type GameLocation = {
  /** readers の添字 */
  segment: number;
  /** セグメントの棋譜の表の行 */
  row: number;
};

/** 検索で使う、ある世代のインデクスの内容 */
export interface IndexView {
  readonly readers: readonly SegmentReader[];
  isDeleted(gameId: number): boolean;
  dateOf(gameId: number): number;
  resultOf(gameId: number): number;
  locationOf(gameId: number): GameLocation | undefined;
}

/**
 * ある世代のマニフェストとセグメントの読み取り。
 * 参照カウントを持ち、参照が無くなったらセグメントのファイル記述子を閉じる。
 * 更新の途中のコミットや検索の途中で新しい世代に切り替わっても、
 * 使っている間は古い世代のファイルを読み続けられるようにするため。
 */
export class RootSnapshot implements IndexView {
  private refs = 1;
  private deleted: Set<number>;
  /** gameId → 日付 */
  private dates: Uint32Array;
  /** gameId → 結果 */
  private results: Uint8Array;
  /** gameId → (セグメント, 行) */
  private locations: (GameLocation | undefined)[];

  private constructor(
    readonly manifest: Manifest,
    readonly readers: readonly SegmentReader[],
  ) {
    this.deleted = new Set(manifest.deletedGameIds);
    const n = manifest.nextGameId;
    this.dates = new Uint32Array(n).fill(0xffffffff);
    this.results = new Uint8Array(n);
    this.locations = new Array(n);
    for (const [segment, reader] of readers.entries()) {
      for (const [row, game] of reader.games.entries()) {
        if (game.gameId >= n) {
          throw new Error(`invalid gameId: ${game.gameId}`);
        }
        this.dates[game.gameId] = game.date;
        this.results[game.gameId] = game.result;
        this.locations[game.gameId] = { segment, row };
      }
    }
  }

  static load(dir: string, manifest: Manifest, zobristVersion: number): RootSnapshot {
    const readers: SegmentReader[] = [];
    try {
      for (const segment of manifest.segments) {
        readers.push(SegmentReader.open(path.join(dir, segment.name), zobristVersion));
      }
      return new RootSnapshot(manifest, readers);
    } catch (e) {
      for (const reader of readers) {
        reader.close();
      }
      throw e;
    }
  }

  acquire(): RootSnapshot {
    this.refs++;
    return this;
  }

  release(): void {
    this.refs--;
    if (this.refs === 0) {
      for (const reader of this.readers) {
        reader.close();
      }
    }
  }

  get gameCount(): number {
    let n = 0;
    for (const s of this.manifest.segments) {
      n += s.games;
    }
    return n - this.deleted.size;
  }

  isDeleted(gameId: number): boolean {
    return this.deleted.has(gameId);
  }

  dateOf(gameId: number): number {
    return this.dates[gameId];
  }

  resultOf(gameId: number): number {
    return this.results[gameId];
  }

  locationOf(gameId: number): GameLocation | undefined {
    return this.locations[gameId];
  }

  /**
   * インデクスに入っているファイルと読み込みに失敗したファイルを、相対パスの順に返す。
   * 各セグメントのファイル一覧 (それぞれ相対パスの順) とエラーの一覧を k-way マージし、無効な gameId を除く。
   */
  *files(): Generator<IndexedFile> {
    type Cursor = { next: () => IndexedFile | undefined; current?: IndexedFile };
    const cursors: Cursor[] = [];
    for (const reader of this.readers) {
      const it = reader.relPaths();
      const next = (): IndexedFile | undefined => {
        for (;;) {
          const r = it.next();
          if (r.done) {
            return undefined;
          }
          const game = reader.games[r.value.index];
          if (this.deleted.has(game.gameId)) {
            continue;
          }
          return {
            relPath: r.value.relPath,
            size: game.size,
            mtimeNs: game.mtimeNs,
            gameId: game.gameId,
          };
        }
      };
      cursors.push({ next });
    }
    let errorIndex = 0;
    const errors = this.manifest.errors;
    cursors.push({
      next: () => {
        const error = errors[errorIndex++];
        return (
          error && {
            relPath: error.relPath,
            size: BigInt(error.size),
            mtimeNs: BigInt(error.mtimeNs),
            error,
          }
        );
      },
    });
    for (const cursor of cursors) {
      cursor.current = cursor.next();
    }
    for (;;) {
      let min: Cursor | undefined;
      for (const cursor of cursors) {
        if (
          cursor.current &&
          (!min || comparePaths(cursor.current.relPath, min.current!.relPath) < 0)
        ) {
          min = cursor;
        }
      }
      if (!min) {
        return;
      }
      const file = min.current!;
      min.current = min.next();
      yield file;
    }
  }
}

export class RootIndex implements IndexView {
  private _manifest: Manifest;
  private snapshot?: RootSnapshot;

  private constructor(
    readonly dir: string,
    private versions: ManifestVersions,
    manifest: Manifest,
    private _readOnly = false,
  ) {
    this._manifest = manifest;
  }

  get readOnly(): boolean {
    return this._readOnly;
  }

  /** 以後の書き込みを禁止する (更新の途中で書き込みロックを失った場合)。 */
  setReadOnly(): void {
    this._readOnly = true;
  }

  /**
   * インデクスのディレクトリを開く。マニフェストが無い場合、形式やバージョンが合わない場合、
   * セグメントが読めない場合は、中身を破棄して空のインデクスとして開く。
   * @returns インデクスと、破棄したかどうか
   */
  static open(dir: string, versions: ManifestVersions): { index: RootIndex; reset: boolean } {
    fs.mkdirSync(dir, { recursive: true });
    const manifest = readLatestManifest(dir);
    if (manifest && isCompatibleManifest(manifest, versions)) {
      const index = new RootIndex(dir, versions, manifest);
      try {
        index.load();
        return { index, reset: false };
      } catch {
        index.close();
      }
    }
    const reset = manifest !== undefined;
    // 破棄する前の世代より新しい世代にする。読み取り専用で開いている別のアプリは、
    // 自身の世代より新しい世代だけを読み直すため (削除できずに残ったマニフェストとも重ならない)
    const generation = (listManifestGenerations(dir)[0] ?? -1) + 1;
    removeIndexFiles(dir);
    const empty = newManifest(versions);
    empty.generation = generation;
    writeManifest(dir, empty);
    const index = new RootIndex(dir, versions, empty);
    index.load();
    return { index, reset };
  }

  /**
   * 読み取り専用で開く (書き込みロックを取れていない場合)。ディレクトリには書き込まない。
   * マニフェストが無い場合や読めない場合は、空のインデクスとして開く。
   */
  static openReadOnly(dir: string, versions: ManifestVersions): RootIndex {
    const manifest = readLatestManifest(dir);
    if (manifest && isCompatibleManifest(manifest, versions)) {
      const index = new RootIndex(dir, versions, manifest, true);
      try {
        index.load();
        return index;
      } catch {
        index.close();
      }
    }
    const index = new RootIndex(dir, versions, newManifest(versions), true);
    index.load();
    return index;
  }

  /**
   * 読み取り専用で開いている場合に、別のプロセスが新しい世代を書いていれば読み直す。
   * @returns 読み直した場合 true
   */
  reloadIfUpdated(): boolean {
    const latest = listManifestGenerations(this.dir)[0];
    if (latest === undefined || latest <= this._manifest.generation) {
      return false;
    }
    const manifest = readLatestManifest(this.dir);
    if (!manifest || !isCompatibleManifest(manifest, this.versions)) {
      return false;
    }
    const previous = this._manifest;
    this._manifest = manifest;
    try {
      this.load();
      return true;
    } catch {
      this._manifest = previous;
      this.load();
      return false;
    }
  }

  /** インデクスのディスク使用量 (byte) */
  diskUsage(): number {
    let total = 0;
    try {
      for (const name of fs.readdirSync(this.dir)) {
        try {
          total += fs.statSync(path.join(this.dir, name)).size;
        } catch {
          // 削除されたファイル
        }
      }
    } catch {
      // ディレクトリが無い
    }
    return total;
  }

  get manifest(): Readonly<Manifest> {
    return this._manifest;
  }

  get readers(): readonly SegmentReader[] {
    return this.current.readers;
  }

  private get current(): RootSnapshot {
    if (!this.snapshot) {
      throw new Error("the index is closed");
    }
    return this.snapshot;
  }

  /** 現在の世代の内容を参照する。使い終わったら release する。 */
  acquireSnapshot(): RootSnapshot {
    return this.current.acquire();
  }

  /** インデクスに入っている (無効になっていない) 棋譜の数 */
  get gameCount(): number {
    return this.snapshot?.gameCount ?? 0;
  }

  isDeleted(gameId: number): boolean {
    return this.current.isDeleted(gameId);
  }

  dateOf(gameId: number): number {
    return this.current.dateOf(gameId);
  }

  resultOf(gameId: number): number {
    return this.current.resultOf(gameId);
  }

  locationOf(gameId: number): GameLocation | undefined {
    return this.current.locationOf(gameId);
  }

  private load(): void {
    const snapshot = RootSnapshot.load(this.dir, this._manifest, this.versions.zobristVersion);
    this.snapshot?.release();
    this.snapshot = snapshot;
  }

  close(): void {
    this.snapshot?.release();
    this.snapshot = undefined;
  }

  /**
   * 現在の世代のファイル一覧を相対パスの順に返す (RootSnapshot.files)。
   * 列挙の途中で新しい世代をコミットしても、列挙を始めた世代を読み続ける。
   */
  *files(): Generator<IndexedFile> {
    const snapshot = this.acquireSnapshot();
    try {
      yield* snapshot.files();
    } finally {
      snapshot.release();
    }
  }

  /** 新しい世代を書く。セグメントの追加・gameId の無効化・エラーやディレクトリの表の置き換えを行う。 */
  commit(change: CommitChange): void {
    if (this.readOnly) {
      throw new Error("the index is opened as read-only");
    }
    const manifest: Manifest = {
      ...this._manifest,
      generation: this._manifest.generation + 1,
      segments: [...this._manifest.segments],
      parserVersion: this.versions.parserVersion,
    };
    if (change.removeSegments && change.removeSegments.length > 0) {
      const removed = new Set(change.removeSegments);
      manifest.segments = manifest.segments.filter((s) => !removed.has(s.name));
    }
    if (change.pruneDeletedGameIds && change.pruneDeletedGameIds.length > 0) {
      const pruned = new Set(change.pruneDeletedGameIds);
      manifest.deletedGameIds = manifest.deletedGameIds.filter((id) => !pruned.has(id));
    }
    if (change.segment) {
      const name = segmentFileName(manifest.nextSegmentNumber);
      manifest.nextSegmentNumber++;
      const file = path.join(this.dir, name);
      const fd = fs.openSync(file, "w");
      try {
        fs.writeSync(fd, change.segment.data);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      manifest.segments.push({
        name,
        games: change.segment.games,
        entries: change.segment.entries,
      });
    }
    if (change.deletedGameIds && change.deletedGameIds.length > 0) {
      const deleted = new Set(manifest.deletedGameIds);
      for (const id of change.deletedGameIds) {
        deleted.add(id);
      }
      manifest.deletedGameIds = [...deleted].sort((a, b) => a - b);
    }
    if (change.nextGameId !== undefined) {
      manifest.nextGameId = Math.max(manifest.nextGameId, change.nextGameId);
    }
    if (change.errors) {
      manifest.errors = change.errors;
    }
    if (change.directories) {
      manifest.directories = change.directories;
    }
    if (change.scannedExtensions) {
      manifest.scannedExtensions = change.scannedExtensions;
    }
    if (change.lastScanTime !== undefined) {
      manifest.lastScanTime = change.lastScanTime;
    }
    if (change.lastFullScanTime !== undefined) {
      manifest.lastFullScanTime = change.lastFullScanTime;
    }
    writeManifest(this.dir, manifest);
    this._manifest = manifest;
    this.load();
  }

  /** 統合するセグメントを選ぶ。 */
  private compactionTargets(): number[] {
    const snapshot = this.current;
    const segments = this._manifest.segments.map((segment, index) => {
      const reader = snapshot.readers[index];
      let deleted = 0;
      for (const game of reader.games) {
        if (snapshot.isDeleted(game.gameId)) {
          deleted++;
        }
      }
      const live = reader.games.length - deleted;
      const liveEntries =
        reader.games.length > 0 ? Math.ceil((segment.entries * live) / reader.games.length) : 0;
      return { index, games: reader.games.length, live, liveEntries };
    });
    return selectCompactionTargets(segments);
  }

  /**
   * 必要であればセグメントを 1 回統合する。統合した場合は true を返す。
   * 統合したセグメントからは無効な棋譜を取り除き、それらの gameId を無効な gameId の一覧からも取り除く。
   */
  compact(zobristVersion: number, sortEntries: (data: Uint8Array) => void): boolean {
    if (this.readOnly) {
      return false;
    }
    const targets = this.compactionTargets();
    if (targets.length === 0) {
      return false;
    }
    const snapshot = this.acquireSnapshot();
    try {
      const builder = new SegmentBuilder();
      const pruned: number[] = [];
      for (const index of targets) {
        const reader = snapshot.readers[index];
        const games: SegmentGame[] = [];
        for (const game of reader.allGames()) {
          if (snapshot.isDeleted(game.gameId)) {
            pruned.push(game.gameId);
          } else {
            games.push(game);
          }
        }
        builder.addRaw(
          games,
          reader.readEntries((gameId) => snapshot.isDeleted(gameId)),
        );
      }
      this.commit({
        segment:
          builder.gameCount > 0
            ? {
                data: builder.build(zobristVersion, sortEntries),
                games: builder.gameCount,
                entries: builder.size,
              }
            : undefined,
        removeSegments: targets.map((index) => this._manifest.segments[index].name),
        pruneDeletedGameIds: pruned,
      });
      return true;
    } finally {
      snapshot.release();
    }
  }

  /**
   * 古い世代を削除する。直前の世代は残し、それより古い世代は retentionMs が経ってから削除する。
   * 削除に失敗したファイル (Windows で別のプロセスが開いている場合など) は残し、次の機会に削除する。
   */
  collectGarbage(retentionMs = DEFAULT_GENERATION_RETENTION_MS, now = Date.now()): void {
    if (this.readOnly) {
      return;
    }
    const generations = listManifestGenerations(this.dir);
    const keep = new Set([this._manifest.generation, this._manifest.generation - 1]);
    const referenced = new Set<string>();
    for (const generation of generations) {
      const file = path.join(this.dir, manifestFileName(generation));
      let manifest: Manifest | undefined;
      try {
        manifest = JSON.parse(fs.readFileSync(file, "utf-8")) as Manifest;
      } catch {
        manifest = undefined;
      }
      const old = !keep.has(generation) && generation < this._manifest.generation;
      if (old && isOlderThan(file, retentionMs, now)) {
        tryRemove(file);
        continue;
      }
      for (const segment of manifest?.segments || []) {
        referenced.add(segment.name);
      }
    }
    for (const name of fs.readdirSync(this.dir)) {
      const file = path.join(this.dir, name);
      const unreferencedSegment = /^seg-[0-9]+\.idx$/.test(name) && !referenced.has(name);
      if ((unreferencedSegment || name.endsWith(".tmp")) && isOlderThan(file, retentionMs, now)) {
        tryRemove(file);
      }
    }
  }
}

function isOlderThan(file: string, ms: number, now: number): boolean {
  try {
    return now - fs.statSync(file).mtimeMs >= ms;
  } catch {
    return false;
  }
}

function tryRemove(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // 削除できない場合は次の機会に削除する
  }
}

/** インデクスのディレクトリにあるマニフェスト・セグメント・一時ファイルを削除する。 */
function removeIndexFiles(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    if (/^(manifest\.[0-9]+\.json|seg-[0-9]+\.idx)(\.tmp)?$/.test(name)) {
      tryRemove(path.join(dir, name));
    }
  }
}
