// report-license: デスクトップ版に同梱するサードパーティのライセンス一覧を出力する。
//
// Usage: npx tsx scripts/report-license.ts [outputDir]
//
// package-lock.json に載っている dev 以外の全ての npm パッケージを対象とし、
// <outputDir>/third-party-licenses.html と <outputDir>/third-party-licenses/*.txt を出力する
// (既定は dist/licenses)。electron-builder がこれを resources/licenses/ に入れ、
// アプリのメニューから開く。許可されていないライセンスが含まれていれば終了コード 1 で終わる。
//
// アプリ内で表示するレンダラーの一覧はビルド時に Vite のプラグインが作る
// (plugins/third_party_licenses.ts)。仕様は specs/third-party-licenses.md を参照。
import fs from "node:fs";
import path from "node:path";
import { collectLockfileLicenses, type ThirdPartyLicense } from "@plugins/third_party_licenses.js";

const rootDir = process.argv[2] || "dist/licenses";
const licenseFileDir = "third-party-licenses";

function fail(message: string): never {
  // eslint-disable-next-line no-console
  console.error(message);
  process.exit(1);
}

function escapeHTML(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string,
  );
}

let packages: Map<string, ThirdPartyLicense>;
try {
  packages = collectLockfileLicenses(".", { strict: true });
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
}

const outDir = path.join(rootDir, licenseFileDir);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
let html = `<html><head><meta charset="utf-8"><title>Third Party Licenses</title></head><body><table border="1px"><tr><th>Library</th><th>Version</th><th>License</th><th>Publisher</th><th>Repository</th></tr>`;
[...packages.keys()].sort().forEach((key, index) => {
  const { name, version, license, text, publisher, repository } = packages.get(key)!;
  let licenseCell = escapeHTML(license);
  if (text !== undefined) {
    fs.writeFileSync(path.join(outDir, `${index}.txt`), text);
    licenseCell = `<a href="${licenseFileDir}/${index}.txt">${licenseCell}</a>`;
  }
  const repo = repository
    ? `<a href="${escapeHTML(repository)}">${escapeHTML(repository)}</a>`
    : "";
  html += `<tr><td>${escapeHTML(name)}</td><td>${escapeHTML(version || "")}</td><td>${licenseCell}</td><td>${escapeHTML(publisher || "")}</td><td>${repo}</td></tr>`;
});
html += `</table></body></html>`;
fs.writeFileSync(path.join(rootDir, "third-party-licenses.html"), html);
