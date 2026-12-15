import path from "node:path";
import { getAppPath } from "./path-electron.js";

// Electron と Chromium のライセンス表示の置き場所。
//
// electron-builder は Windows / Linux では実行ファイルの隣に残し、macOS では
// .app の外に置かれたものを Contents/Resources (resources ディレクトリ) へ移す。
function electronLicenseDir(): string {
  return process.platform === "darwin" ? process.resourcesPath : path.dirname(getAppPath("exe"));
}

export function getElectronLicensePath(): string {
  return path.join(electronLicenseDir(), "LICENSE.electron.txt");
}

export function getChromiumLicensePath(): string {
  return path.join(electronLicenseDir(), "LICENSES.chromium.html");
}

// resources/licenses/ に置くライセンス表示 (.electron-builder.config.mjs の extraResources)。
function licensesDir(): string {
  return path.join(process.resourcesPath, "licenses");
}

// npm の依存のライセンス一覧 (scripts/report-license.ts)
export function getThirdPartyLicensesPath(): string {
  return path.join(licensesDir(), "third-party-licenses.html");
}

// WebAssembly モジュールに含まれる Rust 標準ライブラリのライセンス表示 (specs/book-wasm.md)
export function getRustStandardLibraryLicensePath(): string {
  return path.join(licensesDir(), "rust-standard-library.html");
}
