#!/usr/bin/env node

// Rust の WebAssembly モジュール (*.wasm) を Electron 版の出力先にコピーする。
// tsc は .wasm を出力先にコピーしないため、electron:compile と electron:compile:serve の中で実行する。
//
// - dist/src/...: 開発 (electron:serve) とプレビュー (electron:preview) で使う。
//   tsc の出力をそのまま実行するため、JavaScript と同じ場所に置く。
// - dist/packed/...: 本番 (electron:build) で使う。webpack でまとめた background.js と同じ場所に置き、
//   electron-builder が asar に含める。
//
// 実行時のパスの解決は src/background/proc/env.ts (getBookWasmPath など) を参照。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const modules = [
  "src/background/book/wasm/book.wasm",
  "src/background/record-index/wasm/record-index.wasm",
];

for (const module of modules) {
  const source = path.resolve(root, module);
  const destinations = [
    path.resolve(root, "dist", module),
    path.resolve(root, "dist/packed", path.basename(module)),
  ];
  for (const destination of destinations) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    process.stdout.write(`Copied: ${path.relative(root, destination)}\n`);
  }
}
