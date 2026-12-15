/// <reference types="vitest" />
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import base from "./vite.config.mjs";
import { VitePWA } from "vite-plugin-pwa";
import {
  builtinEngineRoots,
  listBuiltinEngines,
  type BuiltinEngine,
} from "./plugins/builtin_engines.ts";
import { buildProfileFromEnv, type BuildProfilePWA } from "./plugins/build_profile.ts";
import {
  shogihomeThirdPartyLicenses,
  THIRD_PARTY_LICENSES_FILE_NAME,
  THIRD_PARTY_LICENSES_PLUGIN_NAME,
} from "./plugins/third_party_licenses.ts";

// PWA のマニフェスト (manifest.webmanifest)。
//
// **プロファイルが指定した項目だけを差し替える** (specs/build-profile.md)。
// 指定が無ければ本家の値になり、通常のビルドの出力は変わらない。
function webAppManifest(pwa: BuildProfilePWA) {
  return {
    // id は既定では start_url から導かれる。本家と同じオリジンに特別版を置く場合、
    // これを分けないとインストール済みの PWA が同じものとして扱われる。
    ...(pwa.id ? { id: pwa.id } : {}),
    name: pwa.name || "ShogiHome",
    short_name: pwa.shortName || "ShogiHome",
    description: pwa.description || "将棋の対局や棋譜の編集ができるアプリ",
    background_color: pwa.backgroundColor || "#2f4f4f",
    theme_color: pwa.themeColor || "#5f8f5f",
    display: "standalone" as const,
    lang: pwa.lang || "ja",
    icons: [
      { sizes: "192x192", src: "favicon-192.png", type: "image/png", purpose: "any" },
      { sizes: "512x512", src: "favicon.png", type: "image/png", purpose: "any" },
    ],
  };
}

// プロファイルのアイコンの出力先。サイズ (px) から public/ のファイル名へ。
//
// **名前は本家と同じままにして、中身だけを差し替える。** 事前キャッシュの
// globPatterns (favicon*.png)、上のマニフェストの icons、index.html の link が
// この名前を前提にしているため。
const PWA_ICON_FILES: { [size: string]: string } = {
  "192": "favicon-192.png",
  "512": "favicon.png",
};

// プロファイルが指定したアイコンで public/ のものを差し替える。
//
// publicDir のコピーはビルドの開始時に行われるので、ここで出力したものが後から
// 上書きする形になる。事前キャッシュの一覧は VitePWA がビルド後の出力ディレクトリから
// 作るため、差し替え後の内容で revision が決まる。
function replacePWAIcons(icons: { [size: string]: string }): Plugin {
  return {
    name: "shogihome-pwa-icons",

    generateBundle() {
      for (const [size, file] of Object.entries(icons)) {
        this.emitFile({
          type: "asset",
          fileName: PWA_ICON_FILES[size],
          source: fs.readFileSync(file),
        });
      }
    },

    configureServer(server) {
      // 開発サーバーでも差し替えたものを返す。
      // 何もしないと public/ の本家のアイコンがそのまま出る。
      const files = new Map(
        Object.entries(icons).map(([size, file]) => [`/${PWA_ICON_FILES[size]}`, file]),
      );
      server.middlewares.use((req, res, next) => {
        const file = files.get(new URL(req.url || "/", "http://localhost").pathname);
        if (!file) {
          next();
          return;
        }
        res.setHeader("Content-Type", "image/png");
        res.end(fs.readFileSync(file));
      });
    },
  };
}

// ライセンス表示に必要なファイルを事前キャッシュの一覧へ足す。
//
// エンジンの成果物は事前キャッシュしない方針だが (下の globIgnores を参照)、
// ライセンスの提示は配布物だけで完結していなければならず、エンジンを一度も
// 使っていない利用者がオフラインで開いても出せる必要がある。対象は
// engine.json と、そこで宣言されたライセンス全文だけで、合計でも数 KB に収まる。
//
// **どのファイルが必要かはマニフェストが知っている。** 拡張子や名前を決め打ちせず、
// licenses[].file の宣言をそのまま読む (specs/wasm-engine-abi.md の「9. ライセンス」)。
// マニフェストの本検証は適合性テストが行うため、ここでは読めない・宣言が無いものを
// 飛ばすだけにして、ビルドを止めない。
function engineLicenseManifestEntries(): { url: string; revision: string }[] {
  const entries: { url: string; revision: string }[] = [];
  const add = (engine: BuiltinEngine, file: string) => {
    const fullPath = path.join(engine.dir, file);
    if (!fs.existsSync(fullPath)) {
      return;
    }
    entries.push({
      // 成果物の置き場所は public/engines/ の外のこともあるが (ビルドプロファイルの
      // engines.dirs)、配信される URL は常に engines/<dir>/ である。
      url: `engines/${engine.name}/${file}`,
      // 事前キャッシュは URL と revision の組で更新を判断する。
      // エンジンの成果物はファイル名にハッシュを持たないため、内容から作る。
      revision: crypto.createHash("sha256").update(fs.readFileSync(fullPath)).digest("hex"),
    });
  };
  // 対象のエンジンは仮想モジュールの一覧と同じものを使う (名前の検証もそこで行う)。
  for (const engine of listBuiltinEngines(builtinEngineRoots())) {
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(engine.dir, "engine.json"), "utf8"));
    } catch {
      continue;
    }
    add(engine, "engine.json");
    for (const license of manifest.licenses || []) {
      // 上位ディレクトリを参照するパスは適合性テストが弾く。ここでは無視する。
      if (typeof license?.file === "string" && !license.file.split("/").includes("..")) {
        add(engine, license.file);
      }
    }
  }
  return entries;
}

// cross-origin isolation のブートストラップを index.html の <head> へ埋め込む。
//
// アプリ本体を読み込む前に再読み込みの要否を決めたいので、外部ファイルではなく
// インラインにする。Web 版のビルドでしか読まれない設定ファイルに置くことで、
// Electron 版には混入しない。
function injectCrossOriginIsolationBootstrap(): Plugin {
  return {
    name: "shogihome-coi-bootstrap",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        const file = path.resolve(import.meta.dirname, "src/coi-bootstrap.js");
        return {
          html,
          tags: [
            {
              tag: "script",
              injectTo: "head-prepend",
              children: fs.readFileSync(file, "utf8"),
            },
          ],
        };
      },
    },
  };
}

// 特別版のビルドの設定 (SHOGIHOME_BUILD_PROFILE)。PWA のマニフェストとアイコンは
// renderer へ渡らないビルド時の設定なので、ここで読んで使う。
const buildProfile = buildProfileFromEnv();

// サードパーティのライセンス一覧。Web 版では Service Worker (src/sw.js) が別のビルドで
// バンドルされるため、それが import するパッケージ (workbox) も一覧に含める。
// 共通の設定 (vite.config.mts) のものと差し替える。
const licenses = shogihomeThirdPartyLicenses({
  separatelyBundledSources: [path.resolve(import.meta.dirname, "src/sw.js")],
});
const basePlugins = (base.plugins || []).filter(
  (plugin) =>
    !(plugin && typeof plugin === "object" && "name" in plugin) ||
    plugin.name !== THIRD_PARTY_LICENSES_PLUGIN_NAME,
);

export default defineConfig({
  ...base,
  server: {
    ...base.server,
    // 開発サーバーでは Service Worker を既定で無効にしているため
    // (devOptions.enabled)、COOP / COEP を付ける主体が居ない。
    // ここで直接付けて cross-origin isolated にする。
    //
    // 付けないと -pthread でビルドしたエンジンが SharedArrayBuffer を
    // 共有できず、"SharedArrayBuffer transfer requires self.crossOriginIsolated"
    // で起動に失敗する。本番では Service Worker が同じヘッダーを付ける。
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  worker: {
    ...base.worker,
    plugins: () => [licenses.workerPlugin()],
  },
  plugins: [
    ...basePlugins,
    licenses.plugin(),
    injectCrossOriginIsolationBootstrap(),
    // アイコンの差し替えは VitePWA より前に置く。事前キャッシュの一覧を作る前に
    // 出力を確定させるため。
    ...(buildProfile.pwa.icons ? [replacePWAIcons(buildProfile.pwa.icons)] : []),
    VitePWA({
      // 更新版は自動で適用せず、アプリ内で通知してユーザーの操作で再読み込みする。
      // 対局中や検討中に予期せず画面が再読み込みされるのを防ぐため。
      registerType: "prompt",
      // Service Worker は src/sw.js に手書きしたものを使う。
      // ナビゲーションのレスポンスへ cross-origin isolation のヘッダーを足すため、
      // 自動生成 (generateSW) では足りない。キャッシュの挙動は sw.js 側に移してある。
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.js",
      // マニフェストの icons を事前キャッシュへ足す既定の動作を切る。
      //
      // **これは public/ の実体から revision を作る。** アイコンは下の globPatterns
      // (favicon*.png) が出力から拾っているため二重になり、ビルドプロファイルで
      // 差し替えた場合は同じ URL に異なる revision が並んで、Service Worker が
      // add-to-cache-list-conflicting-entries で install に失敗する。
      includeManifestIcons: false,
      devOptions: {
        // 開発サーバーでは既定で Service Worker を無効にする。
        // 古いキャッシュが返ることによる混乱を避けるため。
        // PWA の挙動を確認したい場合は PWA_DEV=1 を指定する。
        enabled: process.env.PWA_DEV === "1",
        // injectManifest では import を解決するためモジュールとして読み込む。
        type: "module",
      },
      injectManifest: {
        // アプリの実体 (JS / CSS / HTML) だけを事前キャッシュの対象とする。
        //
        // 初回アクセスでは、事前キャッシュが完了して Service Worker が有効になるまで
        // 画面を描画しない (coi-bootstrap.js)。ここに積むほど最初の表示が遅れるので、
        // オフラインで動くために本当に必要なものだけに絞る。
        //
        // アイコンや効果音などの静的ファイルは実行時キャッシュへ回す。
        // これらは描画時にどのみち取得されるため、転送量は変わらず、
        // 事前キャッシュの完了を待たせなくなるぶんだけ早くなる。
        // 盤・駒の画像も同様に実行時キャッシュで扱う (種類が多く合計 1.5MB ほどあるため)。
        // ライセンス一覧 (third-party-licenses.json) はオフラインでも表示できるように含める。
        globPatterns: [
          "**/*.{js,css,html,webmanifest}",
          "favicon*.png",
          THIRD_PARTY_LICENSES_FILE_NAME,
        ],
        // エンジンの成果物は事前キャッシュしない。
        //
        // 将来もっと大きなエンジンが載る可能性があり、事前キャッシュに含めると
        // エンジンを使わない利用者にも転送コストがかかる。加えて初回アクセスは
        // 事前キャッシュの完了を待ってから再読み込みするため (coi-bootstrap.js)、
        // ここが重いほど最初の表示が遅れる。
        //
        // 実際に使われたものだけを sw.js の実行時キャッシュで保持する。
        // したがって **エンジンの利用はオンラインを前提とする。**
        //
        // globIgnores が必要なのは、上の "**/*.{js,...}" が Emscripten の
        // グルーコード (engines/<dir>/<module>.js) を拾ってしまうため。
        globIgnores: ["engines/**"],
        // 例外はライセンス表示に要るものだけ。上の関数を参照。
        additionalManifestEntries: engineLicenseManifestEntries(),
        // 実行時キャッシュとナビゲーションの扱いは src/sw.js に書いてある。
      },
      manifest: webAppManifest(buildProfile.pwa),
    }),
  ],
});
