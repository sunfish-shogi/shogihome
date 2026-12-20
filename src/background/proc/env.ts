import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function isDevelopment(): boolean {
  return process.env.npm_lifecycle_event === "electron:serve" && !isTest();
}

export function isPreview(): boolean {
  return process.env.npm_lifecycle_event === "electron:preview";
}

export function isTest(): boolean {
  return process.env.NODE_ENV === "test";
}

export function isProduction(): boolean {
  return !isDevelopment() && !isPreview() && !isTest();
}

export function isPortable(): boolean {
  return process.env.PORTABLE_EXECUTABLE_DIR !== undefined;
}

export function getPortableExeDir(): string | undefined {
  return process.env.PORTABLE_EXECUTABLE_DIR;
}

/**
 * ShogiHome を起動するための実行ファイルのパス。
 * ポータブル版と AppImage は展開先の一時ディレクトリで動いているため、process.execPath は
 * 終了後に消えるパスを指す。それらでは元の実行ファイル (ポータブル版の exe や AppImage) を返す。
 */
export function getLauncherExePath(): string {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE || process.execPath;
}

let tempPathForTesting: string;

export function getTempPathForTesting(): string {
  if (!tempPathForTesting) {
    tempPathForTesting = fs.mkdtempSync(path.join(os.tmpdir(), "shogihome-test-"));
  }
  return tempPathForTesting;
}

export function getPreloadPath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist/packed/preload.js")
    : path.join(import.meta.dirname, "../../../packed/preload.js");
}

// WebAssembly エンジンを動かす utility プロセスのエントリ (usi/wasm/host.ts)。
// 本番では webpack でまとめたものを、それ以外では tsc の出力をそのまま使う。
export function getWasmEngineHostPath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist/packed/wasm-engine-host.js")
    : path.join(import.meta.dirname, "../usi/wasm/host.js");
}

export function getBundlePath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist")
    : path.join(import.meta.dirname, "../../..");
}
