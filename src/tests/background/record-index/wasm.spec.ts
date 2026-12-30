// 棋譜インデクスの WebAssembly モジュールが、tsshogi と同じ本譜の局面を読み取ることを確かめる。
// tsshogi はテストでのみ使い、インデクスの作成には使わない (specs/record-index.md の「正しさの担保」)。

import fs from "node:fs";
import path from "node:path";
import {
  exportCSA,
  exportKI2,
  exportKIF,
  ImmutablePosition,
  importCSA,
  importKI2,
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

const importers = {
  [RecordIndexFormat.KIF]: importKIF,
  [RecordIndexFormat.KI2]: importKI2,
  [RecordIndexFormat.CSA]: importCSA,
};

/** 終局の手の種類と nextMove の値の対応 (Rust 側の SpecialType と同じ) */
const specialMoveCodes: { [type: string]: number } = {
  [SpecialMoveType.INTERRUPT]: 1,
  [SpecialMoveType.RESIGN]: 2,
  [SpecialMoveType.MAX_MOVES]: 3,
  [SpecialMoveType.IMPASS]: 4,
  [SpecialMoveType.DRAW]: 5,
  [SpecialMoveType.REPETITION_DRAW]: 6,
  [SpecialMoveType.MATE]: 7,
  [SpecialMoveType.NO_MATE]: 8,
  [SpecialMoveType.TIMEOUT]: 9,
  [SpecialMoveType.FOUL_WIN]: 10,
  [SpecialMoveType.FOUL_LOSE]: 11,
  [SpecialMoveType.ENTERING_OF_KING]: 12,
  [SpecialMoveType.WIN_BY_DEFAULT]: 13,
  [SpecialMoveType.LOSE_BY_DEFAULT]: 14,
  [SpecialMoveType.TRY]: 15,
};

/** tsshogi で読み込んだ本譜の局面 (SFEN の手数を 1 にしたもの) */
function mainlineByTsshogi(record: Record): string[] {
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

/** tsshogi で読み込んだ本譜の最後の手の nextMove。局面の重複で省かれる場合は確かめない。 */
function endingByTsshogi(record: Record): number {
  record.goto(0);
  while (record.goForward()) {
    const move = record.current.move;
    if (!(move instanceof Move)) {
      return NEXT_MOVE_SPECIAL | (specialMoveCodes[move.type] ?? 0);
    }
  }
  return NEXT_MOVE_NONE;
}

/** tsshogi と同じ結果になることを確かめ、tsshogi で読み込んだ結果を返す。 */
function expectSameMainline(
  text: string,
  name: string,
  format = RecordIndexFormat.KIF,
): Record | Error {
  const record = importers[format](text);
  const actual = wasm.debugPositions(format, text);
  if (record instanceof Error) {
    expect(actual, `${name}: tsshogi failed with ${record.message}`).toBeInstanceOf(Error);
    return record;
  }
  const expected = mainlineByTsshogi(record);
  if (actual instanceof Error) {
    throw new Error(`${name}: ${actual.message}`);
  }
  expect(actual, name).toEqual(expected);
  const game = wasm.indexRecord(format, text);
  if (game instanceof Error) {
    throw new Error(`${name}: ${game.message}`);
  }
  if (game.plies.at(-1) === expected.length - 1) {
    expect(game.nextMoves.at(-1), name).toBe(endingByTsshogi(record));
  }
  return record;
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
    const targets = [
      { format: RecordIndexFormat.KIF, extensions: [".kif", ".kifu"] },
      { format: RecordIndexFormat.KI2, extensions: [".ki2", ".ki2u"] },
      { format: RecordIndexFormat.CSA, extensions: [".csa"] },
    ];
    for (const { format, extensions } of targets) {
      const files = listFiles(dir, extensions);
      expect(files.length).toBeGreaterThan(8);
      for (const file of files) {
        const fileFormat = path.extname(file).toLowerCase() as RecordFileFormat;
        const data = fs.readFileSync(path.join(dir, file));
        const text = decodeRecordFileContent(data, fileFormat, { autoDetect: true });
        expectSameMainline(text, file, format);
        expectSameMainline(text.replaceAll("\n", "\r\n"), `${file} (CRLF)`, format);
      }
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
      const ki2 = exportKI2(record, {});
      expect(
        expectSameMainline(ki2, `random record #${i} (KI2)`, RecordIndexFormat.KI2),
      ).toBeInstanceOf(Record);
      for (const v3 of [undefined, { milliseconds: true }]) {
        const csa = exportCSA(record, { v3 });
        expect(
          expectSameMainline(csa, `random record #${i} (CSA)`, RecordIndexFormat.CSA),
        ).toBeInstanceOf(Record);
      }
    }
  });

  // カバレッジの計測中は遅くなるため、駒の種類ごとにテストを分ける
  it.each(["金", "銀", "と", "成銀", "桂", "香", "飛", "角", "馬", "龍", "王", "歩"])(
    "same mainline as tsshogi: relative notations of KI2 (%s)",
    (piece) => {
      // 同じ種類の駒を並べた局面で、全ての相対表記の解釈 (エラーになる場合を含む) を比べる
      const random = createRandom(piece.charCodeAt(0));
      const boardName = { 成銀: "全", 王: "玉" }[piece] ?? piece;
      const droppable = "歩香桂銀金角飛".includes(piece);
      let resolved = 0;
      for (let i = 0; i < 10; i++) {
        const white = i % 2 === 1;
        const count = piece === "馬" || piece === "龍" ? 2 : 2 + random(4);
        const cells = Array.from({ length: 81 }, () => " ・");
        // 移動先は中央の 5五 とし、周囲の 5×5 マスに置く
        for (let n = 0; n < count; n++) {
          const index = (2 + random(5)) * 9 + 2 + random(5);
          if (index !== 40) {
            cells[index] = (white ? "v" : " ") + boardName;
          }
        }
        const hand = droppable && random(2) ? piece : "なし";
        let header = `${white ? "後手" : "先手"}の持駒：${hand}\n`;
        for (let y = 0; y < 9; y++) {
          header += `|${cells.slice(y * 9, y * 9 + 9).join("")}|${"一二三四五六七八九"[y]}\n`;
        }
        header += white ? "後手番\n" : "先手番\n";
        for (const horizontal of ["", "左", "直", "右"]) {
          for (const vertical of ["", "引", "寄", "上", "行"]) {
            for (const suffix of ["", "成", "不成", "打"]) {
              const text = `${header}▲５五${piece}${horizontal}${vertical}${suffix}\n`;
              const record = expectSameMainline(text, text, RecordIndexFormat.KI2);
              resolved += record instanceof Error ? 0 : 1;
            }
          }
        }
      }
      // 「打」の 200 通りのほかにも、移動元が決まるものがある
      expect(resolved).toBeGreaterThan(200);
    },
  );

  it("same mainline as tsshogi: dialects of KI2", () => {
    const cases = [
      // 記号の種類、空白の有無、1 行に 1 手
      "▲７六歩△３四歩▲２六歩\n",
      "　▲７六歩\n ▽３四歩\n☗２六歩　☖８四歩\n▼２五歩\n",
      // 数字の種類
      "▲76歩 △３4歩 ▲二六歩\n",
      // 「同」の後の空白と、行をまたぐ「同」
      "▲７六歩 △３四歩 ▲２二角成\n△同　銀\n",
      "▲７六歩 △３四歩 ▲２二角成 △同銀 ▲５五角打 △５二金右 ▲２二角成\n",
      // 移動元を書く古い表記
      "▲５八金(49) △５二金(61)\n",
      "▲５八金(55)\n",
      // 駒台に無い駒を打つ指し手と、持ち駒になれない駒
      "▲５五歩打\n",
      "▲５五と\n",
      "▲５五銀\n",
      // 末尾の余分な文字
      "▲７六歩!? △３四歩（疑問手）\n",
      // 指し手と同列に書かれた終局の手
      "▲７六歩 △３四歩 ▲投了\nまで2手で後手の勝ち\n",
      "▲７六歩 △千日手 ▲２六歩\n▲２六歩\n",
      // 終局
      ...[
        "まで1手で先手の勝ち",
        "まで、1手で先手の勝ち",
        "まで1手で時間切れにより先手の勝ち",
        "まで1手で後手の反則勝ち",
        "まで1手で後手の反則負け",
        "まで1手で後手の入玉勝ち",
        "まで1手で千日手",
        "まで1手で持将棋",
        "まで1手で中断",
        "まで1手で詰み",
        "まで 不戦敗",
        "まで1手で最大手数",
        "まで",
      ].map((ending) => `▲７六歩\n${ending}\n`),
      "まで0手で中断\n",
      // 終局の後の指し手は分岐になる
      "▲７六歩\nまで1手で中断\n△３四歩\n",
      // 変化
      "▲７六歩 △３四歩\n\n変化：1手\n▲２六歩\n変化：2手\n△８四歩\n",
      "▲７六歩 △３四歩\n　変化: 　 2手\n△８四歩\n",
      // 終局の手の次の手数からの変化
      "▲７六歩\nまで1手で中断\n変化：3手\n△３四歩\n",
      "変化：3手\n▲７六歩\n",
      // 手合割と盤面
      "手合割：香落ち\n△３四歩 ▲７六歩\n",
      "手合割：その他\n後手の持駒：歩二\n先手の持駒：金\n▲５五金\n△５四歩\n",
      // エラー
      "▲５八金\n",
      "▲同歩\n",
      "▲７五歩\n",
      "▲７六\n",
      "▲\n",
      "   1 ７六歩(77)\n",
      "▲７六歩\n変化：3手\n",
      "▲７六歩\n変化：0手\n",
      "▲７六歩\n変化：99999999999999999999手\n",
      "▲７六歩\n変化：手\n",
      "▲７六歩\n手合割：平手\n",
      "",
    ];
    for (const [i, ki2] of cases.entries()) {
      expectSameMainline(ki2, `case #${i}: ${JSON.stringify(ki2)}`, RecordIndexFormat.KI2);
    }
  });

  it("same mainline as tsshogi: dialects of CSA", () => {
    const moves = "+\n+7776FU\n-3334FU\n";
    const cases = [
      `V2.2\nPI\n${moves}`,
      `PI82HI22KA\n-\n-5142OU\n`,
      // カンマ区切り
      "PI,+,+7776FU,T12,-3334FU,T3,%TORYO",
      "'comment,+\nN+A,-\n$EVENT:X,-\nPI\n+\n+7776FU\n'comment,-3334FU\n",
      // 段ごとの盤面 (空白がまとめられたものを含む)
      "P1-KY-KE-GI-KI-OU-KI-GI-KE-KY\nP2 * -HI *  *  *  *  * -KA * \nP3 *  * -FU\n" + moves,
      "P1-KY-KE-GI-KI-OU-KI-GI-KE-KY\nP2 * -HI * * * * * -KA *\nP7+FU+FU+FU+FU+FU+FU+FU+FU+FU\n+\n+7776FU\n",
      // 空きマスと駒の間の空白が無いもの (tsshogi ではエラーになる)
      "P2 *-HI * * * * * -KA *\nP7+FU+FU+FU+FU+FU+FU+FU+FU+FU\n+\n+7776FU\n",
      "P2 * -HI *  *  *  *  *-KA * \n+\n",
      "P2-HI *+FU *  *  *  *  *  * \n+\n",
      "P2 *  *  *  *  *  *  *  *+OU\n+\n",
      "P5 *  *  *  * +XX *  *  *  * \n+\n",
      // 駒別の配置と持ち駒
      "P-51OU\nP+59OU00HI00KA00KI\nP-00AL\n+\n+0052KI\n",
      "P-51OU11NY\nP+59OU28RY\nP+00AL\n-\n-5161OU\n",
      "PI\nP+00FU00FU00OU\nP-05FU50KI\n+\n+0055FU\n",
      "P+55FU5\n+\n+5554FU\n",
      "P+55XX\n+\n",
      // PI の後の上書きと、PI の不正な引数 (行全体が無視される)
      "P+55FU\nPI\nP-55FU\n+\n+7776FU\n",
      "PI82H\n+\n",
      // 不成と成り、成駒の移動
      "PI\n+\n+7776FU\n-3334FU\n+8822KA\n-3122GI\n",
      "PI\n+\n+7776FU\n-3334FU\n+8822UM\n-8242HI\n+2231UM\n",
      // 手番の行が複数あるもの
      `PI\n${moves}+\n+2726FU\n`,
      // 終局の手
      ...[
        "CHUDAN",
        "TORYO",
        "MAX_MOVES",
        "JISHOGI",
        "HIKIWAKE",
        "SENNICHITE",
        "TSUMI",
        "FUZUMI",
        "TIME_UP",
        "ILLEGAL_MOVE",
        "+ILLEGAL_ACTION",
        "-ILLEGAL_ACTION",
        "KACHI",
        "MATTA",
        "ERROR",
        "UNKNOWN",
        "TORYO ",
      ].flatMap((name) => [`PI\n+\n%${name}\n`, `PI\n+\n+7776FU\n%${name}\nT1\n`]),
      "PI\n+\n+7776FU\n%CHUDAN\n-3334FU\n",
      // 末尾の棋譜情報
      `PI\n${moves}%TORYO\n$END_TIME:2024/05/01 11:00:00\nP+55FU\n`,
      // 複数の棋譜
      `PI\n${moves}/\nPI\n+\n+2726FU\n`,
      `PI\n${moves}/`,
      `/\nPI\n${moves}`,
      // V3
      `'CSA encoding=UTF-8\nV3.0\n$TIME:600+10+0\nPI\n+\n+7776FU\nT1.234\n`,
      // 指し手が無いもの
      "PI\n",
      "N+A\n",
      "",
      // エラー
      "PI\n+7776FU\n",
      "PI\nT1\n",
      "PI\n%TORYO\n",
      "PI\n+\n-3334FU\n",
      "PI\n+\n+7776XX\n",
      "PI\n+\n+7776GI\n",
      "PI\n+\n+5554FU\n",
      "PI\n+\n+7776FU\n+2726FU\n",
    ];
    for (const [i, csa] of cases.entries()) {
      expectSameMainline(csa, `case #${i}: ${JSON.stringify(csa)}`, RecordIndexFormat.CSA);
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

  it("indexRecord: metadata of KI2 and CSA", () => {
    const ki2 = wasm.indexRecord(
      RecordIndexFormat.KI2,
      "開始日時：2024/05/01\n棋戦：テスト棋戦\n先手：A\n後手：B\n▲７六歩\nまで1手で先手の勝ち\n",
    );
    const csa = wasm.indexRecord(
      RecordIndexFormat.CSA,
      "N+A\nN-B\n$EVENT:テスト棋戦\n$START_TIME:2024/05/01\nPI\n+\n+7776FU\n%TORYO\n",
    );
    expect(ki2).toMatchObject({
      result: IndexedGameResult.BLACK_WIN,
      date: 19844,
      black: "A",
      white: "B",
      tournament: "テスト棋戦",
      startDatetime: "2024/05/01",
    });
    expect(csa).toEqual(ki2);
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
