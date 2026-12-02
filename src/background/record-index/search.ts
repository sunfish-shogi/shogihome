// 前例の検索。全ルートのセグメントから局面を検索し、集計と並べ替えを行って結果を保持する。
// 仕様は specs/record-index.md の「検索」を参照。

import { IndexView } from "./root.js";
import { DATE_UNKNOWN, IndexedGameResult } from "./wasm.js";

export type SearchRoot = {
  /** 検索セッションの中だけで使うルートの番号 (結果に含める) */
  rootNo: number;
  index: IndexView;
};

export type ResultCounts = {
  blackWin: number;
  whiteWin: number;
  draw: number;
  unknown: number;
};

export type NextMoveStat = ResultCounts & {
  /** specs/record-index.md の「nextMove」 */
  nextMove: number;
  count: number;
};

export type SearchSummary = ResultCounts & {
  total: number;
  /** 局数の多い順 */
  nextMoves: NextMoveStat[];
};

export type SearchResultItem = {
  rootNo: number;
  gameId: number;
  ply: number;
  nextMove: number;
  result: IndexedGameResult;
  date: number;
  relPath: string;
  black: string;
  white: string;
  tournament: string;
  startDatetime: string;
};

export class SearchCanceledError extends Error {
  constructor() {
    super("search canceled");
    this.name = "SearchCanceledError";
  }
}

function newCounts(): ResultCounts {
  return { blackWin: 0, whiteWin: 0, draw: 0, unknown: 0 };
}

function count(counts: ResultCounts, result: number): void {
  switch (result) {
    case IndexedGameResult.BLACK_WIN:
      counts.blackWin++;
      break;
    case IndexedGameResult.WHITE_WIN:
      counts.whiteWin++;
      break;
    case IndexedGameResult.DRAW:
      counts.draw++;
      break;
    default:
      counts.unknown++;
      break;
  }
}

/** 検索結果を保持し、ページ単位で返す。 */
export class SearchSession {
  constructor(
    private roots: SearchRoot[],
    readonly summary: SearchSummary,
    private rootNos: Uint16Array,
    private gameIds: Uint32Array,
    private plies: Uint16Array,
    private nextMoves: Uint16Array,
  ) {}

  get total(): number {
    return this.gameIds.length;
  }

  getPage(offset: number, limit: number): SearchResultItem[] {
    const items: SearchResultItem[] = [];
    const end = Math.min(this.gameIds.length, offset + limit);
    for (let i = Math.max(0, offset); i < end; i++) {
      const root = this.roots.find((r) => r.rootNo === this.rootNos[i]);
      const gameId = this.gameIds[i];
      const location = root?.index.locationOf(gameId);
      if (!root || !location) {
        continue;
      }
      const strings = root.index.readers[location.segment].readStrings(location.row);
      items.push({
        rootNo: root.rootNo,
        gameId,
        ply: this.plies[i],
        nextMove: this.nextMoves[i],
        result: root.index.resultOf(gameId),
        date: root.index.dateOf(gameId),
        ...strings,
      });
    }
    return items;
  }
}

/**
 * 局面を検索する。isCanceled が true を返したら SearchCanceledError を投げる。
 * 結果は日付の新しい順 (日付不明は最後) に並べる。
 */
export function search(
  roots: SearchRoot[],
  hash: bigint,
  isCanceled?: () => boolean,
): SearchSession {
  const steps = searchSteps(roots, hash, isCanceled);
  for (;;) {
    const r = steps.next();
    if (r.done) {
      return r.value;
    }
  }
}

/**
 * search と同じだが、エントリーを一定件数読むごとに他のイベントに処理を譲る。
 * インデクスホストのメインスレッドで検索しても、保存時の通知や進捗の中継が止まらないようにするため。
 */
export async function searchAsync(
  roots: SearchRoot[],
  hash: bigint,
  isCanceled?: () => boolean,
): Promise<SearchSession> {
  const steps = searchSteps(roots, hash, isCanceled);
  for (;;) {
    const r = steps.next();
    if (r.done) {
      return r.value;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function* searchSteps(
  roots: SearchRoot[],
  hash: bigint,
  isCanceled?: () => boolean,
): Generator<void, SearchSession> {
  const rootNos: number[] = [];
  const gameIds: number[] = [];
  const plies: number[] = [];
  const nextMoves: number[] = [];
  const summary: SearchSummary = { total: 0, ...newCounts(), nextMoves: [] };
  const stats = new Map<number, NextMoveStat>();
  for (const root of roots) {
    for (const reader of root.index.readers) {
      for (const chunk of reader.lookup(hash)) {
        if (isCanceled?.()) {
          throw new SearchCanceledError();
        }
        for (const entry of chunk) {
          if (root.index.isDeleted(entry.gameId)) {
            continue;
          }
          const result = root.index.resultOf(entry.gameId);
          rootNos.push(root.rootNo);
          gameIds.push(entry.gameId);
          plies.push(entry.ply);
          nextMoves.push(entry.nextMove);
          count(summary, result);
          let stat = stats.get(entry.nextMove);
          if (!stat) {
            stat = { nextMove: entry.nextMove, count: 0, ...newCounts() };
            stats.set(entry.nextMove, stat);
          }
          stat.count++;
          count(stat, result);
        }
        yield;
        // 中断された場合は、次の範囲を読む前に止まる (セグメントが閉じられている可能性があるため)
        if (isCanceled?.()) {
          throw new SearchCanceledError();
        }
      }
    }
  }
  summary.total = gameIds.length;
  summary.nextMoves = [...stats.values()].sort(
    (a, b) => b.count - a.count || a.nextMove - b.nextMove,
  );

  // 日付の新しい順に並べる (日付不明は最後)
  const dates = new Float64Array(gameIds.length);
  for (let i = 0; i < gameIds.length; i++) {
    const root = roots.find((r) => r.rootNo === rootNos[i])!;
    const date = root.index.dateOf(gameIds[i]);
    dates[i] = date === DATE_UNKNOWN ? -1 : date;
  }
  const order = Uint32Array.from(gameIds.keys()).sort(
    (a, b) => dates[b] - dates[a] || rootNos[a] - rootNos[b] || gameIds[b] - gameIds[a],
  );
  if (isCanceled?.()) {
    throw new SearchCanceledError();
  }
  return new SearchSession(
    roots,
    summary,
    Uint16Array.from(order, (i) => rootNos[i]),
    Uint32Array.from(order, (i) => gameIds[i]),
    Uint16Array.from(order, (i) => plies[i]),
    Uint16Array.from(order, (i) => nextMoves[i]),
  );
}
