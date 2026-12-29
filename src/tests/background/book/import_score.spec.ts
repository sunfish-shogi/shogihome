// On-the-fly モードで棋譜を取り込む時の、元のファイルの評価値との比較を確かめる。

import fs from "node:fs";
import path from "node:path";
import {
  clearBook,
  closeBookSession,
  importBookMoves,
  openBook,
  openBookAsNewSession,
  saveBook,
  searchBookEntry,
} from "@/background/book/index.js";
import { getTempPathForTesting } from "@/background/proc/env.js";
import { BookBackend, defaultBookSession } from "@/common/book.js";
import { defaultBookImportSettings, SourceType } from "@/common/settings/book.js";

const tmpdir = path.join(getTempPathForTesting(), "book/import-score");
const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const backends: BookBackend[] = ["wasm", "js"];

type Info = { score: number; depth?: number };

describe.each(backends)("background/book import score (backend=%s)", (backend) => {
  const dir = path.join(tmpdir, backend);
  const options = { forceOnTheFly: true, backend };

  beforeAll(() => {
    fs.mkdirSync(dir, { recursive: true });
  });

  afterEach(() => {
    clearBook(defaultBookSession);
  });

  // 初期局面で ２六歩 だけを指した棋譜を取り込む
  async function importMove(info?: Info) {
    const lines = ["手合割：平手", "手数----指手---------消費時間--", "   1 ２六歩(27)"];
    if (info) {
      lines.push(`*#評価値=${info.score}`);
      if (info.depth !== undefined) {
        lines.push(`*#深さ=${info.depth}`);
      }
    }
    const recordPath = path.join(dir, "record.kifu");
    fs.writeFileSync(recordPath, lines.join("\n") + "\n");
    await importBookMoves(defaultBookSession, {
      ...defaultBookImportSettings(),
      sourceType: SourceType.FILE,
      sourceRecordFile: recordPath,
    });
  }

  async function find(session: number) {
    const entry = await searchBookEntry(session, initialSfen);
    const move = entry?.moves.find((m) => m.usi === "2g2f");
    return { score: move?.score, depth: move?.depth };
  }

  // 元のファイルの ２六歩 は、やねうら王形式と YBB 形式では評価値 63・深さ 27、Apery 形式では評価値 30
  const base = { score: 63, depth: 27 };
  const aperyBase = { score: 30, depth: undefined };
  it.each<{ file: string; infos: (Info | undefined)[]; expected: object }>([
    ...["yaneuraou.db", "yaneuraou.ybb"].flatMap((file) => [
      { file, infos: [undefined], expected: base },
      { file, infos: [{ score: 10 }], expected: base },
      { file, infos: [{ score: 10, depth: 27 }], expected: base },
      { file, infos: [{ score: 10, depth: 28 }], expected: { score: 10, depth: 28 } },
      // 取り込む順序に関わらず、最も深い評価値を採用する
      {
        file,
        infos: [{ score: 10, depth: 5 }, { score: 20, depth: 30 }, undefined, { score: 40 }],
        expected: { score: 20, depth: 30 },
      },
    ]),
    { file: "apery.bin", infos: [undefined], expected: aperyBase },
    { file: "apery.bin", infos: [{ score: 10 }], expected: aperyBase },
    {
      file: "apery.bin",
      infos: [
        { score: 10, depth: 5 },
        { score: 20, depth: 30 },
        undefined,
        { score: 40, depth: 8 },
      ],
      expected: { score: 20, depth: undefined },
    },
  ])("$file: $infos", async ({ file, infos, expected }) => {
    await openBook(defaultBookSession, `src/tests/testdata/book/${file}`, options);
    for (const info of infos) {
      await importMove(info);
    }
    expect(await find(defaultBookSession)).toEqual(expected);

    const output = path.join(dir, `output${path.extname(file)}`);
    await saveBook(defaultBookSession, output);
    const { session } = await openBookAsNewSession(output, options);
    try {
      expect(await find(session)).toEqual(expected);
    } finally {
      closeBookSession(session);
    }
  });

  // 指し手ごとに元のファイルを検索すると、大量の棋譜の取り込みに時間がかかる
  it.each(["yaneuraou.db", "yaneuraou.ybb", "apery.bin"])(
    "%s: importing does not read the base file",
    async (file) => {
      const bookPath = `src/tests/testdata/book/${file}`;
      await openBook(defaultBookSession, bookPath, options);
      const handle = await fs.promises.open(bookPath, "r");
      const fileHandlePrototype = Object.getPrototypeOf(handle);
      await handle.close();
      const spies = [vi.spyOn(fileHandlePrototype, "read"), vi.spyOn(fs, "readSync")];
      const countReads = () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
      try {
        await importMove({ score: 10, depth: 5 });
        expect(countReads()).toBe(0);
        await find(defaultBookSession);
        expect(countReads()).toBeGreaterThan(0);
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
    },
  );
});
