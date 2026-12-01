import TerserPlugin from "terser-webpack-plugin";
import webpack from "webpack";
import { AddExecPermission } from "./plugins/webpack.mjs";
import path from "path";

const resolveForCJS = {
  alias: {
    "@": path.resolve(import.meta.dirname, "src"),
  },
  extensions: [".ts", ".js"],
  extensionAlias: {
    ".js": [".ts", ".js", ".cjs"],
  },
};

// `--env dev` is used by `electron:serve` to skip minification and type-checking
// (already covered by `vue-tsc`/lint) so the preload bundle rebuilds quickly.
export default (env = {}) => {
  const dev = !!env.dev;

  // In dev mode `minimize` is false, so the minimizer is never consulted and
  // TerserPlugin does not run — no need to branch the minimizer array itself.
  const optimization = {
    minimize: !dev,
    minimizer: [
      new TerserPlugin({
        terserOptions: {
          format: {
            comments: false,
          },
        },
        extractComments: false,
      }),
    ],
  };

  const moduleForCJS = {
    rules: [
      {
        test: /\.ts$/,
        use: {
          loader: "ts-loader",
          options: {
            transpileOnly: dev,
            onlyCompileBundledFiles: true,
            compilerOptions: { rootDir: "./src" },
          },
        },
      },
    ],
  };

  const cache = dev ? { type: "filesystem" } : undefined;

  return [
    {
      name: "background",
      mode: "production",
      entry: "./dist/src/background/index.js",
      target: "electron-main",
      output: {
        filename: "background.js",
        path: import.meta.dirname + "/dist/packed",
        // webpack 5.110.0 以降は experiments.outputModule だけでは ESM で出力されず、
        // externals の electron がグローバル変数の参照になって起動時に落ちるため明示する。
        module: true,
      },
      externals: ["electron"],
      experiments: {
        outputModule: true,
        // This entry is already compiled to JavaScript by `tsc`, so webpack's built-in
        // TypeScript support is unnecessary. Leaving it on "auto" (the default since
        // webpack 5.109) turns it on for this config because no ts-loader is registered
        // here, which in turn enables `resolve.tsconfig` and makes the resolver read the
        // `tsconfig.json` files bundled in dependencies. jimp ships one that extends
        // `@jimp/config-typescript`, a devDependency that is not installed for consumers,
        // and the unresolvable `extends` breaks every module resolution from jimp.
        typescript: false,
      },
      optimization,
      cache,
    },
    {
      // WebAssembly エンジンを動かす utility プロセスのエントリ (src/background/usi/wasm/host.ts)。
      // background と同じく tsc の出力をまとめる。
      name: "wasm-engine-host",
      mode: "production",
      entry: "./dist/src/background/usi/wasm/host.js",
      target: "electron-main",
      output: {
        filename: "wasm-engine-host.js",
        path: import.meta.dirname + "/dist/packed",
        module: true,
      },
      externals: ["electron"],
      module: {
        parser: {
          javascript: {
            // UMD のグルーコードに渡す require は、実行時に決まるパスを基準に createRequire で作る。
            // webpack は createRequire の呼び出しを解析して置き換え、引数が定数でないと undefined に
            // してしまうため、解析させずに Node の実装をそのまま呼ぶ。
            createRequire: false,
          },
        },
      },
      experiments: {
        outputModule: true,
        typescript: false,
      },
      optimization,
      cache,
    },
    {
      // 棋譜インデクスホストの utility プロセスのエントリ (src/background/record-index/host.ts)。
      // background と同じく tsc の出力をまとめる。
      name: "record-index-host",
      mode: "production",
      entry: "./dist/src/background/record-index/host.js",
      target: "electron-main",
      output: {
        filename: "record-index-host.js",
        path: import.meta.dirname + "/dist/packed",
        module: true,
      },
      externals: ["electron"],
      experiments: {
        outputModule: true,
        typescript: false,
      },
      optimization,
      cache,
    },
    {
      // 棋譜インデクスのワーカー (src/background/record-index/worker.ts)。worker_threads で起動する。
      name: "record-index-worker",
      mode: "production",
      entry: "./dist/src/background/record-index/worker.js",
      target: "node",
      output: {
        filename: "record-index-worker.js",
        path: import.meta.dirname + "/dist/packed",
        module: true,
      },
      experiments: {
        outputModule: true,
        typescript: false,
      },
      optimization,
      cache,
    },
    {
      name: "preload",
      mode: "production",
      entry: "./src/renderer/ipc/preload.ts",
      target: "electron-preload",
      output: {
        filename: "preload.js",
        path: import.meta.dirname + "/dist/packed",
        libraryTarget: "commonjs2",
      },
      module: moduleForCJS,
      resolve: resolveForCJS,
      externals: ["electron"],
      optimization,
      cache,
    },
    {
      name: "command:usi-csa-bridge",
      mode: "production",
      entry: "./src/command/usi-csa-bridge/index.ts",
      target: "node",
      output: {
        filename: "index.js",
        path: import.meta.dirname + "/dist/command/usi-csa-bridge",
        libraryTarget: "commonjs2",
      },
      module: moduleForCJS,
      resolve: resolveForCJS,
      // 先頭が "." でも "@" でもない request は npm のパッケージとみなして外部化する。
      //
      // **仮想モジュール (virtual:) は外部化しない。** 外部化してしまうと、解決先の
      // 無い仮想モジュールが npm のパッケージとして扱われ、ビルドは成功するのに
      // 実行時に MODULE_NOT_FOUND で落ちる成果物ができる。除外しておけば、下の
      // NormalModuleReplacementPlugin で差し替え忘れた仮想モジュールは
      // UnhandledSchemeError としてビルド時に露見する。
      //
      // なお externals の判定は元の request で行われるため、この除外なしでは
      // NormalModuleReplacementPlugin も resolve.alias も効かない。
      externals: /^(?!virtual:)[^.@].*$/,
      // webpack 5.110.0 以降はモジュールを連結 (concatenate) すると、連結されたスコープの外にある
      // モジュールの初期化が import の順序より前に実行されることがある。preload.ts が
      // global.window を用意する前に @/renderer/ipc/api.ts が評価され、起動時に
      // "window is not defined" で落ちるため、連結を無効にする。
      optimization: { ...optimization, concatenateModules: false },
      cache,
      plugins: [
        // Vite のプラグインが作る仮想モジュール (plugins/builtin_engines.ts) は
        // webpack では解決できないため、CLI 用の実装へ差し替える。
        new webpack.NormalModuleReplacementPlugin(
          /^virtual:shogihome\/builtin-engines$/,
          path.resolve(import.meta.dirname, "src/command/common/builtin-engines.ts"),
        ),
        new webpack.NormalModuleReplacementPlugin(/^.*-electron\.js$/, (resource) => {
          const newResource = resource.request.replace(/^(.*)-electron\.js$/, "$1-cmd.js");
          resource.request = newResource;
        }),
        new webpack.BannerPlugin({ banner: "#!/usr/bin/env node", raw: true }),
        AddExecPermission,
      ],
    },
  ];
};
