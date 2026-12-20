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

/**
 * APPX (Microsoft Store) パッケージとして実行されているかどうか。
 */
export function isWindowsStore(): boolean {
  return !!process.windowsStore;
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

// 定跡の WebAssembly モジュール (src/background/book/wasm/book.wasm)。
// - 本番: webpack でまとめた background.js と同じ dist/packed に置き、asar に含める。
// - 開発 (electron:serve)・プレビュー (electron:preview): tsc の出力 (dist/src) をそのまま実行するため、
//   その中の book/wasm/ に置く。
// - 単体テスト: ソース (src) をそのまま実行するため、ソースの book/wasm/ にあるものを使う。
// 開発・プレビュー用の配置は scripts/copy-wasm.mjs が electron:compile の中で行う。
export function getBookWasmPath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist/packed/book.wasm")
    : path.join(import.meta.dirname, "../book/wasm/book.wasm");
}

// 棋譜インデクスの WebAssembly モジュール (src/background/record-index/wasm/record-index.wasm)。
// 配置は getBookWasmPath と同じ。
export function getRecordIndexWasmPath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist/packed/record-index.wasm")
    : path.join(import.meta.dirname, "../record-index/wasm/record-index.wasm");
}

// 棋譜インデクスホストの utility プロセスのエントリ (src/background/record-index/host.ts) と、
// 棋譜を読み込むワーカー (src/background/record-index/worker.ts)。
// 本番では webpack でまとめたものを、それ以外では tsc の出力をそのまま使う。
export function getRecordIndexHostPath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist/packed/record-index-host.js")
    : path.join(import.meta.dirname, "../record-index/host.js");
}

export function getRecordIndexWorkerPath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist/packed/record-index-worker.js")
    : path.join(import.meta.dirname, "../record-index/worker.js");
}

export function getBundlePath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "app.asar/dist")
    : path.join(import.meta.dirname, "../../..");
}
