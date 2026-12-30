import fs from "node:fs";
import path from "node:path";
import { InitialPositionSFEN } from "tsshogi";
import { getRecordIndexWasmPath, getTempPathForTesting } from "@/background/proc/env.js";
import { RecordIndexWasm } from "@/background/record-index/wasm.js";
import {
  RootIndex,
  RootSnapshot,
  selectCompactionTargets,
} from "@/background/record-index/root.js";
import {
  indexFile,
  resolveRelPath,
  RetryableIndexError,
  SUPPORTED_EXTENSIONS,
} from "@/background/record-index/indexer.js";
import { updateRoot, UpdateOptions } from "@/background/record-index/update.js";
import { search } from "@/background/record-index/search.js";
import { ScanCanceledError, RootUnavailableError } from "@/background/record-index/scan.js";
import { listManifestGenerations, ManifestVersions } from "@/background/record-index/manifest.js";
import { dirOf } from "@/background/record-index/paths.js";

const wasm = new RecordIndexWasm(getRecordIndexWasmPath());
const versions: ManifestVersions = {
  zobristVersion: wasm.zobristVersion,
  parserVersion: wasm.parserVersion,
  textDecodingRule: "autoDetect",
};

let testNo = 0;
function newDirs() {
  testNo++;
  const base = path.join(getTempPathForTesting(), "record-index/update", `${testNo}`);
  const root = path.join(base, "root");
  const index = path.join(base, "index");
  fs.mkdirSync(root, { recursive: true });
  return { root, index };
}

const OPENINGS = ["７六歩(77)", "２六歩(27)", "５六歩(57)", "１六歩(17)"];
const REPLIES = ["３四歩(33)", "８四歩(83)", "５四歩(53)"];

/** 2 手の棋譜 (先手の初手と後手の応手) */
function kif(opening: number, reply: number, black = "先手", date = "2024/05/01"): string {
  return [
    `開始日時：${date}`,
    `先手：${black}`,
    "後手：後手",
    `   1 ${OPENINGS[opening]}`,
    `   2 ${REPLIES[reply]}`,
    "   3 投了",
    "",
  ].join("\n");
}

let mtimeCounter = 0;
function writeFile(root: string, relPath: string, content: string) {
  const file = resolveRelPath(root, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  // mtime を確実に変える
  mtimeCounter++;
  const t = new Date(Date.UTC(2020, 0, 1) + mtimeCounter * 1000);
  fs.utimesSync(file, t, t);
}

function touchDir(root: string, relDir: string) {
  mtimeCounter++;
  const t = new Date(Date.UTC(2020, 0, 1) + mtimeCounter * 1000);
  fs.utimesSync(resolveRelPath(root, relDir), t, t);
}

function options(root: string, index: RootIndex, extra?: Partial<UpdateOptions>): UpdateOptions {
  return {
    rootPath: root,
    index,
    indexer: (relPath) => indexFile(wasm, resolveRelPath(root, relPath), { autoDetect: true }),
    concurrency: 3,
    extensions: SUPPORTED_EXTENSIONS,
    quick: false,
    parserVersion: versions.parserVersion,
    zobristVersion: versions.zobristVersion,
    sortEntries: (data) => wasm.sortEntries(data),
    ...extra,
  };
}

function hashOf(sfen: string): bigint {
  return wasm.hashSFEN(sfen) as bigint;
}

const AFTER_7G7F = "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1";

function searchPaths(index: RootIndex, sfen: string): string[] {
  const session = search([{ rootNo: 0, index }], hashOf(sfen));
  return session
    .getPage(0, session.total)
    .map((item) => item.relPath)
    .sort();
}

function indexedPaths(index: RootIndex): string[] {
  return Array.from(index.files())
    .filter((f) => f.gameId !== undefined)
    .map((f) => f.relPath);
}

describe("record-index/update", () => {
  it("create and update", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0));
    writeFile(dirs.root, "b.kifu", kif(1, 1));
    writeFile(dirs.root, "sub/c.kif", kif(0, 1, "C", "2023年1月2日"));
    writeFile(dirs.root, "sub/deep/d.kif", kif(2, 2));
    writeFile(dirs.root, "sub-x/e.kif", kif(0, 2));
    writeFile(dirs.root, "broken.kif", "   1 ７六歩(78)\n");
    writeFile(dirs.root, "ignored.jkf", "{}");
    writeFile(dirs.root, ".hidden/f.kif", kif(0, 0));
    const { index, reset } = RootIndex.open(dirs.index, versions);
    expect(reset).toBe(false);
    try {
      const result = await updateRoot(options(dirs.root, index, { batchSize: 2 }));
      expect(result).toEqual({ added: 5, removed: 0, errors: 1 });
      expect(index.gameCount).toBe(5);
      expect(index.manifest.segments.length).toBe(3);
      expect(index.manifest.errors.map((e) => e.relPath)).toEqual(["broken.kif"]);
      // 相対パスの順 (ディレクトリ → ファイル名)
      expect(indexedPaths(index)).toEqual([
        "a.kif",
        "b.kifu",
        "sub/c.kif",
        "sub/deep/d.kif",
        "sub-x/e.kif",
      ]);
      expect(searchPaths(index, InitialPositionSFEN.STANDARD)).toEqual([
        "a.kif",
        "b.kifu",
        "sub-x/e.kif",
        "sub/c.kif",
        "sub/deep/d.kif",
      ]);
      expect(searchPaths(index, AFTER_7G7F)).toEqual(["a.kif", "sub-x/e.kif", "sub/c.kif"]);

      // 集計と並べ替え
      const session = search([{ rootNo: 0, index }], hashOf(AFTER_7G7F));
      expect(session.summary.total).toBe(3);
      // 先手番で投了しているため後手の勝ち
      expect(session.summary.whiteWin).toBe(3);
      expect(session.summary.blackWin).toBe(0);
      expect(session.summary.nextMoves.map((s) => s.count)).toEqual([1, 1, 1]);
      const page = session.getPage(0, 10);
      // 日付の新しい順 (sub/c.kif は 2023 年)
      expect(page[page.length - 1].relPath).toBe("sub/c.kif");
      expect(page[page.length - 1].black).toBe("C");
      expect(page[0].ply).toBe(1);

      // 変更: 追加・削除・内容の変更・ディレクトリの削除
      writeFile(dirs.root, "sub/g.kif", kif(0, 0));
      fs.unlinkSync(resolveRelPath(dirs.root, "b.kifu"));
      writeFile(dirs.root, "a.kif", kif(3, 0));
      fs.rmSync(resolveRelPath(dirs.root, "sub/deep"), { recursive: true });
      touchDir(dirs.root, "");
      touchDir(dirs.root, "sub");
      const result2 = await updateRoot(options(dirs.root, index, { quick: true }));
      expect(result2).toEqual({ added: 2, removed: 3, errors: 0 });
      expect(indexedPaths(index)).toEqual(["a.kif", "sub/c.kif", "sub/g.kif", "sub-x/e.kif"]);
      expect(searchPaths(index, AFTER_7G7F)).toEqual(["sub-x/e.kif", "sub/c.kif", "sub/g.kif"]);
      // 読み込みに失敗したファイルは、変わっていなければ読み直さない
      expect(index.manifest.errors.map((e) => e.relPath)).toEqual(["broken.kif"]);

      // 変化なし
      const result3 = await updateRoot(options(dirs.root, index, { quick: true }));
      expect(result3).toEqual({ added: 0, removed: 0, errors: 0 });
      // パーサーのバージョンが上がったら、読み込みに失敗したファイルだけを読み直す
      // (ディレクトリの mtime が変わっていない簡易スキャンでも読み直す)
      const read: string[] = [];
      const result4 = await updateRoot(
        options(dirs.root, index, {
          quick: true,
          parserVersion: versions.parserVersion + 1,
          indexer: async (relPath) => {
            read.push(relPath);
            return indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true });
          },
        }),
      );
      expect(result4).toEqual({ added: 0, removed: 0, errors: 1 });
      expect(read).toEqual(["broken.kif"]);
      expect(index.manifest.errors).toEqual([
        expect.objectContaining({
          relPath: "broken.kif",
          parserVersion: versions.parserVersion + 1,
        }),
      ]);
    } finally {
      index.close();
    }

    // 開き直しても同じ内容
    const reopened = RootIndex.open(dirs.index, versions);
    try {
      expect(reopened.reset).toBe(false);
      expect(indexedPaths(reopened.index)).toEqual([
        "a.kif",
        "sub/c.kif",
        "sub/g.kif",
        "sub-x/e.kif",
      ]);
    } finally {
      reopened.index.close();
    }

    // 文字コードの設定が変わったら作り直す
    const changed = RootIndex.open(dirs.index, { ...versions, textDecodingRule: "strict" });
    try {
      expect(changed.reset).toBe(true);
      expect(changed.index.gameCount).toBe(0);
    } finally {
      changed.index.close();
    }
  });

  it("quick scan skips unchanged directories", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "sub/a.kif", kif(0, 0));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      const dirTime = new Date(Date.UTC(2021, 0, 1));
      fs.utimesSync(resolveRelPath(dirs.root, "sub"), dirTime, dirTime);
      await updateRoot(options(dirs.root, index));
      // 内容だけを書き換える (ディレクトリの mtime は変えない)
      writeFile(dirs.root, "sub/a.kif", kif(1, 0));
      fs.utimesSync(resolveRelPath(dirs.root, "sub"), dirTime, dirTime);
      const quick = await updateRoot(options(dirs.root, index, { quick: true }));
      expect(quick).toEqual({ added: 0, removed: 0, errors: 0 });
      // 完全スキャンでは検出する
      const full = await updateRoot(options(dirs.root, index));
      expect(full).toEqual({ added: 1, removed: 1, errors: 0 });
      expect(index.manifest.lastFullScanTime).toBeDefined();
    } finally {
      index.close();
    }
  });

  it("KI2 and CSA files", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.ki2", "▲７六歩    △３四歩\n");
    writeFile(dirs.root, "b.KI2U", "▲７六歩\nまで1手で先手の勝ち\n");
    writeFile(dirs.root, "c.csa", "V2.2\nPI\n+\n+7776FU\n%TORYO\n");
    writeFile(dirs.root, "broken.csa", "PI\n+\n+7776GI\n");
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      const result = await updateRoot(options(dirs.root, index));
      expect(result).toEqual({ added: 3, removed: 0, errors: 1 });
      expect(searchPaths(index, AFTER_7G7F)).toEqual(["a.ki2", "b.KI2U", "c.csa"]);
    } finally {
      index.close();
    }
  });

  it("quick scan finds files of newly supported formats in unchanged directories", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "sub/a.kif", kif(0, 0));
    writeFile(dirs.root, "sub/b.csa", "PI\n+\n+7776FU\n");
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      // CSA に対応していないバージョンで作ったインデクス
      await updateRoot(options(dirs.root, index, { extensions: [".kif", ".kifu"] }));
      expect(indexedPaths(index)).toEqual(["sub/a.kif"]);
      const quick = { quick: true };
      // 通知されたファイルだけの更新では、スキャン済みとして扱わない
      writeFile(dirs.root, "sub/a.kif", kif(0, 1));
      await updateRoot(options(dirs.root, index, { ...quick, files: new Set(["sub/a.kif"]) }));
      const result = await updateRoot(options(dirs.root, index, quick));
      expect(result).toEqual({ added: 1, removed: 0, errors: 0 });
      expect(indexedPaths(index).sort()).toEqual(["sub/a.kif", "sub/b.csa"]);
      // 2 回目からは通常の簡易スキャンに戻る
      const { lastFullScanTime } = index.manifest;
      const again = await updateRoot(options(dirs.root, index, { ...quick, now: () => 1 }));
      expect(again).toEqual({ added: 0, removed: 0, errors: 0 });
      expect(index.manifest.lastFullScanTime).toBe(lastFullScanTime);
      expect(index.manifest.lastScanTime).toBe(1);
    } finally {
      index.close();
    }
  });

  it("newly supported formats are found under directories that could not be read", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "d/sub/a.kif", kif(0, 0));
    writeFile(dirs.root, "d/sub/b.csa", "PI\n+\n+7776FU\n");
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await updateRoot(options(dirs.root, index, { extensions: [".kif", ".kifu"] }));
      // 対応形式が増えた後の最初と次のスキャンで、親ディレクトリが読めない
      const target = resolveRelPath(dirs.root, "d");
      const original = fs.promises.readdir;
      const spy = vi.spyOn(fs.promises, "readdir").mockImplementation(((
        p: fs.PathLike,
        ...args: unknown[]
      ) => {
        if (path.resolve(p.toString()) === path.resolve(target)) {
          return Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }));
        }
        return (original as (...a: unknown[]) => unknown)(p, ...args);
      }) as typeof original);
      try {
        await updateRoot(options(dirs.root, index, { quick: true }));
        await updateRoot(options(dirs.root, index, { quick: true }));
      } finally {
        spy.mockRestore();
      }
      expect(indexedPaths(index)).toEqual(["d/sub/a.kif"]);
      // 読めるようになれば、簡易スキャンで拾える
      const result = await updateRoot(options(dirs.root, index, { quick: true }));
      expect(result).toEqual({ added: 1, removed: 0, errors: 0 });
      expect(indexedPaths(index).sort()).toEqual(["d/sub/a.kif", "d/sub/b.csa"]);
      expect(Object.values(index.manifest.directories)).not.toContain("unavailable");
    } finally {
      index.close();
    }
  });

  it("batch size is enforced within a directory", async () => {
    const dirs = newDirs();
    for (let i = 0; i < 10; i++) {
      writeFile(dirs.root, `f${i}.kif`, kif(i % 4, i % 3));
    }
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await updateRoot(options(dirs.root, index, { batchSize: 3 }));
      expect(index.manifest.segments.map((s) => s.games)).toEqual([3, 3, 3, 1]);
      expect(index.gameCount).toBe(10);
    } finally {
      index.close();
    }
  });

  it("concurrency can change during an update", async () => {
    const dirs = newDirs();
    for (let i = 0; i < 12; i++) {
      writeFile(dirs.root, `f${i}.kif`, kif(i % 4, i % 3));
    }
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      let running = 0;
      let maxRunningAfterChange = 0;
      let concurrency = 4;
      let indexed = 0;
      await updateRoot(
        options(dirs.root, index, {
          concurrency: () => concurrency,
          indexer: async (relPath) => {
            running++;
            if (indexed >= 4) {
              maxRunningAfterChange = Math.max(maxRunningAfterChange, running);
            }
            await new Promise((resolve) => setTimeout(resolve, 5));
            indexed++;
            if (indexed === 2) {
              concurrency = 1;
            }
            running--;
            return indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true });
          },
        }),
      );
      expect(index.gameCount).toBe(12);
      expect(maxRunningAfterChange).toBe(1);
    } finally {
      index.close();
    }
  });

  it("resume after cancel", async () => {
    const dirs = newDirs();
    for (let i = 0; i < 20; i++) {
      writeFile(dirs.root, `d${i % 3}/f${i}.kif`, kif(i % 4, i % 3));
    }
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      let indexed = 0;
      await expect(
        updateRoot(
          options(dirs.root, index, {
            batchSize: 4,
            concurrency: 1,
            indexer: async (relPath) => {
              indexed++;
              return indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true });
            },
            isCanceled: () => indexed >= 9,
          }),
        ),
      ).rejects.toThrow(ScanCanceledError);
      const partial = index.gameCount;
      expect(partial).toBeGreaterThan(0);
      expect(partial).toBeLessThan(20);
      // 中断した時点ではディレクトリの表を更新しないため、簡易スキャンでも残りを処理できる
      const result = await updateRoot(options(dirs.root, index, { quick: true }));
      expect(result.added).toBe(20 - partial);
      expect(index.gameCount).toBe(20);
      expect(new Set(indexedPaths(index)).size).toBe(20);
    } finally {
      index.close();
    }
  });

  it("cancel keeps old versions of unprocessed changed files", async () => {
    const dirs = newDirs();
    for (let i = 0; i < 12; i++) {
      writeFile(dirs.root, `d${i % 3}/f${i}.kif`, kif(i % 4, i % 3, "旧"));
    }
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await updateRoot(options(dirs.root, index));
      expect(index.gameCount).toBe(12);
      // 中身だけを書き換える
      for (let i = 0; i < 12; i++) {
        writeFile(dirs.root, `d${i % 3}/f${i}.kif`, kif(i % 4, i % 3, "新"));
      }
      const snapshot = index.acquireSnapshot();
      const refsOf = (s: RootSnapshot) => (s as unknown as { refs: number }).refs;
      let indexed = 0;
      await expect(
        updateRoot(
          options(dirs.root, index, {
            batchSize: 2,
            concurrency: 1,
            indexer: async (relPath) => {
              indexed++;
              return indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true });
            },
            isCanceled: () => indexed >= 5,
          }),
        ),
      ).rejects.toThrow(ScanCanceledError);
      // 途中で終えても、ファイル一覧の読み取りが参照していた世代は解放されている
      expect(refsOf(snapshot)).toBe(1);
      snapshot.release();
      // 読み終えたファイルは新しい棋譜に、読む前だったファイルは古い棋譜のまま残る
      expect(index.gameCount).toBe(12);
      expect(new Set(indexedPaths(index)).size).toBe(12);
      const blacks = () => {
        const session = search([{ rootNo: 0, index }], hashOf(InitialPositionSFEN.STANDARD));
        return session.getPage(0, session.total).map((item) => item.black);
      };
      const partial = blacks().filter((b) => b === "新").length;
      expect(partial).toBeGreaterThan(0);
      expect(partial).toBeLessThan(12);
      // 再開すれば全て新しい棋譜になる
      await updateRoot(options(dirs.root, index));
      expect(index.gameCount).toBe(12);
      expect(blacks()).toEqual(new Array(12).fill("新"));
    } finally {
      index.close();
    }
  });

  it.each([
    ["readdir", "d"],
    ["stat", "d"],
    ["stat", "d/a.kif"],
    ["stat", "top.kif"],
  ] as const)(
    "keep contents of directories that cannot be read (%s %s)",
    async (method, failingPath) => {
      const dirs = newDirs();
      writeFile(dirs.root, "d/a.kif", kif(0, 0));
      writeFile(dirs.root, "d/sub/b.kif", kif(1, 0));
      writeFile(dirs.root, "d/bad.kif", "   1 ７六歩(78)\n");
      writeFile(dirs.root, "e/c.kif", kif(2, 0));
      writeFile(dirs.root, "top.kif", kif(3, 0));
      const { index } = RootIndex.open(dirs.index, versions);
      try {
        await updateRoot(options(dirs.root, index));
        expect(indexedPaths(index)).toEqual(["top.kif", "d/a.kif", "d/sub/b.kif", "e/c.kif"]);
        // 読めなかったディレクトリ自身は、次の簡易スキャンで必ず列挙するように印を付ける
        const unavailableDir =
          method === "stat" && failingPath.endsWith(".kif") ? dirOf(failingPath) : failingPath;
        const directories = { ...index.manifest.directories, [unavailableDir]: "unavailable" };
        const errors = index.manifest.errors;
        expect(errors.map((e) => e.relPath)).toEqual(["d/bad.kif"]);

        // ディレクトリやファイルが一時的に読めない (削除されたのではない)
        const target = resolveRelPath(dirs.root, failingPath);
        const original = fs.promises[method];
        const spy = vi.spyOn(fs.promises, method).mockImplementation(((
          p: fs.PathLike,
          ...args: unknown[]
        ) => {
          if (path.resolve(p.toString()) === path.resolve(target)) {
            return Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }));
          }
          return (original as (...a: unknown[]) => unknown)(p, ...args);
        }) as typeof original);
        try {
          for (const quick of [false, true]) {
            expect(await updateRoot(options(dirs.root, index, { quick }))).toEqual({
              added: 0,
              removed: 0,
              errors: 0,
            });
            expect(indexedPaths(index)).toEqual(["top.kif", "d/a.kif", "d/sub/b.kif", "e/c.kif"]);
            expect({ ...index.manifest.directories }).toEqual(directories);
            expect(index.manifest.errors).toEqual(errors);
          }
        } finally {
          spy.mockRestore();
        }

        // 読めるようになれば、簡易スキャンでも変更を拾える
        fs.unlinkSync(resolveRelPath(dirs.root, "d/sub/b.kif"));
        touchDir(dirs.root, "d/sub");
        await updateRoot(options(dirs.root, index, { quick: true }));
        expect(indexedPaths(index)).toEqual(["top.kif", "d/a.kif", "e/c.kif"]);
      } finally {
        index.close();
      }
    },
  );

  // スキャンの途中でドライブが取り外された場合など
  describe.each([
    ["readdir", "d"],
    ["stat", "d"],
    ["stat", "d/a.kif"],
  ] as const)("not found error during a scan (%s %s)", (method, failingPath) => {
    /** 対象を読む直前に callback を呼ぶ */
    function spyBefore(root: string, callback: () => void) {
      const target = path.resolve(resolveRelPath(root, failingPath));
      const original = fs.promises[method];
      return vi.spyOn(fs.promises, method).mockImplementation(((
        p: fs.PathLike,
        ...args: unknown[]
      ) => {
        if (path.resolve(p.toString()) === target) {
          callback();
        }
        return (original as (...a: unknown[]) => unknown)(p, ...args);
      }) as typeof original);
    }

    async function newIndex() {
      const dirs = newDirs();
      writeFile(dirs.root, "d/a.kif", kif(0, 0));
      writeFile(dirs.root, "e/b.kif", kif(1, 0));
      writeFile(dirs.root, "top.kif", kif(2, 0));
      const { index } = RootIndex.open(dirs.index, versions);
      await updateRoot(options(dirs.root, index));
      // 簡易スキャンでも列挙するようにする
      touchDir(dirs.root, "d");
      return { root: dirs.root, index };
    }

    it.each([false, true])("root is removed (quick=%s)", async (quick) => {
      const { root, index } = await newIndex();
      try {
        const manifest = index.manifest;
        const spy = spyBefore(root, () => {
          if (fs.existsSync(root)) {
            fs.renameSync(root, `${root}-moved`);
          }
        });
        try {
          await expect(updateRoot(options(root, index, { quick }))).rejects.toThrow(
            RootUnavailableError,
          );
        } finally {
          spy.mockRestore();
        }
        // 残りの棋譜を削除されたものとして扱わない
        expect(index.manifest).toBe(manifest);
        expect(indexedPaths(index)).toEqual(["top.kif", "d/a.kif", "e/b.kif"]);
        fs.renameSync(`${root}-moved`, root);
        expect(await updateRoot(options(root, index, { quick }))).toEqual({
          added: 0,
          removed: 0,
          errors: 0,
        });
      } finally {
        index.close();
      }
    });

    // マウントを解除すると、マウント先が空のディレクトリとして見える
    it("root is unmounted", async () => {
      const { root, index } = await newIndex();
      try {
        let unmounted = false;
        const stat = fs.promises.stat;
        const spies = [
          vi.spyOn(fs.promises, "stat").mockImplementation((async (
            p: fs.PathLike,
            ...args: unknown[]
          ) => {
            const result = await (stat as (...a: unknown[]) => Promise<fs.BigIntStats>)(p, ...args);
            if (unmounted && path.resolve(p.toString()) === path.resolve(root)) {
              result.dev += 1n;
            }
            return result;
          }) as typeof stat),
          spyBefore(root, () => {
            unmounted = true;
            for (const name of ["d", "e", "top.kif"]) {
              fs.rmSync(path.join(root, name), { recursive: true, force: true });
            }
          }),
        ];
        try {
          await expect(updateRoot(options(root, index))).rejects.toThrow(RootUnavailableError);
        } finally {
          spies.reverse().forEach((spy) => spy.mockRestore());
        }
        expect(indexedPaths(index)).toEqual(["top.kif", "d/a.kif", "e/b.kif"]);
      } finally {
        index.close();
      }
    });

    it("only the directory is removed", async () => {
      const { root, index } = await newIndex();
      try {
        const spy = spyBefore(root, () =>
          fs.rmSync(path.join(root, "d"), { recursive: true, force: true }),
        );
        try {
          await updateRoot(options(root, index));
        } finally {
          spy.mockRestore();
        }
        expect(indexedPaths(index)).toEqual(["top.kif", "e/b.kif"]);
      } finally {
        index.close();
      }
    });
  });

  // マウント先が空のディレクトリとして列挙され、エラーにならない
  it.each([1, 10000])("root is unmounted before listing (batchSize=%s)", async (batchSize) => {
    const { root, index: indexDir } = newDirs();
    writeFile(root, "a.kif", kif(0, 0));
    writeFile(root, "d/b.kif", kif(1, 0));
    const { index } = RootIndex.open(indexDir, versions);
    try {
      await updateRoot(options(root, index));
      const { directories, lastScanTime } = index.manifest;
      let unmounted = false;
      const stat = fs.promises.stat;
      const readdir = fs.promises.readdir;
      const spies = [
        vi.spyOn(fs.promises, "stat").mockImplementation((async (
          p: fs.PathLike,
          ...args: unknown[]
        ) => {
          const result = await (stat as (...a: unknown[]) => Promise<fs.BigIntStats>)(p, ...args);
          if (unmounted) {
            result.dev += 1n;
          }
          return result;
        }) as typeof stat),
        vi.spyOn(fs.promises, "readdir").mockImplementation(((
          p: fs.PathLike,
          ...args: unknown[]
        ) => {
          if (!unmounted) {
            unmounted = true;
            fs.rmSync(path.join(root, "a.kif"));
            fs.rmSync(path.join(root, "d"), { recursive: true });
            // マウント先に元からあったファイル
            writeFile(root, "x.kif", kif(2, 0));
          }
          return (readdir as (...a: unknown[]) => unknown)(p, ...args);
        }) as typeof readdir),
      ];
      try {
        await expect(updateRoot(options(root, index, { batchSize }))).rejects.toThrow(
          RootUnavailableError,
        );
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
      expect(indexedPaths(index)).toEqual(expect.arrayContaining(["a.kif", "d/b.kif"]));
      expect(index.manifest).toMatchObject({ directories, lastScanTime });
    } finally {
      index.close();
    }
  });

  it("root is removed while reading changed files", async () => {
    const { root, index: indexDir } = newDirs();
    writeFile(root, "a.kif", kif(0, 0));
    writeFile(root, "b.kif", kif(1, 0));
    const { index } = RootIndex.open(indexDir, versions);
    try {
      await updateRoot(options(root, index));
      const { directories, lastScanTime } = index.manifest;
      writeFile(root, "a.kif", kif(2, 0));
      writeFile(root, "b.kif", kif(3, 0));
      const indexer: UpdateOptions["indexer"] = async (relPath) => {
        if (relPath === "b.kif") {
          fs.renameSync(root, `${root}-moved`);
        }
        return indexFile(wasm, resolveRelPath(root, relPath), { autoDetect: true });
      };
      await expect(updateRoot(options(root, index, { indexer, concurrency: 1 }))).rejects.toThrow(
        RootUnavailableError,
      );
      // 読めた分だけを反映し、読めなかったファイルは古い棋譜を残す
      expect(indexedPaths(index)).toEqual(["a.kif", "b.kif"]);
      expect(index.manifest).toMatchObject({ errors: [], directories, lastScanTime });
      expect(searchPaths(index, InitialPositionSFEN.STANDARD)).toEqual(["a.kif", "b.kif"]);
      fs.renameSync(`${root}-moved`, root);
      expect(await updateRoot(options(root, index))).toEqual({ added: 1, removed: 1, errors: 0 });
    } finally {
      index.close();
    }
  });

  it("update only specified files", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0, "A"));
    writeFile(dirs.root, "b.kif", kif(0, 0, "B"));
    writeFile(dirs.root, "bad.kif", "   1 ７六歩(78)\n");
    writeFile(dirs.root, "d/c.kif", kif(0, 0, "C"));
    const { index } = RootIndex.open(dirs.index, versions);
    const update = (...files: string[]) =>
      updateRoot(options(dirs.root, index, { files: new Set(files) }));
    try {
      await updateRoot(options(dirs.root, index));
      const { directories, lastScanTime, lastFullScanTime } = index.manifest;

      // 大きさと mtime が同じでも読み直す。指定していないファイルの変更は反映しない。
      const { mtime } = fs.statSync(resolveRelPath(dirs.root, "a.kif"));
      writeFile(dirs.root, "a.kif", kif(1, 0, "A"));
      fs.utimesSync(resolveRelPath(dirs.root, "a.kif"), mtime, mtime);
      writeFile(dirs.root, "b.kif", kif(1, 0, "B"));
      writeFile(dirs.root, "other.kif", kif(1, 0));
      writeFile(dirs.root, "new/e.kif", kif(1, 0));
      expect(await update("a.kif", "new/e.kif")).toEqual({ added: 2, removed: 1, errors: 0 });
      expect(indexedPaths(index)).toEqual(["a.kif", "b.kif", "d/c.kif", "new/e.kif"]);
      expect(searchPaths(index, AFTER_7G7F)).toEqual(["b.kif", "d/c.kif"]);
      expect(index.manifest.errors.map((e) => e.relPath)).toEqual(["bad.kif"]);
      expect(index.manifest).toMatchObject({ directories, lastScanTime, lastFullScanTime });

      // エラーの一覧も更新する
      writeFile(dirs.root, "bad.kif", kif(2, 0));
      writeFile(dirs.root, "d/c.kif", "   1 ７六歩(78)\n");
      expect(await update("bad.kif", "d/c.kif")).toEqual({ added: 1, removed: 1, errors: 1 });
      expect(indexedPaths(index)).toEqual(["a.kif", "b.kif", "bad.kif", "new/e.kif"]);
      expect(index.manifest.errors.map((e) => e.relPath)).toEqual(["d/c.kif"]);

      // 削除されたファイル
      fs.unlinkSync(resolveRelPath(dirs.root, "a.kif"));
      fs.rmSync(resolveRelPath(dirs.root, "d"), { recursive: true });
      expect(await update("a.kif", "d/c.kif")).toEqual({ added: 0, removed: 1, errors: 0 });
      expect(indexedPaths(index)).toEqual(["b.kif", "bad.kif", "new/e.kif"]);
      expect(index.manifest.errors).toEqual([]);

      // スキャンの対象にならないファイルは無視する
      const { generation } = index.manifest;
      writeFile(dirs.root, "a.jkf", "{}");
      writeFile(dirs.root, ".git/x.kif", kif(0, 0));
      writeFile(path.dirname(dirs.root), "outside.kif", kif(0, 0));
      expect(await update("a.jkf", ".git/x.kif", "../outside.kif", "none.kif")).toEqual({
        added: 0,
        removed: 0,
        errors: 0,
      });
      expect(index.manifest.generation).toBe(generation);

      // ルートを利用できない場合は、削除されたものとして扱わない
      fs.renameSync(dirs.root, `${dirs.root}-moved`);
      await expect(update("b.kif")).rejects.toThrow(RootUnavailableError);
      expect(index.manifest.generation).toBe(generation);
      fs.renameSync(`${dirs.root}-moved`, dirs.root);

      // 指定していなかったファイルの変更は、次のスキャンで反映する
      expect(await updateRoot(options(dirs.root, index))).toEqual({
        added: 2,
        removed: 1,
        errors: 0,
      });
      expect(indexedPaths(index)).toEqual(["b.kif", "bad.kif", "other.kif", "new/e.kif"]);
    } finally {
      index.close();
    }
  });

  it("specified files that cannot be read temporarily are updated by the next quick scan", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "d/a.kif", kif(0, 0));
    writeFile(dirs.root, "d/sub/b.kif", kif(0, 0));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await updateRoot(options(dirs.root, index));
      const { directories } = index.manifest;
      // 上書き保存ではディレクトリの mtime が変わらない
      writeFile(dirs.root, "d/a.kif", kif(1, 0));
      const spy = vi
        .spyOn(fs.promises, "realpath")
        .mockRejectedValue(Object.assign(new Error("EBUSY"), { code: "EBUSY" }));
      try {
        const files = new Set(["d/a.kif"]);
        expect(await updateRoot(options(dirs.root, index, { files }))).toEqual({
          added: 0,
          removed: 0,
          errors: 0,
        });
      } finally {
        spy.mockRestore();
      }
      // 前回の内容を残し、読めなかったファイルのディレクトリにだけ印を付ける
      expect(searchPaths(index, AFTER_7G7F)).toEqual(["d/a.kif", "d/sub/b.kif"]);
      expect({ ...index.manifest.directories }).toEqual({ ...directories, d: "unavailable" });
      expect(await updateRoot(options(dirs.root, index, { quick: true }))).toEqual({
        added: 1,
        removed: 1,
        errors: 0,
      });
      expect(searchPaths(index, AFTER_7G7F)).toEqual(["d/sub/b.kif"]);
      expect({ ...index.manifest.directories }).toEqual({ ...directories });
    } finally {
      index.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "files specified through symbolic links are updated by the next quick scan if they cannot be read",
    async () => {
      const dirs = newDirs();
      writeFile(dirs.root, "d/a.kif", kif(0, 0));
      writeFile(dirs.root, "e/b.kif", kif(0, 0));
      fs.symlinkSync(path.join(dirs.root, "d"), path.join(dirs.root, "link"));
      const { index } = RootIndex.open(dirs.index, versions);
      try {
        await updateRoot(options(dirs.root, index));
        const { directories } = index.manifest;
        writeFile(dirs.root, "link/a.kif", kif(1, 0));
        const spy = vi
          .spyOn(fs.promises, "realpath")
          .mockRejectedValue(Object.assign(new Error("EBUSY"), { code: "EBUSY" }));
        try {
          await updateRoot(options(dirs.root, index, { files: new Set(["link/a.kif"]) }));
        } finally {
          spy.mockRestore();
        }
        expect(searchPaths(index, AFTER_7G7F)).toEqual(["d/a.kif", "e/b.kif"]);
        expect(await updateRoot(options(dirs.root, index, { quick: true }))).toEqual({
          added: 1,
          removed: 1,
          errors: 0,
        });
        expect(searchPaths(index, AFTER_7G7F)).toEqual(["e/b.kif"]);
        expect({ ...index.manifest.directories }).toEqual({ ...directories });
      } finally {
        index.close();
      }
    },
  );

  it.skipIf(process.platform === "win32")("files specified through symbolic links", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "d/a.kif", kif(0, 0));
    writeFile(path.dirname(dirs.root), "outside/b.kif", kif(0, 0));
    fs.symlinkSync(path.join(dirs.root, "d"), path.join(dirs.root, "link"));
    fs.symlinkSync(path.join(path.dirname(dirs.root), "outside"), path.join(dirs.root, "out"));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      // スキャンと同じく、実際のディレクトリにあるファイルとして登録する
      const files = new Set(["link/a.kif", "out/b.kif"]);
      await updateRoot(options(dirs.root, index, { files }));
      expect(indexedPaths(index)).toEqual(["d/a.kif"]);
      expect(await updateRoot(options(dirs.root, index))).toEqual({
        added: 0,
        removed: 0,
        errors: 0,
      });
    } finally {
      index.close();
    }
  });

  it("newly found directories that cannot be read are listed by the next quick scan", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await updateRoot(options(dirs.root, index));
      // 新しいディレクトリが追加されたが、最初は読めない
      writeFile(dirs.root, "new/b.kif", kif(1, 0));
      touchDir(dirs.root, "");
      const target = resolveRelPath(dirs.root, "new");
      const original = fs.promises.readdir;
      const spy = vi.spyOn(fs.promises, "readdir").mockImplementation(((
        p: fs.PathLike,
        ...args: unknown[]
      ) => {
        if (path.resolve(p.toString()) === path.resolve(target)) {
          return Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }));
        }
        return (original as (...a: unknown[]) => unknown)(p, ...args);
      }) as typeof original);
      try {
        await updateRoot(options(dirs.root, index, { quick: true }));
      } finally {
        spy.mockRestore();
      }
      expect(indexedPaths(index)).toEqual(["a.kif"]);
      // 読めるようになれば、親ディレクトリが変わっていなくても簡易スキャンで拾える
      expect(await updateRoot(options(dirs.root, index, { quick: true }))).toEqual({
        added: 1,
        removed: 0,
        errors: 0,
      });
      expect(indexedPaths(index)).toEqual(["a.kif", "new/b.kif"]);
      // その後は通常どおり mtime で判定する
      expect(await updateRoot(options(dirs.root, index, { quick: true }))).toEqual({
        added: 0,
        removed: 0,
        errors: 0,
      });
      expect(index.manifest.directories["new"]).not.toBe("unavailable");
    } finally {
      index.close();
    }
  });

  it("retry retryable errors without file changes", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0));
    writeFile(dirs.root, "bad.kif", "   1 ７六歩(78)\n");
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      let failing = true;
      const indexer: UpdateOptions["indexer"] = async (relPath) => {
        if (failing && relPath === "a.kif") {
          return new RetryableIndexError("EIO: i/o error, read");
        }
        return indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true });
      };
      expect(await updateRoot(options(dirs.root, index, { indexer }))).toEqual({
        added: 0,
        removed: 0,
        errors: 2,
      });
      expect(index.manifest.errors).toEqual([
        expect.objectContaining({ relPath: "a.kif", retryable: true }),
        expect.not.objectContaining({ retryable: true }),
      ]);
      // ファイルが変わっていなくても、読み直せるようになれば反映される
      failing = false;
      let read: string[] = [];
      const recordingIndexer: UpdateOptions["indexer"] = async (relPath) => {
        read.push(relPath);
        return indexer(relPath);
      };
      // 簡易スキャンでも読み直す (読めるようになってもディレクトリの mtime は変わらない)
      expect(
        await updateRoot(options(dirs.root, index, { quick: true, indexer: recordingIndexer })),
      ).toEqual({
        added: 1,
        removed: 0,
        errors: 0,
      });
      // 解析に失敗したファイルは、パーサーのバージョンが変わるまで読み直さない
      expect(read).toEqual(["a.kif"]);
      expect(indexedPaths(index)).toEqual(["a.kif"]);
      expect(index.manifest.errors.map((e) => e.relPath)).toEqual(["bad.kif"]);
      read = [];
      await updateRoot(options(dirs.root, index, { indexer: recordingIndexer }));
      await updateRoot(options(dirs.root, index, { quick: true, indexer: recordingIndexer }));
      expect(read).toEqual([]);
    } finally {
      index.close();
    }
  });

  it("cancel keeps old versions of changed files that failed to be read", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0, "旧"));
    writeFile(dirs.root, "b.kif", kif(1, 0, "旧"));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await updateRoot(options(dirs.root, index));
      // 中身だけを書き換え、a.kif は一時的なエラーで読めず、その後に中断する
      writeFile(dirs.root, "a.kif", kif(0, 0, "新"));
      writeFile(dirs.root, "b.kif", kif(1, 0, "新"));
      let indexed = 0;
      await expect(
        updateRoot(
          options(dirs.root, index, {
            batchSize: 1,
            concurrency: 1,
            indexer: async (relPath) => {
              indexed++;
              if (relPath === "a.kif") {
                return new RetryableIndexError("EIO: i/o error, read");
              }
              return indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true });
            },
            isCanceled: () => indexed >= 1,
          }),
        ),
      ).rejects.toThrow(ScanCanceledError);
      // エラーは保存されないため、古い棋譜を残す
      expect(index.manifest.errors).toEqual([]);
      expect(indexedPaths(index)).toEqual(["a.kif", "b.kif"]);

      // 完了した場合は、エラーを保存して古い棋譜を無効にする
      const result = await updateRoot(
        options(dirs.root, index, {
          indexer: async (relPath) =>
            relPath === "a.kif"
              ? new RetryableIndexError("EIO: i/o error, read")
              : indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true }),
        }),
      );
      expect(result).toEqual({ added: 1, removed: 2, errors: 1 });
      expect(indexedPaths(index)).toEqual(["b.kif"]);
      expect(index.manifest.errors).toEqual([
        expect.objectContaining({ relPath: "a.kif", retryable: true }),
      ]);
    } finally {
      index.close();
    }
  });

  it("parsing is notified after the file is read", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0));
    for (const [relPath, calls] of [
      ["a.kif", 1],
      ["none.kif", 0],
    ] as const) {
      const onParsing = vi.fn();
      await indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true, onParsing });
      expect(onParsing).toHaveBeenCalledTimes(calls);
    }
  });

  it("file system errors are retryable", async () => {
    const dirs = newDirs();
    const result = await indexFile(wasm, resolveRelPath(dirs.root, "not-exists.kif"), {
      autoDetect: true,
    });
    expect(result).toBeInstanceOf(RetryableIndexError);
  });

  it("directory names that are special in JavaScript objects", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "__proto__/a.kif", kif(0, 0));
    writeFile(dirs.root, "constructor/b.kif", kif(1, 0));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await updateRoot(options(dirs.root, index));
      expect(Object.keys(index.manifest.directories).sort()).toEqual([
        "",
        "__proto__",
        "constructor",
      ]);
      // 変わっていなければ、簡易スキャンでも削除されない
      expect(await updateRoot(options(dirs.root, index, { quick: true }))).toEqual({
        added: 0,
        removed: 0,
        errors: 0,
      });
      expect(indexedPaths(index)).toEqual(["__proto__/a.kif", "constructor/b.kif"]);
    } finally {
      index.close();
    }
    // 開き直しても同じ
    const reopened = RootIndex.open(dirs.index, versions);
    try {
      expect(await updateRoot(options(dirs.root, reopened.index, { quick: true }))).toEqual({
        added: 0,
        removed: 0,
        errors: 0,
      });
      expect(reopened.index.gameCount).toBe(2);
    } finally {
      reopened.index.close();
    }
  });

  it("indexer exceptions are recorded as errors", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0));
    writeFile(dirs.root, "b.kif", kif(1, 0));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      const result = await updateRoot(
        options(dirs.root, index, {
          indexer: async (relPath) => {
            if (relPath === "a.kif") {
              throw new Error("worker crashed");
            }
            return indexFile(wasm, resolveRelPath(dirs.root, relPath), { autoDetect: true });
          },
        }),
      );
      expect(result).toEqual({ added: 1, removed: 0, errors: 1 });
      expect(index.manifest.errors).toEqual([
        expect.objectContaining({ relPath: "a.kif", message: "worker crashed" }),
      ]);
    } finally {
      index.close();
    }
  });

  it("file size limit", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0));
    const result = await indexFile(wasm, resolveRelPath(dirs.root, "a.kif"), {
      autoDetect: true,
      maxFileSize: 10,
    });
    expect(result).toBeInstanceOf(Error);
  });

  it("unavailable root", async () => {
    const dirs = newDirs();
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      await expect(updateRoot(options(path.join(dirs.root, "not-exists"), index))).rejects.toThrow(
        RootUnavailableError,
      );
    } finally {
      index.close();
    }
  });

  it("compaction", async () => {
    const dirs = newDirs();
    for (let i = 0; i < 12; i++) {
      writeFile(dirs.root, `d${i % 3}/f${i}.kif`, kif(i % 4, i % 3));
    }
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      // 1 局ずつセグメントを書いて、セグメントを増やす
      await updateRoot(options(dirs.root, index, { batchSize: 1 }));
      expect(index.manifest.segments.length).toBe(12);
      const before = searchPaths(index, InitialPositionSFEN.STANDARD);
      const sort = (data: Uint8Array) => wasm.sortEntries(data);
      // 上限を超えたので、小さいものから統合する
      expect(index.compact(versions.zobristVersion, sort)).toBe(true);
      expect(index.manifest.segments.length).toBeLessThanOrEqual(8);
      while (index.compact(versions.zobristVersion, sort)) {
        // 不要になるまで統合する
      }
      expect(searchPaths(index, InitialPositionSFEN.STANDARD)).toEqual(before);
      expect(searchPaths(index, AFTER_7G7F)).toHaveLength(3);
      expect(index.gameCount).toBe(12);

      // 削除したファイルの棋譜は、統合で取り除かれ、無効な gameId の一覧からも消える
      for (let i = 0; i < 12; i += 2) {
        fs.unlinkSync(resolveRelPath(dirs.root, `d${i % 3}/f${i}.kif`));
      }
      await updateRoot(options(dirs.root, index));
      expect(index.manifest.deletedGameIds.length).toBe(6);
      while (index.compact(versions.zobristVersion, sort)) {
        // 不要になるまで統合する
      }
      expect(index.manifest.deletedGameIds).toEqual([]);
      expect(index.gameCount).toBe(6);
      expect(searchPaths(index, InitialPositionSFEN.STANDARD)).toHaveLength(6);
      // 統合した後も、突き合わせで変化なしと判定される
      expect(await updateRoot(options(dirs.root, index))).toEqual({
        added: 0,
        removed: 0,
        errors: 0,
      });
    } finally {
      index.close();
    }
  });

  it("compaction targets respect the entry limit", () => {
    const segments = (entries: number[]) =>
      entries.map((liveEntries, index) => ({ index, games: 1, live: 1, liveEntries }));
    // 小さいものから上限に収まる範囲で選ぶ
    expect(
      selectCompactionTargets(segments([50, 10, 20, 30, 40, 60, 70, 80, 90]), 65).sort(),
    ).toEqual([1, 2, 3]);
    // 最も小さい 2 つも上限を超える場合は統合しない
    expect(
      selectCompactionTargets(segments([50, 60, 70, 80, 90, 100, 110, 120, 130]), 100),
    ).toEqual([]);
    // 最も小さいものだけで上限を超える場合も統合しない
    expect(
      selectCompactionTargets(segments([200, 210, 220, 230, 240, 250, 260, 270, 280]), 100),
    ).toEqual([]);
    // 数による統合ができなくても、無効な棋譜の多いセグメントは書き直す
    const sparse = segments([50, 60, 70, 80, 90, 100, 110, 120, 130]);
    sparse[4] = { index: 4, games: 4, live: 1, liveEntries: 90 };
    expect(selectCompactionTargets(sparse, 100)).toEqual([4]);
  });

  it("garbage collection", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif(0, 0));
    const { index } = RootIndex.open(dirs.index, versions);
    try {
      for (let i = 0; i < 3; i++) {
        writeFile(dirs.root, "a.kif", kif(i, 0));
        await updateRoot(options(dirs.root, index));
      }
      const generation = index.manifest.generation;
      expect(listManifestGenerations(dirs.index).length).toBeGreaterThan(2);
      // 猶予の間は削除しない
      index.collectGarbage(60_000);
      expect(listManifestGenerations(dirs.index).length).toBeGreaterThan(2);
      index.collectGarbage(0);
      expect(listManifestGenerations(dirs.index)).toEqual([generation, generation - 1]);
      const segments = fs.readdirSync(dirs.index).filter((name) => name.endsWith(".idx"));
      const referenced = new Set(index.manifest.segments.map((s) => s.name));
      // 現在と直前の世代が参照しないセグメントは削除される
      expect(segments.filter((s) => !referenced.has(s)).length).toBeLessThanOrEqual(1);
      expect(searchPaths(index, InitialPositionSFEN.STANDARD)).toEqual(["a.kif"]);
    } finally {
      index.close();
    }
  });
});
