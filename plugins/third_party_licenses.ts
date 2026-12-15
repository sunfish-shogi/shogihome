import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

// サードパーティのライセンス一覧 (specs/third-party-licenses.md)。
//
// ここには 2 つの役割がある。
//
// - Vite のプラグイン (thirdPartyLicenses): レンダラーのバンドル (Worker を含む) に
//   実際に入った npm パッケージを集め、third-party-licenses.json として出力する。
//   アプリ内のライセンス表示がこれを読む。デスクトップ版でもブラウザ版でも同じ。
// - デスクトップ版に同梱する一覧 (scripts/report-license.ts) と共通の処理:
//   ライセンスファイルの探し方と、許可するライセンスの判定。

// 許可するライセンス (SPDX 識別子)。
export const ALLOWED_LICENSES = [
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "BlueOak-1.0.0",
  "Zlib",
  // Independent JPEG Group License (used by @jimp/jpeg-js). Permissive, but requires the
  // acknowledgement "based in part on the work of the Independent JPEG Group", which the
  // package's LICENSE contains, and README.ijg to accompany source distributions.
  "IJG",
];

const LICENSE_FILE_PATTERNS = [/^LICEN[CS]E(-\w+)?$/, /^COPYING$/, /^README$/];
// Files bundled with the primary license file in the report, matched against the whole
// upper-cased file name: additional license texts (e.g. "LICENSE-APACHE-2.0"), Apache-2.0
// NOTICE files and the IJG README that the IJG License requires to be distributed.
const SUPPLEMENTARY_FILE_PATTERNS = [
  /^LICEN[CS]E[-_.]/,
  /^COPYING[-_.]/,
  /^NOTICE(\.(TXT|MD))?$/,
  /^README\.IJG$/,
];

// SPDX の式に含まれる全ての識別子が許可されていれば true を返す (OR も厳しく扱う)。
// 末尾の "*" (ライセンスファイルから推測したもの) は無視する。
export function isAllowedLicense(expr: string): boolean {
  const ids = expr
    .replace(/[()]/g, " ")
    .split(/\s+(?:AND|OR)\s+|[\s,]+/)
    .filter(Boolean);
  return ids.length > 0 && ids.every((id) => ALLOWED_LICENSES.includes(id.replace(/\*$/, "")));
}

// パッケージのライセンスファイルを返す。主たるものを先頭に、補足のものを後に並べる。
export function findLicenseFiles(dir: string): string[] {
  const files = fs
    .readdirSync(dir)
    .filter((f) => fs.statSync(path.join(dir, f)).isFile())
    .sort();
  let primary: string | undefined;
  for (const pattern of LICENSE_FILE_PATTERNS) {
    primary = files.find((f) => pattern.test(path.parse(f).name.toUpperCase()));
    if (primary) {
      break;
    }
  }
  if (!primary) {
    return [];
  }
  const supplementary = files.filter(
    (f) => f !== primary && SUPPLEMENTARY_FILE_PATTERNS.some((p) => p.test(f.toUpperCase())),
  );
  return [primary, ...supplementary].map((f) => path.join(dir, f));
}

// ライセンスファイルの本文を 1 つにまとめる。複数ある場合はファイル名の見出しを付けて並べる。
export function readLicenseText(licenseFiles: string[]): string {
  if (licenseFiles.length === 1) {
    return fs.readFileSync(licenseFiles[0], "utf8");
  }
  const sections = licenseFiles.map((f) => {
    const name = path.basename(f);
    const rule = "=".repeat(name.length);
    return `${rule}\n${name}\n${rule}\n\n${fs.readFileSync(f, "utf8").trimEnd()}\n`;
  });
  return sections.join("\n\n");
}

function guessLicense(text: string): string {
  if (/MIT License|Permission is hereby granted, free of charge/i.test(text)) {
    return "MIT*";
  }
  if (/ISC License|Permission to use, copy, modify, and\/or distribute/i.test(text)) {
    return "ISC*";
  }
  return "UNKNOWN";
}

export function normalizeRepository(repo: unknown): string {
  const url =
    typeof repo === "string"
      ? repo
      : typeof repo === "object" && repo && "url" in repo && typeof repo.url === "string"
        ? repo.url
        : undefined;
  if (!url) {
    return "";
  }
  return url
    .replace(/^git\+/, "")
    .replace(/^http:\/\/github\.com\//, "https://github.com/")
    .replace(/^(git|ssh):\/\/(git@)?github\.com[/:]/, "https://github.com/")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/^github:/, "https://github.com/")
    .replace(/^(?!\w+:)([\w.-]+\/[\w.-]+)$/, "https://github.com/$1")
    .replace(/\.git$/, "");
}

// package.json のうち、ここで使う項目。
export type PackageJSON = {
  name?: string;
  version?: string;
  private?: boolean;
  license?: string | { type?: string };
  licenses?: (string | { type?: string })[];
  author?: string | { name?: string };
  repository?: unknown;
};

// ライセンス一覧の 1 項目。third-party-licenses.json の packages[] の形でもある。
export type ThirdPartyLicense = {
  name: string;
  version?: string;
  // SPDX の式。ライセンスファイルから推測したものは末尾に "*" が付く。
  license: string;
  publisher?: string;
  repository?: string;
  // ライセンスの全文 (補足のファイルを含む)。ライセンスファイルが無ければ省略する。
  text?: string;
};

// third-party-licenses.json の形。
export type ThirdPartyLicenseList = {
  packages: ThirdPartyLicense[];
};

export const THIRD_PARTY_LICENSES_FILE_NAME = "third-party-licenses.json";

// npm パッケージのライセンス情報を読む。許可されていないライセンスなら例外を投げる。
export function readPackageLicense(dir: string, json: PackageJSON): ThirdPartyLicense {
  const key = `${json.name}@${json.version}`;
  const licenseFiles = findLicenseFiles(dir);
  let license =
    (typeof json.license === "object" ? json.license.type : json.license) ??
    json.licenses?.map((l) => (typeof l === "object" ? l.type : l)).join(", ");
  if (!license) {
    license =
      licenseFiles.length > 0 ? guessLicense(fs.readFileSync(licenseFiles[0], "utf8")) : "UNKNOWN";
  }
  if (!isAllowedLicense(license)) {
    throw new Error(`Package "${key}" is licensed under "${license}" which is not permitted.`);
  }
  const publisher =
    typeof json.author === "string" ? json.author.replace(/\s*[<(].*$/, "") : json.author?.name;
  const repository = normalizeRepository(json.repository);
  return {
    name: json.name || "",
    version: json.version,
    license,
    ...(publisher ? { publisher } : {}),
    ...(repository ? { repository } : {}),
    ...(licenseFiles.length > 0 ? { text: readLicenseText(licenseFiles) } : {}),
  };
}

// モジュールのファイルが属する npm パッケージを探す。node_modules の外なら undefined を返す。
//
// パッケージの中には、type を指定するためだけの package.json (name を持たない) が
// 置かれていることがあるので、name を持つものまで遡る。
export function findPackage(moduleFile: string): { dir: string; json: PackageJSON } | undefined {
  const file = moduleFile.replace(/[?#].*$/, "");
  if (!file.split(/[\\/]/).includes("node_modules")) {
    return;
  }
  let dir = path.dirname(file);
  while (path.basename(dir) !== "node_modules") {
    const packageJsonPath = path.join(dir, "package.json");
    if (fs.existsSync(packageJsonPath)) {
      const json = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as PackageJSON;
      if (json.name) {
        return { dir, json };
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return;
    }
    dir = parent;
  }
}

// モジュールの一覧から、それらが属する npm パッケージのライセンスを集める。
// 結果は "<name>@<version>" をキーとして packages に足す。
export function collectPackageLicenses(
  moduleIds: Iterable<string>,
  packages: Map<string, ThirdPartyLicense>,
): void {
  const visited = new Set<string>();
  for (const id of moduleIds) {
    if (id.startsWith("\0")) {
      continue;
    }
    const pkg = findPackage(id);
    if (!pkg || visited.has(pkg.dir)) {
      continue;
    }
    visited.add(pkg.dir);
    if (pkg.json.private) {
      continue;
    }
    const key = `${pkg.json.name}@${pkg.json.version}`;
    if (!packages.has(key)) {
      packages.set(key, readPackageLicense(pkg.dir, pkg.json));
    }
  }
}

// npm 以外の経路でバンドルに入るもの (アイコン画像など) のライセンス。
export type ExtraLicense = Omit<ThirdPartyLicense, "text"> & {
  // ライセンスの全文のファイル。
  file: string;
};

export function buildLicenseList(
  packages: Map<string, ThirdPartyLicense>,
  extras: ExtraLicense[],
): ThirdPartyLicenseList {
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const list = [...packages.values()].sort(
    (a, b) => compare(a.name, b.name) || compare(a.version || "", b.version || ""),
  );
  for (const { file, ...extra } of extras) {
    list.push({ ...extra, text: fs.readFileSync(file, "utf8") });
  }
  return { packages: list };
}

// package-lock.json に載っている dev 以外の全てのパッケージのライセンスを集める。
//
// デスクトップ版に同梱する一覧 (scripts/report-license.ts) はこれで作る。
// 開発サーバーではバンドルが作られないため、アプリ内の一覧もこれで代用する。
//
// strict を指定すると、node_modules が package-lock.json と食い違う場合に例外を投げる
// (省略可能な依存が入っていないだけなら飛ばす)。
export function collectLockfileLicenses(
  rootDir: string,
  options: { strict?: boolean } = {},
): Map<string, ThirdPartyLicense> {
  const lock = JSON.parse(fs.readFileSync(path.join(rootDir, "package-lock.json"), "utf8")) as {
    packages: Record<
      string,
      { version?: string; dev?: boolean; link?: boolean; optional?: boolean }
    >;
  };
  const packages = new Map<string, ThirdPartyLicense>();
  for (const [p, entry] of Object.entries(lock.packages)) {
    if (p === "" || entry.dev || entry.link) {
      continue;
    }
    const dir = path.join(rootDir, p);
    const packageJsonPath = path.join(dir, "package.json");
    if (!fs.existsSync(packageJsonPath)) {
      if (options.strict && !entry.optional) {
        throw new Error(
          `"${p}" is not installed. Run "npm ci" to sync node_modules with package-lock.json.`,
        );
      }
      continue;
    }
    const json = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as PackageJSON;
    if (options.strict && json.version !== entry.version) {
      throw new Error(
        `"${p}" is ${json.version} but package-lock.json expects ${entry.version}. Run "npm ci" to sync node_modules with package-lock.json.`,
      );
    }
    if (json.private) {
      continue;
    }
    const key = `${json.name}@${json.version}`;
    if (!packages.has(key)) {
      packages.set(key, readPackageLicense(dir, json));
    }
  }
  return packages;
}

// ソースファイルが import しているパッケージと、その依存 (dependencies) を辿って
// ライセンスを集める。
//
// 本体のバンドルより後に別のビルドで作られるもの (PWA の Service Worker) に使う。
// それらのバンドルの結果を待つと一覧の出力が間に合わないため、import の宣言から求める。
// 実際にバンドルされるもの (tree-shaking の後) より多くなることはあっても、少なくはならない。
export function collectImportedPackageLicenses(
  sourceFiles: string[],
  rootDir: string,
  packages: Map<string, ThirdPartyLicense>,
): void {
  const visited = new Set<string>();
  const visit = (name: string, fromDir: string) => {
    // 入れ子の node_modules を優先し、無ければ上の階層を探す (Node.js の解決と同じ順序)。
    let dir = fromDir;
    let pkgDir: string | undefined;
    for (;;) {
      const candidate = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(candidate, "package.json"))) {
        pkgDir = candidate;
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir || path.relative(rootDir, parent).startsWith("..")) {
        break;
      }
      dir = parent;
    }
    if (!pkgDir) {
      throw new Error(`package not found: ${name}`);
    }
    if (visited.has(pkgDir)) {
      return;
    }
    visited.add(pkgDir);
    const json = JSON.parse(
      fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"),
    ) as PackageJSON & { dependencies?: Record<string, string> };
    if (!json.private) {
      const key = `${json.name}@${json.version}`;
      if (!packages.has(key)) {
        packages.set(key, readPackageLicense(pkgDir, json));
      }
    }
    for (const dep of Object.keys(json.dependencies || {})) {
      visit(dep, pkgDir);
    }
  };
  for (const file of sourceFiles) {
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(
      /\bfrom\s+["']([^"']+)["']|\bimport\s*\(?\s*["']([^"']+)["']/g,
    )) {
      const specifier = match[1] || match[2];
      if (/^(\.|\/|[a-z]+:|@\/|virtual:|\0)/.test(specifier)) {
        continue;
      }
      const parts = specifier.split("/");
      const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
      visit(name, rootDir);
    }
  }
}

export type ThirdPartyLicensesOptions = {
  // npm 以外の経路でバンドルに入るもののライセンス。一覧の末尾に並ぶ。
  extras?: ExtraLicense[];
  // 別のビルドでバンドルされるソースファイル (PWA の Service Worker)。
  // import しているパッケージを一覧に含める。collectImportedPackageLicenses を参照。
  separatelyBundledSources?: string[];
};

// レンダラーのバンドルに入ったパッケージのライセンス一覧を出力するプラグイン。
//
// Worker は別のバンドルとして作られるため、vite.config の worker.plugins にも
// workerPlugin() を登録すること。Worker のバンドルは本体のバンドルの変換中に作られるので、
// 本体の generateBundle の時点では集め終わっている。
export function thirdPartyLicenses(options: ThirdPartyLicensesOptions = {}) {
  const extras = options.extras || [];
  const separatelyBundledSources = options.separatelyBundledSources || [];
  let rootDir = process.cwd();
  let workerPackages = new Map<string, ThirdPartyLicense>();

  const collect = (
    bundle: Record<string, { type: string; moduleIds?: string[] }>,
    packages: Map<string, ThirdPartyLicense>,
  ) => {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type === "chunk" && chunk.moduleIds) {
        collectPackageLicenses(chunk.moduleIds, packages);
      }
    }
  };

  const plugin = (): Plugin => ({
    name: THIRD_PARTY_LICENSES_PLUGIN_NAME,
    configResolved(config) {
      rootDir = config.root;
    },
    buildStart() {
      // watch モードなどで再びビルドする場合に前回の結果を持ち越さない。
      workerPackages = new Map();
    },
    generateBundle(_, bundle) {
      const packages = new Map(workerPackages);
      collect(bundle, packages);
      collectImportedPackageLicenses(separatelyBundledSources, rootDir, packages);
      this.emitFile({
        type: "asset",
        fileName: THIRD_PARTY_LICENSES_FILE_NAME,
        source: JSON.stringify(buildLicenseList(packages, extras)),
      });
    },
    configureServer(server) {
      // 開発サーバーではバンドルが無いため、package-lock.json の依存の全てを返す。
      server.middlewares.use((req, res, next) => {
        const pathname = new URL(req.url || "/", "http://localhost").pathname;
        if (pathname !== `/${THIRD_PARTY_LICENSES_FILE_NAME}`) {
          next();
          return;
        }
        const list = buildLicenseList(collectLockfileLicenses(server.config.root), extras);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(list));
      });
    },
  });

  const workerPlugin = (): Plugin => ({
    name: "shogihome-third-party-licenses-worker",
    generateBundle(_, bundle) {
      collect(bundle, workerPackages);
    },
  });

  return { plugin, workerPlugin };
}

export const THIRD_PARTY_LICENSES_PLUGIN_NAME = "shogihome-third-party-licenses";

// ShogiHome のレンダラーの一覧の設定。npm 以外の経路で入るものをここに書く。
export function shogihomeThirdPartyLicenses(
  options: Omit<ThirdPartyLicensesOptions, "extras"> = {},
) {
  return thirdPartyLicenses({
    ...options,
    extras: [
      {
        // public/icon/ のアイコン画像
        name: "Material Icons",
        license: "Apache-2.0",
        publisher: "Google",
        repository: "https://github.com/google/material-design-icons",
        file: path.resolve(import.meta.dirname, "../licenses/material-icons.txt"),
      },
    ],
  });
}
