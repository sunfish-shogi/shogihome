/* eslint-disable no-console */
import { LogDestination, getAppLogger, setLogDestinations } from "@/background/log.js";
import {
  setSessionRemoveDelay as setCSASessionRemoveDelay,
  login as csaLogin,
  logout as csaLogout,
  agree as csaAgree,
  doMove as csaMove,
  resign as csaResign,
  win as csaWin,
  stop as csaStop,
  setHandlers as setCSAHandlers,
} from "@/background/csa/index.js";
import {
  setSessionRemoveDelay as setUSISessionRemoveDelay,
  ready as usiReady,
  setOption as usiSetOption,
  go as usiGo,
  setHandlers as setUSIHandlers,
  setupPlayer as usiSetupPlayer,
  goPonder as usiGoPonder,
  ponderHit as usiPonderHit,
  goInfinite as usiGoInfinite,
  goMate as usiGoMate,
  stop as usiStop,
  gameover as usiGameover,
  quit as usiQuit,
} from "@/background/usi/index.js";
import { GameResult } from "@/common/game/result.js";
import { LogLevel, LogType } from "@/common/log.js";
import { USIEngine, USIEngineLaunchOptions } from "@/common/settings/usi.js";
import { Bridge } from "@/renderer/ipc/bridge.js";
import { Language, setLanguage, t } from "@/common/i18n/index.js";
import { USIEngineRestartEvent } from "@/background/usi/restartable.js";
import { BookFormat } from "@/common/book.js";

const bridge: Bridge = {
  // Core
  updateAppState(): void {
    // DO NOTHING
  },
  async fetchProcessArgs(): Promise<string> {
    return "null";
  },
  onClosable(): void {
    // Do Nothing
  },
  onClose(): void {
    // Do Nothing
  },
  onSendError(): void {
    // Do Nothing
  },
  onSendMessage(): void {
    // Do Nothing
  },
  onSendNotification(): void {
    // Do Nothing
  },
  onMenuEvent(): void {
    // Do Nothing
  },

  // Settings
  async loadAppSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  saveAppSettings(): void {
    throw new Error("This feature is not available on command line tool");
  },
  async loadBatchConversionSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveBatchConversionSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadResearchSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveResearchSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadAnalysisSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveAnalysisSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadGameSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveGameSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadCSAGameSettingsHistory(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveCSAGameSettingsHistory(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadMateSearchSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveMateSearchSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadBatchAnalysisSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveBatchAnalysisSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadUSIEngines(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveUSIEngines(): Promise<void> {
    // Do Nothing
  },
  async loadBookImportSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveBookImportSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  onUpdateAppSettings(): void {
    // Do Nothing
  },

  // Record File
  async showOpenRecordDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async showSaveRecordDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async showSaveMergedRecordDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async openRecord(): Promise<Uint8Array> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveRecord(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadRecordFileHistory(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  addRecordFileHistory(): void {
    // Do Nothing
  },
  async clearRecordFileHistory(): Promise<void> {
    // Do Nothing
  },
  async loadRecordFileHistoryContents(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveRecordFileBackup(): Promise<void> {
    // Do Nothing
  },
  async loadRecordFileBackup(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadRemoteTextFile(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async convertRecordFiles(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async listRecordFiles(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async recordIndexCall(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async openPrecedent(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  onUpdateRecordIndexStatus(): void {
    // Do Nothing
  },
  async showSelectSFENDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadSFENFile(): Promise<string[]> {
    throw new Error("This feature is not available on command line tool");
  },
  onOpenRecord(): void {
    // Do Nothing
  },

  // Next Move Problem Collection
  async showOpenNextMoveCollectionDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async showSaveNextMoveCollectionDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadNextMoveCollection(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveNextMoveCollection(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async loadNextMoveGenerationSettings(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveNextMoveGenerationSettings(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },

  // Book
  async showOpenBookDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async showSaveBookDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async clearBook(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async openBook(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async openBookAsNewSession(): Promise<number> {
    throw new Error("This feature is not available on command line tool");
  },
  async closeBookSession(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async saveBook(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async exportBook(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async getBookFormat(): Promise<BookFormat> {
    throw new Error("This feature is not available on command line tool");
  },
  async getBookInfo(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async searchBookMoves(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async searchBookEntry(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async updateBookMove(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async updateBookPositionComment(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async removeBookMove(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async updateBookMoveOrder(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async importBookMoves(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },

  // USI
  async showSelectUSIEngineDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async getUSIEngineInfo(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async getEngineIndex(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async listInstalledEnginePackages(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async fetchEnginePackageLicenses(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async installEnginePackage(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async cancelEnginePackageInstall(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async uninstallEnginePackage(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async getUSIEngineMetadata(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async sendUSIOptionButtonSignal(): Promise<void> {
    // Do Nothing
  },
  async usiLaunch(json: string, json2: string): Promise<number> {
    const engine = JSON.parse(json) as USIEngine;
    const options = JSON.parse(json2) as USIEngineLaunchOptions;
    return await usiSetupPlayer(engine, options);
  },
  async usiReady(sessionID: number): Promise<void> {
    return await usiReady(sessionID);
  },
  async usiSetOption(sessionID: number, name: string, value: string): Promise<void> {
    usiSetOption(sessionID, name, value);
  },
  async usiGo(sessionID: number, usi: string, timeStates: string): Promise<void> {
    usiGo(sessionID, usi, JSON.parse(timeStates));
  },
  async usiGoPonder(sessionID: number, usi: string, timeStatesJSON: string): Promise<void> {
    usiGoPonder(sessionID, usi, JSON.parse(timeStatesJSON));
  },
  async usiPonderHit(sessionID: number, timeStatesJSON: string): Promise<void> {
    usiPonderHit(sessionID, JSON.parse(timeStatesJSON));
  },
  async usiGoInfinite(sessionID: number, usi: string): Promise<void> {
    usiGoInfinite(sessionID, usi);
  },
  async usiGoMate(sessionID: number, usi: string, maxSeconds?: number): Promise<void> {
    usiGoMate(sessionID, usi, maxSeconds);
  },
  async usiStop(sessionID: number): Promise<void> {
    usiStop(sessionID);
  },
  async usiGameover(sessionID: number, result: GameResult): Promise<void> {
    usiGameover(sessionID, result);
  },
  async usiQuit(sessionID: number): Promise<void> {
    usiQuit(sessionID);
  },
  onUSIBestMove(): void {
    // Do Nothing
  },
  onUSICheckmate(): void {
    // Do Nothing
  },
  onUSICheckmateNotImplemented(): void {
    // Do Nothing
  },
  onUSICheckmateTimeout(): void {
    // Do Nothing
  },
  onUSINoMate(): void {
    // Do Nothing
  },
  onUSIUnexpectedClose(): void {
    // Do Nothing
  },
  onUSIInfo(): void {
    // Do Nothing
  },
  onEnginePackageInstallProgress(): void {
    // Do Nothing
  },

  // CSA
  async csaLogin(json: string): Promise<number> {
    return csaLogin(JSON.parse(json));
  },
  async csaLogout(sessionID: number): Promise<void> {
    csaLogout(sessionID);
  },
  async csaAgree(sessionID: number, gameID: string): Promise<void> {
    csaAgree(sessionID, gameID);
  },
  async csaMove(sessionID: number, move: string, score?: number, pv?: string): Promise<void> {
    csaMove(sessionID, move, score, pv);
  },
  async csaResign(sessionID: number): Promise<void> {
    csaResign(sessionID);
  },
  async csaWin(sessionID: number): Promise<void> {
    csaWin(sessionID);
  },
  async csaStop(sessionID: number): Promise<void> {
    csaStop(sessionID);
  },
  onCSAGameSummary(): void {
    // Do Nothing
  },
  onCSAReject(): void {
    // Do Nothing
  },
  onCSAStart(): void {
    // Do Nothing
  },
  onCSAMove(): void {
    // Do Nothing
  },
  onCSAGameResult(): void {
    // Do Nothing
  },
  onCSAClose(): void {
    // Do Nothing
  },

  // Sessions
  async collectSessionStates(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async setupPrompt(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async openPrompt() {
    throw new Error("This feature is not available on command line tool");
  },
  invokePromptCommand(): void {
    throw new Error("This feature is not available on command line tool");
  },
  onPromptCommand(): void {
    // Do Nothing
  },

  // Images
  async showSelectImageDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async cropPieceImage(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async exportCaptureAsPNG(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async exportCaptureAsJPEG(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  async copyCaptureToClipboard(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },

  // Layout
  async loadLayoutProfileList(): Promise<[string, string]> {
    throw new Error("This feature is not available on command line tool");
  },
  updateLayoutProfileList(): void {
    // Do Nothing
  },
  onUpdateLayoutProfile(): void {
    // Do Nothing
  },
  createDesktopShortcutForLayoutProfile(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },

  // Log
  openLogFile(): void {
    // Do Nothing
  },
  log(level: LogLevel, message: string): void {
    switch (level) {
      case LogLevel.DEBUG:
        console.debug(message);
        break;
      case LogLevel.INFO:
        console.log(message);
        break;
      case LogLevel.WARN:
        console.warn(message);
        break;
      case LogLevel.ERROR:
        console.error(message);
        break;
    }
  },

  // MISC
  async showSelectFileDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async showSelectDirectoryDialog(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  openExplorer() {
    throw new Error("This feature is not available on command line tool");
  },
  openParentDirectory() {
    throw new Error("This feature is not available on command line tool");
  },
  openWebBrowser() {
    throw new Error("This feature is not available on command line tool");
  },
  async getMachineSpec(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async isEncryptionAvailable(): Promise<boolean> {
    return false;
  },
  async getVersionStatus(): Promise<string> {
    throw new Error("This feature is not available on command line tool");
  },
  async checkUpdates(): Promise<void> {
    throw new Error("This feature is not available on command line tool");
  },
  getPathForFile() {
    throw new Error("This feature is not available on command line tool");
  },
  isWindowsStore(): boolean {
    return false;
  },
  onProgress(): void {
    // Do Nothing
  },
};

global.window = {
  ...global,
  electronShogiAPI: bridge,
} as unknown as Window & typeof globalThis;

type Config = {
  appLogFile: boolean;
  usiLogFile: boolean;
  csaLogFile: boolean;
  stdoutLog: boolean;
  logLevel: LogLevel;
  language: Language;
};

export function preload(config: Config) {
  setLanguage(config.language);

  const fileAndStdout: LogDestination[] = config.stdoutLog ? ["file", "stdout"] : ["file"];
  const appDestinations: LogDestination[] = config.appLogFile ? fileAndStdout : ["stdout"];
  const usiDestinations: LogDestination[] = config.usiLogFile ? fileAndStdout : ["stdout"];
  const csaDestinations: LogDestination[] = config.csaLogFile ? fileAndStdout : ["stdout"];
  setLogDestinations(LogType.APP, appDestinations, config.logLevel);
  setLogDestinations(LogType.USI, usiDestinations, config.logLevel);
  setLogDestinations(LogType.CSA, csaDestinations, config.logLevel);

  setUSISessionRemoveDelay(0);
  setCSASessionRemoveDelay(0);

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const usi = require("@/renderer/players/usi.js");
  setUSIHandlers({
    ...usi,
    onEngineProcessStats: () => {},
    sendPromptCommand: () => {},
    onUSIEngineRestart: (_: number, engineName: string, event: USIEngineRestartEvent) => {
      switch (event.type) {
        case "crashed":
          getAppLogger().warn(t.engineCrashedAndRestarting(engineName));
          break;
        case "restarted":
          getAppLogger().info(
            t.engineRestarted(engineName, Math.round(event.elapsedMs / 100) / 10),
          );
          break;
        case "failed":
          getAppLogger().error(`${t.failedToRestartEngine(engineName)}: ${event.error.message}`);
          break;
      }
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const csa = require("@/renderer/game/csa.js");
  setCSAHandlers({
    ...csa,
    sendPromptCommand: () => {},
    sendError: (error: Error) => {
      getAppLogger().error(error);
    },
  });

  process.on("uncaughtException", (e, origin) => {
    getAppLogger().error(new Error(`${origin} ${e}`));
  });
}
