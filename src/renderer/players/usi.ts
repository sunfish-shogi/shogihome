import api from "@/renderer/ipc/api.js";
import { parseUSIPV, USIInfoCommand } from "@/common/game/usi.js";
import {
  BookMoveSelectionRule,
  defaultBookMoveScoreTemperature,
  getUSIEngineMultiPV,
  getUSIEnginePonder,
  getUSIEngineStochasticPonder,
  MultiPV,
  USIEngine,
  USIEngineLaunchOptions,
  USIMultiPV,
} from "@/common/settings/usi.js";
import { Color, ImmutablePosition, Move, Position } from "tsshogi";
import { Player, SearchInfo, SearchHandler, MateHandler } from "./player.js";
import { GameResult } from "@/common/game/result.js";
import { TimeStates } from "@/common/game/time.js";
import { LogLevel } from "@/common/log.js";
import { BookMove } from "@/common/book.js";
import { selectWeightedRandom } from "@/common/helpers/math.js";

type onStartSearchHandler = (sessionID: number, position: ImmutablePosition) => void;

type onUpdateUSIInfoHandler = (
  sessionID: number,
  position: ImmutablePosition,
  name: string,
  info: USIInfoCommand,
  ponderMove?: Move,
) => void;

let onStartSearch: onStartSearchHandler = () => {};
let onUpdateUSIInfo: onUpdateUSIInfoHandler = () => {};

export function setOnStartSearchHandler(handler: onStartSearchHandler) {
  onStartSearch = handler;
}

export function setOnUpdateUSIInfoHandler(handler: onUpdateUSIInfoHandler) {
  onUpdateUSIInfo = handler;
}

export class USIPlayer implements Player {
  private _sessionID = 0;
  private usi?: string;
  private position?: Position;
  private searchHandler?: SearchHandler;
  private mateHandler?: MateHandler;
  private ponder?: string;
  private ponderMove?: Move;
  private info?: SearchInfo;
  private usiInfoTimeout?: number;
  private customMultiPV?: number;
  private bookSessionID?: number;
  // 対局の開始・終了のたびに更新する。非同期の定跡検索の間に対局が終わったことを検出するために使用する。
  private gameID = 0;
  // 検討の開始・停止のたびに更新し、定跡の検索中に古くなった要求を見分けるために使う。
  private researchID = 0;
  private usiInfoCommandHandler?: (position: ImmutablePosition, info: USIInfoCommand) => void;

  constructor(
    private engine: USIEngine,
    private launchOptions?: USIEngineLaunchOptions,
    private onSearchInfo?: (info: SearchInfo) => void,
    private onUnexpectedClose?: () => void,
  ) {}

  get name(): string {
    return this.engine.name;
  }

  get sessionID(): number {
    return this._sessionID;
  }

  async launch(): Promise<void> {
    try {
      if (this.engine.extraBook?.enabled && this.engine.extraBook.filePath) {
        this.bookSessionID = await api.openBookAsNewSession(this.engine.extraBook.filePath, {
          forceOnTheFly: this.engine.extraBook.onTheFly,
        });
      }
      this._sessionID = await api.usiLaunch(this.engine, this.launchOptions);
      usiPlayers[this.sessionID] = this;
    } catch (e) {
      if (this.bookSessionID) {
        await api.closeBookSession(this.bookSessionID);
      }
      throw e;
    }
  }

  isEngine(): boolean {
    return true;
  }

  async readyNewGame(): Promise<void> {
    this.resetGame();
    await api.usiReady(this.sessionID);
  }

  async startSearch(
    position: ImmutablePosition,
    usi: string,
    timeStates: TimeStates,
    handler: SearchHandler,
  ): Promise<void> {
    this.clearHandlers();
    this.searchHandler = handler;
    this.usi = usi;
    this.position = position.clone();
    const gameID = this.gameID;
    const isObsolete = () => gameID !== this.gameID;
    const found = await this.searchBook(isObsolete);
    // 定跡を検索している間に対局が終わった場合は、次の対局に影響しないように探索を開始しない。
    if (found || isObsolete()) {
      return;
    }
    if (this.ponderMove && this.ponder === this.usi) {
      api.usiPonderHit(this.sessionID, timeStates);
    } else {
      this.info = undefined;
      await api.usiGo(this.sessionID, this.usi, timeStates);
      onStartSearch(this.sessionID, this.position);
    }
    this.ponderMove = undefined;
    this.ponder = undefined;
  }

  async startPonder(
    position: ImmutablePosition,
    usi: string,
    timeStates: TimeStates,
  ): Promise<void> {
    // エンジンの USI_Ponder オプションが無効なら何もしない。
    if (!getUSIEnginePonder(this.engine)) {
      return;
    }
    // 連続して Ponder を開始しない。
    if (this.ponderMove) {
      return;
    }
    // 現在局面までの USI が前方一致しているか確認する。
    const baseUSI = usi;
    if (!this.ponder || !this.ponder.startsWith(baseUSI)) {
      return;
    }
    // 予想した 1 手を取り出す。
    const ponderMove = position.createMoveByUSI(this.ponder.slice(baseUSI.length + 1));
    // 合法手かどうかをチェックする。
    if (!ponderMove || !position.isValidMove(ponderMove)) {
      return;
    }

    this.clearHandlers();
    this.usi = this.ponder;
    this.position = position.clone();
    if (!this.stochasticPonder) {
      this.position.doMove(ponderMove);
    }
    this.info = undefined;
    this.ponderMove = ponderMove;
    await api.usiGoPonder(this.sessionID, this.ponder, timeStates);
    onStartSearch(this.sessionID, this.position);
  }

  async startMateSearch(
    position: ImmutablePosition,
    usi: string,
    maxSeconds: number | undefined,
    handler: MateHandler,
  ): Promise<void> {
    this.clearHandlers();
    this.usi = usi;
    this.info = undefined;
    this.position = position.clone();
    this.mateHandler = handler;
    await api.usiGoMate(this.sessionID, this.usi, maxSeconds);
    onStartSearch(this.sessionID, this.position);
  }

  async startResearch(position: ImmutablePosition, usi: string): Promise<void> {
    this.clearHandlers();
    this.usi = usi;
    this.info = undefined;
    this.position = position.clone();
    const gameID = this.gameID;
    const researchID = ++this.researchID;
    const isObsolete = () => gameID !== this.gameID || researchID !== this.researchID;
    const found = await this.searchBook(isObsolete);
    // 定跡を検索している間に終局・停止・局面の切り替えがあった場合は、探索を開始しない。
    if (isObsolete()) {
      return;
    }
    if (found) {
      // 定跡の手を表示するだけなので、前の局面の探索が続いていれば止める。
      await api.usiStop(this.sessionID);
      return;
    }
    await api.usiGoInfinite(this.sessionID, usi);
    onStartSearch(this.sessionID, this.position);
  }

  // isObsolete は、検索中に要求が古くなった場合に true を返す関数。その場合は検索結果を使わない。
  private async searchBook(isObsolete: () => boolean): Promise<boolean> {
    if (!this.bookSessionID || !this.position) {
      return false;
    }
    try {
      // 定跡を検索
      const bookMoves = await api.searchBookMoves(this.bookSessionID, this.position.sfen);
      if (isObsolete()) {
        return false;
      }
      if (bookMoves.length === 0) {
        return false;
      }
      // Ponder 中の場合は停止
      if (this.ponderMove) {
        await api.usiStop(this.sessionID);
        if (isObsolete()) {
          return false;
        }
        this.ponderMove = undefined;
        this.ponder = undefined;
      }
      // 読み筋表示を初期化
      onStartSearch(this.sessionID, this.position);
      // 定跡に登録されている手の一覧を表示
      if (onUpdateUSIInfo && this.usi) {
        for (let i = 0; i < bookMoves.length; i++) {
          const bookMove = bookMoves[i];
          const move = this.position.createMoveByUSI(bookMove.usi);
          if (move) {
            const info: USIInfoCommand = {
              multipv: i + 1,
              depth: bookMove.depth,
              scoreCP: bookMove.score,
              nodes: bookMove.count,
              currmove: bookMove.usi,
              pv: bookMove.usi2 ? [bookMove.usi, bookMove.usi2] : [bookMove.usi],
            };
            onUpdateUSIInfo(this.sessionID, this.position, this.name, info);
          }
        }
      }
      // 設定に応じて指し手を選択して返却
      const bookMove = this.selectBookMove(bookMoves);
      const move = this.position.createMoveByUSI(bookMove.usi);
      if (!move) {
        api.log(
          LogLevel.ERROR,
          `Failed to search book moves: invalid move from book: ${bookMove.usi}`,
        );
        return false;
      }
      const searchHandler = this.searchHandler;
      this.clearHandlers();
      if (searchHandler) {
        searchHandler.onMove(move);
      }
      return true;
    } catch (e) {
      api.log(LogLevel.ERROR, `Failed to search book moves: ${e}`);
      return false;
    }
  }

  private selectBookMove(bookMoves: BookMove[]): BookMove {
    switch (this.engine.extraBook?.moveSelectionRule) {
      case BookMoveSelectionRule.WEIGHTED_BY_COUNT:
        return selectWeightedRandom(bookMoves, (bookMove) => bookMove.count ?? 0);
      case BookMoveSelectionRule.WEIGHTED_BY_SCORE: {
        // 評価値をソフトマックスで重み付けする。重み比は exp((score1 - score2) / T) となり、
        // 評価値の差だけで決まる (局面の絶対的な有利不利に依存しない)。
        // 最善手との評価値差を用いることで指数計算のオーバーフローを防ぎつつ、
        // 評価値の低い手の重みを指数的に減衰させる。
        const scores = bookMoves
          .map((bookMove) => bookMove.score)
          .filter((score): score is number => score !== undefined && Number.isFinite(score));
        if (scores.length === 0) {
          return bookMoves[0];
        }
        const maxScore = Math.max(...scores);
        // 設定値が不正 (未設定・非有限・0 以下) の場合は既定値を用いる。
        const configuredTemperature = this.engine.extraBook?.scoreTemperature;
        const temperature =
          configuredTemperature !== undefined &&
          Number.isFinite(configuredTemperature) &&
          configuredTemperature > 0
            ? configuredTemperature
            : defaultBookMoveScoreTemperature;
        return selectWeightedRandom(bookMoves, (bookMove) =>
          bookMove.score !== undefined ? Math.exp((bookMove.score - maxScore) / temperature) : 0,
        );
      }
      default:
        return bookMoves[0];
    }
  }

  async stop(): Promise<void> {
    this.researchID++;
    await api.usiStop(this.sessionID);
  }

  async gameover(result: GameResult): Promise<void> {
    this.resetGame();
    await api.usiGameover(this.sessionID, result);
  }

  async close(): Promise<void> {
    this.resetGame();
    this.clearHandlers();
    await api.usiQuit(this.sessionID);
    delete usiPlayers[this.sessionID];
    if (this.bookSessionID) {
      await api.closeBookSession(this.bookSessionID);
    }
  }

  private resetGame(): void {
    this.gameID++;
    // 終局後に遅れて届いた info や bestmove を無視する。
    this.usi = undefined;
    this.ponderMove = undefined;
    this.ponder = undefined;
  }

  private clearHandlers(): void {
    this.searchHandler = undefined;
    this.mateHandler = undefined;
  }

  onBestMove(usi: string, usiMove: string, ponder?: string): void {
    const searchHandler = this.searchHandler;
    this.clearHandlers();
    if (!searchHandler || !this.position) {
      return;
    }
    if (usi !== this.usi) {
      return;
    }
    if (usiMove === "resign") {
      searchHandler.onResign();
      return;
    }
    if (usiMove === "win") {
      searchHandler.onWin();
      return;
    }
    const move = this.position.createMoveByUSI(usiMove);
    if (!move) {
      searchHandler.onError("エンジンから不明な指し手を受信しました:" + usiMove);
      searchHandler.onResign();
      return;
    }
    const includesMoves = usi.indexOf(" moves ") > 0;
    this.ponder = ponder && `${usi}${includesMoves ? "" : " moves"} ${usiMove} ${ponder}`;
    this.flushUSIInfo();
    if (this.info?.pv && this.info.pv.length >= 1 && this.info.pv[0].equals(move)) {
      const info = {
        ...this.info,
        pv: this.info.pv.slice(1),
      };
      searchHandler.onMove(move, info);
    } else {
      searchHandler.onMove(move);
    }
  }

  onCheckmate(usi: string, usiMoves: string[]): void {
    if (usi !== this.usi || !this.position) {
      return;
    }
    onUpdateUSIInfo(this.sessionID, this.position, this.name, { pv: usiMoves });
    const mateHandler = this.mateHandler;
    this.clearHandlers();
    if (!mateHandler) {
      return;
    }
    const position = this.position;
    const moves: Move[] = [];
    for (const usiMove of usiMoves) {
      const move = position.createMoveByUSI(usiMove);
      if (!move) {
        mateHandler.onError("エンジンから不明な指し手を受信しました:" + usiMove);
        return;
      }
      moves.push(move);
      if (!position.doMove(move)) {
        mateHandler.onError("エンジンから無効な指し手を受信しました:" + usiMove);
        return;
      }
    }
    mateHandler.onCheckmate(moves);
  }

  onCheckmateNotImplemented(): void {
    const mateHandler = this.mateHandler;
    this.clearHandlers();
    mateHandler?.onNotImplemented();
  }

  onCheckmateTimeout(usi: string): void {
    if (usi !== this.usi || !this.position) {
      return;
    }
    const mateHandler = this.mateHandler;
    this.clearHandlers();
    mateHandler?.onTimeout();
  }

  onClosedUnexpectedly(): void {
    this.onUnexpectedClose?.();
  }

  onNoMate(usi: string): void {
    if (usi !== this.usi || !this.position) {
      return;
    }
    const mateHandler = this.mateHandler;
    this.clearHandlers();
    mateHandler?.onNoMate();
  }

  /**
   * MultiPV の候補を含む生の USI info コマンドを受け取るハンドラーを設定する。
   */
  setUSIInfoCommandHandler(
    handler?: (position: ImmutablePosition, info: USIInfoCommand) => void,
  ): void {
    this.usiInfoCommandHandler = handler;
  }

  onUSIInfo(usi: string, infoCommand: USIInfoCommand) {
    if (usi !== this.usi || !this.position) {
      return;
    }
    onUpdateUSIInfo(this.sessionID, this.position, this.name, infoCommand, this.ponderMove);
    this.usiInfoCommandHandler?.(this.position, infoCommand);
    if (infoCommand.multipv && infoCommand.multipv !== 1) {
      return;
    }
    const sign = this.position.color === Color.BLACK ? 1 : -1;
    const pv =
      infoCommand.pv && infoCommand.pv.length >= 1
        ? infoCommand.pv
        : infoCommand.currmove
          ? [infoCommand.currmove]
          : undefined;
    // 情報を更新する。
    this.info = {
      usi: usi,
      depth: infoCommand.depth ?? this.info?.depth,
      nodes: infoCommand.nodes ?? this.info?.nodes,
      score: (infoCommand.scoreCP && infoCommand.scoreCP * sign) ?? this.info?.score,
      mate: (infoCommand.scoreMate && infoCommand.scoreMate * sign) ?? this.info?.mate,
      pv: (pv && parseUSIPV(this.position, pv)) ?? this.info?.pv,
    };
    // Ponder 中はハンドラーを呼ばない。
    if (this.ponderMove) {
      return;
    }
    // 高頻度でコマンドが送られてくると描画が追いつかないので、一定時間ごとに反映する。
    if (this.usiInfoTimeout) {
      return;
    }
    this.usiInfoTimeout = window.setTimeout(() => {
      this.flushUSIInfo();
    }, 500);
  }

  flushUSIInfo() {
    if (this.usiInfoTimeout) {
      clearTimeout(this.usiInfoTimeout);
      this.usiInfoTimeout = undefined;
    }
    if (this.info) {
      this.onSearchInfo?.(this.info);
    }
  }

  get multiPV(): number | undefined {
    return this.customMultiPV || getUSIEngineMultiPV(this.engine);
  }

  async setMultiPV(multiPV: number): Promise<void> {
    const option = this.engine.options[USIMultiPV] || this.engine.options[MultiPV];
    if (!option || option.type !== "spin") {
      throw new Error("The engine does not support MultiPV option.");
    }
    if ((option.min && multiPV < option.min) || (option.max && multiPV > option.max)) {
      throw new Error("The MultiPV value is out of range.");
    }
    await api.usiSetOption(this.sessionID, option.name, multiPV.toFixed(0));
    this.customMultiPV = multiPV;
  }

  get stochasticPonder(): boolean {
    return getUSIEngineStochasticPonder(this.engine);
  }
}

const usiPlayers: { [sessionID: number]: USIPlayer } = {};

export function onUSIBestMove(sessionID: number, usi: string, usiMove: string, ponder?: string) {
  usiPlayers[sessionID]?.onBestMove(usi, usiMove, ponder);
}

export function onUSICheckmate(sessionID: number, usi: string, usiMoves: string[]) {
  usiPlayers[sessionID]?.onCheckmate(usi, usiMoves);
}

export function onUSICheckmateNotImplemented(sessionID: number) {
  usiPlayers[sessionID]?.onCheckmateNotImplemented();
}

export function onUSICheckmateTimeout(sessionID: number, usi: string) {
  usiPlayers[sessionID]?.onCheckmateTimeout(usi);
}

export function onUSINoMate(sessionID: number, usi: string) {
  usiPlayers[sessionID]?.onNoMate(usi);
}

export function onUSIUnexpectedClose(sessionID: number) {
  usiPlayers[sessionID]?.onClosedUnexpectedly();
}

export function onUSIInfo(sessionID: number, usi: string, info: USIInfoCommand) {
  usiPlayers[sessionID]?.onUSIInfo(usi, info);
}

export function isActiveUSIPlayerSession(sessionID: number): boolean {
  return !!usiPlayers[sessionID];
}
