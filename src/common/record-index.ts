// 棋譜インデクス (前例検索) で renderer・background・インデクスホストが共有する型。
// 仕様は specs/record-index.md を参照。

/** ルートのオプション。サブディレクトリは常に含む */
export type RecordIndexRootOptions = {
  /** 自動更新 (起動後・前例タブの表示・一定の間隔によるスキャン) をするかどうか */
  autoUpdate: boolean;
};

export const defaultRecordIndexRootOptions: RecordIndexRootOptions = {
  autoUpdate: true,
};

export enum RecordIndexRootState {
  /** 最新 (更新していない) */
  IDLE = "idle",
  /** 更新の順番待ち */
  WAITING = "waiting",
  /** 更新中 */
  UPDATING = "updating",
  /** ディレクトリが見つからない、またはインデクスを開けない */
  UNAVAILABLE = "unavailable",
}

export type RecordIndexRootStatus = {
  id: string;
  path: string;
  options: RecordIndexRootOptions;
  state: RecordIndexRootState;
  /** 更新中の進捗 */
  progress?: {
    scannedDirectories: number;
    indexedFiles: number;
    pendingFiles: number;
  };
  /** インデクスに入っている棋譜の数 */
  gameCount: number;
  /** 読み込みに失敗したファイルの数 */
  errorCount: number;
  /** 最後に完了したスキャンの時刻 (ms) */
  lastScanTime?: number;
  /** インデクスのディスク使用量 (byte) */
  diskUsage: number;
  /** 形式の更新のため作り直しているかどうか */
  rebuilding: boolean;
  /** エンジンを使っているため更新を一時停止しているかどうか */
  paused: boolean;
};

export type RecordIndexStatus = {
  /**
   * インデクスホストの起動ごとに変わる番号 (ホストが起動していない場合は undefined)。
   * 検索結果はホストが保持しているため、この番号が変わったら検索し直す必要がある。
   */
  instanceId?: number;
  /** 書き込みロックを取れているかどうか (取れていない場合は別のアプリが書き込み側) */
  writable: boolean;
  roots: RecordIndexRootStatus[];
};

export type RecordIndexFileError = {
  relPath: string;
  message: string;
};

export enum AddRecordIndexRootErrorType {
  /** 既存のルートの内側 */
  INSIDE_EXISTING_ROOT = "insideExistingRoot",
  /** 既存のルートを含む (内側のルートを削除して作り直すかを確認する) */
  CONTAINS_EXISTING_ROOT = "containsExistingRoot",
  /** 既に登録されている */
  ALREADY_REGISTERED = "alreadyRegistered",
  /** ディレクトリではない */
  NOT_DIRECTORY = "notDirectory",
  /** 書き込みロックを取れていない */
  READ_ONLY = "readOnly",
}

export type AddRecordIndexRootResult =
  | { ok: true; id: string }
  | { ok: false; error: AddRecordIndexRootErrorType; conflictPaths?: string[] };

export enum PrecedentGameResult {
  UNKNOWN = 0,
  BLACK_WIN = 1,
  WHITE_WIN = 2,
  DRAW = 3,
}

export type PrecedentResultCounts = {
  blackWin: number;
  whiteWin: number;
  draw: number;
  unknown: number;
};

export type PrecedentNextMoveStat = PrecedentResultCounts & {
  /** 次の指し手を USI で表したもの。特殊な手 (終局) の場合は undefined */
  usi?: string;
  /** 終局の場合 true */
  end: boolean;
  count: number;
};

export type PrecedentSearchSummary = PrecedentResultCounts & {
  searchId: number;
  total: number;
  /** 局数の多い順 */
  nextMoves: PrecedentNextMoveStat[];
};

export type PrecedentItem = {
  /** 検索結果の中の位置 (前例ビューアで開くときに使う) */
  index: number;
  ply: number;
  result: PrecedentGameResult;
  /** 1970-01-01 からの日数。undefined は不明 */
  date?: number;
  rootPath: string;
  relPath: string;
  black: string;
  white: string;
  tournament: string;
  startDatetime: string;
};

export type PrecedentLocation = {
  /** 棋譜ファイルの絶対パス */
  path: string;
  ply: number;
  /** 検索した局面の SFEN (前例ビューアで局面を確かめるために使う) */
  sfen: string;
};
