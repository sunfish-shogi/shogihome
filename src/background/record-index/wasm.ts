// 棋譜インデクスの WebAssembly モジュール (wasm/record-index) のラッパー。
// インデクスホストのワーカーから使うため、ロガーなど background の他の機能には依存しない。
// 仕様は specs/record-index.md を参照。

import fs from "node:fs";

type RecordIndexWasmExports = {
  memory: WebAssembly.Memory;
  ri_alloc(len: number): number;
  ri_free(ptr: number, len: number): void;
  ri_result_ptr(): number;
  ri_result_len(): number;
  ri_error_ptr(): number;
  ri_error_len(): number;
  ri_parser_version(): number;
  ri_zobrist_version(): number;
  ri_index_record(format: number, ptr: number, len: number): number;
  ri_debug_positions(format: number, ptr: number, len: number): number;
  ri_hash_sfen(ptr: number, len: number): number;
  ri_sort_entries(ptr: number, count: number): void;
};

/** 棋譜の形式 (Rust 側の FORMAT_* と同じ値) */
export enum RecordIndexFormat {
  KIF = 1,
  KI2 = 2,
  CSA = 3,
}

/** 結果 (Rust 側の GameResult と同じ値) */
export enum IndexedGameResult {
  UNKNOWN = 0,
  BLACK_WIN = 1,
  WHITE_WIN = 2,
  DRAW = 3,
}

/** nextMove の特殊な値 */
export const NEXT_MOVE_NONE = 0xffff;
export const NEXT_MOVE_SPECIAL = 0x8000;

/** 日付が不明であることを表す値 */
export const DATE_UNKNOWN = 0xffffffff;

export type IndexedGame = {
  /** 局面のハッシュ */
  hashes: BigUint64Array;
  /** 手数 */
  plies: Uint16Array;
  /** 次の指し手 (specs/record-index.md の「nextMove」) */
  nextMoves: Uint16Array;
  result: IndexedGameResult;
  /** 1970-01-01 からの日数。DATE_UNKNOWN は不明 */
  date: number;
  black: string;
  white: string;
  tournament: string;
  startDatetime: string;
};

/**
 * WebAssembly モジュールが異常終了した (メモリ不足や不具合によるトラップ) ことを表す。
 * 異常終了したインスタンスは以後使えないため、作り直す必要がある。
 */
export class RecordIndexWasmCrashError extends Error {
  constructor(cause: unknown) {
    super(`WebAssembly record index module crashed: ${cause}`, { cause });
    this.name = "RecordIndexWasmCrashError";
  }
}

const compiledModules = new Map<string, WebAssembly.Module>();

function getModule(wasmPath: string): WebAssembly.Module {
  let module = compiledModules.get(wasmPath);
  if (!module) {
    module = new WebAssembly.Module(fs.readFileSync(wasmPath));
    compiledModules.set(wasmPath, module);
  }
  return module;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * WebAssembly モジュールのインスタンス。インスタンスごとに独立したメモリを持つ。
 * トラップが発生したインスタンスは以後使えない (RecordIndexWasmCrashError を投げる)。
 */
export class RecordIndexWasm {
  private exports: RecordIndexWasmExports;
  private crashed?: RecordIndexWasmCrashError;

  constructor(wasmPath: string) {
    const instance = new WebAssembly.Instance(getModule(wasmPath), {});
    this.exports = instance.exports as unknown as RecordIndexWasmExports;
  }

  get parserVersion(): number {
    return this.call(() => this.exports.ri_parser_version());
  }

  get zobristVersion(): number {
    return this.call(() => this.exports.ri_zobrist_version());
  }

  /**
   * 棋譜を読み込み、インデクスに入れる情報を返す。読み込めない棋譜の場合は Error を返す。
   * @param text 文字コードを変換済みの棋譜
   */
  indexRecord(format: RecordIndexFormat, text: string): IndexedGame | Error {
    const result = this.callWithInput(text, (ptr, len) =>
      this.exports.ri_index_record(format, ptr, len),
    );
    return result instanceof Error ? result : decodeIndexedGame(result);
  }

  /** 本譜の局面の SFEN (手数は常に 1) を返す。テストで使う。 */
  debugPositions(format: RecordIndexFormat, text: string): string[] | Error {
    const result = this.callWithInput(text, (ptr, len) =>
      this.exports.ri_debug_positions(format, ptr, len),
    );
    return result instanceof Error ? result : textDecoder.decode(result).split("\n");
  }

  /** SFEN の局面のハッシュを返す。 */
  hashSFEN(sfen: string): bigint | Error {
    const result = this.callWithInput(sfen, (ptr, len) => this.exports.ri_hash_sfen(ptr, len));
    if (result instanceof Error) {
      return result;
    }
    return new DataView(result.buffer, result.byteOffset, result.byteLength).getBigUint64(0, true);
  }

  /**
   * セグメントのエントリー (16 バイトずつ) を (ハッシュ, gameId, 手数) の順にその場で並べ替える。
   * 形式は segment.ts を参照。
   */
  sortEntries(data: Uint8Array): void {
    if (data.length % 16 !== 0) {
      throw new Error(`invalid entry data length: ${data.length}`);
    }
    this.call(() => {
      const ptr = this.pointer(this.exports.ri_alloc(data.length));
      try {
        new Uint8Array(this.exports.memory.buffer, ptr, data.length).set(data);
        this.exports.ri_sort_entries(ptr, data.length / 16);
        data.set(this.bytes(ptr, data.length));
      } finally {
        this.exports.ri_free(ptr, data.length);
      }
    });
  }

  private call<T>(fn: () => T): T {
    if (this.crashed) {
      throw this.crashed;
    }
    try {
      return fn();
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) {
        this.crashed = new RecordIndexWasmCrashError(e);
        throw this.crashed;
      }
      throw e;
    }
  }

  /**
   * アドレスを返す関数の戻り値を符号なしの値に変換する。
   * wasm32 のアドレスは符号なし 32 bit だが、JavaScript には符号付きの i32 として渡される。
   */
  private pointer(value: number): number {
    return value >>> 0;
  }

  /** 文字列を WebAssembly のメモリに渡して関数を呼び、結果のコピーまたは Error を返す。 */
  private callWithInput(
    input: string,
    fn: (ptr: number, len: number) => number,
  ): Uint8Array | Error {
    return this.call(() => {
      const data = textEncoder.encode(input);
      const ptr = this.pointer(this.exports.ri_alloc(data.length));
      try {
        new Uint8Array(this.exports.memory.buffer, ptr, data.length).set(data);
        const status = fn(ptr, data.length);
        if (status !== 0) {
          const message = textDecoder.decode(
            this.bytes(this.pointer(this.exports.ri_error_ptr()), this.exports.ri_error_len()),
          );
          return new Error(message);
        }
        // メモリが拡張されると ArrayBuffer が差し替わるため、結果はコピーして返す
        return this.bytes(
          this.pointer(this.exports.ri_result_ptr()),
          this.exports.ri_result_len(),
        ).slice();
      } finally {
        this.exports.ri_free(ptr, data.length);
      }
    });
  }

  private bytes(ptr: number, len: number): Uint8Array {
    return new Uint8Array(this.exports.memory.buffer, ptr, len);
  }
}

const RESULT_VERSION = 1;

/** ri_index_record の結果を読む (形式は wasm/record-index/src/lib.rs の encode_indexed_game)。 */
function decodeIndexedGame(data: Uint8Array): IndexedGame {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 0;
  const u8 = () => view.getUint8(offset++);
  const u16 = () => {
    const v = view.getUint16(offset, true);
    offset += 2;
    return v;
  };
  const u32 = () => {
    const v = view.getUint32(offset, true);
    offset += 4;
    return v;
  };
  const str = () => {
    const len = u32();
    const s = textDecoder.decode(data.subarray(offset, offset + len));
    offset += len;
    return s;
  };
  const version = u32();
  if (version !== RESULT_VERSION) {
    throw new Error(`unexpected result version: ${version}`);
  }
  const n = u32();
  const hashes = new BigUint64Array(n);
  const plies = new Uint16Array(n);
  const nextMoves = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    hashes[i] = view.getBigUint64(offset, true);
    offset += 8;
    plies[i] = u16();
    nextMoves[i] = u16();
  }
  const result = u8() as IndexedGameResult;
  const date = u32();
  return {
    hashes,
    plies,
    nextMoves,
    result,
    date,
    black: str(),
    white: str(),
    tournament: str(),
    startDatetime: str(),
  };
}
