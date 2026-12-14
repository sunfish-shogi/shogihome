import { CustomImageType } from "@/common/settings/image.js";
import {
  USIEngine,
  USIEngineLaunchOptions,
  USIEngineMetadata,
  USIEngines,
} from "@/common/settings/usi.js";
import { GameSettings } from "@/common/settings/game.js";
import { AppSettings } from "@/common/settings/app.js";
import { webAPI } from "./web.js";
import { hasMobileQueryParam } from "@/renderer/helpers/env.js";
import { ResearchSettings } from "@/common/settings/research.js";
import { AppState, ResearchState } from "@/common/control/state.js";
import { GameResult } from "@/common/game/result.js";
import { AnalysisSettings } from "@/common/settings/analysis.js";
import { LogLevel, LogType } from "@/common/log.js";
import { CSAGameSettingsHistory, CSAServerSettings } from "@/common/settings/csa.js";
import { Rect } from "@/common/assets/geometry.js";
import { MateSearchSettings } from "@/common/settings/mate.js";
import { BatchConversionSettings } from "@/common/settings/conversion.js";
import { BatchConversionResult } from "@/common/file/conversion.js";
import { RecordFileHistory, RecordPatch } from "@/common/file/history.js";
import { ListRecordFilesRequest, RecordFileFormat } from "@/common/file/record.js";
import { BatchAnalysisSettings } from "@/common/settings/batch_analysis.js";
import { VersionStatus } from "@/common/version.js";
import { MachineSpec, SessionStates } from "@/common/advanced/monitor.js";
import { PromptTarget } from "@/common/advanced/prompt.js";
import { CommandHistory, CommandType } from "@/common/advanced/command.js";
import { Bridge } from "./bridge.js";
import { TimeStates } from "@/common/game/time.js";
import { LayoutProfileList } from "@/common/settings/layout.js";
import {
  BookFormat,
  BookImportSummary,
  BookInfo,
  BookLoadingOptions,
  BookMove,
  BookPositionEntry,
} from "@/common/book.js";
import { BookImportSettings } from "@/common/settings/book.js";
import { ProcessArgs } from "@/common/ipc/process.js";
import {
  EngineIndex,
  EnginePackageInstallResult,
  EnginePackageLicense,
  InstalledEnginePackageInfo,
} from "@/common/wasm-engine/package.js";
import {
  NextMoveCollection,
  parseNextMoveCollection,
  serializeNextMoveCollection,
} from "@/common/nextmove/collection.js";
import { NextMoveGenerationSettings } from "@/common/settings/nextmove.js";
import {
  AddRecordIndexRootResult,
  PrecedentItem,
  PrecedentSearchSummary,
  RecordIndexFileError,
  RecordIndexRootOptions,
  RecordIndexStatus,
} from "@/common/record-index.js";

type AppInfo = {
  appVersion?: string;
  buildVersion?: string;
};

export interface API {
  // Core
  updateAppState(appState: AppState, researchState: ResearchState, busy: boolean): void;
  fetchProcessArgs(): Promise<ProcessArgs>;

  // Settings
  loadAppSettings(): Promise<AppSettings>;
  saveAppSettings(settings: AppSettings): void;
  loadBatchConversionSettings(): Promise<BatchConversionSettings>;
  saveBatchConversionSettings(settings: BatchConversionSettings): Promise<void>;
  loadResearchSettings(): Promise<ResearchSettings>;
  saveResearchSettings(settings: ResearchSettings): Promise<void>;
  loadAnalysisSettings(): Promise<AnalysisSettings>;
  saveAnalysisSettings(settings: AnalysisSettings): Promise<void>;
  loadBatchAnalysisSettings(): Promise<BatchAnalysisSettings>;
  saveBatchAnalysisSettings(settings: BatchAnalysisSettings): Promise<void>;
  loadGameSettings(): Promise<GameSettings>;
  saveGameSettings(settings: GameSettings): Promise<void>;
  loadCSAGameSettingsHistory(): Promise<CSAGameSettingsHistory>;
  saveCSAGameSettingsHistory(settings: CSAGameSettingsHistory): Promise<void>;
  loadMateSearchSettings(): Promise<MateSearchSettings>;
  saveMateSearchSettings(settings: MateSearchSettings): Promise<void>;
  loadUSIEngines(): Promise<USIEngines>;
  saveUSIEngines(usiEngines: USIEngines): Promise<void>;
  loadBookImportSettings(): Promise<BookImportSettings>;
  saveBookImportSettings(settings: BookImportSettings): Promise<void>;

  // Record File
  showOpenRecordDialog(formats: RecordFileFormat[]): Promise<string>;
  showSaveRecordDialog(defaultPath: string): Promise<string>;
  showSaveMergedRecordDialog(defaultPath: string): Promise<string>;
  openRecord(path: string): Promise<Uint8Array>;
  saveRecord(path: string, data: Uint8Array): Promise<void>;
  loadRecordFileHistory(): Promise<RecordFileHistory>;
  addRecordFileHistory(path: string): void;
  clearRecordFileHistory(): Promise<void>;
  loadRecordFileHistoryContents(): Promise<{ [id: string]: string }>;
  saveRecordFileBackup(kif: string, patch?: RecordPatch): Promise<void>;
  loadRecordFileBackup(name: string): Promise<string>;
  loadRemoteTextFile(url: string): Promise<string>;
  convertRecordFiles(settings: BatchConversionSettings): Promise<BatchConversionResult>;
  listRecordFiles(request: ListRecordFilesRequest): Promise<string[]>;

  // Record Index (前例検索)
  getRecordIndexStatus(): Promise<RecordIndexStatus>;
  getRecordIndexErrors(rootId: string): Promise<RecordIndexFileError[]>;
  addRecordIndexRoot(
    path: string,
    options: RecordIndexRootOptions,
    replaceInner: boolean,
  ): Promise<AddRecordIndexRootResult>;
  removeRecordIndexRoot(rootId: string): Promise<void>;
  setRecordIndexRootOptions(rootId: string, options: RecordIndexRootOptions): Promise<void>;
  rescanRecordIndexRoot(rootId: string): Promise<void>;
  /** 前例タブを表示したときの自動更新 (前回のスキャンから一定時間が経っていれば簡易スキャン) */
  requestRecordIndexAutoUpdate(): Promise<void>;
  /** 中断された場合は undefined を返す */
  /** paneID は前例の部品ごとの ID (部品ごとに検索セッションを持つ) */
  searchPrecedents(sfen: string, paneID: string): Promise<PrecedentSearchSummary | undefined>;
  getPrecedentPage(searchId: number, offset: number, limit: number): Promise<PrecedentItem[]>;
  cancelPrecedentSearch(paneID: string): Promise<void>;
  /** 前例の棋譜を、該当する手数で新しい ShogiHome で開く */
  openPrecedent(searchId: number, index: number): Promise<void>;
  showSelectSFENDialog(lastPath: string): Promise<string>;
  loadSFENFile(path: string): Promise<string[]>;

  // Next Move Problem Collection
  showOpenNextMoveCollectionDialog(): Promise<string>;
  showSaveNextMoveCollectionDialog(defaultPath: string): Promise<string>;
  loadNextMoveCollection(path: string): Promise<NextMoveCollection>;
  saveNextMoveCollection(path: string, collection: NextMoveCollection): Promise<void>;
  loadNextMoveGenerationSettings(): Promise<NextMoveGenerationSettings>;
  saveNextMoveGenerationSettings(settings: NextMoveGenerationSettings): Promise<void>;

  // Book
  showOpenBookDialog(): Promise<string>;
  showSaveBookDialog(session: number, targetFormat?: BookFormat): Promise<string>;
  openBook(session: number, path: string, options: BookLoadingOptions): Promise<void>;
  openBookAsNewSession(path: string, options: BookLoadingOptions): Promise<number>;
  closeBookSession(session: number): Promise<void>;
  saveBook(session: number, path: string): Promise<void>;
  exportBook(session: number, path: string, targetFormat: BookFormat): Promise<void>;
  clearBook(session: number, format?: BookFormat): Promise<void>;
  getBookFormat(session: number): Promise<BookFormat>;
  getBookInfo(session: number): Promise<BookInfo>;
  searchBookMoves(session: number, sfen: string): Promise<BookMove[]>;
  searchBookEntry(session: number, sfen: string): Promise<BookPositionEntry | null>;
  updateBookMove(session: number, sfen: string, move: BookMove): Promise<void>;
  updateBookPositionComment(session: number, sfen: string, comment: string): Promise<void>;
  removeBookMove(session: number, sfen: string, usi: string): Promise<void>;
  updateBookMoveOrder(session: number, sfen: string, usi: string, order: number): Promise<void>;
  importBookMoves(session: number, settings: BookImportSettings): Promise<BookImportSummary>;

  // USI
  showSelectUSIEngineDialog(): Promise<string>;
  getUSIEngineInfo(path: string, timeoutSeconds: number): Promise<USIEngine>;
  getEngineIndex(): Promise<EngineIndex>;
  listInstalledEnginePackages(): Promise<InstalledEnginePackageInfo[]>;
  fetchEnginePackageLicenses(id: string): Promise<EnginePackageLicense[]>;
  installEnginePackage(id: string, timeoutSeconds: number): Promise<EnginePackageInstallResult>;
  cancelEnginePackageInstall(id: string): Promise<void>;
  uninstallEnginePackage(id: string, version: string): Promise<void>;
  getUSIEngineMetadata(path: string): Promise<USIEngineMetadata>;
  sendUSIOptionButtonSignal(path: string, name: string, timeoutSeconds: number): Promise<void>;
  usiLaunch(engine: USIEngine, options?: USIEngineLaunchOptions): Promise<number>;
  usiReady(sessionID: number): Promise<void>;
  usiSetOption(sessionID: number, name: string, value: string): Promise<void>;
  usiGo(sessionID: number, usi: string, timeStates: TimeStates): Promise<void>;
  usiGoPonder(sessionID: number, usi: string, timeStates: TimeStates): Promise<void>;
  usiPonderHit(sessionID: number, timeStates: TimeStates): Promise<void>;
  usiGoInfinite(sessionID: number, usi: string): Promise<void>;
  usiGoMate(sessionID: number, usi: string, maxSeconds?: number): Promise<void>;
  usiStop(sessionID: number): Promise<void>;
  usiGameover(sessionID: number, result: GameResult): Promise<void>;
  usiQuit(sessionID: number): Promise<void>;

  // CSA
  csaLogin(settings: CSAServerSettings): Promise<number>;
  csaLogout(sessionID: number): Promise<void>;
  csaAgree(sessionID: number, gameID: string): Promise<void>;
  csaMove(sessionID: number, move: string, score?: number, pv?: string): Promise<void>;
  csaResign(sessionID: number): Promise<void>;
  csaWin(sessionID: number): Promise<void>;
  csaStop(sessionID: number): Promise<void>;

  // Sessions
  collectSessionStates(): Promise<SessionStates>;
  setupPrompt(target: PromptTarget, sessionID: number): Promise<CommandHistory>;
  openPrompt(target: PromptTarget, sessionID: number, name: string): void;
  invokePromptCommand(
    target: PromptTarget,
    sessionID: number,
    type: CommandType,
    command: string,
  ): void;

  // Images
  showSelectImageDialog(type: CustomImageType, defaultURL?: string): Promise<string>;
  cropPieceImage(srcURL: string, deleteMargin: boolean): Promise<string>;
  exportCaptureAsPNG(rect: Rect): Promise<void>;
  exportCaptureAsJPEG(rect: Rect): Promise<void>;
  copyCaptureToClipboard(rect: Rect): Promise<void>;

  // Layout
  loadLayoutProfileList(): Promise<[string, LayoutProfileList]>;
  updateLayoutProfileList(uri: string, profileList: LayoutProfileList): void;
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
  getMachineSpec(): Promise<MachineSpec>;
  isEncryptionAvailable(): Promise<boolean>;
  getVersionStatus(): Promise<VersionStatus>;
  checkUpdates(): Promise<void>;
  onSendNotification(callback: (message: string, url?: string) => void): void;
  getPathForFile(file: File): string;
}

interface ExtendedWindow extends Window {
  electronShogi?: AppInfo;
  electronShogiAPI?: Bridge;
}

function getWindowObject(): ExtendedWindow {
  return window as unknown as ExtendedWindow;
}

export const appInfo: AppInfo = getWindowObject().electronShogi || {};

export const bridge: Bridge = getWindowObject().electronShogiAPI || webAPI;

const api: API = {
  ...bridge,

  // Core
  async fetchProcessArgs(): Promise<ProcessArgs> {
    return JSON.parse(await bridge.fetchProcessArgs());
  },

  // Settings
  async loadAppSettings(): Promise<AppSettings> {
    return JSON.parse(await bridge.loadAppSettings());
  },
  saveAppSettings(settings: AppSettings): void {
    bridge.saveAppSettings(JSON.stringify(settings));
  },
  async loadBatchConversionSettings(): Promise<BatchConversionSettings> {
    return JSON.parse(await bridge.loadBatchConversionSettings());
  },
  saveBatchConversionSettings(settings: BatchConversionSettings): Promise<void> {
    return bridge.saveBatchConversionSettings(JSON.stringify(settings));
  },
  async loadResearchSettings(): Promise<ResearchSettings> {
    return JSON.parse(await bridge.loadResearchSettings());
  },
  saveResearchSettings(settings: ResearchSettings): Promise<void> {
    return bridge.saveResearchSettings(JSON.stringify(settings));
  },
  async loadAnalysisSettings(): Promise<AnalysisSettings> {
    return JSON.parse(await bridge.loadAnalysisSettings());
  },
  saveAnalysisSettings(settings: AnalysisSettings): Promise<void> {
    return bridge.saveAnalysisSettings(JSON.stringify(settings));
  },
  async loadBatchAnalysisSettings(): Promise<BatchAnalysisSettings> {
    return JSON.parse(await bridge.loadBatchAnalysisSettings());
  },
  saveBatchAnalysisSettings(settings: BatchAnalysisSettings): Promise<void> {
    return bridge.saveBatchAnalysisSettings(JSON.stringify(settings));
  },
  async loadGameSettings(): Promise<GameSettings> {
    return JSON.parse(await bridge.loadGameSettings());
  },
  saveGameSettings(settings: GameSettings): Promise<void> {
    return bridge.saveGameSettings(JSON.stringify(settings));
  },
  async loadCSAGameSettingsHistory(): Promise<CSAGameSettingsHistory> {
    return JSON.parse(await bridge.loadCSAGameSettingsHistory());
  },
  saveCSAGameSettingsHistory(settings: CSAGameSettingsHistory): Promise<void> {
    return bridge.saveCSAGameSettingsHistory(JSON.stringify(settings));
  },
  async loadMateSearchSettings(): Promise<MateSearchSettings> {
    return JSON.parse(await bridge.loadMateSearchSettings());
  },
  saveMateSearchSettings(settings: MateSearchSettings): Promise<void> {
    return bridge.saveMateSearchSettings(JSON.stringify(settings));
  },
  async loadRecordFileHistory(): Promise<RecordFileHistory> {
    return JSON.parse(await bridge.loadRecordFileHistory());
  },
  async loadRecordFileHistoryContents(): Promise<{ [id: string]: string }> {
    return JSON.parse(await bridge.loadRecordFileHistoryContents());
  },
  async loadUSIEngines(): Promise<USIEngines> {
    return new USIEngines(await bridge.loadUSIEngines());
  },
  saveUSIEngines(usiEngines: USIEngines): Promise<void> {
    return bridge.saveUSIEngines(usiEngines.json);
  },
  async loadBookImportSettings(): Promise<BookImportSettings> {
    return JSON.parse(await bridge.loadBookImportSettings());
  },
  saveBookImportSettings(settings: BookImportSettings): Promise<void> {
    return bridge.saveBookImportSettings(JSON.stringify(settings));
  },

  // Record File
  async convertRecordFiles(settings: BatchConversionSettings): Promise<BatchConversionResult> {
    return JSON.parse(await bridge.convertRecordFiles(JSON.stringify(settings)));
  },
  async listRecordFiles(request: ListRecordFilesRequest): Promise<string[]> {
    return JSON.parse(await bridge.listRecordFiles(JSON.stringify(request)));
  },

  // Record Index
  async getRecordIndexStatus(): Promise<RecordIndexStatus> {
    return JSON.parse(await bridge.recordIndexCall("getStatus", "[]"));
  },
  async getRecordIndexErrors(rootId: string): Promise<RecordIndexFileError[]> {
    return JSON.parse(await bridge.recordIndexCall("getErrors", JSON.stringify([rootId])));
  },
  async addRecordIndexRoot(
    path: string,
    options: RecordIndexRootOptions,
    replaceInner: boolean,
  ): Promise<AddRecordIndexRootResult> {
    return JSON.parse(
      await bridge.recordIndexCall("addRoot", JSON.stringify([path, options, replaceInner])),
    );
  },
  async removeRecordIndexRoot(rootId: string): Promise<void> {
    await bridge.recordIndexCall("removeRoot", JSON.stringify([rootId]));
  },
  async setRecordIndexRootOptions(rootId: string, options: RecordIndexRootOptions): Promise<void> {
    await bridge.recordIndexCall("setRootOptions", JSON.stringify([rootId, options]));
  },
  async rescanRecordIndexRoot(rootId: string): Promise<void> {
    await bridge.recordIndexCall("rescan", JSON.stringify([rootId]));
  },
  async requestRecordIndexAutoUpdate(): Promise<void> {
    await bridge.recordIndexCall("scheduleAutoUpdates", "[]");
  },
  async searchPrecedents(
    sfen: string,
    paneID: string,
  ): Promise<PrecedentSearchSummary | undefined> {
    const json = await bridge.recordIndexCall("search", JSON.stringify([sfen, paneID]));
    return json ? JSON.parse(json) : undefined;
  },
  async getPrecedentPage(
    searchId: number,
    offset: number,
    limit: number,
  ): Promise<PrecedentItem[]> {
    return JSON.parse(
      await bridge.recordIndexCall("getPage", JSON.stringify([searchId, offset, limit])),
    );
  },
  async cancelPrecedentSearch(paneID: string): Promise<void> {
    await bridge.recordIndexCall("cancelSearch", JSON.stringify([paneID]));
  },
  openPrecedent(searchId: number, index: number): Promise<void> {
    return bridge.openPrecedent(searchId, index);
  },

  // Next Move Problem Collection
  async loadNextMoveCollection(path: string): Promise<NextMoveCollection> {
    return parseNextMoveCollection(await bridge.loadNextMoveCollection(path));
  },
  saveNextMoveCollection(path: string, collection: NextMoveCollection): Promise<void> {
    return bridge.saveNextMoveCollection(path, serializeNextMoveCollection(collection));
  },
  async loadNextMoveGenerationSettings(): Promise<NextMoveGenerationSettings> {
    return JSON.parse(await bridge.loadNextMoveGenerationSettings());
  },
  saveNextMoveGenerationSettings(settings: NextMoveGenerationSettings): Promise<void> {
    return bridge.saveNextMoveGenerationSettings(JSON.stringify(settings));
  },

  // Book
  async getBookFormat(session: number): Promise<BookFormat> {
    return await bridge.getBookFormat(session);
  },
  async getBookInfo(session: number): Promise<BookInfo> {
    return JSON.parse(await bridge.getBookInfo(session));
  },
  openBook(session: number, path: string, options: BookLoadingOptions): Promise<void> {
    return bridge.openBook(session, path, JSON.stringify(options));
  },
  async openBookAsNewSession(path: string, options: BookLoadingOptions): Promise<number> {
    return await bridge.openBookAsNewSession(path, JSON.stringify(options));
  },
  async searchBookMoves(session: number, sfen: string): Promise<BookMove[]> {
    return JSON.parse(await bridge.searchBookMoves(session, sfen));
  },
  async searchBookEntry(session: number, sfen: string): Promise<BookPositionEntry | null> {
    return JSON.parse(await bridge.searchBookEntry(session, sfen));
  },
  updateBookMove(session: number, sfen: string, move: BookMove): Promise<void> {
    return bridge.updateBookMove(session, sfen, JSON.stringify(move));
  },
  async importBookMoves(session: number, settings: BookImportSettings): Promise<BookImportSummary> {
    return JSON.parse(await bridge.importBookMoves(session, JSON.stringify(settings)));
  },

  // USI
  async getUSIEngineInfo(path: string, timeoutSeconds: number): Promise<USIEngine> {
    const engine = await bridge.getUSIEngineInfo(path, timeoutSeconds);
    return JSON.parse(engine);
  },
  async getEngineIndex(): Promise<EngineIndex> {
    return JSON.parse(await bridge.getEngineIndex());
  },
  async listInstalledEnginePackages(): Promise<InstalledEnginePackageInfo[]> {
    return JSON.parse(await bridge.listInstalledEnginePackages());
  },
  async fetchEnginePackageLicenses(id: string): Promise<EnginePackageLicense[]> {
    return JSON.parse(await bridge.fetchEnginePackageLicenses(id));
  },
  async installEnginePackage(
    id: string,
    timeoutSeconds: number,
  ): Promise<EnginePackageInstallResult> {
    return JSON.parse(await bridge.installEnginePackage(id, timeoutSeconds));
  },
  async getUSIEngineMetadata(path: string): Promise<USIEngineMetadata> {
    const metadata = await bridge.getUSIEngineMetadata(path);
    return JSON.parse(metadata);
  },
  usiLaunch(engine: USIEngine, options?: USIEngineLaunchOptions): Promise<number> {
    return bridge.usiLaunch(JSON.stringify(engine), JSON.stringify(options || {}));
  },
  usiReady(sessionID: number): Promise<void> {
    return bridge.usiReady(sessionID);
  },
  usiGo(sessionID: number, usi: string, timeStates: TimeStates): Promise<void> {
    return bridge.usiGo(sessionID, usi, JSON.stringify(timeStates));
  },
  usiGoPonder(sessionID: number, usi: string, timeStates: TimeStates): Promise<void> {
    return bridge.usiGoPonder(sessionID, usi, JSON.stringify(timeStates));
  },
  usiPonderHit(sessionID, timeStates) {
    return bridge.usiPonderHit(sessionID, JSON.stringify(timeStates));
  },

  // CSA
  csaLogin(settings: CSAServerSettings): Promise<number> {
    return bridge.csaLogin(JSON.stringify(settings));
  },

  // Sessions
  async collectSessionStates(): Promise<SessionStates> {
    return JSON.parse(await bridge.collectSessionStates());
  },
  async setupPrompt(target: PromptTarget, sessionID: number): Promise<CommandHistory> {
    return JSON.parse(await bridge.setupPrompt(target, sessionID));
  },

  // Images
  exportCaptureAsPNG(rect: Rect): Promise<void> {
    return bridge.exportCaptureAsPNG(rect.json);
  },
  exportCaptureAsJPEG(rect: Rect): Promise<void> {
    return bridge.exportCaptureAsJPEG(rect.json);
  },
  copyCaptureToClipboard(rect: Rect): Promise<void> {
    return bridge.copyCaptureToClipboard(rect.json);
  },

  // Layout
  async loadLayoutProfileList(): Promise<[string, LayoutProfileList]> {
    const [uri, json] = await bridge.loadLayoutProfileList();
    return [uri, JSON.parse(json)];
  },
  updateLayoutProfileList(uri: string, profileList: LayoutProfileList): void {
    bridge.updateLayoutProfileList(uri, JSON.stringify(profileList));
  },

  // MISC
  async getMachineSpec(): Promise<MachineSpec> {
    return JSON.parse(await bridge.getMachineSpec());
  },
  async getVersionStatus(): Promise<VersionStatus> {
    return JSON.parse(await bridge.getVersionStatus());
  },
  async checkUpdates(): Promise<void> {
    await bridge.checkUpdates();
  },
};

export default api;

export function isNative(): boolean {
  return !!getWindowObject().electronShogiAPI;
}

/**
 * APPX (Microsoft Store) パッケージとして実行されているかどうか。
 */
export function isWindowsStore(): boolean {
  return bridge.isWindowsStore();
}

export function isMobileWebApp(): boolean {
  if (isNative()) {
    return false;
  }
  return hasMobileQueryParam();
}
