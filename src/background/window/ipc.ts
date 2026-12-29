import {
  BrowserWindow,
  dialog,
  FileFilter,
  ipcMain,
  powerSaveBlocker,
  shell,
  WebContents,
} from "electron";
import { Background, Renderer } from "@/common/ipc/channel.js";
import path from "node:path";
import { promises as fs } from "node:fs";
import url from "node:url";
import {
  loadAnalysisSettings,
  loadAppSettings,
  loadBatchAnalysisSettings,
  loadBatchConversionSettings,
  loadBookImportSettings,
  loadCSAGameSettingsHistory,
  loadGameSettings,
  loadLayoutProfileList,
  loadMateSearchSettings,
  loadNextMoveGenerationSettings,
  loadResearchSettings,
  loadUSIEngines,
  saveAnalysisSettings,
  saveAppSettings,
  saveBatchAnalysisSettings,
  saveBatchConversionSettings,
  saveBookImportSettings,
  saveCSAGameSettingsHistory,
  saveGameSettings,
  saveLayoutProfileList,
  saveMateSearchSettings,
  saveNextMoveGenerationSettings,
  saveResearchSettings,
  saveUSIEngines,
} from "@/background/settings.js";
import { USIEngine, USIEngineLaunchOptions, USIEngines } from "@/common/settings/usi.js";
import { MenuEvent } from "@/common/control/menu.js";
import { USIInfoCommand } from "@/common/game/usi.js";
import { AppState, isEngineBusy, ResearchState } from "@/common/control/state.js";
import {
  gameover as usiGameover,
  getUSIEngineInfo as usiGetUSIEngineInfo,
  setOption as usiSetOption,
  go as usiGo,
  goPonder as usiGoPonder,
  goInfinite as usiGoInfinite,
  goMate as usiGoMate,
  ponderHit as usiPonderHit,
  quit as usiQuit,
  sendOptionButtonSignal as usiSendOptionButtonSignal,
  setupPlayer as usiSetupPlayer,
  ready as usiReady,
  stop as usiStop,
  collectSessionStates as collectUSISessionStates,
  getCommandHistory as getUSICommandHistory,
  invokeCommand as invokeUSICommand,
  setHandlers as setUSIHandlers,
} from "@/background/usi/index.js";
import {
  cancelEnginePackageInstall,
  getEngineIndex,
  fetchEnginePackageLicenses,
  installEnginePackage,
  listInstalledEnginePackages,
  uninstallEnginePackage,
} from "@/background/usi/wasm/install.js";
import { GameResult } from "@/common/game/result.js";
import { LogLevel, LogType } from "@/common/log.js";
import { getAppLogger, getFilePath as getLogFilePath } from "@/background/log.js";
import {
  login as csaLogin,
  logout as csaLogout,
  agree as csaAgree,
  doMove as csaDoMove,
  resign as csaResign,
  win as csaWin,
  stop as csaStop,
  collectSessionStates as collectCSASessionStates,
  getCommandHistory as getCSACommandHistory,
  invokeCommand as invokeCSACommand,
  setHandlers,
} from "@/background/csa/index.js";
import {
  CSAGameResult,
  CSAGameSummary,
  CSAPlayerStates,
  CSASpecialMove,
} from "@/common/game/csa.js";
import { CSAServerSettings } from "@/common/settings/csa.js";
import { isEncryptionAvailable } from "@/background/helpers/encrypt.js";
import { validateIPCSender } from "@/background/security/ipc.js";
import { t } from "@/common/i18n/index.js";
import { Rect } from "@/common/assets/geometry.js";
import {
  copyCaptureToClipboard,
  exportCaptureJPEG,
  exportCapturePNG,
} from "@/background/image/capture.js";
import { cropPieceImage } from "@/background/image/cropper.js";
import { getRelativeEnginePath, resolveEnginePath } from "@/background/usi/path.js";
import { fileURLToPath, validateWebURL } from "@/background/helpers/url.js";
import { AppSettings, AppSettingsUpdate, TextDecodingRule } from "@/common/settings/app.js";
import { CustomImageType, getCustomImageExtensions } from "@/common/settings/image.js";
import { convertRecordFiles } from "@/background/file/conversion.js";
import { listRecordFiles } from "@/background/file/list.js";
import { BatchConversionSettings, DestinationType } from "@/common/settings/conversion.js";
import {
  addHistory,
  clearHistory,
  getHistory,
  loadBackup,
  loadUserFileContents,
  saveBackup,
} from "@/background/file/history.js";
import { getAppPath } from "@/background/proc/path-electron.js";
import { isSupportedRecordFilePath } from "@/background/file/extensions.js";
import { checkUpdatesManually, readStatus as readVersionStatus } from "@/background/version.js";
import { SessionStates } from "@/common/advanced/monitor.js";
import { createCommandWindow } from "./prompt.js";
import { PromptTarget } from "@/common/advanced/prompt.js";
import { Command, CommandType } from "@/common/advanced/command.js";
import { fetch } from "@/background/helpers/http.js";
import * as uri from "@/common/uri.js";
import { openPath } from "@/background/helpers/electron.js";
import {
  clearBook,
  closeBookSession,
  exportBook,
  getBookFormat,
  getBookInfo,
  importBookMoves,
  isBookUnsaved,
  openBook,
  openBookAsNewSession,
  removeBookMove,
  saveBook,
  searchBookEntry,
  searchBookMoves,
  updateBookMove,
  updateBookMoveOrder,
  updateBookPositionComment,
} from "@/background/book/index.js";
import { BookFormat, BookLoadingOptions, BookMove, defaultBookSession } from "@/common/book.js";
import { Message } from "@/common/message.js";
import { ListRecordFilesRequest, RecordFileFormat } from "@/common/file/record.js";
import { LayoutProfileList } from "@/common/settings/layout.js";
import { ProcessArgs } from "@/common/ipc/process.js";
import { createDesktopShortcut } from "@/background/file/shortcuts.js";
import { escapeFileName } from "@/common/file/path.js";
import { collectOSState, getMachineSpec } from "@/background/proc/state.js";
import { loadUSIEngineMeta } from "@/background/usi/metadata.js";
import { USIEngineRestartEvent } from "@/background/usi/restartable.js";
import { Lazy } from "@/common/helpers/lazy.js";
import { USIEngineStatsEntry } from "@/background/stats/types.js";
import { updateUSIEngineStats } from "@/background/stats/persistence.js";
import { getRecordIndexHost } from "@/background/record-index/process.js";
import { RecordIndexMethod } from "@/background/record-index/protocol.js";
import { openPrecedentInNewInstance, verifyPrecedent } from "@/background/record-index/open.js";
import { RecordPatch } from "@/common/file/history.js";

const isWindows = process.platform === "win32";

let mainWindow: BrowserWindow;
let appState = AppState.NORMAL;
let closable = false;

export function setupIPC(win: BrowserWindow): void {
  mainWindow = win;
}

getRecordIndexHost().onStatus((status) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(Renderer.UPDATE_RECORD_INDEX_STATUS, JSON.stringify(status));
  }
});

export function getAppState(): AppState {
  return appState;
}

export function isClosable(): boolean {
  return closable;
}

let processArgs: ProcessArgs = {};
let layoutURI = uri.ES_STANDARD_LAYOUT_PROFILE;

export function setProcessArgs(args: ProcessArgs) {
  processArgs = args;
  if (args.layoutProfile) {
    layoutURI = args.layoutProfile.uri;
  }
}

ipcMain.handle(Background.FETCH_PROCESS_ARGS, (event) => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(processArgs);
});

const onUpdateAppStateHandlers: ((state: AppState, busy: boolean) => void)[] = [];

export function onUpdateAppState(handler: (state: AppState, busy: boolean) => void): void {
  onUpdateAppStateHandlers.push(handler);
}

ipcMain.on(
  Background.UPDATE_APP_STATE,
  (event, state: AppState, researchState: ResearchState, busy: boolean) => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug(
      `change app state: AppState=${state} ResearchState=${researchState} BusyState=${busy}`,
    );
    appState = state;
    getRecordIndexHost().setEngineBusy(isEngineBusy(state, researchState));
    for (const handler of onUpdateAppStateHandlers) {
      handler(state, busy);
    }
  },
);

ipcMain.on(Background.OPEN_EXPLORER, async (event, targetPath: string) => {
  validateIPCSender(event.senderFrame);
  try {
    const fullPath = resolveEnginePath(targetPath);
    const stats = await fs.stat(fullPath);
    if (stats.isDirectory()) {
      await openPath(fullPath);
    } else {
      await openPath(path.dirname(fullPath));
    }
  } catch {
    sendError(new Error(t.failedToOpenDirectory(targetPath)));
  }
});

ipcMain.on(Background.OPEN_PARENT_DIRECTORY, async (event, filePath: string) => {
  validateIPCSender(event.senderFrame);
  // ファイル自体が存在しなくても親ディレクトリが存在すれば開く。
  const dirPath = path.dirname(filePath);
  try {
    await openPath(dirPath);
  } catch {
    sendError(new Error(t.failedToOpenDirectory(dirPath)));
  }
});

ipcMain.on(Background.OPEN_WEB_BROWSER, (event, url: string) => {
  validateIPCSender(event.senderFrame);
  try {
    validateWebURL(url);
  } catch (e) {
    sendError(e as Error);
    return;
  }
  getAppLogger().debug(`open web browser: ${url}`);
  shell.openExternal(url);
});

ipcMain.handle(
  Background.SHOW_OPEN_RECORD_DIALOG,
  async (event, formats: RecordFileFormat[]): Promise<string> => {
    validateIPCSender(event.senderFrame);
    const appSettings = await loadAppSettings();
    getAppLogger().debug("show open-record dialog");
    const ret = await showOpenDialog(["openFile"], appSettings.lastRecordFilePath, [
      {
        name: t.recordFile,
        extensions: formats.map((format) => format.slice(1)),
      },
    ]);
    if (ret) {
      updateAppSettings({ lastRecordFilePath: ret });
    }
    return ret;
  },
);

ipcMain.handle(Background.OPEN_RECORD, async (event, path: string) => {
  validateIPCSender(event.senderFrame);
  if (!isSupportedRecordFilePath(path)) {
    throw new Error(t.fileExtensionNotSupported);
  }
  getAppLogger().debug(`open record: ${path}`);
  return fs.readFile(path);
});

async function showOpenDialog(
  properties: ("openFile" | "createDirectory" | "openDirectory" | "noResolveAliases")[],
  defaultPath?: string,
  filters?: FileFilter[],
  buttonLabel?: string,
): Promise<string> {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) {
    throw new Error("Failed to open dialog by unexpected error.");
  }
  const ret = await dialog.showOpenDialog(win, {
    defaultPath,
    properties,
    filters,
    buttonLabel,
  });
  getAppLogger().debug(`open dialog result: ${JSON.stringify(ret)}`);
  if (ret.canceled || ret.filePaths.length !== 1) {
    return "";
  }
  return ret.filePaths[0];
}

// NOTE: This function mutates filters.
async function showSaveDialog(
  defaultPath: string,
  filters: FileFilter[],
  buttonLabel?: string,
): Promise<string> {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) {
    throw new Error("failed to open dialog by unexpected error.");
  }
  filters.sort((lhs, rhs) => {
    return defaultPath.endsWith("." + lhs.extensions[0])
      ? -1
      : defaultPath.endsWith("." + rhs.extensions[0])
        ? 1
        : 0;
  });
  getAppLogger().debug("show save dialog");
  const ret = await dialog.showSaveDialog(win, {
    defaultPath: defaultPath,
    properties: ["createDirectory", "showOverwriteConfirmation"],
    filters,
    buttonLabel,
  });
  getAppLogger().debug(`save dialog result: ${JSON.stringify(ret)}`);
  return (!ret.canceled && ret.filePath) || "";
}

ipcMain.handle(
  Background.SHOW_SAVE_RECORD_DIALOG,
  async (event, defaultPath: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    const win = BrowserWindow.getFocusedWindow();
    if (!win) {
      throw new Error("failed to open dialog by unexpected error.");
    }
    const appSettings = await loadAppSettings();
    const KIFEncoding = appSettings.useUTF8ForKifAndKi2 ? "UTF-8" : "Shift_JIS";
    const filters = [
      { name: `KIF (${KIFEncoding})`, extensions: ["kif"] },
      { name: "KIFU (UTF-8)", extensions: ["kifu"] },
      { name: `KI2 (${KIFEncoding})`, extensions: ["ki2"] },
      { name: "KI2U (UTF-8)", extensions: ["ki2u"] },
      { name: "CSA", extensions: ["csa"] },
      { name: "JSON Kifu Format", extensions: ["jkf"] },
    ];
    const result = await showSaveDialog(
      path.resolve(path.dirname(appSettings.lastRecordFilePath), defaultPath),
      filters,
    );
    if (result) {
      updateAppSettings({ lastRecordFilePath: result });
    }
    return result;
  },
);

ipcMain.handle(
  Background.SAVE_RECORD,
  async (event, filePath: string, data: Uint8Array): Promise<void> => {
    validateIPCSender(event.senderFrame);
    if (!isSupportedRecordFilePath(filePath)) {
      throw new Error(t.fileExtensionNotSupported);
    }
    getAppLogger().debug(`save record: ${filePath} (${data.length} bytes)`);
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(filePath, data);
    // 棋譜インデクスに反映する (保存処理そのものには影響させない)
    getRecordIndexHost().callIfRunning("notifySaved", path.resolve(filePath));
  },
);

ipcMain.handle(Background.SHOW_SELECT_FILE_DIALOG, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  const win = BrowserWindow.getFocusedWindow();
  if (!win) {
    throw new Error("failed to open dialog by unexpected error.");
  }
  const appSettings = await loadAppSettings();
  getAppLogger().debug("show select-file dialog");
  const ret = await showOpenDialog(["openFile"], appSettings.lastOtherFilePath);
  if (ret) {
    updateAppSettings({ lastOtherFilePath: ret });
  }
  return ret;
});

ipcMain.handle(
  Background.SHOW_SELECT_DIRECTORY_DIALOG,
  async (event, defaultPath?: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("show select-directory dialog");
    const ret = await showOpenDialog(["createDirectory", "openDirectory"], defaultPath);
    return ret;
  },
);

ipcMain.handle(
  Background.SHOW_SELECT_IMAGE_DIALOG,
  async (event, type: CustomImageType, defaultURL?: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    const win = BrowserWindow.getFocusedWindow();
    if (!win) {
      throw new Error("failed to open dialog by unexpected error.");
    }
    getAppLogger().debug(`show select-image dialog: type=${type}`);
    const ret = await showOpenDialog(
      ["openFile"],
      defaultURL && fileURLToPath(defaultURL, getAppPath("pictures")),
      [{ name: t.imageFile, extensions: getCustomImageExtensions(type) }],
    );
    return ret !== "" ? url.pathToFileURL(ret).toString() : "";
  },
);

ipcMain.handle(
  Background.SHOW_SAVE_MERGED_RECORD_DIALOG,
  async (event, defaultPath: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    const win = BrowserWindow.getFocusedWindow();
    if (!win) {
      throw new Error("failed to open dialog by unexpected error.");
    }
    const filters = [{ name: "SFEN", extensions: ["sfen"] }];
    return await showSaveDialog(path.resolve(defaultPath), filters, "OK");
  },
);

ipcMain.handle(Background.LOAD_REMOTE_TEXT_FILE, async (event, url: string) => {
  validateIPCSender(event.senderFrame);
  return await fetch(url);
});

ipcMain.handle(
  Background.CROP_PIECE_IMAGE,
  async (event, srcURL: string, deleteMargin: boolean): Promise<string> => {
    validateIPCSender(event.senderFrame);
    return await cropPieceImage(srcURL, { deleteMargin });
  },
);

ipcMain.handle(Background.EXPORT_CAPTURE_AS_PNG, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  const filePath = await exportCapturePNG(mainWindow.webContents, new Rect(json));
  if (filePath) {
    updateAppSettings({ lastImageExportFilePath: filePath });
  }
});

ipcMain.handle(Background.EXPORT_CAPTURE_AS_JPEG, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  const filePath = await exportCaptureJPEG(mainWindow.webContents, new Rect(json));
  if (filePath) {
    updateAppSettings({ lastImageExportFilePath: filePath });
  }
});

ipcMain.handle(Background.COPY_CAPTURE_TO_CLIPBOARD, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  await copyCaptureToClipboard(mainWindow.webContents, new Rect(json));
});

ipcMain.handle(Background.CONVERT_RECORD_FILES, async (event, json: string): Promise<string> => {
  validateIPCSender(event.senderFrame);
  const settings = JSON.parse(json) as BatchConversionSettings;
  const result = await convertRecordFiles(settings, sendProgress);
  // 棋譜インデクスに反映する (書き込んだディレクトリをまとめて通知する)
  const destinationDir =
    settings.destinationType === DestinationType.DIRECTORY
      ? settings.destination
      : path.dirname(settings.destination);
  getRecordIndexHost().callIfRunning("notifyDirectoryWritten", path.resolve(destinationDir));
  return JSON.stringify(result);
});

// 棋譜インデクス (前例検索)。renderer から呼び出せるメソッドを限定する。
const recordIndexRendererMethods: Set<string> = new Set<RecordIndexMethod>([
  "getStatus",
  "getErrors",
  "addRoot",
  "removeRoot",
  "setRootOptions",
  "rescan",
  "scheduleAutoUpdates",
  "search",
  "getPage",
  "cancelSearch",
]);
/** 前例タブを表示したときに、前回のスキャンからこの時間が経っていれば簡易スキャンする */
const RECORD_INDEX_TAB_UPDATE_INTERVAL_MS = 10 * 60 * 1000;
/** webContents ごとの、検索セッションの持ち主 (前例の部品ごと) の一覧 */
const recordIndexOwners = new Map<number, Set<string>>();

ipcMain.handle(
  Background.RECORD_INDEX_CALL,
  async (event, method: string, json: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    if (!recordIndexRendererMethods.has(method)) {
      throw new Error(`invalid record index method: ${method}`);
    }
    const host = getRecordIndexHost();
    const args = JSON.parse(json) as unknown[];
    // 検索セッションは前例の部品ごとに 1 つ。部品の ID は search・cancelSearch の引数で渡される。
    // カスタムレイアウトでは 1 つのウィンドウに前例の部品が複数ある場合があるため、webContents と組み合わせる。
    const senderID = event.sender.id;
    const ownerOf = (paneID: unknown) => `${senderID}:${String(paneID)}`;
    let owners = recordIndexOwners.get(senderID);
    if (!owners) {
      const created = new Set<string>();
      owners = created;
      recordIndexOwners.set(senderID, created);
      event.sender.once("destroyed", () => {
        recordIndexOwners.delete(senderID);
        for (const owner of created) {
          host.callIfRunning("cancelSearch", owner);
        }
      });
    }
    // ルートが 1 つも無ければホストは起動しない
    await host.startIfNeeded();
    switch (method) {
      case "getStatus":
        return JSON.stringify(host.running ? await host.call("getStatus") : host.getLastStatus());
      case "scheduleAutoUpdates":
        host.callIfRunning("scheduleAutoUpdates", RECORD_INDEX_TAB_UPDATE_INTERVAL_MS);
        return "null";
      case "search": {
        if (!host.running) {
          return "";
        }
        const owner = ownerOf(args[1]);
        owners.add(owner);
        const result = await host.call("search", owner, args[0] as string);
        if (result instanceof Error) {
          throw result;
        }
        return result ? JSON.stringify(result) : "";
      }
      case "cancelSearch":
        owners.delete(ownerOf(args[0]));
        host.callIfRunning("cancelSearch", ownerOf(args[0]));
        return "null";
      default: {
        const result = await (
          host.call as (method: RecordIndexMethod, ...args: unknown[]) => Promise<unknown>
        )(method as RecordIndexMethod, ...args);
        return JSON.stringify(result ?? null);
      }
    }
  },
);

// 前例の棋譜を、該当する手数で新しい ShogiHome で開く (specs/record-index.md の「前例を開く」)
ipcMain.handle(Background.OPEN_PRECEDENT, async (event, searchId: number, index: number) => {
  validateIPCSender(event.senderFrame);
  const host = getRecordIndexHost();
  const location = await host.call("getLocation", searchId, index);
  if (!location) {
    throw new Error("the precedent is no longer available");
  }
  const error = await verifyPrecedent(location);
  if (error) {
    // インデクスが古いため、そのファイルを読み直す
    host.callIfRunning("notifySaved", location.path);
    throw error;
  }
  openPrecedentInNewInstance(location);
});

ipcMain.handle(Background.LIST_RECORD_FILES, async (event, json: string): Promise<string> => {
  validateIPCSender(event.senderFrame);
  const request = JSON.parse(json) as ListRecordFilesRequest;
  return JSON.stringify(
    await listRecordFiles(request.directory, request.formats, request.subdirectories),
  );
});

ipcMain.handle(
  Background.SHOW_SELECT_SFEN_DIALOG,
  async (event, lastPath: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("show select-SFEN dialog");
    const ret = await showOpenDialog(["openFile"], lastPath, [
      { name: "SFEN", extensions: ["sfen"] },
    ]);
    return ret;
  },
);

ipcMain.handle(Background.LOAD_SFEN_FILE, async (event, path: string): Promise<string[]> => {
  validateIPCSender(event.senderFrame);
  if (!path.endsWith(".sfen")) {
    throw new Error(`${t.fileExtensionNotSupported}: ${path}`);
  }
  const data = await fs.readFile(path, "utf-8");
  return data
    .replace(/^\uFEFF/, "") // remove BOM
    .split(/[\r\n]+/) // split by line
    .filter((line) => line !== ""); // remove empty lines
});

ipcMain.handle(Background.SHOW_OPEN_NEXT_MOVE_COLLECTION_DIALOG, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  const appSettings = await loadAppSettings();
  getAppLogger().debug("show open-next-move-collection dialog");
  const ret = await showOpenDialog(["openFile"], appSettings.lastOtherFilePath, [
    { name: "JSON", extensions: ["json"] },
  ]);
  if (ret) {
    updateAppSettings({ lastOtherFilePath: ret });
  }
  return ret;
});

ipcMain.handle(
  Background.SHOW_SAVE_NEXT_MOVE_COLLECTION_DIALOG,
  async (event, defaultPath: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("show save-next-move-collection dialog");
    return await showSaveDialog(path.resolve(defaultPath), [
      { name: "JSON", extensions: ["json"] },
    ]);
  },
);

ipcMain.handle(
  Background.LOAD_NEXT_MOVE_COLLECTION,
  async (event, filePath: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    if (!filePath.endsWith(".json")) {
      throw new Error(`${t.fileExtensionNotSupported}: ${filePath}`);
    }
    getAppLogger().debug(`load next move collection: ${filePath}`);
    return await fs.readFile(filePath, "utf-8");
  },
);

ipcMain.handle(
  Background.SAVE_NEXT_MOVE_COLLECTION,
  async (event, filePath: string, json: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    if (!filePath.endsWith(".json")) {
      throw new Error(`${t.fileExtensionNotSupported}: ${filePath}`);
    }
    getAppLogger().debug(`save next move collection: ${filePath}`);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, json, "utf-8");
  },
);

ipcMain.handle(Background.LOAD_NEXT_MOVE_GENERATION_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load next move generation settings");
  return JSON.stringify(await loadNextMoveGenerationSettings());
});

ipcMain.handle(
  Background.SAVE_NEXT_MOVE_GENERATION_SETTINGS,
  async (event, json: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("save next move generation settings");
    await saveNextMoveGenerationSettings(JSON.parse(json));
  },
);

ipcMain.handle(Background.LOAD_APP_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load app settings");
  return JSON.stringify(await loadAppSettings());
});

const appSettingsLazySaver = new Lazy();

ipcMain.on(Background.SAVE_APP_SETTINGS, (event, json: string) => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("save app settings");
  appSettingsLazySaver.after(() => {
    const settings = JSON.parse(json) as AppSettings;
    loadAppSettings()
      .then(async (previous) => {
        await saveAppSettings(settings);
        // 文字コードの規則が変わったら、棋譜インデクスホストを起動し直して反映する
        if (previous.textDecodingRule !== settings.textDecodingRule) {
          await getRecordIndexHost().restart();
        }
      })
      .catch((e) => {
        sendError(new Error(`failed to save app settings: ${e}`));
      });
  }, 500);
});

ipcMain.handle(Background.LOAD_BATCH_CONVERSION_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load batch conversion settings");
  return JSON.stringify(await loadBatchConversionSettings());
});

ipcMain.handle(
  Background.SAVE_BATCH_CONVERSION_SETTINGS,
  async (event, json: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("save batch conversion settings");
    await saveBatchConversionSettings(JSON.parse(json));
  },
);

ipcMain.handle(Background.LOAD_RESEARCH_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load research settings");
  return JSON.stringify(await loadResearchSettings());
});

ipcMain.handle(Background.SAVE_RESEARCH_SETTINGS, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("save research settings");
  await saveResearchSettings(JSON.parse(json));
});

ipcMain.handle(Background.LOAD_ANALYSIS_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load analysis settings");
  return JSON.stringify(await loadAnalysisSettings());
});

ipcMain.handle(Background.SAVE_ANALYSIS_SETTINGS, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("save analysis settings");
  await saveAnalysisSettings(JSON.parse(json));
});

ipcMain.handle(Background.LOAD_BATCH_ANALYSIS_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load batch analysis settings");
  return JSON.stringify(await loadBatchAnalysisSettings());
});

ipcMain.handle(
  Background.SAVE_BATCH_ANALYSIS_SETTINGS,
  async (event, json: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("save batch analysis settings");
    await saveBatchAnalysisSettings(JSON.parse(json));
  },
);

ipcMain.handle(Background.LOAD_GAME_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load game settings");
  return JSON.stringify(await loadGameSettings());
});

ipcMain.handle(Background.SAVE_GAME_SETTINGS, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("save game settings");
  await saveGameSettings(JSON.parse(json));
});

ipcMain.handle(Background.LOAD_CSA_GAME_SETTINGS_HISTORY, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load CSA game settings history");
  return JSON.stringify(await loadCSAGameSettingsHistory());
});

ipcMain.handle(
  Background.SAVE_CSA_GAME_SETTINGS_HISTORY,
  async (event, json: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("save CSA game settings history");
    await saveCSAGameSettingsHistory(JSON.parse(json));
  },
);

ipcMain.handle(Background.LOAD_MATE_SEARCH_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load mate search settings");
  return JSON.stringify(await loadMateSearchSettings());
});

ipcMain.handle(Background.SAVE_MATE_SEARCH_SETTINGS, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("save mate search settings");
  await saveMateSearchSettings(JSON.parse(json));
});

ipcMain.handle(Background.LOAD_RECORD_FILE_HISTORY, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(await getHistory());
});

ipcMain.on(Background.ADD_RECORD_FILE_HISTORY, (event, path: string): void => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("add record file history: %s", path);
  addHistory(path);
});

ipcMain.handle(Background.CLEAR_RECORD_FILE_HISTORY, async (event): Promise<void> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("clear record file history");
  await clearHistory();
});

ipcMain.handle(Background.LOAD_RECORD_FILE_HISTORY_CONTENTS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load record file history contents");
  const appSettings = await loadAppSettings();
  return JSON.stringify(
    await loadUserFileContents({
      autoDetect: appSettings.textDecodingRule === TextDecodingRule.AUTO_DETECT,
    }),
  );
});

ipcMain.handle(
  Background.SAVE_RECORD_FILE_BACKUP,
  async (event, kif: string, patch?: RecordPatch): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug("save record file backup");
    await saveBackup(kif, patch);
  },
);

ipcMain.handle(Background.LOAD_RECORD_FILE_BACKUP, async (event, name: string): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load record file backup: %s", name);
  return await loadBackup(name);
});

ipcMain.handle(Background.SHOW_OPEN_BOOK_DIALOG, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  const appSettings = await loadAppSettings();
  getAppLogger().debug("show open-book dialog");
  const ret = await showOpenDialog(["openFile"], appSettings.lastBookFilePath, [
    { name: "Book", extensions: ["db", "bin", "sbk", "ybb"] },
  ]);
  if (ret) {
    updateAppSettings({ lastBookFilePath: ret });
  }
  return ret;
});

ipcMain.handle(
  Background.SHOW_SAVE_BOOK_DIALOG,
  async (event, session: number, targetFormat?: BookFormat): Promise<string> => {
    validateIPCSender(event.senderFrame);
    const appSettings = await loadAppSettings();
    getAppLogger().debug("show save-book dialog");
    const fmt = targetFormat ?? getBookFormat(session);
    const filter =
      fmt === "yane2016"
        ? { name: "YaneuraOu Book Database", extensions: ["db"] }
        : fmt === "apery"
          ? { name: "Apery Book", extensions: ["bin"] }
          : fmt === "ybb"
            ? { name: "YaneuraOu Binary Book", extensions: ["ybb"] }
            : { name: "Shogi Book", extensions: ["sbk"] };
    const defaultPath = appSettings.lastBookFilePath.replace(/\.(db|bin|sbk|ybb)$/, "");
    const ret = await showSaveDialog(defaultPath, [filter]);
    if (ret) {
      updateAppSettings({ lastBookFilePath: ret });
    }
    return ret;
  },
);

ipcMain.handle(Background.CLEAR_BOOK, async (event, session: number, format?: BookFormat) => {
  validateIPCSender(event.senderFrame);
  const appSettings = await loadAppSettings();
  clearBook(session, format, appSettings.bookBackend);
});

ipcMain.handle(
  Background.OPEN_BOOK,
  async (event, session: number, path: string, json: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug(`open book: ${path}`);
    const options = JSON.parse(json) as BookLoadingOptions;
    options.backend ??= (await loadAppSettings()).bookBackend;
    await openBook(session, path, options, sendProgress);
  },
);

ipcMain.handle(
  Background.OPEN_BOOK_AS_NEW_SESSION,
  async (event, path: string, json: string): Promise<number> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug(`open book as new session: ${path}`);
    const options = JSON.parse(json) as BookLoadingOptions;
    options.backend ??= (await loadAppSettings()).bookBackend;
    const { session } = await openBookAsNewSession(path, options);
    getAppLogger().debug(`new book session: ${session}`);
    return session;
  },
);

ipcMain.handle(Background.CLOSE_BOOK_SESSION, (event, session: number) => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug(`close book session: ${session}`);
  closeBookSession(session);
});

ipcMain.handle(
  Background.SAVE_BOOK,
  async (event, session: number, path: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug(`save book: ${path}`);
    await saveBook(session, path, sendProgress);
  },
);

ipcMain.handle(
  Background.EXPORT_BOOK,
  async (event, session: number, path: string, targetFormat: BookFormat): Promise<void> => {
    validateIPCSender(event.senderFrame);
    getAppLogger().debug(`export book: ${path} as ${targetFormat}`);
    await exportBook(session, path, targetFormat, sendProgress);
  },
);

ipcMain.handle(Background.GET_BOOK_FORMAT, (event, session: number): BookFormat => {
  validateIPCSender(event.senderFrame);
  return getBookFormat(session);
});

ipcMain.handle(Background.GET_BOOK_INFO, (event, session: number): string => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(getBookInfo(session));
});

ipcMain.handle(
  Background.SEARCH_BOOK_MOVES,
  async (event, session: number, sfen: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    return JSON.stringify(await searchBookMoves(session, sfen));
  },
);

ipcMain.handle(
  Background.SEARCH_BOOK_ENTRY,
  async (event, session: number, sfen: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    return JSON.stringify(await searchBookEntry(session, sfen));
  },
);

ipcMain.handle(
  Background.UPDATE_BOOK_MOVE,
  async (event, session: number, sfen: string, json: string) => {
    validateIPCSender(event.senderFrame);
    await updateBookMove(session, sfen, JSON.parse(json) as BookMove);
  },
);

ipcMain.handle(
  Background.UPDATE_BOOK_POSITION_COMMENT,
  async (event, session: number, sfen: string, comment: string) => {
    validateIPCSender(event.senderFrame);
    await updateBookPositionComment(session, sfen, comment);
  },
);

ipcMain.handle(
  Background.REMOVE_BOOK_MOVE,
  async (event, session: number, sfen: string, usi: string) => {
    validateIPCSender(event.senderFrame);
    await removeBookMove(session, sfen, usi);
  },
);

ipcMain.handle(
  Background.UPDATE_BOOK_MOVE_ORDER,
  async (event, session: number, sfen: string, usi: string, order: number) => {
    validateIPCSender(event.senderFrame);
    await updateBookMoveOrder(session, sfen, usi, order);
  },
);

ipcMain.handle(Background.LOAD_BOOK_IMPORT_SETTINGS, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load book import settings");
  return JSON.stringify(await loadBookImportSettings());
});

ipcMain.handle(Background.SAVE_BOOK_IMPORT_SETTINGS, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("save book import settings");
  await saveBookImportSettings(JSON.parse(json));
});

ipcMain.handle(
  Background.IMPORT_BOOK_MOVES,
  async (event, session: number, json: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    return JSON.stringify(await importBookMoves(session, JSON.parse(json), sendProgress));
  },
);

ipcMain.handle(Background.LOAD_LAYOUT_PROFILE_LIST, async (event): Promise<[string, string]> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load layout config");
  const json = JSON.stringify(await loadLayoutProfileList());
  return [layoutURI, json];
});

const layoutProfileLazySaver = new Lazy();

ipcMain.on(Background.UPDATE_LAYOUT_PROFILE_LIST, (event, uri: string, json: string) => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("update layout: %s", uri);
  layoutURI = uri;
  const layoutList = JSON.parse(json) as LayoutProfileList;
  const layout = layoutList.profiles.find((p) => p.uri === uri) || null;
  mainWindow.webContents.send(Renderer.UPDATE_LAYOUT_PROFILE, layout && JSON.stringify(layout));
  layoutProfileLazySaver.after(() => {
    saveLayoutProfileList(JSON.parse(json)).catch((e) => {
      sendError(new Error(`failed to save layout config: ${e}`));
    });
  }, 500);
});

ipcMain.handle(
  Background.CREATE_DESKTOP_SHORTCUT_FOR_LAYOUT_PROFILE,
  async (event, uri: string, name: string) => {
    validateIPCSender(event.senderFrame);
    const fileName = escapeFileName(`ShogiHome ${name}`);
    getAppLogger().debug(
      "create desktop shortcut for layout profile: uri=[%s] file=[%s]",
      uri,
      fileName,
    );
    await createDesktopShortcut(fileName, ["--layout-profile", uri]);
  },
);

ipcMain.handle(Background.LOAD_USI_ENGINES, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("load USI engines");
  return (await loadUSIEngines()).json;
});

ipcMain.handle(Background.SAVE_USI_ENGINES, async (event, json: string): Promise<void> => {
  validateIPCSender(event.senderFrame);
  getAppLogger().debug("save USI engines");
  await saveUSIEngines(new USIEngines(json));
});

ipcMain.handle(Background.SHOW_SELECT_USI_ENGINE_DIALOG, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  const win = BrowserWindow.getFocusedWindow();
  if (!win) {
    throw new Error("failed to open dialog by unexpected error.");
  }
  const appSettings = await loadAppSettings();
  getAppLogger().debug("show select-USI-engine dialog");
  const ret = await showOpenDialog(
    ["openFile", "noResolveAliases"],
    appSettings.lastUSIEngineFilePath,
    isWindows ? [{ name: t.executableFile, extensions: ["exe", "cmd", "bat"] }] : undefined,
  );
  if (ret === "") {
    return "";
  }
  const enginePath = getRelativeEnginePath(ret);
  updateAppSettings({
    lastUSIEngineFilePath: enginePath,
  });
  return enginePath;
});

ipcMain.handle(
  Background.GET_USI_ENGINE_INFO,
  async (event, path: string, timeoutSeconds: number): Promise<string> => {
    validateIPCSender(event.senderFrame);
    return JSON.stringify(await usiGetUSIEngineInfo(path, timeoutSeconds));
  },
);

ipcMain.handle(Background.GET_ENGINE_INDEX, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(getEngineIndex());
});

ipcMain.handle(Background.LIST_INSTALLED_ENGINE_PACKAGES, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(await listInstalledEnginePackages());
});

ipcMain.handle(
  Background.FETCH_ENGINE_PACKAGE_LICENSES,
  async (event, id: string): Promise<string> => {
    validateIPCSender(event.senderFrame);
    return JSON.stringify(await fetchEnginePackageLicenses(id));
  },
);

ipcMain.handle(
  Background.INSTALL_ENGINE_PACKAGE,
  async (event, id: string, timeoutSeconds: number): Promise<string> => {
    validateIPCSender(event.senderFrame);
    const sender = event.sender;
    const result = await installEnginePackage(id, timeoutSeconds, (progress) => {
      if (!sender.isDestroyed()) {
        sender.send(Renderer.ENGINE_PACKAGE_INSTALL_PROGRESS, JSON.stringify(progress));
      }
    });
    return JSON.stringify(result);
  },
);

ipcMain.handle(Background.CANCEL_ENGINE_PACKAGE_INSTALL, (event, id: string): void => {
  validateIPCSender(event.senderFrame);
  cancelEnginePackageInstall(id);
});

ipcMain.handle(
  Background.UNINSTALL_ENGINE_PACKAGE,
  async (event, id: string, version: string): Promise<void> => {
    validateIPCSender(event.senderFrame);
    await uninstallEnginePackage(id, version);
  },
);

ipcMain.handle(Background.GET_USI_ENGINE_METADATA, async (event, path: string): Promise<string> => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(await loadUSIEngineMeta(path));
});

ipcMain.handle(
  Background.SEND_USI_OPTION_BUTTON_SIGNAL,
  async (event, path: string, name: string, timeoutSeconds: number) => {
    validateIPCSender(event.senderFrame);
    await usiSendOptionButtonSignal(path, name, timeoutSeconds);
  },
);

ipcMain.handle(Background.LAUNCH_USI, async (event, json: string, json2: string) => {
  validateIPCSender(event.senderFrame);
  const engine = JSON.parse(json) as USIEngine;
  const options = JSON.parse(json2) as USIEngineLaunchOptions;
  return await usiSetupPlayer(engine, options);
});

ipcMain.handle(Background.USI_READY, async (event, sessionID: number) => {
  validateIPCSender(event.senderFrame);
  return await usiReady(sessionID);
});

ipcMain.handle(
  Background.USI_SET_OPTION,
  (event, sessionID: number, name: string, value: string) => {
    validateIPCSender(event.senderFrame);
    usiSetOption(sessionID, name, value);
  },
);

ipcMain.handle(
  Background.USI_GO,
  (event, sessionID: number, usi: string, timeStatesJSON: string) => {
    validateIPCSender(event.senderFrame);
    usiGo(sessionID, usi, JSON.parse(timeStatesJSON));
  },
);

ipcMain.handle(
  Background.USI_GO_PONDER,
  (event, sessionID: number, usi: string, timeStatesJSON: string) => {
    validateIPCSender(event.senderFrame);
    usiGoPonder(sessionID, usi, JSON.parse(timeStatesJSON));
  },
);

ipcMain.handle(Background.USI_GO_PONDER_HIT, (event, sessionID: number, timeStatesJSON: string) => {
  validateIPCSender(event.senderFrame);
  usiPonderHit(sessionID, JSON.parse(timeStatesJSON));
});

ipcMain.handle(Background.USI_GO_INFINITE, (event, sessionID: number, usi: string) => {
  validateIPCSender(event.senderFrame);
  usiGoInfinite(sessionID, usi);
});

ipcMain.handle(
  Background.USI_GO_MATE,
  (event, sessionID: number, usi: string, maxSeconds?: number) => {
    validateIPCSender(event.senderFrame);
    usiGoMate(sessionID, usi, maxSeconds);
  },
);

ipcMain.handle(Background.USI_STOP, (event, sessionID: number) => {
  validateIPCSender(event.senderFrame);
  usiStop(sessionID);
});

ipcMain.handle(Background.USI_GAMEOVER, (event, sessionID: number, result: GameResult) => {
  validateIPCSender(event.senderFrame);
  usiGameover(sessionID, result);
});

ipcMain.handle(Background.USI_QUIT, (event, sessionID: number) => {
  validateIPCSender(event.senderFrame);
  usiQuit(sessionID);
});

ipcMain.handle(Background.CSA_LOGIN, (event, json: string): number => {
  validateIPCSender(event.senderFrame);
  const settings: CSAServerSettings = JSON.parse(json);
  const sessionID = csaLogin(settings);
  preventAppSuspension(getPowerSaveBlockKeyForCSA(sessionID));
  return sessionID;
});

ipcMain.handle(Background.CSA_LOGOUT, (event, sessionID: number): void => {
  validateIPCSender(event.senderFrame);
  csaLogout(sessionID);
});

ipcMain.handle(Background.CSA_AGREE, (event, sessionID: number, gameID: string): void => {
  validateIPCSender(event.senderFrame);
  csaAgree(sessionID, gameID);
});

ipcMain.handle(
  Background.CSA_MOVE,
  (event, sessionID: number, move: string, score?: number, pv?: string): void => {
    validateIPCSender(event.senderFrame);
    csaDoMove(sessionID, move, score, pv);
  },
);

ipcMain.handle(Background.CSA_RESIGN, (event, sessionID: number): void => {
  validateIPCSender(event.senderFrame);
  csaResign(sessionID);
});

ipcMain.handle(Background.CSA_WIN, (event, sessionID: number): void => {
  validateIPCSender(event.senderFrame);
  csaWin(sessionID);
});

ipcMain.handle(Background.CSA_STOP, (event, sessionID: number): void => {
  validateIPCSender(event.senderFrame);
  csaStop(sessionID);
});

ipcMain.handle(Background.COLLECT_SESSION_STATES, async (event): Promise<string> => {
  validateIPCSender(event.senderFrame);
  const sessionStates: SessionStates = {
    os: collectOSState(),
    usiSessions: collectUSISessionStates(),
    csaSessions: collectCSASessionStates(),
  };
  return JSON.stringify(sessionStates);
});

const promptMap: { [key: string]: WebContents[] } = {};

function getPromptSessionKey(target: PromptTarget, sessionID: number): string {
  return `${target}:${sessionID}`;
}

function getPrompts(target: PromptTarget, sessionID: number): WebContents[] {
  const key = getPromptSessionKey(target, sessionID);
  return promptMap[key] || [];
}

function addPrompt(target: PromptTarget, sessionID: number, contents: WebContents): void {
  const key = getPromptSessionKey(target, sessionID);
  let entries = promptMap[key];
  if (!entries) {
    entries = [];
  }
  entries.push(contents);
  promptMap[key] = entries;
}

export function removePrompt(target: PromptTarget, sessionID: number, webContentsID: number): void {
  const key = getPromptSessionKey(target, sessionID);
  const entries = promptMap[key];
  if (!entries) {
    return;
  }
  const index = entries.findIndex((entry) => entry.id === webContentsID);
  if (index === -1) {
    return;
  }
  if (entries.length === 1) {
    delete promptMap[key];
  } else {
    entries.splice(index, 1);
    promptMap[key] = entries;
  }
}

ipcMain.handle(
  Background.SETUP_PROMPT,
  (event, target: PromptTarget, sessionID: number): string => {
    validateIPCSender(event.senderFrame);
    addPrompt(target, sessionID, event.sender);
    switch (target) {
      case PromptTarget.USI:
        return JSON.stringify(getUSICommandHistory(sessionID));
      case PromptTarget.CSA:
        return JSON.stringify(getCSACommandHistory(sessionID));
    }
  },
);

function sendPromptCommand(target: PromptTarget, sessionID: number, command: Command): void {
  const prompts = getPrompts(target, sessionID);
  prompts.forEach((prompt) => {
    prompt.send(Renderer.PROMPT_COMMAND, JSON.stringify(command));
  });
}

ipcMain.on(
  Background.INVOKE_PROMPT_COMMAND,
  (event, target: PromptTarget, sessionID: number, type: CommandType, command: string) => {
    validateIPCSender(event.senderFrame);
    switch (target) {
      case PromptTarget.USI:
        invokeUSICommand(sessionID, type, command);
        break;
      case PromptTarget.CSA:
        invokeCSACommand(sessionID, type, command);
        break;
    }
  },
);

ipcMain.handle(Background.GET_MACHINE_SPEC, async (event) => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(await getMachineSpec());
});

ipcMain.on(
  Background.OPEN_PROMPT,
  (event, target: PromptTarget, sessionID: number, name: string) => {
    validateIPCSender(event.senderFrame);
    createCommandWindow(mainWindow, target, sessionID, name, (webContentsID) => {
      removePrompt(target, sessionID, webContentsID);
    });
  },
);

ipcMain.handle(Background.IS_ENCRYPTION_AVAILABLE, async (event): Promise<boolean> => {
  validateIPCSender(event.senderFrame);
  return isEncryptionAvailable();
});

ipcMain.handle(Background.GET_VERSION_STATUS, async (event) => {
  validateIPCSender(event.senderFrame);
  return JSON.stringify(await readVersionStatus());
});

ipcMain.handle(Background.CHECK_UPDATES, async (event) => {
  validateIPCSender(event.senderFrame);
  await checkUpdatesManually(sendUpdateCheckResult);
});

ipcMain.on(Background.OPEN_LOG_FILE, (event, logType: LogType) => {
  validateIPCSender(event.senderFrame);
  openPath(getLogFilePath(logType));
});

ipcMain.on(Background.LOG, (event, level: LogLevel, message: string) => {
  validateIPCSender(event.senderFrame);
  switch (level) {
    case LogLevel.DEBUG:
      getAppLogger().debug("%s", message);
      break;
    case LogLevel.INFO:
      getAppLogger().info("%s", message);
      break;
    case LogLevel.WARN:
      getAppLogger().warn("%s", message);
      break;
    case LogLevel.ERROR:
      getAppLogger().error("%s", message);
      break;
  }
});

ipcMain.on(Background.ON_CLOSABLE, (event) => {
  validateIPCSender(event.senderFrame);
  closable = true;
  mainWindow.close();
});

export function onClose(): void {
  const confirmations = [];
  if (isBookUnsaved(defaultBookSession)) {
    confirmations.push(t.anyBookMovesAreUnsavedDoYouReallyWantToDiscardThemAndCloseTheApp);
  }
  mainWindow.webContents.send(Renderer.CLOSE, confirmations);
}

export function sendError(e: Error): void {
  if (e instanceof AggregateError) {
    for (const error of e.errors) {
      sendError(error);
    }
    return;
  }
  mainWindow.webContents.send(Renderer.SEND_ERROR, e.message || e.name);
}

export function sendMessage(message: Message): void {
  mainWindow.webContents.send(Renderer.SEND_MESSAGE, JSON.stringify(message));
}

export function sendNotification(message: string, url?: string): void {
  mainWindow.webContents.send(Renderer.SEND_NOTIFICATION, message, url);
}

export function sendUpdateCheckResult(message: string, url?: string): void {
  sendMessage({
    text: message,
    attachments: url ? [{ type: "link", text: "Release Page", url }] : undefined,
  });
}

export function onMenuEvent(event: MenuEvent): void {
  mainWindow.webContents.send(Renderer.MENU_EVENT, event);
}

export function updateAppSettings(settings: AppSettingsUpdate): void {
  mainWindow.webContents.send(Renderer.UPDATE_APP_SETTINGS, JSON.stringify(settings));
}

export function openRecord(path: string): void {
  if (isSupportedRecordFilePath(path)) {
    mainWindow.webContents.send(Renderer.OPEN_RECORD, path);
  }
}

function sendProgress(progress: number): void {
  mainWindow.webContents.send(Renderer.PROGRESS, progress);
}

setUSIHandlers({
  onUSIBestMove(sessionID: number, usi: string, usiMove: string, ponder?: string): void {
    mainWindow.webContents.send(Renderer.USI_BEST_MOVE, sessionID, usi, usiMove, ponder);
  },
  onUSICheckmate(sessionID: number, usi: string, usiMoves: string[]): void {
    mainWindow.webContents.send(Renderer.USI_CHECKMATE, sessionID, usi, usiMoves);
  },
  onUSICheckmateNotImplemented(sessionID: number): void {
    mainWindow.webContents.send(Renderer.USI_CHECKMATE_NOT_IMPLEMENTED, sessionID);
  },
  onUSICheckmateTimeout(sessionID: number, usi: string): void {
    mainWindow.webContents.send(Renderer.USI_CHECKMATE_TIMEOUT, sessionID, usi);
  },
  onUSINoMate(sessionID: number, usi: string): void {
    mainWindow.webContents.send(Renderer.USI_NO_MATE, sessionID, usi);
  },
  onUSIUnexpectedClose(sessionID: number): void {
    mainWindow.webContents.send(Renderer.USI_UNEXPECTED_CLOSE, sessionID);
  },
  onUSIInfo(sessionID: number, usi: string, info: USIInfoCommand): void {
    mainWindow.webContents.send(Renderer.USI_INFO, sessionID, usi, JSON.stringify(info));
  },
  onEngineProcessStats(
    _: number,
    usi: string,
    stats: USIEngineStatsEntry,
    launchTimeMs: number,
  ): void {
    updateUSIEngineStats(usi, stats, new Date(launchTimeMs)).catch((e) => {
      sendError(new Error(`Failed to update USI engine stats: ${e}`));
    });
  },
  sendPromptCommand: sendPromptCommand.bind(this, PromptTarget.USI),
  onUSIEngineRestart(_: number, engineName: string, event: USIEngineRestartEvent): void {
    switch (event.type) {
      case "crashed":
        sendNotification(t.engineCrashedAndRestarting(engineName));
        break;
      case "restarted":
        sendNotification(t.engineRestarted(engineName, Math.round(event.elapsedMs / 100) / 10));
        break;
      case "failed":
        sendError(new Error(`${t.failedToRestartEngine(engineName)}: ${event.error.message}`));
        break;
    }
  },
});

setHandlers({
  onCSAGameSummary(sessionID: number, gameSummary: CSAGameSummary): void {
    mainWindow.webContents.send(Renderer.CSA_GAME_SUMMARY, sessionID, JSON.stringify(gameSummary));
  },
  onCSAReject(sessionID: number): void {
    mainWindow.webContents.send(Renderer.CSA_REJECT, sessionID);
  },
  onCSAStart(sessionID: number, playerStates: CSAPlayerStates): void {
    mainWindow.webContents.send(Renderer.CSA_START, sessionID, JSON.stringify(playerStates));
  },
  onCSAMove(sessionID: number, move: string, playerStates: CSAPlayerStates): void {
    mainWindow.webContents.send(Renderer.CSA_MOVE, sessionID, move, JSON.stringify(playerStates));
  },
  onCSAGameResult(sessionID: number, specialMove: CSASpecialMove, gameResult: CSAGameResult): void {
    mainWindow.webContents.send(Renderer.CSA_GAME_RESULT, sessionID, specialMove, gameResult);
  },
  onCSAClose(sessionID: number): void {
    mainWindow.webContents.send(Renderer.CSA_CLOSE, sessionID);
    allowAppSuspension(getPowerSaveBlockKeyForCSA(sessionID));
  },
  sendPromptCommand: sendPromptCommand.bind(this, PromptTarget.CSA),
  sendError: sendError,
});

function getPowerSaveBlockKeyForCSA(sessionID: number): string {
  return `csa:${sessionID}`;
}

const powerSaveBlockMap = new Map<string, number>();

function preventAppSuspension(key: string) {
  const id = powerSaveBlocker.start("prevent-app-suspension");
  powerSaveBlockMap.set(key, id);
  getAppLogger().info("prevent app suspension: blocker=%d", id);
}

function allowAppSuspension(key: string) {
  const id = powerSaveBlockMap.get(key);
  if (id !== undefined) {
    powerSaveBlocker.stop(id);
    powerSaveBlockMap.delete(key);
    getAppLogger().info("allow app suspension: blocker=%d", id);
  }
}
