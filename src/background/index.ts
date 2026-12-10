"use strict";

import { app, BrowserWindow, session, Menu, dialog, protocol } from "electron";
import { loadAppSettingsOnce } from "@/background/settings.js";
import {
  getAppLogger,
  LogDestination,
  setLogDestinations,
  shutdownLoggers,
} from "@/background/log.js";
import { isActiveSessionExists, quitAll as usiQuitAll } from "@/background/usi/index.js";
import {
  APP_SCHEME,
  FILE_SCHEME,
  handleApp,
  handleUserFile,
  validateHTTPRequest,
} from "./security/http.js";
import {
  getPortableExeDir,
  isDevelopment,
  isPortable,
  isTest,
  isWindowsStore,
} from "@/background/proc/env.js";
import { setLanguage, t } from "@/common/i18n/index.js";
import { parseProcessArgs } from "./proc/args.js";
import contextMenu from "electron-context-menu";
import { LogType } from "@/common/log.js";
import { isLogEnabled } from "@/common/settings/app.js";
import { launchNewInstance } from "./proc/instance.js";
import { getRecordIndexHost } from "./record-index/process.js";
import { createWindow } from "./window/main.js";
import { invoke as invokeHeadless } from "./headless/invoke.js";
import { setProcessArgs } from "./window/ipc.js";
import { prefetchWindowsLogicalProcessorCount } from "./proc/state.js";
import { cleanupEnginePackagesDir } from "./usi/wasm/install.js";

const args = parseProcessArgs(process.argv);
if (args instanceof Error) {
  getAppLogger().error(`Failed to parse headless args: ${args.message}`);
  process.exit(1);
}

switch (args.type) {
  case "gui":
    setProcessArgs(args);
    break;
  case "headless": {
    getAppLogger().info("headless mode enabled");
    const headlessArgs = args;
    // ready の後に実行する。WebAssembly エンジン (engine.json) の追加で使う
    // utilityProcess.fork() は、app の ready イベントの後でなければ呼べないため。
    app
      .whenReady()
      .then(() => invokeHeadless(headlessArgs))
      .then(() => {
        getAppLogger().info("headless operation completed");
        process.exit(0);
      })
      .catch((e) => {
        getAppLogger().error(`Headless operation failed: ${e.message}`);
        process.exit(1);
      });
    break;
  }
}

prefetchWindowsLogicalProcessorCount();

const appSettings = loadAppSettingsOnce();
for (const type of Object.values(LogType)) {
  // Store 版ではログの出力先 (AppData) をユーザーが参照できず、設定画面にも項目が無いため、
  // インストーラー版から引き継いだ設定でログが有効になっていてもファイルには出力しない。
  const destinations: LogDestination[] =
    !isWindowsStore() && isLogEnabled(type, appSettings) ? ["file"] : ["stdout"];
  setLogDestinations(type, destinations, appSettings.logLevel);
}

getAppLogger().info(
  "start main process: %s %s %d",
  process.platform,
  process.execPath,
  process.pid,
);
getAppLogger().info("app: %s %s", app.getName(), app.getVersion(), app.getLocale());
getAppLogger().info("process argv: %s", process.argv.join(" "));
if (isPortable()) {
  getAppLogger().info("portable mode: %s", getPortableExeDir());
}
if (isWindowsStore()) {
  getAppLogger().info("windows store (appx) mode");
}

setLanguage(appSettings.language);

contextMenu({
  showCopyImage: false,
  showCopyLink: false,
  showSelectAll: false,
  showInspectElement: isDevelopment(),
  labels: {
    copy: t.copy,
    cut: t.cut,
    paste: t.paste,
  },
});

if (!appSettings.enableHardwareAcceleration) {
  app.disableHardwareAcceleration();
}
app.enableSandbox();

app.once("will-finish-launching", () => {
  getAppLogger().info("on will-finish-launching");

  // macOS の Finder でファイルが開かれた場合には process.argv ではなく open-file イベントからパスを取得する必要がある。
  app.once("open-file", (event, path) => {
    getAppLogger().info("on open-file: %s", path);
    event.preventDefault();
    setProcessArgs({ ...args, path });
  });
});

const quitRetryInterval = 200;
const quitMaxWaitDuration = 5000;
let quitWaitElapsed = 0;
app.on("will-quit", (event) => {
  getAppLogger().info("on will-quit");

  // エンジンプロセスが残っている場合は全て終了する。
  if (isActiveSessionExists()) {
    if (quitWaitElapsed < quitMaxWaitDuration) {
      usiQuitAll();
      // 終了イベントをキャンセルして200ms後にやりなおす。
      event.preventDefault();
      setTimeout(() => {
        quitWaitElapsed += quitRetryInterval;
        app.quit();
      }, quitRetryInterval);
      return;
    }
    dialog.showMessageBoxSync({
      message:
        "一定時間内にエンジンプロセスが終了しませんでした。プロセスの状態を確認してください。\n" +
        "Some engine processes did not exit within a certain period. Please check the process status.",
    });
  }

  // 棋譜インデクスホストに終了を依頼する (書き込みロックを解放するため)。
  // 応答を待たずに終了しても、ロックは一定時間で失効する。
  void getRecordIndexHost().close();

  // プロセスを終了する前にログファイルの出力を完了する。
  shutdownLoggers();
});

function onMainWindowClosed() {
  app.quit();
}

app.on("activate", () => {
  // Do not create a window in headless mode.
  if (args.type === "headless") {
    return;
  }
  // On macOS it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow(onMainWindowClosed);
  }
});

app.on("web-contents-created", (_, contents) => {
  contents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(() => {
    return { action: "deny" };
  });
});

async function installElectronDevTools() {
  const installer = await import("electron-devtools-installer");
  await installer.default(installer.VUEJS_DEVTOOLS);
}

// opens a new MacOS App Instance using shell command.
function openNewInstance() {
  launchNewInstance([]);
}

// MacOS dock menu for opening multiple ShogiHome Instances.
const dockMenu = Menu.buildFromTemplate([
  {
    label: t.openNewInstance,
    click() {
      openNewInstance();
    },
  },
]);

protocol.registerSchemesAsPrivileged([APP_SCHEME, FILE_SCHEME]);

app.whenReady().then(() => {
  protocol.handle(APP_SCHEME.scheme, handleApp);
  protocol.handle(FILE_SCHEME.scheme, handleUserFile);

  if (isDevelopment()) {
    getAppLogger().info("install Vue3 Dev Tools");
    // Install Vue DevTools
    installElectronDevTools().catch((e) => {
      getAppLogger().error(`failed to install Vue.js devtools: ${e}`);
      throw e;
    });
  }

  // Set dock menu (MacOS only)
  app.dock?.setMenu(dockMenu);

  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    // Electron 42.2.0 以降では検査後に発行しなおした net.fetch のリクエストも入ってくるようになったため
    // webContentsId が存在する場合のみ URL を検査する。
    if (details.webContentsId !== undefined) {
      validateHTTPRequest(details.method, details.url);
    }
    callback({});
  });

  // Do not create a window in headless mode.
  if (args.type === "headless") {
    return;
  }
  createWindow(onMainWindowClosed);

  // 棋譜インデクス (前例検索) のルートが登録されていればインデクスホストを起動する。
  getRecordIndexHost()
    .startIfNeeded()
    .catch((e) => {
      getAppLogger().error(`failed to start record index host: ${e}`);
    });

  // 中断したエンジンのダウンロードの残骸を消す。
  cleanupEnginePackagesDir().catch((e) => {
    getAppLogger().error(`failed to clean up engine packages: ${e}`);
  });
});

// Exit cleanly on request from parent process in development mode.
if (isDevelopment() || isTest()) {
  if (process.platform === "win32") {
    process.on("message", (data) => {
      if (data === "graceful-exit") {
        getAppLogger().info("on graceful-exit message");
        app.quit();
      }
    });
  } else {
    process.on("SIGTERM", () => {
      getAppLogger().info("on SIGTERM");
      app.quit();
    });
  }
}
