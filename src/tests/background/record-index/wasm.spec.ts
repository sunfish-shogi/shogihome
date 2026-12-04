// 棋譜インデクスの WebAssembly モジュールが、tsshogi と同じ本譜の局面を読み取ることを確かめる。
// tsshogi はテストでのみ使い、インデクスの作成には使わない (specs/record-index.md の「正しさの担保」)。

import fs from "node:fs";
import path from "node:path";
import {
  exportKIF,
  ImmutablePosition,
  importKIF,
  InitialPositionSFEN,
  Move,
  PieceType,
  Position,
  Record,
  Square,
  SpecialMoveType,
  specialMove,
  handPieceTypes,
} from "tsshogi";
import { decodeRecordFileContent, RecordFileFormat } from "@/common/file/record.js";
import { getRecordIndexWasmPath } from "@/background/proc/env.js";
import {
  DATE_UNKNOWN,
  IndexedGameResult,
  NEXT_MOVE_NONE,
  NEXT_MOVE_SPECIAL,
  RecordIndexFormat,
  RecordIndexWasm,
} from "@/background/record-index/wasm.js";

const wasm = new RecordIndexWasm(getRecordIndexWasmPath());

/** tsshogi で読み込んだ本譜の局面 (SFEN の手数を 1 にしたもの) */
function mainlineByTsshogi(text: string): string[] | Error {
  const record = importKIF(text);
  if (record instanceof Error) {
    return record;
  }
  record.goto(0);
  const sfens = [record.position.getSFEN(1)];
  while (record.goForward()) {
    if (!(record.current.move instanceof Move)) {
      break;
    }
    sfens.push(record.position.getSFEN(1));
  }
  return sfens;
}

function expectSameMainline(text: string, name: string) {
  const expected = mainlineByTsshogi(text);
  const actual = wasm.debugPositions(RecordIndexFormat.KIF, text);
  if (expected instanceof Error) {
    expect(actual, `${name}: tsshogi failed with ${expected.message}`).toBeInstanceOf(Error);
    return;
  }
  if (actual instanceof Error) {
    throw new Error(`${name}: ${actual.message}`);
  }
  expect(actual, name).toEqual(expected);
}

function listFiles(dir: string, extensions: string[]): string[] {
  return fs.readdirSync(dir, { recursive: true, encoding: "utf-8" }).filter((file) => {
    return extensions.includes(path.extname(file).toLowerCase());
  });
}

// 疑似乱数 (再現できるように固定の種を使う)
// (mulberry32。2 のべき乗を法とする線形合同法は下位ビットの周期が短く、小さな n で偏るため使わない)
function createRandom(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

/**
 * 合法手を乱数で 1 つ選ぶ。合法手が無ければ undefined を返す。
 * 全ての合法手を列挙すると遅い (全ての移動元・移動先の組を検証する) ため、
 * 候補を乱数で並べ替え、最初に見つかった合法手を返す。
 */
function pickRandomMove(
  random: (n: number) => number,
  position: ImmutablePosition,
): Move | undefined {
  const candidates: [Square | PieceType, Square][] = [];
  for (const from of position.board.listNonEmptySquares()) {
    if (position.board.at(from)?.color === position.color) {
      for (const to of Square.all) {
        candidates.push([from, to]);
      }
    }
  }
  const hand = position.hand(position.color);
  for (const pieceType of handPieceTypes) {
    if (hand.count(pieceType) !== 0) {
      for (const to of Square.all) {
        candidates.push([pieceType, to]);
      }
    }
  }
  for (let i = candidates.length - 1; i >= 0; i--) {
    const j = random(i + 1);
    const [from, to] = candidates[j];
    candidates[j] = candidates[i];
    const move = position.createMove(from, to);
    if (!move) {
      continue;
    }
    const options = [move];
    if (from instanceof Square) {
      options.push(move.withPromote());
    }
    const valid = options.filter((m) => position.isValidMove(m));
    if (valid.length > 0) {
      return valid[random(valid.length)];
    }
  }
  return undefined;
}

/** 分岐と終局の手を含む棋譜を乱数で作る。 */
function createRandomRecord(random: (n: number) => number, initialSFEN: string): Record {
  const position = Position.newBySFEN(initialSFEN) as Position;
  const record = new Record(position);
  const appendMoves = (n: number) => {
    for (let i = 0; i < n; i++) {
      const move = pickRandomMove(random, record.position);
      if (!move) {
        record.append(specialMove(SpecialMoveType.MATE));
        return;
      }
      record.append(move);
    }
  };
  appendMoves(10 + random(40));
  const endings = [
    SpecialMoveType.RESIGN,
    SpecialMoveType.INTERRUPT,
    SpecialMoveType.REPETITION_DRAW,
    SpecialMoveType.TIMEOUT,
    SpecialMoveType.FOUL_LOSE,
    SpecialMoveType.ENTERING_OF_KING,
  ];
  if (random(3) !== 0) {
    record.append(specialMove(endings[random(endings.length)]));
  }
  // 分岐を追加する (分岐の中の分岐も含む)
  for (let b = random(4); b > 0; b--) {
    const length = record.moves.length - 1;
    if (length <= 1) {
      break;
    }
    record.goto(1 + random(length - 1));
    record.goBack();
    appendMoves(1 + random(8));
  }
  return record;
}

describe("record-index/wasm", () => {
  it("versions", () => {
    expect(wasm.parserVersion).toBe(1);
    expect(wasm.zobristVersion).toBe(1);
  });

  it("same mainline as tsshogi: test data files", () => {
    const dir = "src/tests/testdata";
    const files = listFiles(dir, [".kif", ".kifu"]);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const format = path.extname(file).toLowerCase() as RecordFileFormat;
      const data = fs.readFileSync(path.join(dir, file));
      const text = decodeRecordFileContent(data, format, { autoDetect: true });
      expectSameMainline(text, file);
      expectSameMainline(text.replaceAll("\n", "\r\n"), `${file} (CRLF)`);
    }
  });

  it("same mainline as tsshogi: random records", () => {
    const random = createRandom(1);
    const initialPositions = [
      InitialPositionSFEN.STANDARD,
      InitialPositionSFEN.HANDICAP_ROOK,
      InitialPositionSFEN.HANDICAP_2PIECES,
      InitialPositionSFEN.TSUME_SHOGI_2KINGS,
      "ln1g1g1nl/1ks2r3/1ppppsbpp/p4pp2/9/P1P1P1P1P/1PBP1P1P1/1KS1G2R1/LN1G1GSNL b - 1",
    ];
    for (let i = 0; i < 60; i++) {
      const record = createRandomRecord(random, initialPositions[i % initialPositions.length]);
      const kif = exportKIF(record, {});
      expectSameMainline(kif, `random record #${i}`);
    }
  });

  it("same mainline as tsshogi: dialects", () => {
    const cases = [
      // 指し手番号の前後の空白、消費時間の省略
      "1 ７六歩(77)\n2 ３四歩(33)\n",
      // ▲△ 付きの指し手
      "   1 ▲７六歩(77)\n   2 △３四歩(33)\n",
      // 「同」の後の全角空白の有無
      "   1 ７六歩(77)\n   2 ３四歩(33)\n   3 ２二角成(88)\n   4 同銀(31)\n",
      // 成駒の表記
      "   1 ７六歩(77)\n   2 ３四歩(33)\n   3 ２二角成(88)\n   4 同　銀(31)\n   5 ５五角打\n   6 ５二金(41)\n   7 ２二角成(55)\n   8 同　金(32)\n",
      // 手合割の表記の揺れ (未知の値は無視される)
      "手合割：詰将棋\n   1 ７六歩(77)\n",
      "手合割: 角落ち \n   1 ５二玉(51)\n",
      // 持ち駒の区切りが無いもの
      "後手の持駒：飛角金四銀四桂四香四歩十八\n先手の持駒：なし\n" +
        "|v香 ・ ・ ・ ・ ・ ・ ・ ・|一\n" +
        "| ・ ・ ・ ・ ・ ・ ・ ・ ・|二\n" +
        "| ・ ・ ・ ・ ・ ・ ・ ・ ・|三\n" +
        "| ・ ・ ・ ・ ・ ・ ・ ・ ・|四\n" +
        "| ・ ・ ・ ・v玉 ・ ・ ・ ・|五\n" +
        "| ・ ・ ・ ・ ・ ・ ・ ・ ・|六\n" +
        "| ・ ・ ・ ・ ・ ・ ・ ・ ・|七\n" +
        "| ・ ・ ・ ・ ・ ・ ・ ・ ・|八\n" +
        "| ・ ・ ・ ・ 玉 ・ ・ ・ ・|九\n" +
        "後手番\n   1 ５四玉(55)\n",
      // 変化の行がヘッダー部にあるもの (無視される)
      "変化：3手\n   1 ７六歩(77)\n",
      // 同じ手数の指し手が繰り返されるもの (2 つ目以降は分岐になる)
      "   1 ７六歩(77)\n   1 ２六歩(27)\n   2 ３四歩(33)\n",
      // 指し手が無いもの
      "先手：A\n後手：B\n",
      "",
      // エラー
      "   1 ７六歩(78)\n",
      "   0 ７六歩(77)\n",
      "   1 同　歩(77)\n",
      "▲７六歩\n",
      "後手の持駒：王\n   1 ７六歩(77)\n",
      "| ・ ・|一\n",
      "先手の持駒：X\n",
    ];
    for (const [i, kif] of cases.entries()) {
      expectSameMainline(kif, `case #${i}: ${JSON.stringify(kif)}`);
    }
  });

  it("indexRecord", () => {
    const text = fs.readFileSync("src/tests/testdata/record-index/kif/branches.kifu", "utf-8");
    const game = wasm.indexRecord(RecordIndexFormat.KIF, text);
    if (game instanceof Error) {
      throw game;
    }
    expect(Array.from(game.plies)).toEqual([0, 1, 2, 3, 4, 5]);
    // 初期局面のハッシュは SFEN から計算したものと一致する
    const hash = wasm.hashSFEN(InitialPositionSFEN.STANDARD) as bigint;
    expect(game.hashes[0]).toBe(hash);
    // 次の指し手 (7g7f) と終局の手 (投了)
    expect(game.nextMoves[0]).toBe(47 | (56 << 7));
    expect(game.nextMoves[5]).toBe(NEXT_MOVE_SPECIAL | 2);
    expect(game.result).toBe(IndexedGameResult.BLACK_WIN);
    expect(game.date).toBe(19844);
    expect(game.black).toBe("先手さん");
    expect(game.white).toBe("後手さん");
    expect(game.tournament).toBe("テスト棋戦");
    expect(game.startDatetime).toBe("2024/05/01 10:00:00");
  });

  it("indexRecord: metadata and results", () => {
    const read = (name: string) => {
      const text = fs.readFileSync(`src/tests/testdata/record-index/kif/${name}`, "utf-8");
      const game = wasm.indexRecord(RecordIndexFormat.KIF, text);
      if (game instanceof Error) {
        throw game;
      }
      return game;
    };
    const handicap = read("handicap.kifu");
    expect(handicap.result).toBe(IndexedGameResult.UNKNOWN);
    expect(handicap.black).toBe("下手さん");
    expect(handicap.white).toBe("上手さん");
    expect(handicap.date).toBe(19715);
    expect(handicap.nextMoves[4]).toBe(NEXT_MOVE_SPECIAL | 1);

    const board = read("board.kifu");
    expect(board.result).toBe(IndexedGameResult.BLACK_WIN);
    expect(board.date).toBe(18994);
    expect(board.black).toBe("");

    const repetition = read("white-to-move.kifu");
    expect(repetition.result).toBe(IndexedGameResult.DRAW);
    expect(repetition.date).toBe(DATE_UNKNOWN);

    const unknown = read("unknown-special.kifu");
    expect(unknown.result).toBe(IndexedGameResult.UNKNOWN);
    expect(Array.from(unknown.plies)).toEqual([0, 1]);
    expect(unknown.nextMoves[1]).toBe(NEXT_MOVE_SPECIAL);

    const noMoves = wasm.indexRecord(RecordIndexFormat.KIF, "先手：A\n");
    if (noMoves instanceof Error) {
      throw noMoves;
    }
    expect(Array.from(noMoves.plies)).toEqual([0]);
    expect(noMoves.nextMoves[0]).toBe(NEXT_MOVE_NONE);
  });

  it("indexRecord: errors", () => {
    const text = fs.readFileSync("src/tests/testdata/record-index/kif/invalid-move.kifu", "utf-8");
    expect(wasm.indexRecord(RecordIndexFormat.KIF, text)).toBeInstanceOf(Error);
    expect(wasm.indexRecord(99 as RecordIndexFormat, "")).toBeInstanceOf(Error);
    expect(wasm.hashSFEN("invalid")).toBeInstanceOf(Error);
    // エラーの後も使える
    expect(wasm.hashSFEN(InitialPositionSFEN.STANDARD)).toBeTypeOf("bigint");
  });
});
