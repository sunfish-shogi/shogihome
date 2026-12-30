// 棋譜を取り込んだ時に、元のファイルの指し手を含めて出現回数の多い順に並ぶことを確かめる。

import fs from "node:fs";
import path from "node:path";
import {
  clearBook,
  importBookMoves,
  openBook,
  saveBook,
  searchBookMoves,
  updateBookMove,
  updateBookMoveOrder,
} from "@/background/book/index.js";
import { getTempPathForTesting } from "@/background/proc/env.js";
import { BookBackend, BookFormat, defaultBookSession } from "@/common/book.js";
import { defaultBookImportSettings, SourceType } from "@/common/settings/book.js";

const tmpdir = path.join(getTempPathForTesting(), "book/import-order");
const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const backends: BookBackend[] = ["wasm", "js"];
const formats: { format: BookFormat; ext: string }[] = [
  { format: "yane2016", ext: ".db" },
  { format: "apery", ext: ".bin" },
  { format: "sbk", ext: ".sbk" },
  { format: "ybb", ext: ".ybb" },
];
const cases = backends.flatMap((backend) =>
  formats.flatMap((f) => [true, false].map((forceOnTheFly) => ({ backend, forceOnTheFly, ...f }))),
);

describe.each(cases)(
  "background/book import order ($format, backend=$backend, forceOnTheFly=$forceOnTheFly)",
  ({ backend, forceOnTheFly, format, ext }) => {
    const dir = path.join(tmpdir, `${format}-${backend}-${forceOnTheFly}`);
    const basePath = path.join(dir, `base${ext}`);
    const options = { forceOnTheFly, backend };

    // 初期局面に ７六歩 (3 回)・２六歩 (2 回) がこの順で登録された定跡を作って開く
    beforeEach(async () => {
      fs.mkdirSync(dir, { recursive: true });
      clearBook(defaultBookSession, format, backend);
      await updateBookMove(defaultBookSession, initialSfen, { usi: "7g7f", count: 3, comment: "" });
      await updateBookMove(defaultBookSession, initialSfen, { usi: "2g2f", count: 2, comment: "" });
      await saveBook(defaultBookSession, basePath);
      await openBook(defaultBookSession, basePath, options);
    });

    afterEach(() => {
      clearBook(defaultBookSession);
    });

    async function importMoves(...usiList: string[]) {
      const recordPath = path.join(dir, "record.sfen");
      fs.writeFileSync(recordPath, usiList.map((usi) => `startpos moves ${usi}`).join("\n"));
      await importBookMoves(defaultBookSession, {
        ...defaultBookImportSettings(),
        sourceType: SourceType.FILE,
        sourceRecordFile: recordPath,
      });
    }

    async function getOrder() {
      return (await searchBookMoves(defaultBookSession, initialSfen)).map((move) => move.usi);
    }

    // 編集中と、保存して開き直した後の両方で確かめる
    async function expectOrder(expected: string[]) {
      expect(await getOrder()).toEqual(expected);
      const output = path.join(dir, `output${ext}`);
      await saveBook(defaultBookSession, output);
      await openBook(defaultBookSession, output, options);
      expect(await getOrder()).toEqual(expected);
    }

    it("existing move", async () => {
      await importMoves("2g2f", "2g2f");
      await expectOrder(["2g2f", "7g7f"]);
    });

    it("new move", async () => {
      await importMoves("5g5f", "5g5f", "5g5f", "5g5f");
      await expectOrder(["5g5f", "7g7f", "2g2f"]);
    });

    it("manual order is kept unless records are imported", async () => {
      await updateBookMoveOrder(defaultBookSession, initialSfen, "2g2f", 0);
      await expectOrder(["2g2f", "7g7f"]);
    });
  },
);
