/* eslint-disable no-console */
import * as builder from "electron-builder";
// eslint-disable-next-line no-restricted-imports
import config from "../.electron-builder.config.mjs";

const target = process.argv[2];

switch (target) {
  case "portable":
    if (process.platform !== "win32") {
      throw new Error("Portable build is only supported on Windows.");
    }
    config.win.target = "portable";
    break;
  case "archive":
    if (process.platform !== "win32") {
      throw new Error("Archive build is only supported on Windows.");
    }
    // インストールせずに使うアーカイブ版。展開したディレクトリ (dist/win-unpacked) を
    // scripts/archive.mjs が zip にまとめる。ポータブル版とは違い、インストーラー版と同じ動作になる。
    config.win.target = "dir";
    break;
  case "appx":
    if (process.platform !== "win32") {
      throw new Error("AppX build is only supported on Windows.");
    }
    config.win.target = "appx";
    // 既定 (0.0.0) の winCodeSign-2.6.0.7z は macOS 用のシンボリックリンクを含み、
    // シンボリックリンクの作成権限が無い Windows 環境では展開に失敗する。
    // シンボリックリンクを含まない新しいツールセット (Windows Kits 10.0.26100.0) を使う。
    config.toolsets = { ...config.toolsets, winCodeSign: "1.1.0" };
    break;
  case undefined:
    break;
  default:
    throw new Error(`Unknown build target: ${target}`);
}

builder
  .build({
    universal: process.platform === "darwin",
    config,
  })
  .then((result) => {
    console.log(JSON.stringify(result));
  })
  .catch((error) => {
    throw error;
  });
