// [共通] Apery 形式の定跡の On-the-fly モードの振る舞いを、JavaScript 版と WebAssembly 版の両方で確かめる。
// JavaScript 版を削除する際には backends から "js" を取り除けばよい。

import fs from "node:fs";
import path from "node:path";
import {
  clearBook,
  closeBookSession,
  getBookInfo,
  openBook,
  openBookAsNewSession,
  saveBook,
  searchBookEntry,
  updateBookMove,
} from "@/background/book/index.js";
import { getTempPathForTesting } from "@/background/proc/env.js";
import { BookBackend, defaultBookSession } from "@/common/book.js";
import {
  aperyFields,
  editBook,
  importScoredMove,
  initialSfen,
  snapshotBook,
} from "@/tests/mock/book_ops.js";

const tmpdir = path.join(getTempPathForTesting(), "book/apery-backends");
const bookPath = "src/tests/testdata/book/apery.bin";
const searchSfen = "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 4";

const backends: BookBackend[] = ["wasm", "js"];

describe.each(backends)("background/book Apery on-the-fly (backend=%s)", (backend) => {
  beforeAll(() => {
    fs.mkdirSync(path.join(tmpdir, backend), { recursive: true });
  });

  afterEach(() => {
    clearBook(defaultBookSession);
  });

  const dir = path.join(tmpdir, backend);
  const out = (name: string) => path.join(dir, name);
  const open = (session: number, filePath: string) =>
    openBook(session, filePath, { forceOnTheFly: true, backend });
  const reopen = (filePath: string) =>
    openBookAsNewSession(filePath, { forceOnTheFly: true, backend });

  it("open and search", async () => {
    expect(await open(defaultBookSession, bookPath)).toBe("on-the-fly");
    const entry = await searchBookEntry(defaultBookSession, searchSfen);
    expect(entry?.moves).toEqual([
      { usi: "4c4d", score: -30, count: 69 },
      { usi: "3d3e", score: -50, count: 23 },
      { usi: "2c2d", score: -100, count: 8 },
    ]);
    // 存在しない局面
    expect(
      await searchBookEntry(defaultBookSession, initialSfen.replace(" b - 1", " w - 1")),
    ).toBeNull();
  });

  it("edit, save and reopen", async () => {
    await open(defaultBookSession, bookPath);
    await editBook(defaultBookSession, dir, { positionComment: false });
    const edited = await snapshotBook(defaultBookSession);
    expect(edited.length).toBeGreaterThan(5);

    await saveBook(defaultBookSession, out("edited.bin"));
    expect(getBookInfo(defaultBookSession).unsaved).toBe(false);
    // 保存しても内容は変わらない
    expect(await snapshotBook(defaultBookSession)).toEqual(edited);

    // 保存したファイルを開き直しても内容は変わらない (Apery 形式で保存できる項目のみ)
    const { session } = await reopen(out("edited.bin"));
    try {
      expect(aperyFields(await snapshotBook(session))).toEqual(aperyFields(edited));
    } finally {
      closeBookSession(session);
    }
  });

  it("new book", async () => {
    clearBook(defaultBookSession, "apery", backend);
    expect(await searchBookEntry(defaultBookSession, initialSfen)).toBeNull();
    await editBook(defaultBookSession, dir, { positionComment: false });
    const edited = await snapshotBook(defaultBookSession);
    await saveBook(defaultBookSession, out("new.bin"));
    const { session } = await reopen(out("new.bin"));
    try {
      expect(aperyFields(await snapshotBook(session))).toEqual(aperyFields(edited));
    } finally {
      closeBookSession(session);
    }
  });

  it("import into existing moves", async () => {
    await open(defaultBookSession, bookPath);
    const find = async (session: number, usi: string) =>
      (await searchBookEntry(session, initialSfen))?.moves.find((m) => m.usi === usi);
    const before = await find(defaultBookSession, "2g2f");
    expect(before).toMatchObject({ score: 30, count: 100 });
    // 評価値の無い棋譜を取り込んでも、元の評価値は変わらず、回数だけが増える
    await importScoredMove(defaultBookSession, dir, "2g2f");
    const expected = { usi: "2g2f", score: 30, count: 101 };
    expect(await find(defaultBookSession, "2g2f")).toMatchObject(expected);

    await saveBook(defaultBookSession, out("import.bin"));
    const { session } = await reopen(out("import.bin"));
    try {
      expect(await find(session, "2g2f")).toEqual(expected);
    } finally {
      closeBookSession(session);
    }
  });

  it("overwrite the opened file", async () => {
    const original = "src/tests/testdata/book/apery.bin";
    const target = out("overwrite.bin");
    fs.copyFileSync(original, target);
    await open(defaultBookSession, target);
    await updateBookMove(defaultBookSession, initialSfen, { usi: "1g1f", count: 3 });
    if (backend === "js") {
      // [js] JavaScript 版の On-the-fly モードでは開いているファイルに上書きできない
      await expect(saveBook(defaultBookSession, target)).rejects.toThrow();
      expect(fs.readFileSync(target)).toEqual(fs.readFileSync(original));
      return;
    }
    // 別のファイルに保存した場合と同じ内容になる
    await saveBook(defaultBookSession, out("overwrite-expected.bin"));
    await saveBook(defaultBookSession, target);
    expect(getBookInfo(defaultBookSession).unsaved).toBe(false);
    expect(fs.readFileSync(target)).toEqual(fs.readFileSync(out("overwrite-expected.bin")));
    // 一時ファイルは残らない
    expect(fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    // 保存したファイルを開き直して、続けて編集・上書き保存できる
    expect(
      (await searchBookEntry(defaultBookSession, initialSfen))?.moves.map((m) => m.usi),
    ).toContain("1g1f");
    await updateBookMove(defaultBookSession, initialSfen, { usi: "9g9f", count: 1 });
    await saveBook(defaultBookSession, target);
    const { session } = await openBookAsNewSession(target, { forceOnTheFly: true, backend });
    try {
      const usis = (await searchBookEntry(session, initialSfen))?.moves.map((m) => m.usi);
      expect(usis).toContain("1g1f");
      expect(usis).toContain("9g9f");
    } finally {
      closeBookSession(session);
    }
  });

  it("values out of range", async () => {
    await open(defaultBookSession, bookPath);
    await updateBookMove(defaultBookSession, initialSfen, { usi: "1g1f", count: 70000 });
    await expect(saveBook(defaultBookSession, out("out-of-range.bin"))).rejects.toThrow(
      "out of range",
    );
    expect(getBookInfo(defaultBookSession).unsaved).toBe(true);
  });
});
