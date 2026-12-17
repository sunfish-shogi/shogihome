# サードパーティのライセンス表示

配布物に含まれるサードパーティのライセンスに、インストールした版 (読み込んだ版) に対応する
ものとして利用者が到達できるようにする。一覧はすべてビルド時に生成し、配布物の中に含める。
Web 上の一覧 (`docs/third-party-licenses.html`) やリポジトリに commit された一覧には頼らない。

## 表示の経路

| 対象                                                             | 含まれる配布物 | 経路                                                           |
| ---------------------------------------------------------------- | -------------- | -------------------------------------------------------------- |
| ShogiHome 本体 (MIT)                                             | 全て           | ライセンス表示のリンク (GitHub の `LICENSE`)                   |
| レンダラーに組み込まれた npm パッケージ・Material Icons          | 全て           | アプリ内のライセンス表示 (`LicenseDialog.vue`)                 |
| 組み込みの WebAssembly エンジン                                  | Web 版         | アプリ内のライセンス表示のリンク (`engine.json` の `licenses`) |
| npm パッケージ全体 (メインプロセスなど)                          | デスクトップ版 | メニュー「ヘルプ」→「ライセンス」→「npm Packages」             |
| Rust 標準ライブラリ (WebAssembly モジュール、specs/book-wasm.md) | デスクトップ版 | メニュー「ヘルプ」→「ライセンス」→「Rust Standard Library」    |
| Electron / Chromium                                              | デスクトップ版 | メニュー「ヘルプ」→「ライセンス」→「Electron」・「Chromium」   |

アプリ内のライセンス表示は、Web 版では画面の隅のボタン・モバイル版のメニュー・アプリ設定から、
デスクトップ版ではメニュー「ヘルプ」→「ライセンス」→「Third Party Libraries」とアプリ設定から開く。

デスクトップ版でもレンダラーの一覧をアプリ内で表示するのは、Web 版と同じ画面で同じ内容を
確かめられるようにするためである。

## レンダラーの一覧 (third-party-licenses.json)

Vite のプラグイン (`plugins/third_party_licenses.ts`) が、ビルドの出力ディレクトリに
`third-party-licenses.json` を出力する。Electron 版のレンダラー (`dist/`) と
Web 版 (`docs/webapp/` など) のどちらのビルドでも出力される。

- **対象は実際にバンドルに入ったモジュールが属する npm パッケージである。**
  チャンクの `moduleIds` から `node_modules` 配下のものを集め、`name` を持つ最も近い
  `package.json` をパッケージとする。`private` のものは除く。
- Worker は別のバンドルになるため、`worker.plugins` にも登録して結果を合わせる。
- Web 版の Service Worker (`src/sw.js`) は本体より後に vite-plugin-pwa が別にバンドルする。
  その結果を待てないため、`src/sw.js` が import しているパッケージと、その `dependencies` を
  辿ったものを含める (tree-shaking の前なので、実際より多くなることはあっても少なくはならない)。
- npm 以外の経路で入るもの (Material Icons) は、`licenses/` に置いたライセンス全文から
  一覧の末尾に加える。
- 開発サーバーではバンドルが作られないため、`package-lock.json` の dev 以外の依存の全てを返す。

Web 版ではオフラインでも表示できるように事前キャッシュの対象に含める。

形式:

```ts
{
  packages: {
    name: string;
    version?: string; // npm 以外のものは省略される
    license: string; // SPDX の式。ライセンスファイルから推測したものは末尾に "*"
    publisher?: string;
    repository?: string;
    text?: string; // ライセンスの全文。ライセンスファイルが無い場合は省略される
  }[];
}
```

## デスクトップ版の同梱物 (resources/licenses/)

`npm run electron:compile` の最後に `scripts/report-license.ts` が `dist/licenses/` へ
`third-party-licenses.html` と `third-party-licenses/*.txt` を出力し、
electron-builder の `extraResources` が `resources/licenses/` に入れる。
対象は `package-lock.json` の dev 以外の全ての npm パッケージである
(レンダラーの一覧と重複するものを含む)。

Electron と Chromium のライセンス表示は electron-builder が配置する。Windows / Linux では
実行ファイルの隣、macOS では `.app` の `Contents/Resources` にある (`src/background/proc/path.ts`)。

開発時 (`npm run electron:serve`・`npm run electron:preview`) の Electron は
`node_modules/electron/dist` のもので、上の場所には何も無い。メニューはリポジトリの中の元のファイル
(`dist/licenses/`・`wasm/licenses/`・`node_modules/electron/dist/`) を開く。
`dist/licenses/` は `electron:compile` (と `electron:compile:serve`) で `npm run license` を実行して作る。

GitHub リリースの zip には `LICENSE.txt` (ShogiHome 本体) だけを同封する。
サードパーティのライセンスはインストーラー (アプリ) の中に含まれている。

## ライセンスファイルと許可するライセンス

レンダラーの一覧とデスクトップ版の一覧は同じ処理 (`plugins/third_party_licenses.ts`) で
ライセンスを読む。

- 主たるライセンスファイル (`LICENSE`・`LICENCE`・`COPYING`・`README`) に加え、
  補足のファイル (`LICENSE-*`・`NOTICE`・`README.ijg` など) をまとめて全文とする。
- `package.json` の `license` が許可リスト (`ALLOWED_LICENSES`) に無いパッケージが
  含まれていれば、ビルドと `npm run license` を失敗させる。CI (`.github/workflows/test.yml`)
  でも `npm run license` を実行して確かめる。
