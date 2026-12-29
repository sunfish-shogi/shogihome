import { CustomImageType } from "@/common/settings/image.js";
import { CommandType } from "@/common/advanced/command.js";
import { PromptTarget } from "@/common/advanced/prompt.js";
import { BookFormat } from "@/common/book";
import { MenuEvent } from "@/common/control/menu.js";
import { AppState, ResearchState } from "@/common/control/state.js";
import { RecordFileFormat } from "@/common/file/record";
import { CSAGameResult, CSASpecialMove } from "@/common/game/csa.js";
import { GameResult } from "@/common/game/result.js";
import { LogLevel, LogType } from "@/common/log.js";
import { RecordPatch } from "@/common/file/history.js";

export interface Bridge {
  // Core
  updateAppState(appState: AppState, researchState: ResearchState, busy: boolean): void;
  fetchProcessArgs(): Promise<string>;
  onClosable(): void;
  onClose(callback: (confirmations: string[]) => void): void;
  onSendError(callback: (e: string) => void): void;
  onSendMessage(callback: (json: string) => void): void;
  onSendNotification(callback: (message: string, url?: string) => void): void;
  onMenuEvent(callback: (event: MenuEvent) => void): void;

  // Settings
  loadAppSettings(): Promise<string>;
  saveAppSettings(settings: string): void;
  loadBatchConversionSettings(): Promise<string>;
  saveBatchConversionSettings(settings: string): Promise<void>;
  loadResearchSettings(): Promise<string>;
  saveResearchSettings(settings: string): Promise<void>;
  loadAnalysisSettings(): Promise<string>;
  saveAnalysisSettings(settings: string): Promise<void>;
  loadBatchAnalysisSettings(): Promise<string>;
  saveBatchAnalysisSettings(settings: string): Promise<void>;
  loadGameSettings(): Promise<string>;
  saveGameSettings(settings: string): Promise<void>;
  loadCSAGameSettingsHistory(): Promise<string>;
  saveCSAGameSettingsHistory(settings: string): Promise<void>;
  loadMateSearchSettings(): Promise<string>;
  saveMateSearchSettings(settings: string): Promise<void>;
  loadUSIEngines(): Promise<string>;
  saveUSIEngines(egneins: string): Promise<void>;
  loadBookImportSettings(): Promise<string>;
  saveBookImportSettings(json: string): Promise<void>;
  onUpdateAppSettings(callback: (json: string) => void): void;

  // Record File
  showOpenRecordDialog(formats: RecordFileFormat[]): Promise<string>;
  showSaveRecordDialog(defaultPath: string): Promise<string>;
  showSaveMergedRecordDialog(defaultPath: string): Promise<string>;
  openRecord(path: string): Promise<Uint8Array>;
  saveRecord(path: string, data: Uint8Array): Promise<void>;
  loadRecordFileHistory(): Promise<string>;
  addRecordFileHistory(path: string): void;
  clearRecordFileHistory(): Promise<void>;
  loadRecordFileHistoryContents(): Promise<string>;
  saveRecordFileBackup(kif: string, patch?: RecordPatch): Promise<void>;
  loadRecordFileBackup(name: string): Promise<string>;
  loadRemoteTextFile(url: string): Promise<string>;
  convertRecordFiles(json: string): Promise<string>;
  listRecordFiles(json: string): Promise<string>;
  recordIndexCall(method: string, json: string): Promise<string>;
  openPrecedent(searchId: number, index: number): Promise<void>;
  onUpdateRecordIndexStatus(callback: (json: string) => void): void;
  showSelectSFENDialog(lastPath: string): Promise<string>;
  loadSFENFile(path: string): Promise<string[]>;
  onOpenRecord(callback: (path: string) => void): void;

  // Next Move Problem Collection
  showOpenNextMoveCollectionDialog(): Promise<string>;
  showSaveNextMoveCollectionDialog(defaultPath: string): Promise<string>;
  loadNextMoveCollection(path: string): Promise<string>;
  saveNextMoveCollection(path: string, json: string): Promise<void>;
  loadNextMoveGenerationSettings(): Promise<string>;
  saveNextMoveGenerationSettings(json: string): Promise<void>;

  // Book
  showOpenBookDialog(): Promise<string>;
  showSaveBookDialog(session: number, targetFormat?: BookFormat): Promise<string>;
  openBook(session: number, path: string, json: string): Promise<void>;
  openBookAsNewSession(path: string, json: string): Promise<number>;
  closeBookSession(session: number): Promise<void>;
  saveBook(session: number, path: string): Promise<void>;
  exportBook(session: number, path: string, targetFormat: BookFormat): Promise<void>;
  clearBook(session: number, format?: BookFormat): Promise<void>;
  getBookFormat(session: number): Promise<BookFormat>;
  getBookInfo(session: number): Promise<string>;
  searchBookMoves(session: number, sfen: string): Promise<string>;
  searchBookEntry(session: number, sfen: string): Promise<string>;
  updateBookMove(session: number, sfen: string, move: string): Promise<void>;
  updateBookPositionComment(session: number, sfen: string, comment: string): Promise<void>;
  removeBookMove(session: number, sfen: string, usi: string): Promise<void>;
  updateBookMoveOrder(session: number, sfen: string, usi: string, order: number): Promise<void>;
  importBookMoves(session: number, json: string): Promise<string>;

  // USI
  showSelectUSIEngineDialog(): Promise<string>;
  getUSIEngineInfo(path: string, timeoutSeconds: number): Promise<string>;
  getEngineIndex(): Promise<string>;
  listInstalledEnginePackages(): Promise<string>;
  fetchEnginePackageLicenses(id: string): Promise<string>;
  installEnginePackage(id: string, timeoutSeconds: number): Promise<string>;
  cancelEnginePackageInstall(id: string): Promise<void>;
  uninstallEnginePackage(id: string, version: string): Promise<void>;
  getUSIEngineMetadata(path: string): Promise<string>;
  sendUSIOptionButtonSignal(path: string, name: string, timeoutSeconds: number): Promise<void>;
  usiLaunch(json: string, options: string): Promise<number>;
  usiReady(sessionID: number): Promise<void>;
  usiSetOption(sessionID: number, name: string, value: string): Promise<void>;
  usiGo(sessionID: number, usi: string, timeStatesJSON: string): Promise<void>;
  usiGoPonder(sessionID: number, usi: string, timeStatesJSON: string): Promise<void>;
  usiPonderHit(sessionID: number, timeStatesJSON: string): Promise<void>;
  usiGoInfinite(sessionID: number, usi: string): Promise<void>;
  usiGoMate(sessionID: number, usi: string, maxSeconds?: number): Promise<void>;
  usiStop(sessionID: number): Promise<void>;
  usiGameover(sessionID: number, result: GameResult): Promise<void>;
  usiQuit(sessionID: number): Promise<void>;
  onUSIBestMove(
    callback: (sessionID: number, usi: string, usiMove: string, ponder?: string) => void,
  ): void;
  onUSICheckmate(callback: (sessionID: number, usi: string, usiMoves: string[]) => void): void;
  onUSICheckmateNotImplemented(callback: (sessionID: number) => void): void;
  onUSICheckmateTimeout(callback: (sessionID: number, usi: string) => void): void;
  onUSINoMate(callback: (sessionID: number, usi: string) => void): void;
  onUSIUnexpectedClose(callback: (sessionID: number) => void): void;
  onUSIInfo(callback: (sessionID: number, usi: string, json: string) => void): void;
  onEnginePackageInstallProgress(callback: (json: string) => void): void;

  // CSA
  csaLogin(json: string): Promise<number>;
  csaLogout(sessionID: number): Promise<void>;
  csaAgree(sessionID: number, gameID: string): Promise<void>;
  csaMove(sessionID: number, move: string, score?: number, pv?: string): Promise<void>;
  csaResign(sessionID: number): Promise<void>;
  csaWin(sessionID: number): Promise<void>;
  csaStop(sessionID: number): Promise<void>;
  onCSAGameSummary(callback: (sessionID: number, gameSummary: string) => void): void;
  onCSAReject(callback: (sessionID: number) => void): void;
  onCSAStart(callback: (sessionID: number, playerStates: string) => void): void;
  onCSAMove(callback: (sessionID: number, mvoe: string, playerStates: string) => void): void;
  onCSAGameResult(
    callback: (sessionID: number, specialMove: CSASpecialMove, gameResult: CSAGameResult) => void,
  ): void;
  onCSAClose(callback: (sessionID: number) => void): void;

  // Sessions
  collectSessionStates(): Promise<string>;
  setupPrompt(target: PromptTarget, sessionID: number): Promise<string>;
  openPrompt(target: PromptTarget, sessionID: number, name: string): void;
  invokePromptCommand(
    target: PromptTarget,
    sessionID: number,
    type: CommandType,
    command: string,
  ): void;
  onPromptCommand(callback: (command: string) => void): void;

  // Images
  showSelectImageDialog(type: CustomImageType, defaultURL?: string): Promise<string>;
  cropPieceImage(srcURL: string, deleteMargin: boolean): Promise<string>;
  exportCaptureAsPNG(json: string): Promise<void>;
  exportCaptureAsJPEG(json: string): Promise<void>;
  copyCaptureToClipboard(json: string): Promise<void>;

  // Layout
  loadLayoutProfileList(): Promise<[string, string]>;
  updateLayoutProfileList(uri: string, profileList: string): void;
  onUpdateLayoutProfile(callback: (json: string | null) => void): void;
  createDesktopShortcutForLayoutProfile(uri: string, name: string): Promise<void>;

  // Log
  openLogFile(logType: LogType): void;
  log(level: LogLevel, message: string): void;

  // MISC
  showSelectFileDialog(): Promise<string>;
  showSelectDirectoryDialog(defaultPath?: string): Promise<string>;
  openExplorer(path: string): void;
  openParentDirectory(path: string): void;
  openWebBrowser(url: string): void;
  getMachineSpec(): Promise<string>;
  isEncryptionAvailable(): Promise<boolean>;
  getVersionStatus(): Promise<string>;
  checkUpdates(): Promise<void>;
  getPathForFile(file: File): string;
  isWindowsStore(): boolean;
  onProgress(callback: (progress: number) => void): void;
}
