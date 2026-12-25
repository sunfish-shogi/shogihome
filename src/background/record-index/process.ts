// background から棋譜インデクスホスト (utility プロセス) を起動し、メソッドを呼び出す。
//
// ルートが 1 つも登録されていなければホストは起動しない (specs/record-index.md の「方針」)。
// ホストが異常終了した場合は、自動で起動し直す。短い間に繰り返した場合は、次の呼び出しまで起動しない。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { utilityProcess, UtilityProcess } from "electron";
import { RecordIndexRootState, RecordIndexStatus } from "@/common/record-index.js";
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

/** 異常終了したホストを自動で起動し直す回数の上限 (RESTART_WINDOW_MS の間) */
const MAX_AUTO_RESTARTS = 3;
const RESTART_WINDOW_MS = 60 * 60 * 1000;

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
 * 存在するのに読めない場合は、ホストに処理を任せるため true を返す。
 */
function hasRoots(baseDir: string): boolean {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(baseDir, "roots.json"), "utf-8"));
    return !Array.isArray(data?.roots) || data.roots.length > 0;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

type Pending = {
  /** 呼び出した相手のホスト。起動し直した後に古いホストの終了が届いても、新しいホスト宛ての呼び出しを残すため */
  handle: UtilityProcess;
  resolve: (result: unknown) => void;
  reject: (e: Error) => void;
};

export class RecordIndexHost {
  private handle?: UtilityProcess;
  private pending = new Map<number, Pending>();
  private nextId = 0;
  private status: RecordIndexStatus = { writable: true, roots: [] };
  private statusListeners: ((status: RecordIndexStatus) => void)[] = [];
  private engineBusy = false;
  /** 終了を依頼したホストの終了を待つ処理 */
  private stopping?: Promise<void>;
  /** アプリの終了のために閉じたかどうか (以後は起動しない) */
  private closed = false;
  /** 最近の異常終了の時刻 */
  private crashTimes: number[] = [];

  onStatus(listener: (status: RecordIndexStatus) => void): void {
    this.statusListeners.push(listener);
  }

  /** ホストが起動しているかどうか (終了を依頼した後は false) */
  get running(): boolean {
    return !!this.handle && !this.stopping;
  }

  /** ルートが登録されていればホストを起動する (アプリの起動時に呼ぶ)。 */
  async startIfNeeded(): Promise<void> {
    if (!this.running && !this.closed && hasRoots(getRecordIndexBaseDir())) {
      await this.launch();
    }
  }

  /** 起動中の処理。起動の要求が重なった場合に、ホストを 1 つだけ起動するため */
  private launching?: Promise<UtilityProcess>;

  private launch(): Promise<UtilityProcess> {
    if (this.handle && !this.stopping) {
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
    // 書き込みロックを引き継げるように、前のホストの終了を待つ
    await this.stopping;
    const appSettings = await loadAppSettings();
    if (this.closed) {
      throw new Error("record index host is closed");
    }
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
    handle.on("message", (message: RecordIndexHostResponse) => {
      // 起動し直した後に古いホストの状態が届いても反映しない
      if (message.type !== "status" || this.handle === handle) {
        this.onMessage(message);
      }
    });
    // 購読しないと例外になり background プロセスごと落ちるため必ず受け取る。
    handle.on("error", (type, location) => {
      getAppLogger().error("record-index host crashed: %s at %s", type, location);
    });
    handle.on("exit", (code) => {
      getAppLogger().info("record-index host exited: %d", code);
      for (const [id, pending] of this.pending) {
        if (pending.handle === handle) {
          this.pending.delete(id);
          pending.reject(new Error("record index host exited"));
        }
      }
      // 終了を依頼した場合は、stop が後始末をする
      if (this.handle === handle && !this.stopping) {
        this.handle = undefined;
        this.onUnexpectedExit();
      }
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

  /** ホストが異常終了した場合に、状態を画面に反映して起動し直す。 */
  private onUnexpectedExit(): void {
    // ホストからは通知が届かないため、「更新中」などの表示が残らないようにする
    this.updateStatus({
      ...this.status,
      roots: this.status.roots.map((root) => ({
        ...root,
        state:
          root.state === RecordIndexRootState.UNAVAILABLE ? root.state : RecordIndexRootState.IDLE,
        progress: undefined,
        paused: false,
      })),
    });
    // 特定の棋譜などが原因で必ず異常終了する場合に、起動と終了を繰り返さないようにする
    const now = Date.now();
    this.crashTimes = this.crashTimes.filter((time) => now - time < RESTART_WINDOW_MS);
    this.crashTimes.push(now);
    if (this.crashTimes.length > MAX_AUTO_RESTARTS) {
      getAppLogger().error("record-index: the host crashed repeatedly: stop restarting");
      return;
    }
    // 中断した更新は、起動後の自動更新で再開する
    this.startIfNeeded().catch((e) => {
      getAppLogger().error("record-index: failed to restart the host: %s", e);
    });
  }

  private updateStatus(status: RecordIndexStatus): void {
    this.status = status;
    for (const listener of this.statusListeners) {
      listener(status);
    }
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
        this.updateStatus(message.status);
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
    const handle = await this.launch();
    const id = this.nextId++;
    const result = await new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { handle, resolve, reject });
      handle.postMessage({ type: "call", id, method, args } satisfies RecordIndexHostRequest);
    });
    if (isRecordIndexErrorResult(result)) {
      return new Error(result.recordIndexError) as RecordIndexMethodResult<M>;
    }
    return result as RecordIndexMethodResult<M>;
  }

  /** ホストが起動している場合だけメソッドを呼び出す (通知など、起動するほどではないもの)。 */
  callIfRunning<M extends RecordIndexMethod>(method: M, ...args: RecordIndexMethodArgs<M>): void {
    if (!this.running) {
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
    await this.stop();
    await this.launch();
  }

  /** アプリの終了時に呼ぶ。以後はホストを起動しない。 */
  async close(): Promise<void> {
    this.closed = true;
    await this.stop();
  }

  /** ホストに終了を依頼して待つ。一定時間で終わらない場合は強制終了する。 */
  private stop(): Promise<void> {
    const handle = this.handle;
    if (!handle || this.stopping) {
      return this.stopping ?? Promise.resolve();
    }
    this.stopping = new Promise<void>((resolve) => {
      const finish = () => {
        // 強制終了した後に届く exit で、新しいホストの情報を消さないようにする
        handle.off("exit", finish);
        clearTimeout(timer);
        this.handle = undefined;
        this.stopping = undefined;
        resolve();
      };
      const timer = setTimeout(() => {
        handle.kill();
        finish();
      }, 5000);
      handle.once("exit", finish);
      this.post({ type: "close" });
    });
    return this.stopping;
  }
}

let host: RecordIndexHost | undefined;

export function getRecordIndexHost(): RecordIndexHost {
  if (!host) {
    host = new RecordIndexHost();
  }
  return host;
}
