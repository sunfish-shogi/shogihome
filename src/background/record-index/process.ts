// background から棋譜インデクスホスト (utility プロセス) を起動し、メソッドを呼び出す。
//
// ルートが 1 つも登録されていなければホストは起動しない (specs/record-index.md の「方針」)。
// ホストが異常終了した場合は、次の呼び出しで起動し直す。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { utilityProcess, UtilityProcess } from "electron";
import { RecordIndexStatus } from "@/common/record-index.js";
import { TextDecodingRule } from "@/common/settings/app.js";
import { getAppLogger } from "@/background/log.js";
import {
  getPortableExeDir,
  getRecordIndexHostPath,
  getRecordIndexWasmPath,
  getRecordIndexWorkerPath,
  getTempPathForTesting,
  isTest,
} from "@/background/proc/env.js";
import { getAppPath } from "@/background/proc/path-electron.js";
import { loadAppSettings } from "@/background/settings.js";
import {
  isRecordIndexErrorResult,
  RecordIndexHostRequest,
  RecordIndexHostResponse,
  RecordIndexMethod,
  RecordIndexMethodArgs,
  RecordIndexMethodResult,
} from "./protocol.js";

/** 起動後の自動更新を始めるまでの時間 */
const STARTUP_DELAY_MS = 15_000;

/**
 * インデクスの保存場所 (specs/record-index.md の「ファイル配置」)。
 * - Windows (インストール版): %LOCALAPPDATA%\ShogiHome\record-index (ローミングプロファイルを避ける)
 * - ポータブル版: 実行ファイルのディレクトリ
 * - macOS・Linux: userData
 */
export function getRecordIndexBaseDir(): string {
  if (isTest()) {
    return path.join(getTempPathForTesting(), "record-index-base");
  }
  const portableExeDir = getPortableExeDir();
  if (portableExeDir) {
    return path.join(portableExeDir, "record-index");
  }
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(local, "ShogiHome", "record-index");
  }
  return path.join(getAppPath("userData"), "record-index");
}

/**
 * ルートが登録されているかどうか (ホストを起動せずに roots.json を読んで確かめる)。
 * 登録を解除したルートのインデクスを削除できていない場合も、ホストが削除できるように true を返す。
 * 存在するのに読めない場合は、ホストに処理を任せるため true を返す。
 */
function hasRoots(baseDir: string): boolean {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(baseDir, "roots.json"), "utf-8"));
    return !Array.isArray(data?.roots) || data.roots.length > 0 || data.removing?.length > 0;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

type Pending = {
  resolve: (result: unknown) => void;
  reject: (e: Error) => void;
};

class RecordIndexHost {
  private handle?: UtilityProcess;
  private pending = new Map<number, Pending>();
  private nextId = 0;
  private status: RecordIndexStatus = { writable: true, roots: [] };
  private statusListeners: ((status: RecordIndexStatus) => void)[] = [];
  private engineBusy = false;

  onStatus(listener: (status: RecordIndexStatus) => void): void {
    this.statusListeners.push(listener);
  }

  get running(): boolean {
    return !!this.handle;
  }

  /** ルートが登録されていればホストを起動する (アプリの起動時に呼ぶ)。 */
  async startIfNeeded(): Promise<void> {
    if (!this.handle && hasRoots(getRecordIndexBaseDir())) {
      await this.launch();
    }
  }

  /** 起動中の処理。起動の要求が重なった場合に、ホストを 1 つだけ起動するため */
  private launching?: Promise<UtilityProcess>;

  private launch(): Promise<UtilityProcess> {
    if (this.handle) {
      return Promise.resolve(this.handle);
    }
    if (!this.launching) {
      this.launching = this.doLaunch().finally(() => {
        this.launching = undefined;
      });
    }
    return this.launching;
  }

  private async doLaunch(): Promise<UtilityProcess> {
    const appSettings = await loadAppSettings();
    const handle = utilityProcess.fork(getRecordIndexHostPath(), [], {
      serviceName: "ShogiHome Record Index",
      stdio: "pipe",
    });
    this.handle = handle;
    handle.stdout?.on("data", (data) => {
      getAppLogger().info("record-index stdout: %s", String(data).trimEnd());
    });
    handle.stderr?.on("data", (data) => {
      getAppLogger().info("record-index stderr: %s", String(data).trimEnd());
    });
    handle.on("message", (message: RecordIndexHostResponse) => this.onMessage(message));
    // 購読しないと例外になり background プロセスごと落ちるため必ず受け取る。
    handle.on("error", (type, location) => {
      getAppLogger().error("record-index host crashed: %s at %s", type, location);
    });
    handle.on("exit", (code) => {
      getAppLogger().info("record-index host exited: %d", code);
      if (this.handle === handle) {
        this.handle = undefined;
      }
      for (const pending of this.pending.values()) {
        pending.reject(new Error("record index host exited"));
      }
      this.pending.clear();
    });
    this.post({
      type: "start",
      config: {
        baseDir: getRecordIndexBaseDir(),
        wasmPath: getRecordIndexWasmPath(),
        workerPath: getRecordIndexWorkerPath(),
        textDecodingRule: appSettings.textDecodingRule,
        autoDetect: appSettings.textDecodingRule === TextDecodingRule.AUTO_DETECT,
        concurrency: Math.max(1, Math.min(os.availableParallelism() - 1, 4)),
        startupDelayMs: STARTUP_DELAY_MS,
      },
    });
    if (this.engineBusy) {
      this.post({ type: "call", id: this.nextId++, method: "setEngineBusy", args: [true] });
    }
    return handle;
  }

  private post(request: RecordIndexHostRequest): void {
    this.handle?.postMessage(request);
  }

  private onMessage(message: RecordIndexHostResponse): void {
    switch (message.type) {
      case "result": {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        pending?.resolve(message.result);
        break;
      }
      case "error": {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        pending?.reject(new Error(message.message));
        break;
      }
      case "status":
        this.status = message.status;
        for (const listener of this.statusListeners) {
          listener(message.status);
        }
        break;
      case "log":
        switch (message.level) {
          case "error":
            getAppLogger().error("record-index: %s", message.message);
            break;
          case "warn":
            getAppLogger().warn("record-index: %s", message.message);
            break;
          default:
            getAppLogger().info("record-index: %s", message.message);
            break;
        }
        break;
    }
  }

  /** ホストのメソッドを呼び出す。ホストが起動していなければ起動する。 */
  async call<M extends RecordIndexMethod>(
    method: M,
    ...args: RecordIndexMethodArgs<M>
  ): Promise<RecordIndexMethodResult<M>> {
    await this.launch();
    const id = this.nextId++;
    const result = await new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.post({ type: "call", id, method, args });
    });
    if (isRecordIndexErrorResult(result)) {
      return new Error(result.recordIndexError) as RecordIndexMethodResult<M>;
    }
    return result as RecordIndexMethodResult<M>;
  }

  /** ホストが起動している場合だけメソッドを呼び出す (通知など、起動するほどではないもの)。 */
  callIfRunning<M extends RecordIndexMethod>(method: M, ...args: RecordIndexMethodArgs<M>): void {
    if (!this.handle) {
      return;
    }
    this.call(method, ...args).catch((e) => {
      getAppLogger().warn("record-index: failed to call %s: %s", method, e);
    });
  }

  getLastStatus(): RecordIndexStatus {
    return this.status;
  }

  setEngineBusy(busy: boolean): void {
    if (this.engineBusy === busy) {
      return;
    }
    this.engineBusy = busy;
    this.callIfRunning("setEngineBusy", busy);
  }

  /** アプリの設定 (文字コードの規則) が変わった場合は、ホストを起動し直して反映する。 */
  async restart(): Promise<void> {
    if (!this.handle) {
      return;
    }
    await this.close();
    await this.launch();
  }

  async close(): Promise<void> {
    const handle = this.handle;
    if (!handle) {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        handle.kill();
        resolve();
      }, 5000);
      handle.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      this.post({ type: "close" });
    });
    this.handle = undefined;
  }
}

let host: RecordIndexHost | undefined;

export function getRecordIndexHost(): RecordIndexHost {
  if (!host) {
    host = new RecordIndexHost();
  }
  return host;
}
