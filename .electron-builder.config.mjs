import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

/**
 * @type {import('electron-builder').Configuration}
 * @see https://www.electron.build/configuration
 */
const config = {
  productName: "ShogiHome",
  extraMetadata: {
    main: "dist/packed/background.js",
  },
  extends: null,
  files: [
    "dist/assets",
    "dist/banner",
    "dist/board",
    "dist/character",
    "dist/icon",
    "dist/piece",
    "dist/sound",
    "dist/stand",
    "dist/index.html",
    "dist/prompt.html",
    "dist/monitor.html",
    "dist/layout-manager.html",
    // アプリ内のライセンス表示が読むレンダラーのライセンス一覧 (plugins/third_party_licenses.ts)
    "dist/third-party-licenses.json",
    "dist/packed",
    "!node_modules/**/*",
  ],
  // ライセンス表示は resources/licenses/ に置き、アプリのメニューから開く。
  // 詳細は specs/third-party-licenses.md を参照。
  extraResources: [
    // npm の依存のライセンス一覧 (scripts/report-license.ts が electron:compile で出力する)
    {
      from: "dist/licenses",
      to: "licenses",
    },
    // WebAssembly モジュール (wasm/) に含まれる Rust 標準ライブラリのライセンス表示
    {
      from: "wasm/licenses/rust-standard-library.html",
      to: "licenses/rust-standard-library.html",
    },
  ],
  afterPack: async function (context) {
    if (context.electronPlatformName === "darwin") {
      const appPath = path.join(
        context.appOutDir,
        `${context.packager.appInfo.productFilename}.app`,
      );
      await removeUnnecessaryFilesForMac(appPath);
    } else {
      await removeUnnecessaryFiles(context.appOutDir);
    }
  },
  afterSign: async function (context) {
    // macOS では Fuses 適用後に署名をしないと起動できない
    if (context.electronPlatformName === "darwin") {
      const appPath = path.join(
        context.appOutDir,
        `${context.packager.appInfo.productFilename}.app`,
      );
      await signMacApp(appPath);
    }
  },
  win: {
    fileAssociations: {
      name: "Kifu",
      ext: ["kif", "kifu", "ki2", "ki2u", "csa", "jkf"],
    },
  },
  nsis: {
    allowElevation: false,
    packElevateHelper: false,
  },
  // ポータブル版 (`npm run electron:portable`)
  portable: {
    // 起動ごとに別の一時ディレクトリに展開する。既定ではビルドごとに固定のディレクトリになり、
    // 起動時と終了時にそのディレクトリを削除するため、複数起動 (前例を開く場合など) すると
    // 起動中のアプリのファイルが失われる。
    unpackDirName: true,
  },
  // Microsoft Store 向け APPX パッケージ (`node scripts/build.mjs appx`)
  // Store 提出時は Partner Center で予約した値を環境変数で与える。詳細は specs/microsoft-store.md を参照。
  appx: {
    identityName: process.env.SHOGIHOME_APPX_IDENTITY_NAME || "ShogiHome",
    applicationId: "ShogiHome",
    displayName: "ShogiHome",
    // 署名証明書を与えない場合は未署名 (Store 提出専用) としてビルドされ、
    // publisher 未指定時は electron-builder の既定値 "CN=ms" になる。
    // 署名する場合は証明書のサブジェクトと一致していなければならない。
    publisher: process.env.SHOGIHOME_APPX_PUBLISHER || undefined,
    publisherDisplayName: process.env.SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME || "Kubo Ryosuke",
    languages: ["ja-JP", "en-US"],
    backgroundColor: "transparent",
    artifactName: "${productName}-${version}-${arch}.${ext}",
  },
  mac: {
    electronLanguages: ["en", "ja"],
    fileAssociations: {
      name: "Kifu",
      ext: ["kif", "kifu", "ki2", "ki2u", "csa", "jkf"],
    },
    extendInfo: {
      CFBundleDocumentTypes: [
        {
          CFBundleTypeExtensions: ["kif", "kifu", "ki2", "ki2u", "csa", "jkf"],
          CFBundleTypeName: "Kifu",
          CFBundleTypeRole: "Editor",
          LSHandlerRank: "Owner",
        },
      ],
    },
  },
  linux: {
    target: ["AppImage", "deb"],
    executableName: "shogihome",
    icon: "public/favicon.png",
    maintainer: "Kubo Ryosuke <sunfish-shogi@users.noreply.github.com>",
    fileAssociations: [
      { name: "KIF", ext: "kif" },
      { name: "KIFU", ext: "kifu" },
      { name: "KI2", ext: "ki2" },
      { name: "KI2U", ext: "ki2u" },
      { name: "CSA", ext: "csa" },
      { name: "JKF", ext: "jkf" },
    ],
  },
  deb: {
    packageName: "shogihome",
  },
  publish: null,

  // https://www.electronjs.org/docs/latest/tutorial/fuses
  electronFuses: {
    runAsNode: false, // 任意の JavaScript コードの実行を防止 (Default: true)
    //enableCookieEncryption: true, // Cookieの暗号化を有効化 (Default: false)
    enableNodeOptionsEnvironmentVariable: false, // Node.js の特別な環境変数を無効化 (Default: true)
    enableNodeCliInspectArguments: false, // --inspect などの引数を無効化 (Default: true)
    enableEmbeddedAsarIntegrityValidation: true, // ASAR の整合性検証を有効化 (Default: false)
    onlyLoadAppFromAsar: true, // ASAR 以外からのアプリケーションコードの読み込みを防止 (Default: false)
    //loadBrowserProcessSpecificV8Snapshot: true, // ブラウザープロセスのスナップショットを分離 (Default: false)
    grantFileProtocolExtraPrivileges: false, // 本番環境ではカスタムスキームを使用するため不要 (Default: true)
  },
};

export default config;

async function signMacApp(appPath) {
  await promisify(execFile)("codesign", ["--force", "--sign", "-", "--deep", appPath]);
  await promisify(execFile)("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
}

async function removeUnnecessaryFiles(appOutDir) {
  const localeDir = path.join(appOutDir, "locales");
  for (const file of await fs.promises.readdir(localeDir)) {
    switch (file) {
      case "en-US.pak":
      case "ja.pak":
        break;
      default:
        await fs.promises.unlink(path.join(localeDir, file));
        break;
    }
  }
}

async function removeUnnecessaryFilesForMac(appPath) {
  const resourceDir = path.join(
    appPath,
    "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources",
  );
  for (const file of await fs.promises.readdir(resourceDir)) {
    if (file.endsWith(".lproj") && file !== "en.lproj" && file !== "ja.lproj") {
      await fs.promises.rm(path.join(resourceDir, file), { recursive: true, force: true });
    }
  }
}
