import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildLicenseList,
  collectImportedPackageLicenses,
  collectLockfileLicenses,
  collectPackageLicenses,
  findLicenseFiles,
  findPackage,
  isAllowedLicense,
  normalizeRepository,
  shogihomeThirdPartyLicenses,
  THIRD_PARTY_LICENSES_FILE_NAME,
  type ThirdPartyLicense,
} from "@plugins/third_party_licenses.js";

// node_modules を模したディレクトリを作る。
function writeFiles(root: string, files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    const fullPath = path.join(root, file);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content);
  }
}

function pkgJSON(json: object): string {
  return JSON.stringify(json);
}

describe("plugins/third_party_licenses", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "shogihome-license-test-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("isAllowedLicense", () => {
    expect(isAllowedLicense("MIT")).toBe(true);
    expect(isAllowedLicense("MIT*")).toBe(true);
    expect(isAllowedLicense("(MIT OR Apache-2.0)")).toBe(true);
    expect(isAllowedLicense("MIT AND BSD-3-Clause")).toBe(true);
    expect(isAllowedLicense("MIT, ISC")).toBe(true);
    // OR も厳しく扱う
    expect(isAllowedLicense("(MIT OR GPL-3.0)")).toBe(false);
    expect(isAllowedLicense("GPL-3.0-or-later")).toBe(false);
    expect(isAllowedLicense("UNKNOWN")).toBe(false);
    expect(isAllowedLicense("")).toBe(false);
  });

  it("normalizeRepository", () => {
    expect(normalizeRepository("git+https://github.com/a/b.git")).toBe("https://github.com/a/b");
    expect(normalizeRepository({ url: "git://github.com/a/b.git" })).toBe("https://github.com/a/b");
    expect(normalizeRepository("github:a/b")).toBe("https://github.com/a/b");
    expect(normalizeRepository("a/b")).toBe("https://github.com/a/b");
    expect(normalizeRepository(undefined)).toBe("");
  });

  it("findLicenseFiles", () => {
    writeFiles(root, {
      "README.md": "readme",
      "LICENSE.md": "license",
      NOTICE: "notice",
      "LICENSE-APACHE": "apache",
      "index.js": "",
    });
    // 主たるものは名前順で最初に一致したもの。残りは補足として後に並ぶ。
    expect(findLicenseFiles(root).map((f) => path.basename(f))).toEqual([
      "LICENSE-APACHE",
      "LICENSE.md",
      "NOTICE",
    ]);
  });

  it("findPackage", () => {
    writeFiles(root, {
      "node_modules/foo/package.json": pkgJSON({ name: "foo", version: "1.0.0" }),
      // type を指定するためだけの package.json は飛ばす
      "node_modules/foo/dist/esm/package.json": pkgJSON({ type: "module" }),
      "node_modules/foo/dist/esm/index.js": "",
      "src/index.ts": "",
    });
    const pkg = findPackage(path.join(root, "node_modules/foo/dist/esm/index.js?v=123"));
    expect(pkg?.dir).toBe(path.join(root, "node_modules/foo"));
    expect(pkg?.json.name).toBe("foo");
    expect(findPackage(path.join(root, "src/index.ts"))).toBeUndefined();
  });

  it("collectPackageLicenses", () => {
    writeFiles(root, {
      "node_modules/foo/package.json": pkgJSON({
        name: "foo",
        version: "1.0.0",
        license: "MIT",
        author: "Foo Author <foo@example.com>",
        repository: "git+https://github.com/example/foo.git",
      }),
      "node_modules/foo/LICENSE": "MIT License\nfoo",
      "node_modules/foo/a.js": "",
      "node_modules/foo/b.js": "",
      "node_modules/@scope/bar/package.json": pkgJSON({ name: "@scope/bar", version: "2.0.0" }),
      "node_modules/@scope/bar/LICENSE.txt": "Permission is hereby granted, free of charge",
      "node_modules/@scope/bar/index.js": "",
      "node_modules/private/package.json": pkgJSON({ name: "private", private: true }),
      "node_modules/private/index.js": "",
    });
    const packages = new Map<string, ThirdPartyLicense>();
    collectPackageLicenses(
      [
        "\0virtual:module",
        path.join(root, "src/main.ts"),
        path.join(root, "node_modules/foo/a.js"),
        path.join(root, "node_modules/foo/b.js"),
        path.join(root, "node_modules/@scope/bar/index.js"),
        path.join(root, "node_modules/private/index.js"),
      ],
      packages,
    );
    expect([...packages.keys()]).toEqual(["foo@1.0.0", "@scope/bar@2.0.0"]);
    expect(packages.get("foo@1.0.0")).toEqual({
      name: "foo",
      version: "1.0.0",
      license: "MIT",
      publisher: "Foo Author",
      repository: "https://github.com/example/foo",
      text: "MIT License\nfoo",
    });
    // license の無いものはライセンスファイルから推測する
    expect(packages.get("@scope/bar@2.0.0")?.license).toBe("MIT*");
  });

  it("collectPackageLicenses/notAllowed", () => {
    writeFiles(root, {
      "node_modules/gpl/package.json": pkgJSON({
        name: "gpl",
        version: "1.0.0",
        license: "GPL-3.0",
      }),
      "node_modules/gpl/index.js": "",
    });
    expect(() =>
      collectPackageLicenses([path.join(root, "node_modules/gpl/index.js")], new Map()),
    ).toThrow(/"gpl@1.0.0" is licensed under "GPL-3.0" which is not permitted/);
  });

  it("collectPackageLicenses/supplementary", () => {
    writeFiles(root, {
      "node_modules/foo/package.json": pkgJSON({
        name: "foo",
        version: "1.0.0",
        license: "Apache-2.0",
      }),
      "node_modules/foo/LICENSE": "Apache License",
      "node_modules/foo/NOTICE": "Copyright Foo",
      "node_modules/foo/index.js": "",
    });
    const packages = new Map<string, ThirdPartyLicense>();
    collectPackageLicenses([path.join(root, "node_modules/foo/index.js")], packages);
    expect(packages.get("foo@1.0.0")?.text).toBe(
      "=======\nLICENSE\n=======\n\nApache License\n\n\n======\nNOTICE\n======\n\nCopyright Foo\n",
    );
  });

  it("collectImportedPackageLicenses", () => {
    writeFiles(root, {
      "src/sw.js": [
        'import { a } from "foo";',
        'import { b } from "@scope/bar/sub";',
        'import { c } from "./local.js";',
        'import "side-effect";',
      ].join("\n"),
      "node_modules/foo/package.json": pkgJSON({
        name: "foo",
        version: "1.0.0",
        license: "MIT",
        dependencies: { dep: "^1.0.0" },
      }),
      // 入れ子の node_modules を優先する
      "node_modules/foo/node_modules/dep/package.json": pkgJSON({
        name: "dep",
        version: "1.0.0",
        license: "MIT",
      }),
      "node_modules/dep/package.json": pkgJSON({ name: "dep", version: "2.0.0", license: "MIT" }),
      "node_modules/@scope/bar/package.json": pkgJSON({
        name: "@scope/bar",
        version: "1.0.0",
        license: "ISC",
        dependencies: { dep: "^2.0.0" },
      }),
      "node_modules/side-effect/package.json": pkgJSON({
        name: "side-effect",
        version: "1.0.0",
        license: "MIT",
      }),
    });
    const packages = new Map<string, ThirdPartyLicense>();
    collectImportedPackageLicenses([path.join(root, "src/sw.js")], root, packages);
    expect([...packages.keys()].sort()).toEqual([
      "@scope/bar@1.0.0",
      "dep@1.0.0",
      "dep@2.0.0",
      "foo@1.0.0",
      "side-effect@1.0.0",
    ]);
  });

  it("collectLockfileLicenses", () => {
    writeFiles(root, {
      "package-lock.json": pkgJSON({
        packages: {
          "": { name: "app" },
          "node_modules/foo": { version: "1.0.0" },
          "node_modules/dev": { version: "1.0.0", dev: true },
          "node_modules/opt": { version: "1.0.0", optional: true },
        },
      }),
      "node_modules/foo/package.json": pkgJSON({ name: "foo", version: "1.0.0", license: "MIT" }),
    });
    expect([...collectLockfileLicenses(root, { strict: true }).keys()]).toEqual(["foo@1.0.0"]);

    // node_modules が package-lock.json と食い違う
    writeFiles(root, {
      "node_modules/foo/package.json": pkgJSON({ name: "foo", version: "1.0.1", license: "MIT" }),
    });
    expect(() => collectLockfileLicenses(root, { strict: true })).toThrow(
      /"node_modules\/foo" is 1.0.1 but package-lock.json expects 1.0.0/,
    );
    expect([...collectLockfileLicenses(root).keys()]).toEqual(["foo@1.0.1"]);
  });

  it("buildLicenseList", () => {
    writeFiles(root, { "extra.txt": "extra license" });
    const packages = new Map<string, ThirdPartyLicense>([
      ["b@1.0.0", { name: "b", version: "1.0.0", license: "MIT" }],
      ["a@2.0.0", { name: "a", version: "2.0.0", license: "MIT" }],
      ["a@1.0.0", { name: "a", version: "1.0.0", license: "MIT" }],
    ]);
    const list = buildLicenseList(packages, [
      { name: "Extra", license: "Apache-2.0", file: path.join(root, "extra.txt") },
    ]);
    expect(list.packages.map((p) => `${p.name}@${p.version}`)).toEqual([
      "a@1.0.0",
      "a@2.0.0",
      "b@1.0.0",
      "Extra@undefined",
    ]);
    expect(list.packages[3]).toEqual({
      name: "Extra",
      license: "Apache-2.0",
      text: "extra license",
    });
  });

  // ShogiHome の設定で、npm 以外のもの (Material Icons) のライセンス全文が読めること。
  it("shogihomeThirdPartyLicenses", () => {
    writeFiles(root, {
      "node_modules/foo/package.json": pkgJSON({ name: "foo", version: "1.0.0", license: "MIT" }),
      "node_modules/foo/LICENSE": "MIT License",
      "node_modules/foo/index.js": "",
      "node_modules/bar/package.json": pkgJSON({ name: "bar", version: "1.0.0", license: "MIT" }),
      "node_modules/bar/worker.js": "",
    });
    const { plugin, workerPlugin } = shogihomeThirdPartyLicenses();
    const main = plugin();
    const worker = workerPlugin();
    const emitted: { fileName: string; source: string }[] = [];
    const call = (hook: unknown, context: object, ...args: unknown[]) =>
      (hook as (this: object, ...args: unknown[]) => void).call(context, ...args);
    call(main.configResolved, {}, { root });
    call(main.buildStart, {});
    call(
      worker.generateBundle,
      {},
      {},
      {
        "worker.js": { type: "chunk", moduleIds: [path.join(root, "node_modules/bar/worker.js")] },
      },
    );
    call(
      main.generateBundle,
      { emitFile: (file: { fileName: string; source: string }) => emitted.push(file) },
      {},
      {
        "main.js": { type: "chunk", moduleIds: [path.join(root, "node_modules/foo/index.js")] },
        "style.css": { type: "asset" },
      },
    );
    expect(emitted.map((file) => file.fileName)).toEqual([THIRD_PARTY_LICENSES_FILE_NAME]);
    const list = JSON.parse(emitted[0].source);
    expect(list.packages.map((p: ThirdPartyLicense) => p.name)).toEqual([
      "bar",
      "foo",
      "Material Icons",
    ]);
    expect(list.packages[2].text).toMatch(/Apache License\s+Version 2\.0/);
  });
});
