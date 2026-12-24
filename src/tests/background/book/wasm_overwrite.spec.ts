// [WebAssembly 版] On-the-fly モードで開いているファイルへの上書き保存が失敗した場合の動作。

import events from "node:events";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import {
  clearBook,
  getBookInfo,
  openBook,
  saveBook,
  searchBookEntry,
  updateBookMove,
} from "@/background/book/index.js";
import { BookWasmCrashError } from "@/background/book/wasm/instance.js";
import { SbkWasmBook } from "@/background/book/wasm/sbk.js";
import { YaneWasmBook } from "@/background/book/wasm/yaneuraou.js";
import { YbbWasmBook } from "@/background/book/wasm/ybb.js";
import { AperyWasmBook } from "@/background/book/wasm/apery.js";
import { getTempPathForTesting } from "@/background/proc/env.js";
import { defaultBookSession } from "@/common/book.js";
import { t } from "@/common/i18n/index.js";
import { initialSfen } from "@/tests/mock/book_ops.js";

const tmpdir = path.join(getTempPathForTesting(), "book/wasm-overwrite");

const cases = [
  { format: "sbk", source: "src/tests/testdata/book/shogigui01.sbk", wasm: SbkWasmBook },
  { format: "yane2016", source: "src/tests/testdata/book/yaneuraou.db", wasm: YaneWasmBook },
  { format: "ybb", source: "src/tests/testdata/book/yaneuraou.ybb", wasm: YbbWasmBook },
  { format: "apery", source: "src/tests/testdata/book/apery.bin", wasm: AperyWasmBook },
] as const;

describe.each(cases)("background/book overwrite (backend=wasm, format=$format)", (c) => {
  const dir = path.join(tmpdir, c.format);
  const target = path.join(dir, `overwrite${path.extname(c.source)}`);
  const original = fs.readFileSync(c.source);
  const tempFiles = () => fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"));
  const usis = async () =>
    (await searchBookEntry(defaultBookSession, initialSfen))?.moves.map((m) => m.usi);

  beforeEach(async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(target, original);
    await openBook(defaultBookSession, target, { forceOnTheFly: true, backend: "wasm" });
    await updateBookMove(defaultBookSession, initialSfen, { usi: "9g9f", count: 3 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearBook(defaultBookSession);
  });

  it("error while writing", async () => {
    vi.spyOn(c.wasm.prototype, "store").mockRejectedValue(new Error("test error"));
    await expect(saveBook(defaultBookSession, target)).rejects.toThrow("test error");
    // 元のファイルは変更されず、編集内容も残る
    expect(fs.readFileSync(target)).toEqual(original);
    expect(tempFiles()).toEqual([]);
    expect(getBookInfo(defaultBookSession)).toMatchObject({ path: target, unsaved: true });
    vi.restoreAllMocks();
    expect(await usis()).toContain("9g9f");
    // 改めて保存できる
    await saveBook(defaultBookSession, target);
    expect(await usis()).toContain("9g9f");
  });

  it("error while closing the temporary file", async () => {
    vi.spyOn(fs.WriteStream.prototype, "close").mockImplementation(function (
      this: fs.WriteStream,
      callback?: (err?: NodeJS.ErrnoException | null) => void,
    ) {
      this.destroy();
      callback?.(new Error("test close error"));
    });
    await expect(saveBook(defaultBookSession, target)).rejects.toThrow("test close error");
    // 元のファイルは変更されず、編集内容も残る
    expect(fs.readFileSync(target)).toEqual(original);
    expect(tempFiles()).toEqual([]);
    expect(getBookInfo(defaultBookSession)).toMatchObject({ path: target, unsaved: true });
    vi.restoreAllMocks();
    expect(await usis()).toContain("9g9f");
  });

  it("crash while writing", async () => {
    vi.spyOn(c.wasm.prototype, "store").mockRejectedValue(new BookWasmCrashError("test"));
    await expect(saveBook(defaultBookSession, target)).rejects.toThrow(
      t.wasmBookCrashedWhileSavingAndClosed +
        t.unsavedBookChangesWereLost +
        t.openedBookFileWasNotModified,
    );
    expect(fs.readFileSync(target)).toEqual(original);
    expect(tempFiles()).toEqual([]);
    expect(getBookInfo(defaultBookSession).path).toBeUndefined();
  });

  it("failed to replace the file", async () => {
    vi.spyOn(fs.promises, "rename").mockRejectedValue(new Error("test rename error"));
    await expect(saveBook(defaultBookSession, target)).rejects.toThrow("test rename error");
    // 元のファイルを開き直し、編集内容も残る
    expect(fs.readFileSync(target)).toEqual(original);
    expect(tempFiles()).toEqual([]);
    expect(getBookInfo(defaultBookSession)).toMatchObject({ path: target, unsaved: true });
    expect(await usis()).toContain("9g9f");
    vi.restoreAllMocks();
    await saveBook(defaultBookSession, target);
    expect(getBookInfo(defaultBookSession).unsaved).toBe(false);
  });

  it("failed to replace the file and reopen the original file", async () => {
    vi.spyOn(fs.promises, "rename").mockRejectedValue(new Error("test rename error"));
    vi.spyOn(c.wasm, "open").mockImplementation(() => {
      throw new Error("test open error");
    });
    await expect(saveBook(defaultBookSession, target)).rejects.toThrow(
      t.bookFileCouldNotBeReopenedAndClosed +
        t.unsavedBookChangesWereLost +
        t.openedBookFileWasNotModified,
    );
    expect(fs.readFileSync(target)).toEqual(original);
    expect(tempFiles()).toEqual([]);
    expect(getBookInfo(defaultBookSession).path).toBeUndefined();
  });

  it("failed to reopen the saved file", async () => {
    vi.spyOn(c.wasm, "open").mockImplementation(() => {
      throw new Error("test open error");
    });
    await expect(saveBook(defaultBookSession, target)).rejects.toThrow(
      t.bookFileWasSavedButCouldNotBeReopenedAndClosed,
    );
    // 保存は完了している
    expect(fs.readFileSync(target)).not.toEqual(original);
    expect(tempFiles()).toEqual([]);
    expect(getBookInfo(defaultBookSession).path).toBeUndefined();
    vi.restoreAllMocks();
    await openBook(defaultBookSession, target, { forceOnTheFly: true, backend: "wasm" });
    expect(await usis()).toContain("9g9f");
  });

  // Windows や macOS では、大文字と小文字だけが違うパスも同じファイルを指す
  it("path that differs only in case", async () => {
    const expected = path.join(dir, `expected${path.extname(target)}`);
    await saveBook(defaultBookSession, expected);
    const other = path.join(dir, `Overwrite${path.extname(target)}`);
    const caseSensitive = !fs.existsSync(other);
    if (caseSensitive) {
      // 大文字と小文字を区別する環境では、ハードリンクと fs.realpathSync.native のモックで再現する
      fs.linkSync(target, other);
      const realpath = fs.realpathSync.native;
      vi.spyOn(fs.realpathSync, "native").mockImplementation(((p: string) =>
        realpath(p === other ? target : p)) as typeof fs.realpathSync.native);
    }
    try {
      // 書き出しに失敗しても、元のファイルは変更されない
      const store = vi
        .spyOn(c.wasm.prototype, "store")
        .mockImplementation(async (_: unknown, output: Writable) => {
          await events.once(output, "ready");
          throw new Error("test error");
        });
      await expect(saveBook(defaultBookSession, other)).rejects.toThrow("test error");
      expect(fs.readFileSync(target)).toEqual(original);
      store.mockRestore();
      await saveBook(defaultBookSession, other);
      // 別のファイルに保存した場合と同じ内容になる
      expect(fs.readFileSync(target)).toEqual(fs.readFileSync(expected));
      expect(tempFiles()).toEqual([]);
    } finally {
      if (caseSensitive) {
        fs.rmSync(other, { force: true });
      }
    }
  });

  // 書き出し中の一時ファイルは所有者だけが読み書きできる
  it.skipIf(process.platform === "win32")("temporary file permissions", async () => {
    fs.chmodSync(target, 0o644);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const prototype = c.wasm.prototype as any;
    const store = prototype.store;
    let tempMode: number | undefined;
    vi.spyOn(prototype, "store").mockImplementation(async function (this: unknown, ...args) {
      const output = args[1] as fs.WriteStream;
      if (output.pending) {
        await events.once(output, "ready");
      }
      tempMode = fs.statSync(output.path as string).mode & 0o777;
      return store.apply(this, args);
    });
    await saveBook(defaultBookSession, target);
    expect(tempMode).toBe(0o600);
    // 保存後は元のファイルの権限になる
    expect(fs.statSync(target).mode & 0o777).toBe(0o644);
  });

  // 権限を引き継ぐ。シンボリックリンクのフォルダーを通して開いた場合も、リンク先のファイルを置き換える。
  it.skipIf(process.platform === "win32")("permissions and symbolic link", async () => {
    clearBook(defaultBookSession);
    const linkDir = path.join(tmpdir, `link-${c.format}`);
    fs.rmSync(linkDir, { force: true });
    fs.symlinkSync(dir, linkDir);
    const linkPath = path.join(linkDir, path.basename(target));
    fs.chmodSync(target, 0o640);
    await openBook(defaultBookSession, linkPath, { forceOnTheFly: true, backend: "wasm" });
    await updateBookMove(defaultBookSession, initialSfen, { usi: "9g9f", count: 3 });
    await saveBook(defaultBookSession, linkPath);
    expect(fs.lstatSync(linkDir).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target)).not.toEqual(original);
    expect(fs.statSync(target).mode & 0o777).toBe(0o640);
    expect(tempFiles()).toEqual([]);
    expect(await usis()).toContain("9g9f");
  });
});
