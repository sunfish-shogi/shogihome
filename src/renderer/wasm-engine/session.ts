// WebAssembly エンジンの USI セッション管理。
//
// Electron 版の src/background/usi/{engine,index}.ts と役割は同じだが、
// renderer から background を参照できないため独立した実装になっている。
// Web で不要な機能 (統計収集・prompt 連携) は持たない。
// USI の汎用実装ではなく、あくまで WebAssembly エンジンを動かすためのものである。
import { parseOptionCommand } from "@/common/game/usi_option.js";
import { Command, CommandType, newCommand } from "@/common/advanced/command.js";
import { USISessionState } from "@/common/advanced/monitor.js";
import { GameResult } from "@/common/game/result.js";
import { TimeStates } from "@/common/game/time.js";
import { USIInfoCommand } from "@/common/game/usi.js";
import { t } from "@/common/i18n/index.js";
import { LogLevel } from "@/common/log.js";
import {
  emptyUSIEngine,
  getUSIEngineOptionCurrentValue,
  USIEngine,
  USIEngineLaunchOptions,
  USIEngineOptions,
  USIHash,
  USIPonder,
} from "@/common/settings/usi.js";
import * as uri from "@/common/uri.js";
import { getNextColorFromUSI } from "tsshogi";
import { buildTimeOptions, parseBestMove, parseInfoCommand } from "./protocol.js";
import { EngineTransport, EngineTransportFactory } from "./transport.js";

const DEFAULT_TIMEOUT_SECONDS = 10;
// 終了したセッションを monitor 画面から見られるように、少しの間だけ残す。
const SESSION_REMOVE_DELAY_MS = 20 * 1e3;
const USI_HASH_OPTION_ORDER = 1;
const USI_PONDER_OPTION_ORDER = 2;
const USER_DEFINED_OPTION_ORDER_START = 100;

export type USILogger = (level: LogLevel, message: string) => void;

export enum SessionState {
  WAITING_FOR_USIOK = "waitingForUSIOK",
  NOT_READY = "notReady",
  WAITING_FOR_READYOK = "waitingForReadyOK",
  READY = "ready",
  WAITING_FOR_BEST_MOVE = "waitingForBestMove",
  PONDER = "ponder",
  // go ponder を stop した後。届く bestmove は本譜の指し手ではないので捨てる。
  WAITING_FOR_PONDER_BEST_MOVE = "waitingForPonderBestMove",
  WAITING_FOR_CHECKMATE = "waitingForCheckmate",
  QUIT_COMPLETED = "quitCompleted",
}

// 送信を待っている setoption コマンド。
// 思考中の setoption は USI 上不正なので、bestmove を受け取ってから送る。
type ReservedSetOptionCommand = {
  name: string;
  value?: string | number;
};

// 送信を待っている go コマンド。
// 思考中に次の指示が来た場合は、stop を送って bestmove を受け取ってから送る。
type ReservedGoCommand = {
  usi: string;
  // 未指定なら go infinite。
  timeStates?: TimeStates;
  ponder?: boolean;
  mate?: boolean;
  mateMaxSeconds?: number;
};

export type USISessionHandlers = {
  onUSIBestMove(sessionID: number, usi: string, usiMove: string, ponder?: string): void;
  onUSICheckmate(sessionID: number, usi: string, usiMoves: string[]): void;
  onUSICheckmateNotImplemented(sessionID: number): void;
  onUSICheckmateTimeout(sessionID: number, usi: string): void;
  onUSINoMate(sessionID: number, usi: string): void;
  // 起動完了後に、quit を要求していないのにエンジンが終了した場合に呼ばれる (Electron 版と同じ)。
  onUSIUnexpectedClose(sessionID: number): void;
  onUSIInfo(sessionID: number, usi: string, info: USIInfoCommand): void;
};

type SessionCallbacks = {
  onUSIOk?: () => void;
  onReady?: () => void;
  onError?: (error: Error) => void;
  onClose?: () => void;
};

// エンジン 1 つ分のセッション。USI プロトコルの状態遷移を担う。
class Session {
  readonly createdMs = Date.now();
  private transport: EngineTransport;
  private state = SessionState.WAITING_FOR_USIOK;
  private engineName = "NO NAME";
  private engineAuthor = "";
  private engineOptions: USIEngineOptions = {};
  private currentPosition = "";
  private reservedGoCommand?: ReservedGoCommand;
  private reservedSetOptionCommands: ReservedSetOptionCommand[] = [];
  private lastSentCommand?: Command;
  private lastReceivedCommand?: Command;
  private _quitRequested = false;
  private launchTimer?: ReturnType<typeof setTimeout>;
  private callbacks: SessionCallbacks = {};

  constructor(
    readonly sessionID: number,
    readonly engine: USIEngine,
    transportFactory: EngineTransportFactory,
    private launchOptions: USIEngineLaunchOptions,
    private handlers: () => USISessionHandlers | undefined,
    private logger?: USILogger,
  ) {
    this.transport = transportFactory(engine.path);
    this.transport
      .on("receive", (line) => this.onReceive(line))
      .on("error", (error) => this.callbacks.onError?.(error))
      .on("close", () => this.onClose());
  }

  get sessionState(): SessionState {
    return this.state;
  }

  get name(): string {
    return this.engineName;
  }

  get author(): string {
    return this.engineAuthor;
  }

  get options(): USIEngineOptions {
    return this.engineOptions;
  }

  get closed(): boolean {
    return this.state === SessionState.QUIT_COMPLETED;
  }

  get quitRequested(): boolean {
    return this._quitRequested;
  }

  get lastSent(): Command | undefined {
    return this.lastSentCommand;
  }

  get lastReceived(): Command | undefined {
    return this.lastReceivedCommand;
  }

  get timeoutSeconds(): number {
    return this.launchOptions.timeoutSeconds || DEFAULT_TIMEOUT_SECONDS;
  }

  setCallbacks(callbacks: SessionCallbacks): void {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  launch(): void {
    const timeoutSeconds = this.timeoutSeconds;
    this.launchTimer = setTimeout(() => {
      this.launchTimer = undefined;
      this.callbacks.onError?.(
        new Error(t.noResponseFromEnginePleaseExtendTimeout(timeoutSeconds)),
      );
    }, timeoutSeconds * 1e3);
    this.send("usi");
  }

  ready(): void {
    // 通常は対局の終わりに gameover が送られるが、異常終了時には送られないことがある。
    // その場合でも次の対局を始められるよう、ここで終局を通知して思考を打ち切る。
    // 勝敗は判断できないので引き分け扱いにする (Electron 版と同じ)。
    if (
      this.state === SessionState.WAITING_FOR_BEST_MOVE ||
      this.state === SessionState.PONDER ||
      this.state === SessionState.WAITING_FOR_PONDER_BEST_MOVE ||
      this.state === SessionState.WAITING_FOR_CHECKMATE
    ) {
      this.gameover(GameResult.DRAW);
    }
    if (this.state !== SessionState.NOT_READY && this.state !== SessionState.READY) {
      this.callbacks.onError?.(new Error(`unexpected state: ${this.state}`));
      return;
    }
    this.state = SessionState.WAITING_FOR_READYOK;
    this.send("isready");
  }

  // 思考中はオプションを変更できないので、bestmove を受け取るまで送信を遅らせる
  // (Electron 版と同じ)。検討中に MultiPV を変更したときに通る。
  // Ponder は対局専用の状態であり、対局中に設定を変更することはないので対象外。
  setOption(name: string, value?: string | number): void {
    switch (this.state) {
      case SessionState.WAITING_FOR_BEST_MOVE:
      case SessionState.WAITING_FOR_PONDER_BEST_MOVE:
      case SessionState.WAITING_FOR_CHECKMATE:
        this.reservedSetOptionCommands.push({ name, value });
        break;
      default:
        this.sendSetOption(name, value);
        break;
    }
  }

  private sendSetOption(name: string, value?: string | number): void {
    this.send(
      value !== undefined ? `setoption name ${name} value ${value}` : `setoption name ${name}`,
    );
  }

  private sendReservedSetOptionCommands(): void {
    const commands = this.reservedSetOptionCommands;
    this.reservedSetOptionCommands = [];
    for (const command of commands) {
      this.sendSetOption(command.name, command.value);
    }
  }

  go(usi: string, timeStates?: TimeStates): void {
    this.reserveGo({ usi, timeStates });
  }

  goPonder(usi: string, timeStates: TimeStates): void {
    this.reserveGo({ usi, timeStates, ponder: true });
  }

  goMate(usi: string, maxSeconds?: number): void {
    this.reserveGo({ usi, mate: true, mateMaxSeconds: maxSeconds });
  }

  // go 系のコマンドを予約し、送れる状態なら送る。
  // 思考中に次の指示が来た場合は暗黙的に stop を送り、bestmove を受け取ってから送る
  // (Electron 版と同じ)。検討で局面を切り替えたときや、ponder が外れたときに通る。
  private reserveGo(command: ReservedGoCommand): void {
    this.reservedGoCommand = command;
    switch (this.state) {
      case SessionState.READY:
        this.sendReservedGoCommand();
        break;
      case SessionState.WAITING_FOR_BEST_MOVE:
      case SessionState.PONDER:
      case SessionState.WAITING_FOR_CHECKMATE:
        this.stopThinking();
        break;
      // NOT_READY / WAITING_FOR_READYOK の場合は onReadyOk が送る。
    }
  }

  private sendReservedGoCommand(): void {
    const command = this.reservedGoCommand;
    if (!command) {
      return;
    }
    this.reservedGoCommand = undefined;
    this.currentPosition = command.usi;
    this.send(command.usi);
    if (command.mate) {
      this.state = SessionState.WAITING_FOR_CHECKMATE;
      this.send(
        command.mateMaxSeconds ? `go mate ${command.mateMaxSeconds * 1e3}` : "go mate infinite",
      );
      return;
    }
    const timeOptions = command.timeStates
      ? buildTimeOptions(getNextColorFromUSI(command.usi), command.timeStates)
      : "";
    if (command.ponder) {
      this.state = SessionState.PONDER;
      this.send(`go ponder${timeOptions ? ` ${timeOptions}` : ""}`);
      return;
    }
    this.state = SessionState.WAITING_FOR_BEST_MOVE;
    this.send(timeOptions ? `go ${timeOptions}` : "go infinite");
  }

  ponderHit(): void {
    if (this.state !== SessionState.PONDER) {
      this.logger?.(
        LogLevel.WARN,
        `usi: sid=${this.sessionID}: ponderhit: unexpected state: ${this.state}`,
      );
      return;
    }
    // 残り時間は go ponder で渡してあるので引数は付けない (Electron 版と同じ)。
    this.send("ponderhit");
    this.state = SessionState.WAITING_FOR_BEST_MOVE;
  }

  stop(): void {
    // 予約済みの go infinite を取り消す。対局中の go は残す (Electron 版と同じ)。
    if (
      this.reservedGoCommand &&
      !this.reservedGoCommand.timeStates &&
      !this.reservedGoCommand.ponder &&
      !this.reservedGoCommand.mate
    ) {
      this.reservedGoCommand = undefined;
    }
    this.stopThinking();
  }

  private stopThinking(): void {
    if (
      this.state !== SessionState.WAITING_FOR_BEST_MOVE &&
      this.state !== SessionState.PONDER &&
      this.state !== SessionState.WAITING_FOR_CHECKMATE
    ) {
      return;
    }
    if (this.lastSentCommand?.command === "stop") {
      // stop コマンドは連続して送信しない (Electron 版と同じ)。
      return;
    }
    this.send("stop");
    if (this.state === SessionState.PONDER) {
      // ponder を打ち切って得られる bestmove は本譜の指し手ではない。
      this.state = SessionState.WAITING_FOR_PONDER_BEST_MOVE;
    }
  }

  gameover(result: GameResult): void {
    switch (this.state) {
      case SessionState.WAITING_FOR_USIOK:
      case SessionState.NOT_READY:
      case SessionState.WAITING_FOR_READYOK:
      case SessionState.QUIT_COMPLETED:
        this.logger?.(
          LogLevel.WARN,
          `usi: sid=${this.sessionID}: gameover: unexpected state: ${this.state}`,
        );
        return;
      case SessionState.WAITING_FOR_BEST_MOVE:
      case SessionState.PONDER:
      case SessionState.WAITING_FOR_CHECKMATE:
        // 対局を終えるので思考を打ち切る。
        this.stop();
        break;
    }
    // 予約したままの go は次の対局に持ち越さない。
    this.reservedGoCommand = undefined;
    switch (result) {
      case GameResult.WIN:
        this.send("gameover win");
        break;
      case GameResult.LOSE:
        this.send("gameover lose");
        break;
      case GameResult.DRAW:
        this.send("gameover draw");
        break;
    }
    // 次の対局に備えて未初期化の状態に戻す。連続対局では同じセッションに対して
    // もう一度 ready() が呼ばれるため、思考中のまま残してはいけない。
    // 打ち切った探索から遅れて届く bestmove は onBestMove の状態チェックが捨てる。
    this.state = SessionState.NOT_READY;
    this.currentPosition = "";
  }

  quit(): void {
    if (this.state === SessionState.QUIT_COMPLETED) {
      return;
    }
    this._quitRequested = true;
    this.send("quit");
    // WebAssembly エンジンは quit に応答しないため、待たずに Worker を終了させる。
    this.transport.close();
  }

  private clearLaunchTimer(): void {
    if (this.launchTimer !== undefined) {
      clearTimeout(this.launchTimer);
      this.launchTimer = undefined;
    }
  }

  private send(command: string): void {
    if (this.state === SessionState.QUIT_COMPLETED) {
      return;
    }
    this.lastSentCommand = newCommand(CommandType.SEND, command);
    this.logger?.(LogLevel.INFO, `usi: sid=${this.sessionID}: > ${command}`);
    this.transport.send(command);
  }

  private onReceive(command: string): void {
    this.lastReceivedCommand = newCommand(CommandType.RECEIVE, command);
    this.logger?.(LogLevel.INFO, `usi: sid=${this.sessionID}: < ${command}`);
    if (command.startsWith("id name ")) {
      this.engineName = command.substring(8);
    } else if (command.startsWith("id author ")) {
      this.engineAuthor = command.substring(10);
    } else if (command.startsWith("option ")) {
      const option = parseOptionCommand(
        command.substring(7),
        USER_DEFINED_OPTION_ORDER_START + Object.keys(this.engineOptions).length,
      );
      if (option) {
        this.engineOptions[option.name] = option;
      }
    } else if (command === "usiok") {
      this.onUSIOk();
    } else if (command === "readyok") {
      this.onReadyOk();
    } else if (command.startsWith("bestmove ")) {
      this.onBestMove(command.substring(9));
    } else if (command === "checkmate" || command.startsWith("checkmate ")) {
      // 0 手詰め (既に詰んでいる局面) の場合に引数も区切りのスペースも無しで送信するエンジンがある。
      this.onCheckmate(command.substring(10));
    } else if (command.startsWith("info ")) {
      if (!this.launchOptions.discardUSIInfo) {
        this.handlers()?.onUSIInfo(
          this.sessionID,
          this.currentPosition,
          parseInfoCommand(command.substring(5)),
        );
      }
    }
  }

  private onUSIOk(): void {
    if (this.state !== SessionState.WAITING_FOR_USIOK) {
      return;
    }
    // USI の予約オプションはエンジンが宣言していなくても GUI から設定できるようにする。
    // (Electron 版と挙動を揃えている)
    if (!this.engineOptions[USIHash]) {
      this.engineOptions[USIHash] = {
        name: USIHash,
        type: "spin",
        order: USI_HASH_OPTION_ORDER,
        default: 32,
      };
    }
    if (!this.engineOptions[USIPonder]) {
      this.engineOptions[USIPonder] = {
        name: USIPonder,
        type: "check",
        order: USI_PONDER_OPTION_ORDER,
        default: "true",
      };
    }
    for (const option of Object.values(this.engine.options)) {
      const value = getUSIEngineOptionCurrentValue(option);
      if (value !== undefined) {
        this.setOption(option.name, value);
      }
    }
    this.clearLaunchTimer();
    this.state = SessionState.NOT_READY;
    this.callbacks.onUSIOk?.();
  }

  private onReadyOk(): void {
    if (this.state !== SessionState.WAITING_FOR_READYOK) {
      return;
    }
    this.state = SessionState.READY;
    this.send("usinewgame");
    this.callbacks.onReady?.();
    // ready を待っている間に予約された go があれば、ここで送る。
    this.sendReservedGoCommand();
  }

  private onBestMove(args: string): void {
    // 思考中に予約された setoption があれば、go より先にここで送る。
    this.sendReservedSetOptionCommands();
    if (
      this.state !== SessionState.WAITING_FOR_BEST_MOVE &&
      this.state !== SessionState.WAITING_FOR_PONDER_BEST_MOVE
    ) {
      return;
    }
    const usi = this.currentPosition;
    // 打ち切った ponder の bestmove は本譜の指し手ではないので報告しない。
    if (this.state === SessionState.WAITING_FOR_BEST_MOVE) {
      const bestMove = parseBestMove(args);
      this.handlers()?.onUSIBestMove(this.sessionID, usi, bestMove.move, bestMove.ponder);
    }
    this.state = SessionState.READY;
    this.currentPosition = "";
    // 思考中に予約された go があれば、ここで送る。
    this.sendReservedGoCommand();
  }

  private onCheckmate(args: string): void {
    // 思考中に予約された setoption があれば、go より先にここで送る。
    this.sendReservedSetOptionCommands();
    if (this.state !== SessionState.WAITING_FOR_CHECKMATE) {
      return;
    }
    this.state = SessionState.READY;
    const usi = this.currentPosition;
    const handlers = this.handlers();
    const value = args.trim();
    if (value === "notimplemented") {
      handlers?.onUSICheckmateNotImplemented(this.sessionID);
    } else if (value === "timeout") {
      handlers?.onUSICheckmateTimeout(this.sessionID, usi);
    } else if (value === "nomate") {
      handlers?.onUSINoMate(this.sessionID, usi);
    } else {
      handlers?.onUSICheckmate(this.sessionID, usi, value ? value.split(" ") : []);
    }
    this.currentPosition = "";
    this.sendReservedGoCommand();
  }

  private onClose(): void {
    this.clearLaunchTimer();
    this.state = SessionState.QUIT_COMPLETED;
    this.callbacks.onClose?.();
  }
}

export class USISessionManager {
  private sessions = new Map<number, Session>();
  private lastSessionID = 0;
  private handlers?: USISessionHandlers;

  constructor(
    private transportFactory: EngineTransportFactory,
    private logger?: USILogger,
  ) {}

  setHandlers(handlers: USISessionHandlers): void {
    this.handlers = handlers;
  }

  private issueSessionID(): number {
    this.lastSessionID += 1;
    return this.lastSessionID;
  }

  private getSession(sessionID: number): Session {
    const session = this.sessions.get(sessionID);
    if (!session) {
      throw new Error("No engine session: SessionID=" + sessionID);
    }
    return session;
  }

  private newSession(engine: USIEngine, options: USIEngineLaunchOptions): Session {
    const sessionID = this.issueSessionID();
    const session = new Session(
      sessionID,
      engine,
      this.transportFactory,
      options,
      () => this.handlers,
      this.logger,
    );
    this.sessions.set(sessionID, session);
    return session;
  }

  // 一時的にエンジンを起動して情報を取得する。オプションダイアログの再取得で使う。
  getEngineInfo(path: string, timeoutSeconds: number): Promise<USIEngine> {
    return new Promise<USIEngine>((resolve, reject) => {
      let settled = false;
      const session = this.newSession({ ...emptyUSIEngine(), path }, { timeoutSeconds });
      session.setCallbacks({
        onUSIOk: () => {
          settled = true;
          resolve({
            ...emptyUSIEngine(),
            uri: uri.issueEngineURI(),
            name: session.name,
            defaultName: session.name,
            author: session.author,
            path,
            options: session.options,
          });
          this.close(session);
        },
        onError: (error) => {
          if (!settled) {
            settled = true;
            reject(error);
          }
          this.close(session);
        },
        onClose: () => {
          if (!settled) {
            settled = true;
            reject(new Error(t.engineProcessWasClosedUnexpectedly));
          }
          this.sessions.delete(session.sessionID);
        },
      });
      session.launch();
    });
  }

  sendOptionButtonSignal(path: string, name: string, timeoutSeconds: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const session = this.newSession({ ...emptyUSIEngine(), path }, { timeoutSeconds });
      session.setCallbacks({
        onUSIOk: () => {
          settled = true;
          session.setOption(name);
          resolve();
          this.close(session);
        },
        onError: (error) => {
          if (!settled) {
            settled = true;
            reject(error);
          }
          this.close(session);
        },
        onClose: () => {
          if (!settled) {
            settled = true;
            reject(new Error(t.engineProcessWasClosedUnexpectedly));
          }
          this.sessions.delete(session.sessionID);
        },
      });
      session.launch();
    });
  }

  setupPlayer(engine: USIEngine, options?: USIEngineLaunchOptions): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      let settled = false;
      const session = this.newSession(engine, options || {});
      session.setCallbacks({
        onUSIOk: () => {
          settled = true;
          resolve(session.sessionID);
        },
        onError: (error) => {
          if (!settled) {
            settled = true;
            reject(error);
            this.close(session);
          }
        },
        onClose: () => {
          if (!settled) {
            settled = true;
            reject(new Error(t.engineProcessWasClosedUnexpectedly));
          } else if (!session.quitRequested) {
            this.handlers?.onUSIUnexpectedClose(session.sessionID);
          }
          this.scheduleRemove(session);
        },
      });
      session.launch();
    });
  }

  ready(sessionID: number): Promise<void> {
    const session = this.getSession(sessionID);
    return new Promise<void>((resolve, reject) => {
      session.setCallbacks({
        onReady: () => resolve(),
        onError: (error) => reject(error),
      });
      session.ready();
    });
  }

  setOption(sessionID: number, name: string, value: string): void {
    this.getSession(sessionID).setOption(name, value);
  }

  go(sessionID: number, usi: string, timeStates: TimeStates): void {
    this.getSession(sessionID).go(usi, timeStates);
  }

  goPonder(sessionID: number, usi: string, timeStates: TimeStates): void {
    this.getSession(sessionID).goPonder(usi, timeStates);
  }

  // 残り時間は go ponder で渡してあるので受け取らない。
  // bridge の usiPonderHit は Electron 版と共通のため引数を持つが、ここでは使わない。
  ponderHit(sessionID: number): void {
    this.getSession(sessionID).ponderHit();
  }

  goInfinite(sessionID: number, usi: string): void {
    this.getSession(sessionID).go(usi);
  }

  goMate(sessionID: number, usi: string, maxSeconds?: number): void {
    this.getSession(sessionID).goMate(usi, maxSeconds);
  }

  stop(sessionID: number): void {
    this.getSession(sessionID).stop();
  }

  gameover(sessionID: number, result: GameResult): void {
    this.getSession(sessionID).gameover(result);
  }

  quit(sessionID: number): void {
    const session = this.sessions.get(sessionID);
    if (session) {
      this.close(session);
    }
  }

  quitAll(): void {
    for (const session of Array.from(this.sessions.values())) {
      this.close(session);
    }
  }

  isActiveSessionExists(): boolean {
    for (const session of this.sessions.values()) {
      if (!session.closed) {
        return true;
      }
    }
    return false;
  }

  private close(session: Session): void {
    session.quit();
    this.sessions.delete(session.sessionID);
  }

  private scheduleRemove(session: Session): void {
    setTimeout(() => this.sessions.delete(session.sessionID), SESSION_REMOVE_DELAY_MS);
  }

  collectSessionStates(): USISessionState[] {
    return Array.from(this.sessions.values())
      .map((session) => ({
        sessionID: session.sessionID,
        uri: session.engine.uri,
        name: session.engine.name,
        path: session.engine.path,
        stateCode: session.sessionState,
        createdMs: session.createdMs,
        lastReceived: session.lastReceived,
        lastSent: session.lastSent,
        updatedMs: Date.now(),
        closed: session.closed,
      }))
      .sort((a, b) => b.sessionID - a.sessionID);
  }
}
