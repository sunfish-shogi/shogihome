import fs from "node:fs";
import path from "node:path";
import { getRecordIndexWasmPath, getTempPathForTesting } from "@/background/proc/env.js";
import { RecordIndexWasm } from "@/background/record-index/wasm.js";
import {
  bucketBitsFor,
  SegmentBuilder,
  SegmentEntry,
  SegmentFormatError,
  SegmentGame,
  SegmentReader,
} from "@/background/record-index/segment.js";

const tmpdir = path.join(getTempPathForTesting(), "record-index/segment");
const wasm = new RecordIndexWasm(getRecordIndexWasmPath());
const zobristVersion = wasm.zobristVersion;

function createRandom(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s % n;
  };
}

function randomHash(random: (n: number) => number): bigint {
  let h = 0n;
  for (let i = 0; i < 4; i++) {
    h = (h << 16n) | BigInt(random(0x10000));
  }
  return h;
}

function newGame(gameId: number, relPath: string): SegmentGame {
  return {
    gameId,
    relPath,
    size: BigInt(1000 + gameId),
    mtimeNs: 1700000000000000000n + BigInt(gameId),
    result: gameId % 4,
    date: gameId % 5 === 0 ? 0xffffffff : 19000 + gameId,
    black: `先手${gameId}`,
    white: gameId % 3 === 0 ? "" : `後手${gameId}`,
    tournament: "棋戦",
    startDatetime: "2024/05/01",
  };
}

function writeSegment(name: string, builder: SegmentBuilder): string {
  fs.mkdirSync(tmpdir, { recursive: true });
  const file = path.join(tmpdir, name);
  fs.writeFileSync(
    file,
    builder.build(zobristVersion, (data) => wasm.sortEntries(data)),
  );
  return file;
}

describe("record-index/segment", () => {
  it("bucketBitsFor", () => {
    expect(bucketBitsFor(0)).toBe(0);
    expect(bucketBitsFor(256)).toBe(0);
    expect(bucketBitsFor(257)).toBe(1);
    expect(bucketBitsFor(1_200_000)).toBe(13);
    expect(bucketBitsFor(1e12)).toBe(24);
  });

  it("round trip and lookup", () => {
    const random = createRandom(1);
    // 共通の局面 (全局に出現する) と、いくつかの棋譜に出現する局面と、固有の局面
    const common = randomHash(random);
    const shared = Array.from({ length: 20 }, () => randomHash(random));
    const builder = new SegmentBuilder(16);
    const expected = new Map<bigint, SegmentEntry[]>();
    const games: SegmentGame[] = [];
    for (let gameId = 0; gameId < 500; gameId++) {
      const game = newGame(gameId, `dir${gameId % 7}/game${(gameId * 37) % 500}.kif`);
      games.push(game);
      const hashes = [common, shared[gameId % shared.length]];
      for (let i = random(100); i > 0; i--) {
        hashes.push(randomHash(random));
      }
      const plies = Uint16Array.from(hashes.map((_, i) => i));
      const nextMoves = Uint16Array.from(hashes.map(() => random(0x10000)));
      builder.addGame(game, { hashes: BigUint64Array.from(hashes), plies, nextMoves });
      for (const [i, hash] of hashes.entries()) {
        const list = expected.get(hash) || [];
        list.push({ hash, gameId, ply: plies[i], nextMove: nextMoves[i] });
        expected.set(hash, list);
      }
    }
    expect(builder.gameCount).toBe(500);
    const file = writeSegment("round-trip.idx", builder);

    const reader = SegmentReader.open(file, zobristVersion);
    try {
      expect(reader.entryCount).toBe(builder.size);
      expect(reader.bucketBits).toBe(bucketBitsFor(builder.size));
      // 全ての局面を検索できる (小さなチャンクで分割しても同じ)
      for (const [hash, list] of expected) {
        const sorted = [...list].sort((a, b) => a.gameId - b.gameId || a.ply - b.ply);
        expect(Array.from(reader.lookup(hash)).flat()).toEqual(sorted);
        expect(Array.from(reader.lookup(hash, 7)).flat()).toEqual(sorted);
      }
      expect(Array.from(reader.lookup(common)).flat()).toHaveLength(500);
      // 存在しない局面
      expect(Array.from(reader.lookup(0n))).toEqual([]);
      expect(Array.from(reader.lookup(0xffffffffffffffffn))).toEqual([]);

      // 棋譜の表は相対パスの順に並ぶ
      const relPaths = Array.from(reader.relPaths()).map((e) => e.relPath);
      expect(relPaths).toEqual(games.map((g) => g.relPath).sort());
      for (const [index, record] of reader.games.entries()) {
        const game = games[record.gameId];
        expect(record.result).toBe(game.result);
        expect(record.date).toBe(game.date);
        expect(record.size).toBe(game.size);
        expect(record.mtimeNs).toBe(game.mtimeNs);
        expect(reader.readStrings(index)).toEqual({
          relPath: game.relPath,
          black: game.black,
          white: game.white,
          tournament: game.tournament,
          startDatetime: game.startDatetime,
        });
      }
    } finally {
      reader.close();
    }
  });

  it("empty segment", () => {
    const file = writeSegment("empty.idx", new SegmentBuilder());
    const reader = SegmentReader.open(file, zobristVersion);
    try {
      expect(reader.entryCount).toBe(0);
      expect(reader.games).toEqual([]);
      expect(Array.from(reader.lookup(123n))).toEqual([]);
      expect(Array.from(reader.relPaths())).toEqual([]);
    } finally {
      reader.close();
    }
  });

  it("invalid files", () => {
    const builder = new SegmentBuilder();
    builder.addGame(newGame(1, "a.kif"), {
      hashes: BigUint64Array.of(1n),
      plies: Uint16Array.of(0),
      nextMoves: Uint16Array.of(0xffff),
    });
    const file = writeSegment("valid.idx", builder);
    expect(() => SegmentReader.open(file, zobristVersion + 1)).toThrow(SegmentFormatError);

    const data = fs.readFileSync(file);
    const brokenMagic = Buffer.from(data);
    brokenMagic[0] = 0;
    fs.writeFileSync(path.join(tmpdir, "broken-magic.idx"), brokenMagic);
    expect(() => SegmentReader.open(path.join(tmpdir, "broken-magic.idx"), zobristVersion)).toThrow(
      SegmentFormatError,
    );

    fs.writeFileSync(path.join(tmpdir, "truncated.idx"), data.subarray(0, data.length - 10));
    expect(() => {
      const reader = SegmentReader.open(path.join(tmpdir, "truncated.idx"), zobristVersion);
      try {
        reader.readStrings(0);
      } finally {
        reader.close();
      }
    }).toThrow(SegmentFormatError);
  });
});
