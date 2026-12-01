// 棋譜インデクスのセグメントファイル (seg-<n>.idx) の書き出しと読み込み。
// インデクスホストのワーカーから使うため、ロガーなど background の他の機能には依存しない。
// 形式は specs/record-index.md の「セグメント」を参照。
//
// すべてリトルエンディアン。
//
//   ヘッダー (HEADER_SIZE バイト)
//     u8[8]  マジックナンバー "SHRISEG\0"
//     u32    形式のバージョン (SEGMENT_FORMAT_VERSION)
//     u32    局面のハッシュの定義のバージョン (ZOBRIST_VERSION)
//     u32    バケット表のビット数 b
//     u32    エントリーの数 n
//     u32    棋譜の数 m
//     u32    予約 (0)
//     u64    文字列領域のバイト数
//   バケット表: (2^b + 1) × u32
//     ハッシュの上位 b ビットごとの、エントリーの開始位置 (最後は n)
//   エントリー: n × 16 バイト。(ハッシュ, gameId, 手数) の順に並べる
//     u64 局面のハッシュ, u32 gameId, u16 手数, u16 nextMove
//   棋譜の表: m × GAME_RECORD_SIZE バイト。相対パスの順 (paths.ts の comparePaths) に並べる
//     u32 gameId, u8 結果, u8[3] 予約, u32 日付, u32 文字列の位置, u64 ファイルサイズ, u64 mtime (ns)
//   文字列領域: 棋譜ごとに相対パス・先手名・後手名・棋戦・開始日時を { u16 バイト数, UTF-8 } で並べる

import fs from "node:fs";
import { comparePaths } from "./paths.js";

export const SEGMENT_MAGIC = "SHRISEG\0";
export const SEGMENT_FORMAT_VERSION = 1;
export const ENTRY_SIZE = 16;
export const GAME_RECORD_SIZE = 32;
const HEADER_SIZE = 40;

/** 1 バケットあたりのエントリー数の目安 */
const ENTRIES_PER_BUCKET = 256;
const MAX_BUCKET_BITS = 24;

export type SegmentGame = {
  gameId: number;
  /** ルートからの相対パス */
  relPath: string;
  size: bigint;
  mtimeNs: bigint;
  result: number;
  /** 1970-01-01 からの日数。0xffffffff は不明 */
  date: number;
  black: string;
  white: string;
  tournament: string;
  startDatetime: string;
};

export type SegmentEntry = {
  hash: bigint;
  gameId: number;
  ply: number;
  nextMove: number;
};

export function bucketBitsFor(entryCount: number): number {
  let bits = 0;
  while (bits < MAX_BUCKET_BITS && entryCount / 2 ** bits > ENTRIES_PER_BUCKET) {
    bits++;
  }
  return bits;
}

function bucketOf(hash: bigint, bits: number): number {
  return bits === 0 ? 0 : Number(hash >> BigInt(64 - bits));
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * セグメントを組み立てる。棋譜を追加してから build で書き出す。
 * エントリーの並べ替えは sortEntries (WebAssembly) に任せる。
 */
export class SegmentBuilder {
  private games: SegmentGame[] = [];
  private entries: Uint8Array;
  private entryCount = 0;

  constructor(initialCapacity = 1024) {
    this.entries = new Uint8Array(initialCapacity * ENTRY_SIZE);
  }

  get gameCount(): number {
    return this.games.length;
  }

  get size(): number {
    return this.entryCount;
  }

  addGame(
    game: SegmentGame,
    entries: { hashes: BigUint64Array; plies: Uint16Array; nextMoves: Uint16Array },
  ): void {
    const n = entries.hashes.length;
    this.reserve(this.entryCount + n);
    const view = new DataView(this.entries.buffer);
    for (let i = 0; i < n; i++) {
      const offset = (this.entryCount + i) * ENTRY_SIZE;
      view.setBigUint64(offset, entries.hashes[i], true);
      view.setUint32(offset + 8, game.gameId, true);
      view.setUint16(offset + 12, entries.plies[i], true);
      view.setUint16(offset + 14, entries.nextMoves[i], true);
    }
    this.entryCount += n;
    this.games.push(game);
  }

  /**
   * 既存のセグメントのエントリーと棋譜をそのまま加える (セグメントの統合に使う)。
   * @param entries ENTRY_SIZE バイトずつのエントリー (gameId を含む)
   */
  addRaw(games: SegmentGame[], entries: Uint8Array): void {
    const n = entries.length / ENTRY_SIZE;
    this.reserve(this.entryCount + n);
    this.entries.set(entries, this.entryCount * ENTRY_SIZE);
    this.entryCount += n;
    this.games.push(...games);
  }

  private reserve(count: number): void {
    if (count * ENTRY_SIZE <= this.entries.length) {
      return;
    }
    let capacity = this.entries.length / ENTRY_SIZE;
    while (capacity < count) {
      capacity *= 2;
    }
    const entries = new Uint8Array(capacity * ENTRY_SIZE);
    entries.set(this.entries.subarray(0, this.entryCount * ENTRY_SIZE));
    this.entries = entries;
  }

  /** セグメントファイルの内容を作る。 */
  build(zobristVersion: number, sortEntries: (data: Uint8Array) => void): Uint8Array {
    const entries = this.entries.subarray(0, this.entryCount * ENTRY_SIZE);
    sortEntries(entries);
    const games = [...this.games].sort((a, b) => comparePaths(a.relPath, b.relPath));

    // 文字列領域
    const stringChunks: Uint8Array[] = [];
    const stringOffsets: number[] = [];
    let stringSize = 0;
    for (const game of games) {
      stringOffsets.push(stringSize);
      for (const s of [game.relPath, game.black, game.white, game.tournament, game.startDatetime]) {
        const bytes = textEncoder.encode(s);
        if (bytes.length > 0xffff) {
          throw new Error(`string is too long: ${s.slice(0, 32)}...`);
        }
        const chunk = new Uint8Array(2 + bytes.length);
        new DataView(chunk.buffer).setUint16(0, bytes.length, true);
        chunk.set(bytes, 2);
        stringChunks.push(chunk);
        stringSize += chunk.length;
      }
    }

    const bits = bucketBitsFor(this.entryCount);
    const bucketCount = 2 ** bits;
    const bucketTableSize = (bucketCount + 1) * 4;
    const totalSize =
      HEADER_SIZE + bucketTableSize + entries.length + games.length * GAME_RECORD_SIZE + stringSize;
    const out = new Uint8Array(totalSize);
    const view = new DataView(out.buffer);

    // ヘッダー
    out.set(textEncoder.encode(SEGMENT_MAGIC), 0);
    view.setUint32(8, SEGMENT_FORMAT_VERSION, true);
    view.setUint32(12, zobristVersion, true);
    view.setUint32(16, bits, true);
    view.setUint32(20, this.entryCount, true);
    view.setUint32(24, games.length, true);
    view.setUint32(28, 0, true);
    view.setBigUint64(32, BigInt(stringSize), true);
    let offset = HEADER_SIZE;

    // バケット表
    const entryView = new DataView(entries.buffer, entries.byteOffset, entries.byteLength);
    let bucket = 0;
    for (let i = 0; i < this.entryCount; i++) {
      const b = bucketOf(entryView.getBigUint64(i * ENTRY_SIZE, true), bits);
      while (bucket <= b) {
        view.setUint32(offset + bucket * 4, i, true);
        bucket++;
      }
    }
    while (bucket <= bucketCount) {
      view.setUint32(offset + bucket * 4, this.entryCount, true);
      bucket++;
    }
    offset += bucketTableSize;

    // エントリー
    out.set(entries, offset);
    offset += entries.length;

    // 棋譜の表
    for (const [i, game] of games.entries()) {
      view.setUint32(offset, game.gameId, true);
      view.setUint8(offset + 4, game.result);
      view.setUint32(offset + 8, game.date, true);
      view.setUint32(offset + 12, stringOffsets[i], true);
      view.setBigUint64(offset + 16, game.size, true);
      view.setBigUint64(offset + 24, game.mtimeNs, true);
      offset += GAME_RECORD_SIZE;
    }

    // 文字列領域
    for (const chunk of stringChunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

/** セグメントの棋譜の表の 1 行 (文字列は必要になったときに読む) */
export type SegmentGameRecord = {
  gameId: number;
  result: number;
  date: number;
  size: bigint;
  mtimeNs: bigint;
  stringOffset: number;
};

export class SegmentFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SegmentFormatError";
  }
}

/**
 * セグメントファイルを読む。開いている間はファイル記述子を保持する
 * (古い世代のファイルが削除されても読めるようにするため。specs/record-index.md の「検索中のインデクスの更新」)。
 * バケット表と棋譜の表はメモリに読み込み、エントリーと文字列は必要な範囲だけをファイルから読む。
 */
export class SegmentReader {
  private constructor(
    private fd: number,
    readonly entryCount: number,
    readonly bucketBits: number,
    private buckets: Uint32Array,
    private entriesOffset: number,
    readonly games: SegmentGameRecord[],
    private stringsOffset: number,
  ) {}

  static open(path: string, zobristVersion: number): SegmentReader {
    const fd = fs.openSync(path, "r");
    try {
      const header = readExactly(fd, 0, HEADER_SIZE);
      const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
      if (textDecoder.decode(header.subarray(0, 8)) !== SEGMENT_MAGIC) {
        throw new SegmentFormatError(`not a segment file: ${path}`);
      }
      const version = view.getUint32(8, true);
      if (version !== SEGMENT_FORMAT_VERSION) {
        throw new SegmentFormatError(`unsupported segment format version: ${version}`);
      }
      const hashVersion = view.getUint32(12, true);
      if (hashVersion !== zobristVersion) {
        throw new SegmentFormatError(`unsupported hash version: ${hashVersion}`);
      }
      const bits = view.getUint32(16, true);
      const entryCount = view.getUint32(20, true);
      const gameCount = view.getUint32(24, true);
      if (bits > MAX_BUCKET_BITS) {
        throw new SegmentFormatError(`invalid bucket bits: ${bits}`);
      }
      const bucketTableSize = (2 ** bits + 1) * 4;
      const bucketData = readExactly(fd, HEADER_SIZE, bucketTableSize);
      const buckets = new Uint32Array(2 ** bits + 1);
      const bucketView = new DataView(bucketData.buffer, bucketData.byteOffset, bucketTableSize);
      for (let i = 0; i < buckets.length; i++) {
        buckets[i] = bucketView.getUint32(i * 4, true);
      }
      const entriesOffset = HEADER_SIZE + bucketTableSize;
      const gamesOffset = entriesOffset + entryCount * ENTRY_SIZE;
      const gameData = readExactly(fd, gamesOffset, gameCount * GAME_RECORD_SIZE);
      const gameView = new DataView(gameData.buffer, gameData.byteOffset, gameData.byteLength);
      const games: SegmentGameRecord[] = [];
      for (let i = 0; i < gameCount; i++) {
        const o = i * GAME_RECORD_SIZE;
        games.push({
          gameId: gameView.getUint32(o, true),
          result: gameView.getUint8(o + 4),
          date: gameView.getUint32(o + 8, true),
          stringOffset: gameView.getUint32(o + 12, true),
          size: gameView.getBigUint64(o + 16, true),
          mtimeNs: gameView.getBigUint64(o + 24, true),
        });
      }
      const stringsOffset = gamesOffset + gameCount * GAME_RECORD_SIZE;
      return new SegmentReader(fd, entryCount, bits, buckets, entriesOffset, games, stringsOffset);
    } catch (e) {
      fs.closeSync(fd);
      throw e;
    }
  }

  close(): void {
    if (this.fd >= 0) {
      fs.closeSync(this.fd);
      this.fd = -1;
    }
  }

  /**
   * 指定した局面のエントリーを、最大 chunkSize 件ずつ返す。
   * 同じハッシュのエントリーは連続しているため、バケットの範囲を二分探索して先頭を見つける。
   */
  *lookup(hash: bigint, chunkSize = 4096): Generator<SegmentEntry[]> {
    const bucket = bucketOf(hash, this.bucketBits);
    let low = this.buckets[bucket];
    let high = this.buckets[bucket + 1];
    // hash 以上の最初のエントリー
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.readHash(mid) < hash) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    let index = low;
    const end = this.buckets[bucket + 1];
    while (index < end) {
      const count = Math.min(chunkSize, end - index);
      const data = readExactly(
        this.fd,
        this.entriesOffset + index * ENTRY_SIZE,
        count * ENTRY_SIZE,
      );
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const chunk: SegmentEntry[] = [];
      let done = false;
      for (let i = 0; i < count; i++) {
        const o = i * ENTRY_SIZE;
        const h = view.getBigUint64(o, true);
        if (h !== hash) {
          done = true;
          break;
        }
        chunk.push({
          hash: h,
          gameId: view.getUint32(o + 8, true),
          ply: view.getUint16(o + 12, true),
          nextMove: view.getUint16(o + 14, true),
        });
      }
      if (chunk.length > 0) {
        yield chunk;
      }
      if (done) {
        return;
      }
      index += count;
    }
  }

  private readHash(index: number): bigint {
    const data = readExactly(this.fd, this.entriesOffset + index * ENTRY_SIZE, 8);
    return new DataView(data.buffer, data.byteOffset, 8).getBigUint64(0, true);
  }

  /** 棋譜の表の index 行目の文字列 (相対パス・先手名・後手名・棋戦・開始日時) を読む。 */
  readStrings(index: number): SegmentGameStrings {
    const reader = new BufferedReader(
      this.fd,
      this.stringsOffset + this.games[index].stringOffset,
      1024,
    );
    return readGameStrings(reader);
  }

  /**
   * 指定した gameId の棋譜を除いて、全てのエントリーを読む (セグメントの統合に使う)。
   * 一定件数ずつ読むため、ファイル全体をメモリに読み込まない。
   */
  readEntries(isDeleted: (gameId: number) => boolean): Uint8Array {
    const chunkEntries = 65536;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (let index = 0; index < this.entryCount; index += chunkEntries) {
      const count = Math.min(chunkEntries, this.entryCount - index);
      const data = readExactly(
        this.fd,
        this.entriesOffset + index * ENTRY_SIZE,
        count * ENTRY_SIZE,
      );
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const kept = new Uint8Array(data.length);
      let n = 0;
      for (let i = 0; i < count; i++) {
        if (!isDeleted(view.getUint32(i * ENTRY_SIZE + 8, true))) {
          kept.set(data.subarray(i * ENTRY_SIZE, (i + 1) * ENTRY_SIZE), n * ENTRY_SIZE);
          n++;
        }
      }
      chunks.push(kept.subarray(0, n * ENTRY_SIZE));
      total += n * ENTRY_SIZE;
    }
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }

  /** 全ての棋譜を、文字列も含めて順に返す (セグメントの統合に使う)。 */
  *allGames(): Generator<SegmentGame> {
    const reader = new BufferedReader(this.fd, this.stringsOffset, 64 * 1024);
    for (const game of this.games) {
      const strings = readGameStrings(reader);
      yield {
        gameId: game.gameId,
        result: game.result,
        date: game.date,
        size: game.size,
        mtimeNs: game.mtimeNs,
        ...strings,
      };
    }
  }

  /**
   * 棋譜の表の行番号と相対パスを順に返す (突き合わせに使う)。
   * 棋譜の表と文字列領域はどちらも相対パスの順に並んでいるため、文字列領域を先頭から順に読む。
   */
  *relPaths(): Generator<{ index: number; relPath: string }> {
    const reader = new BufferedReader(this.fd, this.stringsOffset, 64 * 1024);
    for (let i = 0; i < this.games.length; i++) {
      yield { index: i, relPath: readGameStrings(reader).relPath };
    }
  }
}

export type SegmentGameStrings = {
  relPath: string;
  black: string;
  white: string;
  tournament: string;
  startDatetime: string;
};

function readGameStrings(reader: BufferedReader): SegmentGameStrings {
  const values: string[] = [];
  for (let i = 0; i < 5; i++) {
    const len = reader.readUint16();
    values.push(textDecoder.decode(reader.read(len)));
  }
  const [relPath, black, white, tournament, startDatetime] = values;
  return { relPath, black, white, tournament, startDatetime };
}

/** ファイルの指定した位置から順に読む。 */
class BufferedReader {
  private buffer: Uint8Array = new Uint8Array(0);
  private offset = 0;

  constructor(
    private fd: number,
    private position: number,
    private chunkSize: number,
  ) {}

  read(length: number): Uint8Array {
    if (this.offset + length > this.buffer.length) {
      const rest = this.buffer.subarray(this.offset);
      const size = Math.max(this.chunkSize, length);
      const next = new Uint8Array(rest.length + size);
      next.set(rest);
      const n = readAvailable(this.fd, next.subarray(rest.length), this.position);
      this.position += n;
      this.buffer = next.subarray(0, rest.length + n);
      this.offset = 0;
      if (length > this.buffer.length) {
        throw new SegmentFormatError("unexpected end of segment file");
      }
    }
    const result = this.buffer.subarray(this.offset, this.offset + length);
    this.offset += length;
    return result;
  }

  readUint16(): number {
    const data = this.read(2);
    return data[0] | (data[1] << 8);
  }
}

function readAvailable(fd: number, buffer: Uint8Array, position: number): number {
  let read = 0;
  while (read < buffer.length) {
    const n = fs.readSync(fd, buffer, read, buffer.length - read, position + read);
    if (n === 0) {
      break;
    }
    read += n;
  }
  return read;
}

function readExactly(fd: number, position: number, length: number): Uint8Array {
  const buffer = new Uint8Array(length);
  let read = 0;
  while (read < length) {
    const n = fs.readSync(fd, buffer, read, length - read, position + read);
    if (n === 0) {
      throw new SegmentFormatError("unexpected end of segment file");
    }
    read += n;
  }
  return buffer;
}
