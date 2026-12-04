#!/usr/bin/env node

// Rust の WebAssembly モジュール (wasm/ の Cargo ワークスペース) をビルドし、次のファイルを生成する。
// - src/background/book/wasm/book.wasm: 定跡のモジュール (wasm/book)
// - src/background/record-index/wasm/record-index.wasm: 棋譜インデクスのモジュール (wasm/record-index)
// - wasm/licenses/rust-standard-library.html: モジュールに含まれる Rust 標準ライブラリの
//   ライセンス表示 (ツールチェーンに同梱されている COPYRIGHT-library.html の複製)
// Electron 版の出力先への配置は scripts/copy-wasm.mjs が行う。
//
// 使い方:
//   node scripts/build-wasm.mjs           ビルドして生成物を更新する
//   node scripts/build-wasm.mjs --verify  ビルド結果が commit 済みの生成物と一致するか検証する
//
// Rust のツールチェーンは wasm/rust-toolchain.toml で固定している。

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const workspaceDir = path.resolve(root, "wasm");
const targetDir = path.resolve(workspaceDir, "target/wasm32-unknown-unknown/release");
const modules = [
  { crate: "shogihome-book", out: "src/background/book/wasm/book.wasm" },
  { crate: "shogihome-record-index", out: "src/background/record-index/wasm/record-index.wasm" },
];
const licensePath = path.resolve(workspaceDir, "licenses/rust-standard-library.html");
const verify = process.argv.includes("--verify");

const packageArgs = modules.flatMap((m) => ["-p", m.crate]);
execFileSync(
  "cargo",
  ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown", ...packageArgs],
  { cwd: workspaceDir, stdio: "inherit" },
);

const rustcVersion = execFileSync("rustc", ["--version"], { cwd: workspaceDir }).toString().trim();
const sysroot = execFileSync("rustc", ["--print", "sysroot"], { cwd: workspaceDir })
  .toString()
  .trim();
const license = fs.readFileSync(path.join(sysroot, "share/doc/rust/COPYRIGHT-library.html"));

const outputs = [
  ...modules.map((m) => {
    const wasm = fs.readFileSync(path.join(targetDir, `${m.crate.replaceAll("-", "_")}.wasm`));
    const sha256 = crypto.createHash("sha256").update(wasm).digest("hex");
    return {
      path: path.resolve(root, m.out),
      content: wasm,
      label: `${rustcVersion}, sha256: ${sha256}`,
    };
  }),
  { path: licensePath, content: license, label: rustcVersion },
];

if (verify) {
  let ok = true;
  for (const output of outputs) {
    const current = fs.existsSync(output.path) ? fs.readFileSync(output.path) : Buffer.alloc(0);
    const relativePath = path.relative(root, output.path);
    if (!current.equals(output.content)) {
      process.stderr.write(
        `${relativePath} is out of date. Run "npm run build:wasm" and commit the result.\n`,
      );
      ok = false;
    } else {
      process.stdout.write(`Verified: ${relativePath} (${output.label})\n`);
    }
  }
  if (!ok) {
    process.exit(1);
  }
} else {
  for (const output of outputs) {
    fs.mkdirSync(path.dirname(output.path), { recursive: true });
    fs.writeFileSync(output.path, output.content);
    process.stdout.write(`Generated: ${path.relative(root, output.path)} (${output.label})\n`);
  }
}
