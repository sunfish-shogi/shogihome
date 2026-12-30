import {
  BookFormatApery,
  BookFormatSbk,
  BookFormatYane2016,
  BookFormatYbb,
  BookMove,
} from "@/common/book.js";

export type YaneBook = {
  format: BookFormatYane2016;
  entries: Map<string, BookEntry>;
};

export type AperyBook = {
  format: BookFormatApery;
  entries: Map<bigint, BookEntry>;
};

export type SbkBook = {
  format: BookFormatSbk;
  entries: Map<string, BookEntry>;
  sbkAuthor?: string;
  sbkDescription?: string;
  sbkIndex?: SbkOnTheFlyLUT;
  rawData?: Uint8Array;
};

export type YbbBook = {
  format: BookFormatYbb;
  entries: Map<string, BookEntry>;
};

export type Book = YaneBook | AperyBook | SbkBook | YbbBook;

export type SbkOnTheFlyLUT = {
  table: Uint32Array;
  rowCount: number;
  firstNonZeroRow: number;
  indexToOffset: Uint32Array;
};

export type SbkEval = {
  EvaluationValue: number;
  Depth: number;
  SelDepth: number;
  Nodes: bigint;
  Variation?: string;
  EngineName?: string;
};

export type BookEntry = {
  type: BookEntryType;
  moves: BookMove[]; // この局面に対する定跡手
  minPly?: number; // 初期局面からの手数
  comment?: string; // 局面に対するコメント
  games?: number; // 対局数 (SBK)
  wonBlack?: number; // 先手勝ち数 (SBK)
  wonWhite?: number; // 後手勝ち数 (SBK)
  sbkEvals?: SbkEval[]; // エンジン解析結果 (SBK)
};

export type BookEntryType = "normal" | "patch";

// 出現回数の多い順に並べ替える。同じ回数の指し手は元の順序を保つ。
export function sortMovesByCount(moves: BookMove[]): void {
  moves.sort((a, b) => (b.count || 0) - (a.count || 0));
}

// 元のファイルのエントリーに差分を統合する。
// 差分 (type: "patch") は棋譜の取り込みだけで作られ、元のファイルの指し手を含まない。
// そのため、局面の全ての指し手の並べ替えはここで行う。
export function mergeBookEntries(
  base: BookEntry | undefined,
  patch: BookEntry | undefined,
): BookEntry | undefined {
  if (patch?.type === "normal") {
    return patch;
  }
  if (!base) {
    if (!patch) {
      return;
    }
    return {
      ...patch,
      type: "normal",
    };
  }
  if (!patch) {
    return base;
  }

  const baseMovesMap = new Map<string, BookMove>();
  for (const move of base.moves) {
    baseMovesMap.set(move.usi, move);
  }
  const patchMovesMap = new Map<string, BookMove>();
  for (const move of patch.moves) {
    patchMovesMap.set(move.usi, move);
  }
  const moves = base.moves.map((move) => {
    const p = patchMovesMap.get(move.usi);
    if (p) {
      // 差分の評価値は、元の評価値より読みが深い場合だけ採用する
      const keepsBase = move.score !== undefined && (p.depth ?? -1) <= (move.depth ?? -1);
      return {
        usi: p.usi,
        usi2: p.usi2 ?? move.usi2,
        score: keepsBase ? move.score : (p.score ?? move.score),
        depth: keepsBase ? move.depth : (p.depth ?? move.depth),
        count:
          p.count !== undefined || move.count !== undefined
            ? (p.count || 0) + (move.count || 0)
            : undefined,
        comment: p.comment ?? move.comment,
        sbkEval: p.sbkEval ?? move.sbkEval,
      };
    }
    return move;
  });
  for (const move of patch.moves) {
    if (!baseMovesMap.has(move.usi)) {
      moves.push(move);
    }
  }
  sortMovesByCount(moves);

  return {
    type: "normal",
    comment: patch.comment || base.comment,
    moves,
    games:
      base.games !== undefined || patch.games !== undefined
        ? (base.games || 0) + (patch.games || 0)
        : undefined,
    wonBlack:
      base.wonBlack !== undefined || patch.wonBlack !== undefined
        ? (base.wonBlack || 0) + (patch.wonBlack || 0)
        : undefined,
    wonWhite:
      base.wonWhite !== undefined || patch.wonWhite !== undefined
        ? (base.wonWhite || 0) + (patch.wonWhite || 0)
        : undefined,
    sbkEvals: patch.sbkEvals || base.sbkEvals,
    minPly:
      base.minPly !== undefined
        ? patch.minPly !== undefined
          ? Math.min(base.minPly, patch.minPly)
          : base.minPly
        : patch.minPly,
  };
}
