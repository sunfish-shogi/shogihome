import fs from "node:fs";
import path from "node:path";
import { InitialPositionSFEN } from "tsshogi";
import { getRecordIndexWasmPath, getTempPathForTesting } from "@/background/proc/env.js";
import { RecordIndexWasm } from "@/background/record-index/wasm.js";
import { indexFile, resolveRelPath } from "@/background/record-index/indexer.js";
import { RecordIndexService, ServiceOptions } from "@/background/record-index/service.js";
import { readLatestManifest } from "@/background/record-index/manifest.js";
import { RootSnapshot } from "@/background/record-index/root.js";
import {
  AddRecordIndexRootErrorType,
  defaultRecordIndexRootOptions,
  RecordIndexRootState,
  RecordIndexStatus,
} from "@/common/record-index.js";

const wasm = new RecordIndexWasm(getRecordIndexWasmPath());

let testNo = 0;
function newDirs() {
  testNo++;
  const base = path.join(getTempPathForTesting(), "record-index/service", `${testNo}`);
  const root = path.join(base, "root");
  const index = path.join(base, "index");
  fs.mkdirSync(root, { recursive: true });
  return { base, root, index };
}

function kif(first: string, black = "先手"): string {
  return `先手：${black}\n後手：後手\n   1 ${first}\n   2 ３四歩(33)\n   3 投了\n`;
}

function writeFile(root: string, relPath: string, content: string) {
  const file = resolveRelPath(root, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function newService(baseDir: string, extra?: Partial<ServiceOptions>) {
  const statuses: RecordIndexStatus[] = [];
  const service = new RecordIndexService({
    baseDir,
    versions: {
      zobristVersion: wasm.zobristVersion,
      parserVersion: wasm.parserVersion,
      textDecodingRule: "autoDetect",
    },
    autoDetect: true,
    createIndexer: (rootPath) => (relPath) =>
      indexFile(wasm, resolveRelPath(rootPath, relPath), { autoDetect: true }),
    concurrency: 2,
    sortEntries: (data) => wasm.sortEntries(data),
    hashSFEN: (sfen) => wasm.hashSFEN(sfen),
    onStatus: (status) => statuses.push(status),
    ...extra,
  });
  return { service, statuses };
}

/** 指定したファイルだけを一時的に読めなくする */
function mockReadError(target: string) {
  const readFileSync = fs.readFileSync;
  return vi.spyOn(fs, "readFileSync").mockImplementation(((file: string, ...args: unknown[]) => {
    if (file === target) {
      throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    }
    return (readFileSync as (...args: unknown[]) => unknown)(file, ...args);
  }) as typeof fs.readFileSync);
}

const AFTER_7G7F = "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1";

describe("record-index/service", () => {
  it("add root, search and notify", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)", "A"));
    writeFile(dirs.root, "sub/b.kif", kif("２六歩(27)", "B"));
    const { service, statuses } = newService(dirs.index);
    service.start();
    try {
      expect(service.writable).toBe(true);
      const added = service.addRoot(dirs.root, defaultRecordIndexRootOptions);
      expect(added.ok).toBe(true);
      await service.waitForIdle();
      const status = service.getStatus();
      expect(status.roots).toHaveLength(1);
      expect(status.roots[0]).toMatchObject({
        path: dirs.root,
        state: RecordIndexRootState.IDLE,
        gameCount: 2,
        errorCount: 0,
      });
      expect(status.roots[0].diskUsage).toBeGreaterThan(0);
      expect(statuses.some((s) => s.roots[0]?.state === RecordIndexRootState.UPDATING)).toBe(true);

      // 検索
      const summary = await service.search("tab", InitialPositionSFEN.STANDARD);
      if (!summary || summary instanceof Error) {
        throw new Error("search failed");
      }
      expect(summary.total).toBe(2);
      expect(summary.whiteWin).toBe(2);
      expect(summary.nextMoves.map((m) => m.usi).sort()).toEqual(["2g2f", "7g7f"]);
      const page = service.getPage(summary.searchId, 0, 10);
      expect(page.map((p) => p.relPath).sort()).toEqual(["a.kif", "sub/b.kif"]);
      expect(page[0].rootPath).toBe(dirs.root);
      const location = service.getLocation(summary.searchId, 0);
      expect(location).toEqual({
        path: resolveRelPath(dirs.root, page[0].relPath),
        ply: 0,
        sfen: InitialPositionSFEN.STANDARD,
      });

      // 終局の手の集計
      const end = await service.search("tab", AFTER_7G7F);
      if (!end || end instanceof Error) {
        throw new Error("search failed");
      }
      // 新しい検索で前の検索は破棄される
      expect(service.getPage(summary.searchId, 0, 10)).toEqual([]);
      expect(end.nextMoves).toEqual([
        expect.objectContaining({ usi: "3c3d", end: false, count: 1 }),
      ]);

      // 保存時の通知 (ディレクトリの mtime が変わらない上書きも反映する)
      writeFile(dirs.root, "sub/b.kif", kif("７六歩(77)", "B2"));
      service.notifySaved(resolveRelPath(dirs.root, "sub/b.kif"));
      await service.waitForIdle();
      const after = await service.search("tab", AFTER_7G7F);
      if (!after || after instanceof Error) {
        throw new Error("search failed");
      }
      expect(after.total).toBe(2);
      // ルートの外側への保存は無視する
      service.notifySaved(path.join(dirs.base, "other.kif"));
      expect(service.getStatus().roots[0].state).toBe(RecordIndexRootState.IDLE);

      // 不正な SFEN
      expect(await service.search("tab", "invalid")).toBeInstanceOf(Error);

      // 削除
      service.removeRoot(added.ok ? added.id : "");
      expect(service.getStatus().roots).toEqual([]);
      expect(fs.existsSync(path.join(dirs.index, added.ok ? added.id : ""))).toBe(false);
    } finally {
      await service.close();
    }
  });

  it("search across multiple roots", async () => {
    const dirs = newDirs();
    const rootA = path.join(dirs.base, "a");
    const rootB = path.join(dirs.base, "b");
    writeFile(rootA, "x.kif", kif("７六歩(77)", "A1"));
    writeFile(rootA, "sub/y.kif", kif("２六歩(27)", "A2"));
    writeFile(rootB, "z.kif", kif("７六歩(77)", "B1"));
    const { service } = newService(dirs.index);
    service.start();
    try {
      expect(service.addRoot(rootA, defaultRecordIndexRootOptions).ok).toBe(true);
      expect(service.addRoot(rootB, defaultRecordIndexRootOptions).ok).toBe(true);
      await service.waitForIdle();
      // 全てのフォルダの棋譜をまとめて検索・集計する
      const summary = await service.search("tab", InitialPositionSFEN.STANDARD);
      if (!summary || summary instanceof Error) {
        throw new Error("search failed");
      }
      expect(summary.total).toBe(3);
      expect(summary.nextMoves.map((m) => [m.usi, m.count])).toEqual([
        ["7g7f", 2],
        ["2g2f", 1],
      ]);
      const page = service.getPage(summary.searchId, 0, 10);
      expect(page.map((p) => [p.rootPath, p.relPath]).sort()).toEqual([
        [rootA, "sub/y.kif"],
        [rootA, "x.kif"],
        [rootB, "z.kif"],
      ]);
      // 結果の位置から、それぞれのフォルダのファイルを開ける
      for (const [index, item] of page.entries()) {
        expect(service.getLocation(summary.searchId, index)?.path).toBe(
          resolveRelPath(item.rootPath, item.relPath),
        );
      }
      // 片方のフォルダの登録を解除すると、もう片方だけが対象になる
      service.removeRoot(service.getStatus().roots[0].id);
      expect(await service.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 1 });
    } finally {
      await service.close();
    }
  });

  it("canceled search releases snapshots after it stops", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const { service } = newService(dirs.index);
    service.start();
    const release = vi.spyOn(RootSnapshot.prototype, "release");
    try {
      expect(service.addRoot(dirs.root, defaultRecordIndexRootOptions).ok).toBe(true);
      await service.waitForIdle();
      // 最初の範囲を読んだところで処理を譲っている
      const searching = service.search("tab", InitialPositionSFEN.STANDARD);
      release.mockClear();
      service.cancelSearch("tab");
      // 検索の処理が止まるまでは解放しない
      expect(release).not.toHaveBeenCalled();
      expect(await searching).toBeUndefined();
      expect(release).toHaveBeenCalledTimes(1);
      // 破棄済みのセッションを重ねて破棄しても、二重に解放しない
      service.cancelSearch("tab");
      expect(release).toHaveBeenCalledTimes(1);
    } finally {
      release.mockRestore();
      await service.close();
    }
  });

  it("segments do not accumulate with repeated saves", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const { service } = newService(dirs.index);
    service.start();
    try {
      service.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await service.waitForIdle();
      for (let i = 0; i < 20; i++) {
        // 保存のたびに小さなセグメントが 1 つ増える
        writeFile(dirs.root, `saved${i}.kif`, kif("２六歩(27)"));
        service.notifySaved(resolveRelPath(dirs.root, `saved${i}.kif`));
        await service.waitForIdle();
      }
      const manifest = readLatestManifest(path.join(dirs.index, "0"))!;
      expect(manifest.segments.length).toBeLessThanOrEqual(8);
      expect(await service.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({
        total: 21,
      });
    } finally {
      await service.close();
    }
  });

  it("nested roots", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "x/a.kif", kif("７六歩(77)"));
    const { service } = newService(dirs.index);
    service.start();
    try {
      const inner = service.addRoot(path.join(dirs.root, "x"), defaultRecordIndexRootOptions);
      expect(inner.ok).toBe(true);
      expect(service.addRoot(path.join(dirs.root, "x"), defaultRecordIndexRootOptions)).toEqual({
        ok: false,
        error: AddRecordIndexRootErrorType.ALREADY_REGISTERED,
        conflictPaths: [path.join(dirs.root, "x")],
      });
      expect(service.addRoot(dirs.root, defaultRecordIndexRootOptions)).toEqual({
        ok: false,
        error: AddRecordIndexRootErrorType.CONTAINS_EXISTING_ROOT,
        conflictPaths: [path.join(dirs.root, "x")],
      });
      expect(
        service.addRoot(path.join(dirs.root, "x", "y"), defaultRecordIndexRootOptions),
      ).toMatchObject({ ok: false, error: AddRecordIndexRootErrorType.NOT_DIRECTORY });
      fs.mkdirSync(path.join(dirs.root, "x", "y"));
      expect(
        service.addRoot(path.join(dirs.root, "x", "y"), defaultRecordIndexRootOptions),
      ).toMatchObject({ ok: false, error: AddRecordIndexRootErrorType.INSIDE_EXISTING_ROOT });
      // 内側のルートを削除して外側を登録する
      const outer = service.addRoot(dirs.root, defaultRecordIndexRootOptions, true);
      expect(outer.ok).toBe(true);
      await service.waitForIdle();
      expect(service.getStatus().roots.map((r) => r.path)).toEqual([dirs.root]);
      expect(service.getStatus().roots[0].gameCount).toBe(1);
    } finally {
      await service.close();
    }
  });

  it("unavailable root", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const { service } = newService(dirs.index);
    service.start();
    try {
      const added = service.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await service.waitForIdle();
      const moved = path.join(dirs.base, "moved");
      fs.renameSync(dirs.root, moved);
      service.rescan(added.ok ? added.id : "");
      await service.waitForIdle();
      // 利用不可でもインデクスは残る
      expect(service.getStatus().roots[0]).toMatchObject({
        state: RecordIndexRootState.UNAVAILABLE,
        gameCount: 1,
      });
      // 元の場所に戻れば、再スキャンで利用できるようになる
      fs.renameSync(moved, dirs.root);
      service.rescan(added.ok ? added.id : "");
      await service.waitForIdle();
      expect(service.getStatus().roots[0]).toMatchObject({
        state: RecordIndexRootState.IDLE,
        gameCount: 1,
      });
    } finally {
      await service.close();
    }
  });

  it("rebuild invalidated indexes even when automatic updates are disabled", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const first = newService(dirs.index).service;
    first.start();
    try {
      expect(first.addRoot(dirs.root, { autoUpdate: false }).ok).toBe(true);
      await first.waitForIdle();
      expect(await first.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 1 });
    } finally {
      await first.close();
    }
    // 文字コードの設定が変わったため、インデクスを破棄して作り直す
    const versions = { zobristVersion: wasm.zobristVersion, parserVersion: wasm.parserVersion };
    const second = newService(dirs.index, {
      versions: { ...versions, textDecodingRule: "strict" },
    }).service;
    second.start();
    try {
      second.scheduleAutoUpdates();
      await second.waitForIdle();
      expect(second.getStatus().roots[0]).toMatchObject({ gameCount: 1, rebuilding: false });
      expect(await second.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 1 });
    } finally {
      await second.close();
    }
  });

  it("interrupted creation and rebuild are resumed even when automatic updates are disabled", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const versions = { zobristVersion: wasm.zobristVersion, parserVersion: wasm.parserVersion };
    const strict = { versions: { ...versions, textDecodingRule: "strict" } };
    const gameCountAfterResume = async (extra?: Partial<ServiceOptions>) => {
      const { service } = newService(dirs.index, extra);
      service.start();
      try {
        expect(service.getStatus().roots[0].gameCount).toBe(0);
        service.scheduleAutoUpdates();
        await service.waitForIdle();
        return service.getStatus().roots[0].gameCount;
      } finally {
        await service.close();
      }
    };
    // 初回の作成が終わる前に終了する
    const first = newService(dirs.index).service;
    first.start();
    expect(first.addRoot(dirs.root, { autoUpdate: false }).ok).toBe(true);
    await first.close();
    expect(await gameCountAfterResume()).toBe(1);
    // 文字コードの設定が変わってインデクスを破棄した後、作り直しを始める前に終了する
    const second = newService(dirs.index, strict).service;
    second.start();
    expect(second.getStatus().roots[0]).toMatchObject({ gameCount: 0, rebuilding: true });
    await second.close();
    expect(await gameCountAfterResume(strict)).toBe(1);
    // 完了した後は、自動更新が無効であれば更新しない
    writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
    const last = newService(dirs.index, strict).service;
    last.start();
    try {
      last.scheduleAutoUpdates();
      await last.waitForIdle();
      expect(last.getStatus().roots[0].gameCount).toBe(1);
    } finally {
      await last.close();
    }
  });

  it("read-only instance", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const first = newService(dirs.index).service;
    first.start();
    const second = newService(dirs.index).service;
    try {
      first.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await first.waitForIdle();
      second.start();
      expect(second.writable).toBe(false);
      expect(second.addRoot(dirs.root, defaultRecordIndexRootOptions)).toEqual({
        ok: false,
        error: AddRecordIndexRootErrorType.READ_ONLY,
      });
      const summary = await second.search("tab", InitialPositionSFEN.STANDARD);
      expect(summary).toMatchObject({ total: 1 });
      // 書き込み側の更新は、次の検索で読み直す
      writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
      first.rescan(first.getStatus().roots[0].id);
      await first.waitForIdle();
      expect(await second.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 2 });
    } finally {
      await second.close();
      await first.close();
    }
  });

  it("read-only instance follows the index rebuilt by another instance", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const first = newService(dirs.index).service;
    const reader = newService(dirs.index).service;
    const second = newService(dirs.index).service;
    try {
      first.start();
      const added = first.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await first.waitForIdle();
      // 作り直した後よりも世代を進めておく
      for (let i = 0; i < 5; i++) {
        first.rescan(added.ok ? added.id : "");
        await first.waitForIdle();
      }
      reader.start();
      expect(reader.writable).toBe(false);
      expect(await reader.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 1 });
      await first.close();
      // 別のアプリがセグメントの破損を見つけて作り直す
      const dir = path.join(dirs.index, "0");
      for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".idx"))) {
        fs.unlinkSync(path.join(dir, name));
        fs.writeFileSync(path.join(dir, name), "broken");
      }
      writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
      second.start();
      expect(second.getStatus()).toMatchObject({ writable: true, roots: [{ rebuilding: true }] });
      second.scheduleAutoUpdates();
      await second.waitForIdle();
      expect(await reader.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 2 });
    } finally {
      await reader.close();
      await second.close();
      await first.close();
    }
  });

  it("switches to read-only when the lock is taken by another instance", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const manifestPath = path.join(dirs.index, "0");
    let blocked: Promise<void> | undefined;
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    const { service: first, statuses } = newService(dirs.index, {
      createIndexer: (rootPath) => async (relPath) => {
        await blocked;
        return indexFile(wasm, resolveRelPath(rootPath, relPath), { autoDetect: true });
      },
    });
    const second = newService(dirs.index).service;
    try {
      first.start();
      const added = first.addRoot(dirs.root, defaultRecordIndexRootOptions);
      const id = added.ok ? added.id : "";
      await first.waitForIdle();
      // 更新の途中で時刻が進み (スリープなど)、別のアプリが期限切れとみなしてロックを取る
      let unblock = () => {};
      blocked = new Promise((resolve) => (unblock = resolve));
      writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
      first.rescan(id);
      vi.setSystemTime(Date.now() + 60_000);
      second.start();
      expect(second.writable).toBe(true);
      const { generation } = readLatestManifest(manifestPath)!;
      // ロックを更新する時に気付いて読み取り専用になる。
      // その時に roots.json を読めなくても、前回の登録情報で検索できる。
      const mock = mockReadError(path.join(dirs.index, "roots.json"));
      try {
        vi.advanceTimersByTime(5000);
        expect(first.writable).toBe(false);
        expect(first.getStatus().roots).toEqual([expect.objectContaining({ id, gameCount: 1 })]);
        const summary = await first.search("tab", InitialPositionSFEN.STANDARD);
        expect(summary).toMatchObject({ total: 1 });
      } finally {
        mock.mockRestore();
      }
      expect(statuses[statuses.length - 1].writable).toBe(false);
      expect(first.addRoot(dirs.base, defaultRecordIndexRootOptions)).toEqual({
        ok: false,
        error: AddRecordIndexRootErrorType.READ_ONLY,
      });
      // 実行中の更新は書き込まずに終わる
      unblock();
      await first.waitForIdle();
      expect(readLatestManifest(manifestPath)!.generation).toBe(generation);
      expect(first.getStatus().roots).toEqual([
        expect.objectContaining({ id, state: RecordIndexRootState.IDLE, gameCount: 1 }),
      ]);
      // 書き込み側の更新は反映される
      second.rescan(id);
      await second.waitForIdle();
      expect(await first.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 2 });
      // 書き込み側が終了したら、再び書き込み側になる
      await second.close();
      vi.advanceTimersByTime(60_000);
      expect(first.writable).toBe(true);
      await first.waitForIdle();
      writeFile(dirs.root, "c.kif", kif("２六歩(27)"));
      first.rescan(id);
      await first.waitForIdle();
      expect(await first.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 3 });
    } finally {
      await second.close();
      await first.close();
      vi.useRealTimers();
    }
  });

  it("resumes writing soon after the previous host crashed", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const first = newService(dirs.index).service;
    first.start();
    first.addRoot(dirs.root, defaultRecordIndexRootOptions);
    await first.waitForIdle();
    await first.close();
    writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
    // 異常終了したホストのロックが残っている
    const lock = path.join(dirs.index, "index.lock");
    fs.mkdirSync(lock);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const { service } = newService(dirs.index);
    try {
      service.start();
      expect(service.getStatus()).toMatchObject({ writable: false, roots: [{ gameCount: 1 }] });
      // 15 秒後には期限切れになっている
      const expired = new Date(Date.now() - 15_000);
      fs.utimesSync(lock, expired, expired);
      vi.advanceTimersByTime(15_000);
      expect(service.writable).toBe(true);
      vi.useRealTimers();
      await service.waitForIdle();
      expect(service.getStatus().roots).toEqual([expect.objectContaining({ gameCount: 2 })]);
    } finally {
      vi.useRealTimers();
      await service.close();
    }
  });

  it("broken roots.json is kept as another file", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const rootsFile = path.join(dirs.index, "roots.json");
    const first = newService(dirs.index).service;
    first.start();
    expect(first.addRoot(dirs.root, defaultRecordIndexRootOptions)).toEqual({ ok: true, id: "0" });
    await first.waitForIdle();
    await first.close();
    for (const content of ["", "\0\0\0\0", "null", '{"nextId":1}']) {
      fs.writeFileSync(rootsFile, content);
      const logs: string[] = [];
      const { service } = newService(dirs.index, {
        onLog: (level, message) => level === "error" && logs.push(message),
      });
      service.start();
      try {
        expect(service.writable).toBe(true);
        expect(service.getStatus().roots).toEqual([]);
        // 元のファイルは名前を変えて残す
        const backups = fs.readdirSync(dirs.index).filter((n) => n.startsWith("roots.json.broken"));
        expect(backups).toHaveLength(1);
        const backup = path.join(dirs.index, backups[0]);
        expect(fs.readFileSync(backup, "utf-8")).toBe(content);
        fs.unlinkSync(backup);
        expect(logs).toHaveLength(1);
      } finally {
        await service.close();
      }
    }
    // 残っているインデクスのディレクトリとは別の ID になる
    const last = newService(dirs.index).service;
    last.start();
    try {
      expect(last.addRoot(dirs.root, defaultRecordIndexRootOptions)).toEqual({ ok: true, id: "1" });
      await last.waitForIdle();
      expect(last.getStatus().roots).toEqual([expect.objectContaining({ id: "1", gameCount: 1 })]);
    } finally {
      await last.close();
    }
  });

  it("unreadable roots.json is not overwritten", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const rootsFile = path.join(dirs.index, "roots.json");
    const first = newService(dirs.index).service;
    first.start();
    first.addRoot(dirs.root, defaultRecordIndexRootOptions);
    await first.waitForIdle();
    await first.close();
    const content = fs.readFileSync(rootsFile, "utf-8");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const second = newService(dirs.index).service;
    const third = newService(dirs.index).service;
    let mock = mockReadError(rootsFile);
    try {
      // 読めない間は読み取り専用になり、登録情報を上書きしない
      second.start();
      expect(second.writable).toBe(false);
      expect(second.addRoot(dirs.base, defaultRecordIndexRootOptions)).toMatchObject({
        ok: false,
        error: AddRecordIndexRootErrorType.READ_ONLY,
      });
      mock.mockRestore();
      expect(fs.readFileSync(rootsFile, "utf-8")).toBe(content);
      // 読めるようになったら書き込み側になる
      vi.advanceTimersByTime(60_000);
      expect(second.writable).toBe(true);
      await second.waitForIdle();
      expect(second.getStatus().roots).toEqual([expect.objectContaining({ gameCount: 1 })]);
      // 読み取り専用の側は、読み直せない間も前回の内容を保つ
      third.start();
      expect(third.getStatus().roots).toHaveLength(1);
      mock = mockReadError(rootsFile);
      expect(third.getStatus().roots).toEqual([expect.objectContaining({ gameCount: 1 })]);
    } finally {
      mock.mockRestore();
      await third.close();
      await second.close();
      vi.useRealTimers();
    }
  });

  it("folders stay registered when one of the indexes cannot be opened", async () => {
    const dirs = newDirs();
    const roots = ["a", "b", "c"].map((name) => path.join(dirs.root, name));
    for (const root of roots) {
      writeFile(root, "a.kif", kif("７六歩(77)"));
    }
    const first = newService(dirs.index).service;
    first.start();
    first.addRoot(roots[0], defaultRecordIndexRootOptions);
    first.addRoot(roots[1], defaultRecordIndexRootOptions);
    await first.waitForIdle();
    await first.close();
    // 1 つ目のインデクスのディレクトリを作れない状態にする
    const broken = path.join(dirs.index, "0");
    fs.rmSync(broken, { recursive: true });
    fs.writeFileSync(broken, "");

    const logs: string[] = [];
    const { service } = newService(dirs.index, {
      onLog: (level, message) => level === "error" && logs.push(message),
    });
    service.start();
    try {
      expect(service.writable).toBe(true);
      expect(logs).toHaveLength(1);
      expect(service.getStatus().roots).toEqual([
        expect.objectContaining({ path: roots[0], state: RecordIndexRootState.UNAVAILABLE }),
        expect.objectContaining({
          path: roots[1],
          state: RecordIndexRootState.IDLE,
          gameCount: 1,
        }),
      ]);
      // 開けたルートは検索できる
      const summary = await service.search("tab", InitialPositionSFEN.STANDARD);
      expect(summary).toMatchObject({ total: 1 });
      // フォルダを追加しても登録は失われない
      expect(service.addRoot(roots[2], defaultRecordIndexRootOptions).ok).toBe(true);
      await service.waitForIdle();
      const saved = JSON.parse(fs.readFileSync(path.join(dirs.index, "roots.json"), "utf-8"));
      expect(saved.roots.map((r: { path: string }) => r.path)).toEqual(roots);
      // 手動の再スキャンでは理由を伝える
      expect(() => service.rescan("0")).toThrow();
      service.notifySaved(path.join(roots[0], "a.kif"));
      await service.waitForIdle();
      // 開けるようになったら、自動更新の機会に作り直す
      fs.unlinkSync(broken);
      service.scheduleAutoUpdates();
      await service.waitForIdle();
      expect(service.getStatus().roots).toEqual(
        roots.map((root) =>
          expect.objectContaining({ path: root, state: RecordIndexRootState.IDLE, gameCount: 1 }),
        ),
      );
    } finally {
      await service.close();
    }
  });

  it("folders are not changed when the index of a new folder cannot be opened", async () => {
    const dirs = newDirs();
    const inner = path.join(dirs.root, "x");
    writeFile(inner, "a.kif", kif("７六歩(77)"));
    const { service } = newService(dirs.index);
    service.start();
    try {
      expect(service.addRoot(inner, defaultRecordIndexRootOptions).ok).toBe(true);
      await service.waitForIdle();
      const openSync = fs.openSync;
      const mock = vi.spyOn(fs, "openSync").mockImplementation(((
        file: string,
        ...args: [string]
      ) => {
        // 追加するルートの ID は、失敗するたびに進む
        if (/^[1-9]/.test(path.relative(dirs.index, file))) {
          throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        }
        return openSync(file, ...args);
      }) as typeof fs.openSync);
      try {
        expect(() => service.addRoot(dirs.root, defaultRecordIndexRootOptions, true)).toThrow(
          "ENOSPC",
        );
        expect(fs.existsSync(path.join(dirs.index, "1"))).toBe(false);
        // 作りかけのディレクトリを削除できない場合も、登録できない理由を伝える
        const rmSync = vi.spyOn(fs, "rmSync").mockImplementation(() => {
          throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
        });
        try {
          expect(() => service.addRoot(dirs.root, defaultRecordIndexRootOptions, true)).toThrow(
            "ENOSPC",
          );
        } finally {
          rmSync.mockRestore();
        }
      } finally {
        mock.mockRestore();
      }
      expect(service.getStatus().roots).toEqual([
        expect.objectContaining({ path: inner, gameCount: 1 }),
      ]);
      expect(fs.existsSync(path.join(dirs.index, "1"))).toBe(false);
      // 空きができれば登録できる
      expect(service.addRoot(dirs.root, defaultRecordIndexRootOptions, true).ok).toBe(true);
      await service.waitForIdle();
      expect(service.getStatus().roots).toEqual([
        expect.objectContaining({ path: dirs.root, gameCount: 1 }),
      ]);
    } finally {
      await service.close();
    }
  });

  it("read-only instance reloads status without searching", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const first = newService(dirs.index).service;
    first.start();
    const { service: second, statuses } = newService(dirs.index);
    try {
      second.start();
      expect(second.writable).toBe(false);
      expect(second.getStatus().roots).toHaveLength(0);
      // 書き込み側でフォルダを登録すると、検索しなくても状態の取得で反映される
      first.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await first.waitForIdle();
      expect(second.getStatus().roots).toEqual([
        expect.objectContaining({ path: dirs.root, gameCount: 1 }),
      ]);
      // インデクスの更新も反映される
      writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
      first.rescan(first.getStatus().roots[0].id);
      await first.waitForIdle();
      expect(second.getStatus().roots[0].gameCount).toBe(2);
      // 自動更新の予約でも読み直して通知する
      first.removeRoot(first.getStatus().roots[0].id);
      statuses.length = 0;
      second.scheduleAutoUpdates();
      expect(statuses[statuses.length - 1].roots).toHaveLength(0);
    } finally {
      await second.close();
      await first.close();
    }
  });

  it("read-only instance follows folder changes", async () => {
    const dirs = newDirs();
    const rootA = path.join(dirs.base, "a");
    const rootB = path.join(dirs.base, "b");
    writeFile(rootA, "x.kif", kif("７六歩(77)"));
    writeFile(rootB, "y.kif", kif("２六歩(27)"));
    const first = newService(dirs.index).service;
    first.start();
    const second = newService(dirs.index).service;
    try {
      first.addRoot(rootA, defaultRecordIndexRootOptions);
      await first.waitForIdle();
      second.start();
      expect(await second.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 1 });
      // 書き込み側で追加したフォルダは、次の検索で読み取り専用の側にも反映される
      const added = first.addRoot(rootB, defaultRecordIndexRootOptions);
      await first.waitForIdle();
      expect(await second.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 2 });
      // 書き込み側で登録を解除したフォルダは、読み取り専用の側でも検索対象から外れる
      first.removeRoot(added.ok ? added.id : "");
      expect(await second.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({ total: 1 });
      expect(second.getStatus().roots.map((r) => r.path)).toEqual([rootA]);
    } finally {
      await second.close();
      await first.close();
    }
  });

  it("ending moves are merged into one row", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", "   1 ７六歩(77)\n   2 投了\n");
    writeFile(dirs.root, "b.kif", "   1 ７六歩(77)\n   2 中断\n");
    writeFile(dirs.root, "c.kif", "   1 ７六歩(77)\n");
    writeFile(dirs.root, "d.kif", "   1 ７六歩(77)\n   2 ３四歩(33)\n");
    const { service } = newService(dirs.index);
    service.start();
    try {
      service.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await service.waitForIdle();
      const summary = await service.search("tab", AFTER_7G7F);
      if (!summary || summary instanceof Error) {
        throw new Error("search failed");
      }
      expect(summary.nextMoves).toEqual([
        expect.objectContaining({ end: true, count: 3, blackWin: 1, unknown: 2 }),
        expect.objectContaining({ end: false, usi: "3c3d", count: 1 }),
      ]);
    } finally {
      await service.close();
    }
  });

  it("running automatic updates are paused when engines start", async () => {
    const dirs = newDirs();
    for (let i = 0; i < 6; i++) {
      writeFile(dirs.root, `f${i}.kif`, kif("７六歩(77)"));
    }
    // 登録 (手動の更新) ではなく自動更新で作成するため、roots.json を直接書く
    fs.mkdirSync(dirs.index, { recursive: true });
    fs.writeFileSync(
      path.join(dirs.index, "roots.json"),
      JSON.stringify({
        nextId: 1,
        roots: [{ id: "0", path: dirs.root, realPath: dirs.root, options: { autoUpdate: true } }],
      }),
    );
    const holder: { service?: RecordIndexService } = {};
    let indexed = 0;
    const { service } = newService(dirs.index, {
      concurrency: 1,
      createIndexer: (rootPath) => async (relPath) => {
        indexed++;
        if (indexed === 2) {
          // 自動更新の途中でエンジンを使い始める
          holder.service!.setEngineBusy(true);
        }
        return indexFile(wasm, resolveRelPath(rootPath, relPath), { autoDetect: true });
      },
    });
    holder.service = service;
    service.start();
    try {
      service.scheduleAutoUpdates();
      await service.waitForIdle();
      // 中断して順番待ちに戻る
      expect(service.getStatus().roots[0]).toMatchObject({
        state: RecordIndexRootState.WAITING,
        paused: true,
      });
      expect(service.getStatus().roots[0].gameCount).toBeLessThan(6);
      // エンジンを使い終わると再開して完了する
      service.setEngineBusy(false);
      await service.waitForIdle();
      expect(service.getStatus().roots[0]).toMatchObject({
        state: RecordIndexRootState.IDLE,
        gameCount: 6,
      });
    } finally {
      await service.close();
    }
  });

  it("saved files are updated without resuming paused automatic updates", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const { service } = newService(dirs.index);
    service.start();
    try {
      service.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await service.waitForIdle();
      // エンジンを使っている間に、自動更新の予約と棋譜の保存が重なる
      writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
      writeFile(dirs.root, "sub/c.kif", kif("２六歩(27)"));
      service.setEngineBusy(true);
      service.scheduleAutoUpdates();
      for (const relPath of ["a.kif", "sub/saved.kif"]) {
        writeFile(dirs.root, relPath, kif("５六歩(57)"));
        service.notifySaved(resolveRelPath(dirs.root, relPath));
      }
      await service.waitForIdle();
      // 保存した棋譜だけを反映し、自動更新は一時停止したままにする
      expect(service.getStatus().roots[0]).toMatchObject({
        state: RecordIndexRootState.WAITING,
        paused: true,
        gameCount: 2,
      });
      expect(await service.search("tab", InitialPositionSFEN.STANDARD)).toMatchObject({
        total: 2,
        nextMoves: [expect.objectContaining({ usi: "5g5f", count: 2 })],
      });
      service.setEngineBusy(false);
      await service.waitForIdle();
      expect(service.getStatus().roots[0]).toMatchObject({
        state: RecordIndexRootState.IDLE,
        paused: false,
        gameCount: 4,
      });
    } finally {
      await service.close();
    }
  });

  it("pause automatic updates while engines are running", async () => {
    const dirs = newDirs();
    writeFile(dirs.root, "a.kif", kif("７六歩(77)"));
    const { service } = newService(dirs.index);
    service.start();
    try {
      service.addRoot(dirs.root, defaultRecordIndexRootOptions);
      await service.waitForIdle();
      writeFile(dirs.root, "b.kif", kif("２六歩(27)"));
      service.setEngineBusy(true);
      service.scheduleAutoUpdates();
      await service.waitForIdle();
      expect(service.getStatus().roots[0]).toMatchObject({
        state: RecordIndexRootState.WAITING,
        paused: true,
        gameCount: 1,
      });
      // 手動の更新は止めない
      service.rescan(service.getStatus().roots[0].id);
      await service.waitForIdle();
      expect(service.getStatus().roots[0].gameCount).toBe(2);
      service.setEngineBusy(false);
      await service.waitForIdle();
      expect(service.getStatus().roots[0].state).toBe(RecordIndexRootState.IDLE);
    } finally {
      await service.close();
    }
  });
});
