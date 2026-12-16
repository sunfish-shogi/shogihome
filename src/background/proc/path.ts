import path from "node:path";
import { getAppPath } from "./path-electron.js";
import { getBundlePath, isProduction } from "./env.js";

// ライセンス表示の置き場所 (specs/third-party-licenses.md)。
//
// 配布物では electron-builder が配置したものを、開発時 (electron:serve・electron:preview) は
// リポジトリの中の元のファイルを開く。開発時の Electron は node_modules/electron/dist の
// ものなので、配布物と同じ場所を見ても見つからない。

// リポジトリのルート (開発時のみ)。getBundlePath() は開発時には dist/ を指す。
function repositoryRoot(): string {
  return path.dirname(getBundlePath());
}

// Electron の配布物 (node_modules/electron/dist) に含まれるもの (開発時のみ)。
function electronDistPath(name: string): string {
  return path.join(repositoryRoot(), "node_modules/electron/dist", name);
}

// electron-builder は Windows / Linux では実行ファイルの隣に残し、macOS では
// .app の外に置かれたものを Contents/Resources (resources ディレクトリ) へ移す。
function electronLicenseDir(): string {
  return process.platform === "darwin" ? process.resourcesPath : path.dirname(getAppPath("exe"));
}

export function getElectronLicensePath(): string {
  return isProduction()
    ? path.join(electronLicenseDir(), "LICENSE.electron.txt")
    : electronDistPath("LICENSE");
}

export function getChromiumLicensePath(): string {
  return isProduction()
    ? path.join(electronLicenseDir(), "LICENSES.chromium.html")
    : electronDistPath("LICENSES.chromium.html");
}

// npm の依存のライセンス一覧 (scripts/report-license.ts)。
// 配布物では resources/licenses/ (.electron-builder.config.mjs の extraResources)、
// 開発時は出力先の dist/licenses/ にある。
export function getThirdPartyLicensesPath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "licenses/third-party-licenses.html")
    : path.join(getBundlePath(), "licenses/third-party-licenses.html");
}

// WebAssembly モジュールに含まれる Rust 標準ライブラリのライセンス表示 (specs/book-wasm.md)。
// 配布物では resources/licenses/、開発時は commit された wasm/licenses/ にある。
export function getRustStandardLibraryLicensePath(): string {
  return isProduction()
    ? path.join(process.resourcesPath, "licenses/rust-standard-library.html")
    : path.join(repositoryRoot(), "wasm/licenses/rust-standard-library.html");
}
