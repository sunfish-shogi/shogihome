import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import {
  clearBook,
  closeBookSession,
  exportBook,
  getBookFormat,
  getBookInfo,
  importBookMoves,
  openBook,
  openBookAsNewSession,
  removeBookMove,
  saveBook,
  searchBookEntry,
  searchBookMoves,
  updateBookMove,
  updateBookMoveOrder,
  updateBookPositionComment,
} from "@/background/book/index.js";
import { loadSbkBook } from "@/background/book/sbk.js";
import { getTempPathForTesting } from "@/background/proc/env.js";
import { defaultBookImportSettings, PlayerCriteria, SourceType } from "@/common/settings/book.js";
import { createTestAperyBookFile } from "@/tests/mock/book.js";
import { defaultBookSession, SbkMoveEvaluation } from "@/common/book";

const tmpdir = path.join(getTempPathForTesting(), "book");

function sha256File(filePath: string) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

describe("background/book", () => {
  beforeAll(() => {
    fs.mkdirSync(tmpdir);
  });

  beforeEach(() => {
    clearBook(defaultBookSession);
  });

  it("default book format", () => {
    expect(getBookFormat(defaultBookSession)).toBe("yane2016");
  });

  describe("openBook", () => {
    describe("yaneuraou.db", () => {
      const sources = [
        "src/tests/testdata/book/yaneuraou.db",
        "src/tests/testdata/book/yaneuraou-crlf.db",
        "src/tests/testdata/book/yaneuraou-bom-crlf.db",
        "src/tests/testdata/book/yaneuraou-no-header.db",
        "src/tests/testdata/book/yaneuraou-bom-no-header.db",
      ];
      const patterns = [
        { options: { yaneOnTheFlyThresholdMB: 0.001 }, mode: "in-memory" },
        { options: { yaneOnTheFlyThresholdMB: 0.0005 }, mode: "on-the-fly" },
      ];
      for (const pattern of patterns) {
        for (const source of sources) {
          it(`mode=${pattern.mode} source=${source}`, async () => {
            const mode = await openBook(defaultBookSession, source, pattern.options);
            expect(mode).toBe(pattern.mode);

            const moves = await searchBookMoves(
              defaultBookSession,
              "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
            );
            expect(moves).toHaveLength(5);
            expect(moves[0].usi).toBe("2g2f");
            expect(moves[0].usi2).toBe("3c3d");
            expect(moves[0].score).toBe(63);
            expect(moves[0].depth).toBe(27);
            expect(moves[1].usi).toBe("7g7f");
            expect(moves[1].usi2).toBeUndefined();
            expect(moves[1].score).toBe(20);
            expect(moves[1].depth).toBe(25);
            expect(moves[2].usi).toBe("5g5f");
            expect(moves[3].usi).toBe("2h7h");
            expect(moves[4].usi).toBe("3g3f");
            const moves2 = await searchBookMoves(
              defaultBookSession,
              "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1",
            );
            expect(moves2).toHaveLength(3);
            const moves3 = await searchBookMoves(
              defaultBookSession,
              "r6nl/l3gbks1/2ns1g1p1/ppppppp1p/7P1/PSPPPPP1P/1P1G2N1L/1KGB1S2R/LN7 w - 1",
            );
            expect(moves3).toHaveLength(0);
            const moves4 = await searchBookMoves(
              defaultBookSession,
              "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1",
            );
            expect(moves4).toHaveLength(3);

            // comments
            expect(moves[0].comment).toBe("multi line comment 1\nmulti line comment 2");
            expect(moves[1].comment).toBe("single line comment");
            expect(moves[2].comment).toBe("");
          });
        }
      }

      it("invalid", async () => {
        await expect(
          openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou-invalid-header.db", {
            yaneOnTheFlyThresholdMB: 1,
          }),
        ).rejects.toThrow("Unsupported book header: #YANEURAOU-DB2016 2.00");
      });
    });

    describe("apery.bin", () => {
      const patterns = [
        { options: { aperyOnTheFlyThresholdMB: 0.001 }, mode: "in-memory" },
        { options: { aperyOnTheFlyThresholdMB: 0.00005 }, mode: "on-the-fly" },
      ];
      for (const pattern of patterns) {
        it(`mode=${pattern.mode}`, async () => {
          const mode = await openBook(
            defaultBookSession,
            "src/tests/testdata/book/apery.bin",
            pattern.options,
          );
          expect(mode).toBe(pattern.mode);

          const moves = await searchBookMoves(
            defaultBookSession,
            "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 4",
          );
          expect(moves).toHaveLength(3);
          expect(moves[0].usi).toBe("4c4d");
          expect(moves[0].score).toBe(-30);
          expect(moves[0].count).toBe(69);
          expect(moves[1].usi).toBe("3d3e");
          expect(moves[1].score).toBe(-50);
          expect(moves[1].count).toBe(23);
          expect(moves[2].usi).toBe("2c2d");
          expect(moves[2].score).toBe(-100);
          expect(moves[2].count).toBe(8);

          const singleMoveCases = [
            "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
            "lnsgkgsnl/1r5b1/ppppppppp/9/9/7P1/PPPPPPP1P/1B5R1/LNSGKGSNL w - 2",
            "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/7P1/PPPPPPP1P/1B5R1/LNSGKGSNL b - 3",
            "lnsgkgsnl/1r5b1/pppppp2p/6pp1/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL b - 5",
            "lnsgkgsnl/1r5b1/pppppp2p/6pp1/9/2P4P1/PP1PPPP1P/1B1K3R1/LNSG1GSNL w - 6",
            "lnsgkgsnl/1r5b1/pppp1p2p/4p1pp1/9/2P4P1/PP1PPPP1P/1B1K3R1/LNSG1GSNL b - 7",
            "lnsgkgsnl/1r5b1/pppp1p2p/4p1pp1/7P1/2P6/PP1PPPP1P/1B1K3R1/LNSG1GSNL w - 8",
            "lnsgkgsnl/1r5b1/pppp1p2p/4p1p2/7p1/2P6/PP1PPPP1P/1B1K3R1/LNSG1GSNL b p 9",
            "lnsgkgsnl/1r5b1/pppp1p2p/4p1p2/7R1/2P6/PP1PPPP1P/1B1K5/LNSG1GSNL w Pp 10",
            "lnsgkgsnl/1r7/pppp1p2p/4p1p2/7R1/2P6/PP1PPPP1P/1+b1K5/LNSG1GSNL b Pbp 11",
            "lnsgkgsnl/1r7/pppp1p2p/4p1p2/7R1/2P6/PP1PPPP1P/1S1K5/LN1G1GSNL w BPbp 12",
            "lnsgkgsnl/7r1/pppp1p2p/4p1p2/7R1/2P6/PP1PPPP1P/1S1K5/LN1G1GSNL b BPbp 13",
            "lnsgkgsnl/7r1/pppp1p1Pp/4p1p2/7R1/2P6/PP1PPPP1P/1S1K5/LN1G1GSNL w Bbp 14",
            "lnsgkgsnl/4r4/pppp1p1Pp/4p1p2/7R1/2P6/PP1PPPP1P/1S1K5/LN1G1GSNL b Bbp 15",
            "lnsgkgsnl/4r4/pppp1p1Pp/4p1p2/7R1/2P6/PP1PPPP1P/1SK6/LN1G1GSNL w Bbp 16",
            "lnsgkgsnl/4r4/pppp1p1Pp/4p1p1b/7R1/2P6/PP1PPPP1P/1SK6/LN1G1GSNL b Bp 17",
            "lnsgkgsnl/4r4/pppp1p1Pp/4p1p1b/5R3/2P6/PP1PPPP1P/1SK6/LN1G1GSNL w Bp 18",
          ];
          for (const sfen of singleMoveCases) {
            const moves = await searchBookMoves(defaultBookSession, sfen);
            expect(moves).toHaveLength(1);
          }

          const notFoundCases = [
            "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 2",
            "lnsgk1snl/4r1g2/pppp1p1Pp/4p1p1b/5R3/2P6/PP1PPPP1P/1SK6/LN1G1GSNL b Bp 19",
          ];
          for (const sfen of notFoundCases) {
            const moves = await searchBookMoves(defaultBookSession, sfen);
            expect(moves).toHaveLength(0);
          }
        });
      }
    });

    describe("yaneuraou.ybb", () => {
      const patterns = [
        { options: { ybbOnTheFlyThresholdMB: 0.01 }, mode: "in-memory" },
        { options: { ybbOnTheFlyThresholdMB: 0.0001 }, mode: "on-the-fly" },
      ];
      for (const pattern of patterns) {
        it(`mode=${pattern.mode}`, async () => {
          const mode = await openBook(
            defaultBookSession,
            "src/tests/testdata/book/yaneuraou.ybb",
            pattern.options,
          );
          expect(mode).toBe(pattern.mode);

          const moves = await searchBookMoves(
            defaultBookSession,
            "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
          );
          expect(moves).toHaveLength(5);
          expect(moves[0].usi).toBe("2g2f");
          expect(moves[0].score).toBe(63);
          expect(moves[0].depth).toBe(27);
          expect(moves[1].usi).toBe("7g7f");
          expect(moves[1].score).toBe(20);
          expect(moves[1].depth).toBe(25);
          expect(moves[2].usi).toBe("5g5f");
          expect(moves[3].usi).toBe("2h7h");
          expect(moves[4].usi).toBe("3g3f");

          const moves2 = await searchBookMoves(
            defaultBookSession,
            "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1",
          );
          expect(moves2).toHaveLength(3);

          const moves3 = await searchBookMoves(
            defaultBookSession,
            "r6nl/l3gbks1/2ns1g1p1/ppppppp1p/7P1/PSPPPPP1P/1P1G2N1L/1KGB1S2R/LN7 w - 1",
          );
          expect(moves3).toHaveLength(0);
        });
      }
    });

    describe("shogigui01-copy.sbk", () => {
      const patterns = [
        { options: { sbkOnTheFlyThresholdMB: 0.01 }, mode: "in-memory" },
        { options: { sbkOnTheFlyThresholdMB: 0.001 }, mode: "on-the-fly" },
        { options: { forceOnTheFly: true }, mode: "on-the-fly" },
      ];
      for (const pattern of patterns) {
        it(`mode=${pattern.mode} options=${JSON.stringify(pattern.options)}`, async () => {
          const mode = await openBook(
            defaultBookSession,
            "src/tests/testdata/book/shogigui01-copy.sbk",
            pattern.options,
          );
          expect(mode).toBe(pattern.mode);

          const moves = await searchBookMoves(
            defaultBookSession,
            "lnsgk2nl/4r1gs1/pPpppp2p/6pR1/9/2P6/P1BPPPP1P/2S1K4/LN1G1GSNL w Pb2p 1",
          );
          expect(moves).toHaveLength(2);
        });
      }
    });

    it("newSession", async () => {
      const usedSessions = new Set<number>();
      for (let i = 0; i < 3; i++) {
        const { session } = await openBookAsNewSession("src/tests/testdata/book/yaneuraou.db");
        expect(session).not.toBe(defaultBookSession);
        expect(usedSessions.has(session)).toBe(false);
        usedSessions.add(session);
        const sfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
        await expect(searchBookMoves(session, sfen)).resolves.toHaveLength(5);
        closeBookSession(session);
        await expect(searchBookMoves(session, sfen)).rejects.toBeInstanceOf(Error);
      }
    });
  });

  it("saveBook", async () => {
    const tempFilePath = path.join(tmpdir, "savetest.db");
    await updateBookMove(
      defaultBookSession,
      "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
      {
        usi: "2g2f",
        usi2: "8c8d",
        score: 42,
        depth: 20,
        count: 123,
        comment: "ibisha\npopular",
      },
    );
    await updateBookMove(
      defaultBookSession,
      "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
      {
        usi: "7g7f",
        usi2: "3c3d",
        comment: "",
      },
    );
    await updateBookMove(
      defaultBookSession,
      "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P7/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1",
      {
        usi: "3c3d",
        usi2: "6g6f",
        score: -31.5, // 小数点以下は四捨五入
        comment: "",
      },
    );
    await saveBook(defaultBookSession, tempFilePath);
    const output = fs.readFileSync(tempFilePath, "utf-8");
    expect(output).toBe(`#YANEURAOU-DB2016 1.00
sfen lnsgkgsnl/1r5b1/ppppppppp/9/9/2P7/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1
3c3d 6g6f -32 none 
sfen lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1
2g2f 8c8d 42 20 123
#ibisha
#popular
7g7f 3c3d none none 
`);
  });

  describe("updateBookMove", () => {
    it("yaneuraou", async () => {
      const sfen = "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL b - 5";
      await updateBookMove(defaultBookSession, sfen, {
        usi: "2f2e",
        usi2: "8d8e",
        score: 42,
        depth: 20,
        count: 123,
        comment: "yokofu",
      });
      await updateBookMove(defaultBookSession, sfen, {
        usi: "6i7h",
        usi2: "4a3b",
        score: -30,
        depth: 19,
        count: 21,
        comment: "",
      });
      const moves = await searchBookMoves(defaultBookSession, sfen);
      expect(moves).toHaveLength(2);
      expect(moves[0]).toEqual({
        usi: "2f2e",
        usi2: "8d8e",
        score: 42,
        depth: 20,
        count: 123,
        comment: "yokofu",
      });
      expect(moves[1]).toEqual({
        usi: "6i7h",
        usi2: "4a3b",
        score: -30,
        depth: 19,
        count: 21,
        comment: "",
      });
    });

    it("ybb", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.ybb");
      const sfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
      await updateBookMove(defaultBookSession, sfen, {
        usi: "2g2f",
        score: 100,
        depth: 30,
        count: 999,
      });
      const moves = await searchBookMoves(defaultBookSession, sfen);
      expect(moves).toHaveLength(5);
      expect(moves[0].usi).toBe("2g2f");
      expect(moves[0].score).toBe(100);
      expect(moves[0].depth).toBe(30);
      expect(moves[0].count).toBe(999);
    });

    it("apery", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/apery.bin");
      const sfen = "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL b - 5";
      await updateBookMove(defaultBookSession, sfen, {
        usi: "2f2e",
        score: 42,
        depth: 20,
        count: 123,
        comment: "",
      });
      await updateBookMove(defaultBookSession, sfen, {
        usi: "6i7h",
        score: -30,
        count: 21,
        comment: "",
      });
      const moves = await searchBookMoves(defaultBookSession, sfen);
      expect(moves).toHaveLength(2);
      expect(moves[0]).toEqual({
        usi: "2f2e",
        score: 42,
        count: 123,
      });
      expect(moves[1]).toEqual({
        usi: "6i7h",
        score: -30,
        count: 21,
      });
    });
  });

  describe("copy", () => {
    it("yaneuraou", async () => {
      const copyFilePath = path.join(tmpdir, "copy.db");
      await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db");
      await saveBook(defaultBookSession, copyFilePath);
      const output = fs.readFileSync(copyFilePath, "utf-8");
      const expected = fs.readFileSync("src/tests/testdata/book/yaneuraou-copy.db", "utf-8");
      expect(output).toBe(expected);
    });

    it("apery", async () => {
      const copyFilePath = path.join(tmpdir, "copy.bin");
      await openBook(defaultBookSession, "src/tests/testdata/book/apery.bin");
      await saveBook(defaultBookSession, copyFilePath);
      const output = fs.readFileSync(copyFilePath, "hex");
      const expected = fs.readFileSync("src/tests/testdata/book/apery.bin", "hex");
      expect(output).toBe(expected);
    });

    it("ybb", async () => {
      const copyFilePath = path.join(tmpdir, "copy.ybb");
      await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.ybb");
      await saveBook(defaultBookSession, copyFilePath);
      const output = fs.readFileSync(copyFilePath, "hex");
      const expected = fs.readFileSync("src/tests/testdata/book/yaneuraou.ybb", "hex");
      expect(output).toBe(expected);
    });

    it("apery large", async () => {
      // チャンクの境界処理をテストするために大きなファイルを作成
      const sourcePath = path.join(tmpdir, "source.bin");
      await createTestAperyBookFile(sourcePath, 1_000_000); // 1MB
      await openBook(defaultBookSession, sourcePath);
      const copyFilePath = path.join(tmpdir, "copy-large.bin");
      await saveBook(defaultBookSession, copyFilePath);
      const output = await sha256File(copyFilePath);
      const expected = await sha256File(sourcePath);
      expect(output).toBe(expected);
    });
  });

  it("updateBookMoveOrder", async () => {
    await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db");
    const sfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

    await updateBookMoveOrder(defaultBookSession, sfen, "2g2f", 2);
    await updateBookMoveOrder(defaultBookSession, sfen, "3g3f", 0);

    const moves = await searchBookMoves(defaultBookSession, sfen);
    expect(moves).toHaveLength(5);
    expect(moves[0].usi).toBe("3g3f");
    expect(moves[1].usi).toBe("7g7f");
    expect(moves[2].usi).toBe("5g5f");
    expect(moves[3].usi).toBe("2g2f");
    expect(moves[4].usi).toBe("2h7h");
  });

  it("removeBookMove", async () => {
    await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db");
    const sfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

    await removeBookMove(defaultBookSession, sfen, "2g2f");
    await removeBookMove(defaultBookSession, sfen, "2h7h");

    const moves = await searchBookMoves(
      defaultBookSession,
      "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
    );
    expect(moves).toHaveLength(3);
    expect(moves[0].usi).toBe("7g7f");
    expect(moves[1].usi).toBe("5g5f");
    expect(moves[2].usi).toBe("3g3f");
  });

  describe("importBookMoves", () => {
    const patterns = [
      {
        title: "directory",
        settings: {
          sourceType: SourceType.DIRECTORY,
          sourceDirectory: "src/tests/testdata/book/source",
        },
        summary: {
          successFileCount: 5,
          errorFileCount: 0,
          skippedFileCount: 0,
          entryCount: 43,
          duplicateCount: 4,
        },
        includedSFEN: [
          "ln1gk1snl/1rs3gb1/p1ppppppp/9/1p5P1/P8/1PPPPPP1P/1BG3SR1/LNS1KG1NL w - 1",
          "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P1P4/PP1P1PPPP/1B2R4/LNSGKGSNL w - 1",
        ],
        missedSFEN: ["ln1gk1snl/1rs3gb1/2ppppppp/p8/1p5P1/P8/1PPPPPP1P/1BG3SR1/LNS1KG1NL b - 1"],
      },
      {
        title: "directory with ply",
        settings: {
          sourceType: SourceType.DIRECTORY,
          sourceDirectory: "src/tests/testdata/book/source",
          minPly: 2,
          maxPly: 5,
        },
        summary: {
          successFileCount: 5,
          errorFileCount: 0,
          skippedFileCount: 0,
          entryCount: 23,
          duplicateCount: 1,
        },
        includedSFEN: ["lnsgkgsnl/1r5b1/p1ppppppp/9/1p5P1/9/PPPPPPP1P/1B5R1/LNSGKGSNL b - 1"],
        missedSFEN: [
          "lnsgkgsnl/1r5b1/p1ppppppp/9/1p5P1/9/PPPPPPP1P/1BG4R1/LNS1KGSNL w - 1",
          "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P1P4/PP1P1PPPP/1B2R4/LNSGKGSNL w - 1",
        ],
      },
      {
        title: "directory with player name",
        settings: {
          sourceType: SourceType.DIRECTORY,
          sourceDirectory: "src/tests/testdata/book/source",
          playerCriteria: PlayerCriteria.FILTER_BY_NAME,
          playerName: "藤井",
        },
        summary: {
          successFileCount: 4,
          errorFileCount: 0,
          skippedFileCount: 1, // .sfen file is skipped
          entryCount: 10,
          duplicateCount: 0,
        },
        includedSFEN: ["lnsgkgsnl/1r5b1/p1ppppppp/9/1p5P1/9/PPPPPPP1P/1BG4R1/LNS1KGSNL w - 1"],
        missedSFEN: [
          "lnsgkgsnl/1r5b1/p1ppppppp/9/1p5P1/9/PPPPPPP1P/1B5R1/LNSGKGSNL b - 1",
          "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P1P4/PP1P1PPPP/1B2R4/LNSGKGSNL w - 1",
        ],
      },
      {
        title: "single file",
        settings: {
          sourceType: SourceType.FILE,
          sourceRecordFile: "src/tests/testdata/book/source/src01.ki2",
        },
        summary: {
          successFileCount: 1,
          errorFileCount: 0,
          skippedFileCount: 0,
          entryCount: 10,
          duplicateCount: 0,
        },
        includedSFEN: ["lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2P4P1/PPBPPPP1P/7R1/LNSGKGSNL b - 1"],
        missedSFEN: ["lnsgk1snl/1r4gb1/p1ppppppp/9/1p5P1/9/PPPPPPP1P/1BG4R1/LNS1KGSNL b - 1"],
      },
      {
        title: "single file black",
        settings: {
          sourceType: SourceType.FILE,
          sourceRecordFile: "src/tests/testdata/book/source/src01.ki2",
          playerCriteria: PlayerCriteria.BLACK,
        },
        summary: {
          successFileCount: 1,
          errorFileCount: 0,
          skippedFileCount: 0,
          entryCount: 5,
          duplicateCount: 0,
        },
        includedSFEN: ["lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2P4P1/PPBPPPP1P/7R1/LNSGKGSNL b - 1"],
        missedSFEN: ["lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2P4P1/PPBPPPP1P/1S5R1/LN1GKGSNL w - 1"],
      },
      {
        title: "single file white",
        settings: {
          sourceType: SourceType.FILE,
          sourceRecordFile: "src/tests/testdata/book/source/src01.ki2",
          playerCriteria: PlayerCriteria.WHITE,
        },
        summary: {
          successFileCount: 1,
          errorFileCount: 0,
          skippedFileCount: 0,
          entryCount: 5,
          duplicateCount: 0,
        },
        includedSFEN: ["lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2P4P1/PPBPPPP1P/1S5R1/LN1GKGSNL w - 1"],
        missedSFEN: ["lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2P4P1/PPBPPPP1P/7R1/LNSGKGSNL b - 1"],
      },
    ];
    for (const pattern of patterns) {
      it(pattern.title, async () => {
        const summary = await importBookMoves(defaultBookSession, {
          ...defaultBookImportSettings(),
          ...pattern.settings,
        });
        expect(summary).toEqual(pattern.summary);
        for (const sfen of pattern.includedSFEN) {
          expect((await searchBookMoves(defaultBookSession, sfen)).length).not.toBe(0);
        }
        for (const sfen of pattern.missedSFEN) {
          expect((await searchBookMoves(defaultBookSession, sfen)).length).toBe(0);
        }
      });
    }
  });

  it("importBookMoves - with score and depth", async () => {
    await importBookMoves(defaultBookSession, {
      ...defaultBookImportSettings(),
      sourceType: SourceType.DIRECTORY,
      sourceDirectory: "src/tests/testdata/book/source-with-score",
    });
    expect(
      await searchBookMoves(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P6/PP1PPPPPP/1B1R5/LNSGKGSNL b - 1",
      ),
    ).toEqual([{ usi: "6g6f", count: 3, depth: 31, score: -72, comment: "" }]);
    expect(
      await searchBookMoves(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2PP5/PP2PPPPP/1B1R5/LNSGKGSNL w - 1",
      ),
    ).toEqual([{ usi: "8d8e", count: 3, depth: 21, score: 97, comment: "" }]);
    expect(
      await searchBookMoves(
        defaultBookSession,
        "ln1gkgsnl/1r1s3b1/p1pppp1pp/6p2/1p7/2PP5/PPB1PPPPP/3R5/LNSGKGSNL b - 1",
      ),
    ).toEqual([{ usi: "1g1f", count: 3, score: 32000, comment: "" }]);
    expect(
      await searchBookMoves(
        defaultBookSession,
        "ln1gkgsnl/1r1s3b1/p1pppp1pp/6p2/1p7/2PP4P/PPB1PPPP1/3R5/LNSGKGSNL w - 1",
      ),
    ).toEqual([{ usi: "5a4b", count: 3, score: 32000, comment: "" }]);
  });

  it("importBookMoves - importScore: false", async () => {
    await importBookMoves(defaultBookSession, {
      ...defaultBookImportSettings(),
      sourceType: SourceType.DIRECTORY,
      sourceDirectory: "src/tests/testdata/book/source-with-score",
      importScore: false,
    });
    expect(
      await searchBookMoves(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P6/PP1PPPPPP/1B1R5/LNSGKGSNL b - 1",
      ),
    ).toEqual([{ usi: "6g6f", count: 3, comment: "" }]);
  });

  it("importBookMoves - SBK specific", async () => {
    await openBook(defaultBookSession, "src/tests/testdata/book/shogigui01-copy.sbk");

    const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
    const baseline = await loadSbkBook(
      fs.readFileSync("src/tests/testdata/book/shogigui01-copy.sbk"),
    );
    const baselineGames = baseline.entries.get(initialSfen)?.games ?? 0;
    const baselineWonBlack = baseline.entries.get(initialSfen)?.wonBlack ?? 0;
    const baselineWonWhite = baseline.entries.get(initialSfen)?.wonWhite ?? 0;

    // 7g7f 3c3d の後は先手番 → 先手が投了 → 後手勝ち (×2)
    // 7g7f 3c3d 2g2f の後は後手番 → 後手が投了 → 先手勝ち (×1)
    const sfenPath = path.join(tmpdir, "import-stats-test.sfen");
    fs.writeFileSync(
      sfenPath,
      "position startpos moves 7g7f 3c3d resign\n" +
        "position startpos moves 7g7f 3c3d resign\n" +
        "position startpos moves 7g7f 3c3d 2g2f resign\n",
    );

    await importBookMoves(defaultBookSession, {
      ...defaultBookImportSettings(),
      sourceType: SourceType.FILE,
      sourceRecordFile: sfenPath,
      maxPly: 1, // 初期局面からの 7g7f だけを取り込む
    });

    const tempFilePath = path.join(tmpdir, "stats-test.sbk");
    await saveBook(defaultBookSession, tempFilePath);
    const entry = (await loadSbkBook(fs.readFileSync(tempFilePath))).entries.get(initialSfen);
    expect(entry?.games).toBe(baselineGames + 3);
    expect(entry?.wonBlack).toBe(baselineWonBlack + 1);
    expect(entry?.wonWhite).toBe(baselineWonWhite + 2);
  });

  describe("importBookMoves - existing moves", () => {
    const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

    async function find(session: number, usi: string) {
      const entry = await searchBookEntry(session, initialSfen);
      return entry?.moves.find((m) => m.usi === usi);
    }

    // 初期局面で 1 手だけ指した棋譜を、解析結果のコメントを付けて取り込む。
    async function importScoredMove(
      usi: "2g2f" | "7g7f",
      info?: { score: number; depth?: number },
    ): Promise<void> {
      const move = { "2g2f": "２六歩(27)", "7g7f": "７六歩(77)" }[usi];
      const lines = ["手合割：平手", "手数----指手---------消費時間--", `   1 ${move}`];
      if (info) {
        lines.push(`*#評価値=${info.score}`);
        if (info.depth !== undefined) {
          lines.push(`*#深さ=${info.depth}`);
        }
      }
      const recordPath = path.join(tmpdir, "import-scored-move.kifu");
      fs.writeFileSync(recordPath, lines.join("\n") + "\n");
      await importBookMoves(defaultBookSession, {
        ...defaultBookImportSettings(),
        sourceType: SourceType.FILE,
        sourceRecordFile: recordPath,
      });
    }

    describe.each([
      { mode: "in-memory", forceOnTheFly: false },
      { mode: "on-the-fly", forceOnTheFly: true },
    ])("$mode", ({ mode, forceOnTheFly }) => {
      it.each([
        { source: "yaneuraou.ybb", dest: `import-existing-${mode}.ybb` },
        { source: "yaneuraou.db", dest: `import-existing-${mode}.db` },
      ])("$source", async ({ source, dest }) => {
        await openBook(defaultBookSession, `src/tests/testdata/book/${source}`, { forceOnTheFly });
        expect(getBookInfo(defaultBookSession).type).toBe(mode);
        const before = await find(defaultBookSession, "2g2f");
        expect(before).toMatchObject({ score: 63, depth: 27 });
        // 評価値の無い棋譜を取り込んでも、元の評価値は変わらない
        await importScoredMove("2g2f");
        expect(await find(defaultBookSession, "2g2f")).toMatchObject({ score: 63, depth: 27 });
        // 元より読みが浅い評価値は取り込まない
        await importScoredMove("2g2f", { score: 10, depth: 26 });
        expect(await find(defaultBookSession, "2g2f")).toMatchObject({ score: 63, depth: 27 });
        // 元より読みが深い評価値は取り込む
        await importScoredMove("7g7f", { score: 30, depth: 40 });
        expect(await find(defaultBookSession, "7g7f")).toMatchObject({ score: 30, depth: 40 });

        const output = path.join(tmpdir, dest);
        await saveBook(defaultBookSession, output);
        const { session } = await openBookAsNewSession(output, { forceOnTheFly });
        try {
          expect(await find(session, "2g2f")).toMatchObject({ score: 63, depth: 27 });
          expect(await find(session, "7g7f")).toMatchObject({ score: 30, depth: 40 });
        } finally {
          closeBookSession(session);
        }
      });

      it("apery.bin", async () => {
        await openBook(defaultBookSession, "src/tests/testdata/book/apery.bin", { forceOnTheFly });
        expect(getBookInfo(defaultBookSession).type).toBe(mode);
        expect(await find(defaultBookSession, "2g2f")).toMatchObject({ score: 30, count: 100 });
        // 評価値の無い棋譜を取り込んでも、元の評価値は変わらず、回数だけが増える
        await importScoredMove("2g2f");
        const expected = { usi: "2g2f", score: 30, count: 101 };
        expect(await find(defaultBookSession, "2g2f")).toMatchObject(expected);

        const output = path.join(tmpdir, `import-existing-${mode}.bin`);
        await saveBook(defaultBookSession, output);
        const { session } = await openBookAsNewSession(output, { forceOnTheFly });
        try {
          expect(await find(session, "2g2f")).toMatchObject(expected);
        } finally {
          closeBookSession(session);
        }
      });

      it("yaneuraou.ybb: new move without score", async () => {
        await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.ybb", {
          forceOnTheFly,
        });
        const sfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/7P1/PPPPPPP1P/1B5R1/LNSGKGSNL w - 1";
        expect(await searchBookEntry(defaultBookSession, sfen)).toBeNull();
        const recordPath = path.join(tmpdir, "import-new-move.sfen");
        fs.writeFileSync(recordPath, "position startpos moves 2g2f 8c8d\n");
        await importBookMoves(defaultBookSession, {
          ...defaultBookImportSettings(),
          sourceType: SourceType.FILE,
          sourceRecordFile: recordPath,
        });
        // YBB 形式では評価値を省略できないため 0 になる
        const expected = [{ usi: "8c8d", score: 0 }];
        expect((await searchBookEntry(defaultBookSession, sfen))?.moves).toMatchObject(expected);
        // 保存せずに変換した場合も同じ
        const output = path.join(tmpdir, `import-new-move-${mode}.db`);
        await exportBook(defaultBookSession, output, "yane2016");
        const { session } = await openBookAsNewSession(output);
        try {
          expect((await searchBookEntry(session, sfen))?.moves).toMatchObject(expected);
        } finally {
          closeBookSession(session);
        }
      });
    });
  });

  describe("merge", () => {
    it("yaneuraou", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db", {
        yaneOnTheFlyThresholdMB: 0.0001,
      });
      expect(mode).toBe("on-the-fly");

      // 先頭へ追加
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/p1pppp1pp/1p4p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL b - 1",
        {
          usi: "2f2e",
          score: 20,
          depth: 19,
          count: 89,
          comment: "patch-1",
        },
      );
      // 途中へ追加
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2PP5/PP2PPPPP/1B5R1/LNSGKGSNL w - 1",
        {
          usi: "8b3b",
          score: 10,
          depth: 23,
          count: 8,
          comment: "patch-2",
        },
      );
      // 末尾へ追加
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/6rb1/pppppp1pp/6p2/9/2PP5/PP2PPPPP/1BS4R1/LN1GKGSNL w - 1",
        {
          usi: "3d3f",
          score: 15,
          depth: 21,
          count: 7,
          comment: "patch-3",
        },
      );
      // 既存の指し手を更新
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/3P5/PPP1PPPPP/1BS4R1/LN1GKGSNL w - 1",
        {
          usi: "8b3b",
          count: 2,
          comment: "patch-4",
        },
      );
      // 既存の指し手の順序を更新
      await updateBookMoveOrder(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/3P5/PPP1PPPPP/1BS4R1/LN1GKGSNL w - 1",
        "3a4b",
        1,
      );
      // 指し手を削除
      await removeBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1",
        "3c3d",
      );

      const mergeFilePath = path.join(tmpdir, "merge.db");
      await saveBook(defaultBookSession, mergeFilePath);
      const output = fs.readFileSync(mergeFilePath, "utf-8");
      const expected = fs.readFileSync("src/tests/testdata/book/yaneuraou-merge.db", "utf-8");
      expect(output).toBe(expected);

      // 2回目の書き込みを検査する
      const mergeFilePath2 = path.join(tmpdir, "merge2.db");
      await saveBook(defaultBookSession, mergeFilePath2);
      const output2 = fs.readFileSync(mergeFilePath2, "utf-8");
      expect(output2).toBe(expected);
    });

    it("apery", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/apery.bin", {
        aperyOnTheFlyThresholdMB: 0.0001,
      });
      expect(mode).toBe("on-the-fly");

      // 指し手を追加
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/9/6pP1/2P6/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1",
        {
          usi: "8b3b",
          score: -10,
          count: 7,
          comment: "",
        },
      );
      // 末尾に指し手を追加
      await updateBookMove(
        defaultBookSession,
        "+B2g3nl/l1s2kgs1/p1nppp2p/2p3p2/2r6/P8/1PPPPPP1P/2GK2SR1/LNS2G1NL w b3p 1",
        { usi: "B*8c", score: 0, count: 1, comment: "" },
      );
      // 既存の指し手を更新
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1",
        { usi: "2c2d", score: -120, count: 10, comment: "" },
      );
      // 既存の指し手の順序を更新
      await updateBookMoveOrder(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1",
        "3d3e",
        0,
      );
      // 指し手を削除
      await removeBookMove(
        defaultBookSession,
        "lnsgkgsnl/4r4/pppp1p1Pp/4p1p1b/5R3/2P6/PP1PPPP1P/1SK6/LN1G1GSNL w Bp 1",
        "4a3b",
      );

      const mergeFilePath = path.join(tmpdir, "merge.bin");
      await saveBook(defaultBookSession, mergeFilePath);
      const output = fs.readFileSync(mergeFilePath, "hex");
      const expected = fs.readFileSync("src/tests/testdata/book/apery-merge.bin", "hex");
      expect(output).toBe(expected);

      // 2回目の書き込みを検査する
      const mergeFilePath2 = path.join(tmpdir, "merge2.bin");
      await saveBook(defaultBookSession, mergeFilePath2);
      const output2 = fs.readFileSync(mergeFilePath2, "hex");
      expect(output2).toBe(expected);
    });

    it("SBK", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/shogigui01.sbk", {
        sbkOnTheFlyThresholdMB: 0.0001,
      });
      expect(mode).toBe("on-the-fly");

      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/p1pppp2p/6pR1/1p7/2P6/PP1PPPP1P/1B7/LNSGKGSNL w Pp 1",
        { usi: "2b8h+" },
      );
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/p1pppp2p/6pR1/1p7/2P6/PP1PPPP1P/1B7/LNSGKGSNL w Pp 1",
        { usi: "2b8h+", count: 5 },
      );
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r7/p1pppp2p/6pR1/1p7/2P6/PP1PPPP1P/1+b7/LNSGKGSNL b Pbp 1",
        { usi: "7i8h" },
      );
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r7/p1pppp2p/6pR1/1p7/2P6/PP1PPPP1P/1+b7/LNSGKGSNL b Pbp 1",
        { usi: "7i8h", count: 4, sbkEval: SbkMoveEvaluation.Forced },
      );
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r7/p1ppppb1p/6pR1/1p7/2P6/PP1PPPP1P/1S7/LN1GKGSNL b BPp 1",
        { usi: "2d2h" },
      );
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r7/p1ppppb1p/6pR1/1p7/2P6/PP1PPPP1P/1S7/LN1GKGSNL b BPp 1",
        { usi: "2d2h", count: 3, sbkEval: SbkMoveEvaluation.Good },
      );

      const mergeFilePath = path.join(tmpdir, "merge.sbk");
      await saveBook(defaultBookSession, mergeFilePath);
      const output = fs.readFileSync(mergeFilePath, "hex");
      const expected = fs.readFileSync("src/tests/testdata/book/sbk-merge.sbk", "hex");
      expect(output).toBe(expected);

      // 2回目の書き込みを検査する
      const mergeFilePath2 = path.join(tmpdir, "merge2.sbk");
      await saveBook(defaultBookSession, mergeFilePath2);
      const output2 = fs.readFileSync(mergeFilePath2, "hex");
      expect(output2).toBe(expected);
    });

    it("ybb", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.ybb", {
        ybbOnTheFlyThresholdMB: 0.0001,
      });
      expect(mode).toBe("on-the-fly");

      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/ppppppppp/9/9/7P1/PPPPPPP1P/1B5R1/LNSGKGSNL w - 1",
        { usi: "3c3d", score: -123, depth: 41 },
      );
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/7P1/PPPPPPP1P/1B5R1/LNSGKGSNL b - 1",
        { usi: "7g7f", depth: 39 },
      );
      await updateBookMove(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
        { usi: "2h7h", score: 43 },
      );

      const mergeFilePath = path.join(tmpdir, "merge.ybb");
      await saveBook(defaultBookSession, mergeFilePath);
      const output = fs.readFileSync(mergeFilePath, "hex");
      const expected = fs.readFileSync("src/tests/testdata/book/yaneuraou-edit.ybb", "hex");
      expect(output).toBe(expected);
    });

    it("forbidOverwrite", async () => {
      const path = "src/tests/testdata/book/yaneuraou.db";
      const mode = await openBook(defaultBookSession, path, { yaneOnTheFlyThresholdMB: 0.0001 });
      expect(mode).toBe("on-the-fly");
      await expect(saveBook(defaultBookSession, path)).rejects.toThrow(
        "On-the-fly モードで読み込み中の定跡は上書き保存できません。 別のファイル名を指定してください。",
      );
    });

    for (const mode of ["in-memory", "on-the-fly"]) {
      it(`yaneuraou book: output cannot be opened (${mode})`, async () => {
        const opened = await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db", {
          forceOnTheFly: mode === "on-the-fly",
        });
        expect(opened).toBe(mode);
        // 書き込みを待ち続けずにエラーになる
        const outputPath = path.join(tmpdir, "not-exists", "output.db");
        await expect(saveBook(defaultBookSession, outputPath)).rejects.toThrow("ENOENT");
      });
    }
  });

  describe("exportBook", () => {
    const sfen1 = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
    const sfen2 = "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1";

    it("yane2016 → yane2016 (in-memory)", async () => {
      await updateBookMove(defaultBookSession, sfen1, {
        usi: "2g2f",
        score: 50,
        depth: 10,
        count: 1,
        comment: "",
      });

      const outPath = path.join(tmpdir, "export-yane-same.db");
      await exportBook(defaultBookSession, outPath, "yane2016");

      const output = fs.readFileSync(outPath, "utf-8");
      expect(output).toContain("2g2f");
    });

    it("apery → apery (in-memory)", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/apery.bin");
      await updateBookMove(defaultBookSession, sfen2, {
        usi: "8c8d",
        score: 0,
        count: 1,
        comment: "",
      });

      const outPath = path.join(tmpdir, "export-apery-same.bin");
      await exportBook(defaultBookSession, outPath, "apery");

      expect(fs.readFileSync(outPath, "hex").length).toBeGreaterThan(0);
    });

    it("yane2016 → sbk: moves preserved", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db");
      const outPath = path.join(tmpdir, "export-yane-to-sbk.sbk");
      await exportBook(defaultBookSession, outPath, "sbk");

      const sbk = await loadSbkBook(fs.readFileSync(outPath));
      expect(sbk.entries.get(sfen1)?.moves.length).toBeGreaterThan(0);
      expect(sbk.entries.get(sfen2)?.moves.length).toBeGreaterThan(0);
    });

    it("yane2016 → yane2016 (on-the-fly): moves preserved", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db", {
        yaneOnTheFlyThresholdMB: 0.0001,
      });
      expect(mode).toBe("on-the-fly");

      const outPath = path.join(tmpdir, "export-yane-otf-same.db");
      await exportBook(defaultBookSession, outPath, "yane2016");

      const expected = fs.readFileSync("src/tests/testdata/book/yaneuraou-copy.db", "utf-8");
      expect(fs.readFileSync(outPath, "utf-8")).toBe(expected);
    });

    it("yane2016 (on-the-fly) → sbk: moves preserved", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db", {
        yaneOnTheFlyThresholdMB: 0.0001,
      });
      expect(mode).toBe("on-the-fly");

      const outPath = path.join(tmpdir, "export-yane-otf-to-sbk.sbk");
      await exportBook(defaultBookSession, outPath, "sbk");

      const sbk = await loadSbkBook(fs.readFileSync(outPath));
      expect(sbk.entries.get(sfen1)?.moves.length).toBeGreaterThan(0);
    });

    it("sbk (on-the-fly) → yane2016: moves preserved", async () => {
      const mode = await openBook(
        defaultBookSession,
        "src/tests/testdata/book/shogigui01-copy.sbk",
        {
          sbkOnTheFlyThresholdMB: 0.001,
        },
      );
      expect(mode).toBe("on-the-fly");

      const outPath = path.join(tmpdir, "export-sbk-otf-to-yane.db");
      await exportBook(defaultBookSession, outPath, "yane2016");

      const mode2 = await openBook(defaultBookSession, outPath);
      expect(mode2).toBe("in-memory");
      expect((await searchBookMoves(defaultBookSession, sfen1)).length).toBeGreaterThan(0);
    });

    it("apery → yane2016: throws", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/apery.bin");
      const outPath = path.join(tmpdir, "export-apery-to-yane.db");
      await expect(exportBook(defaultBookSession, outPath, "yane2016")).rejects.toThrow();
    });

    it("wrong extension: throws", async () => {
      await updateBookMove(defaultBookSession, sfen1, {
        usi: "2g2f",
        score: 0,
        count: 1,
        comment: "",
      });
      // cross-format export to sbk but with wrong .db extension
      const outPath = path.join(tmpdir, "export-wrong-ext.db");
      await expect(exportBook(defaultBookSession, outPath, "sbk")).rejects.toThrow(
        "Invalid file extension",
      );
    });

    it("yaneuraou.db (in-memory) → ybb", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db");
      const outPath = path.join(tmpdir, "export-from-db.ybb");
      await exportBook(defaultBookSession, outPath, "ybb");
      const output = fs.readFileSync(outPath, "hex");
      const expected = fs.readFileSync("src/tests/testdata/book/yaneuraou.ybb", "hex");
      expect(output).toBe(expected);
    });

    it("yaneuraou.ybb (in-memory) → db", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.ybb");
      expect(mode).toBe("in-memory");
      const outPath = path.join(tmpdir, "export-from-ybb.db");
      await exportBook(defaultBookSession, outPath, "yane2016");

      expect(await openBook(defaultBookSession, outPath)).toBe("in-memory");
      const moves = await searchBookMoves(defaultBookSession, sfen1);
      expect(moves).toHaveLength(5);
      expect(moves[0].usi).toBe("2g2f");
      expect(moves[0].score).toBe(63);
      expect(moves[0].depth).toBe(27);
    });

    it("yaneuraou.ybb (on-the-fly) → db", async () => {
      const mode = await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.ybb", {
        ybbOnTheFlyThresholdMB: 0.0001,
      });
      expect(mode).toBe("on-the-fly");
      const outPath = path.join(tmpdir, "export-from-ybb.db");
      await exportBook(defaultBookSession, outPath, "yane2016");

      expect(await openBook(defaultBookSession, outPath)).toBe("in-memory");
      const moves = await searchBookMoves(defaultBookSession, sfen1);
      expect(moves).toHaveLength(5);
      expect(moves[0].usi).toBe("2g2f");
      expect(moves[0].score).toBe(63);
      expect(moves[0].depth).toBe(27);
    });
  });

  describe("searchBookEntry", () => {
    it("yaneuraou.db (in-memory)", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/yaneuraou.db");
      const entry = await searchBookEntry(
        defaultBookSession,
        "lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/3P5/PPP1PPPPP/1BS4R1/LN1GKGSNL w - 1",
      );
      expect(entry?.comment).toBe("position comment 1\nposition comment 2");
      expect(entry?.minPly).toBe(1);
      expect(entry?.moves).toHaveLength(4);
      expect(entry?.games).toBeUndefined();

      const missing = await searchBookEntry(
        defaultBookSession,
        "r6nl/l3gbks1/2ns1g1p1/ppppppp1p/7P1/PSPPPPP1P/1P1G2N1L/1KGB1S2R/LN7 w - 1",
      );
      expect(missing).toBeNull();
    });

    it("shogigui01.sbk (in-memory)", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/shogigui01.sbk");
      const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
      const baseline = (
        await loadSbkBook(fs.readFileSync("src/tests/testdata/book/shogigui01.sbk"))
      ).entries.get(initialSfen);
      const entry = await searchBookEntry(defaultBookSession, initialSfen);
      expect(entry?.moves.length).toBe(baseline?.moves.length);
      expect(entry?.comment).toBe(baseline?.comment);
      expect(entry?.games).toBe(baseline?.games);
      expect(entry?.wonBlack).toBe(baseline?.wonBlack);
      expect(entry?.wonWhite).toBe(baseline?.wonWhite);
      expect(entry?.sbkEvals?.length).toBe(baseline?.sbkEvals?.length);
      for (let i = 0; i < (entry?.sbkEvals?.length ?? 0); i++) {
        const actual = entry?.sbkEvals?.[i];
        const expected = baseline?.sbkEvals?.[i];
        expect(actual?.evaluationValue).toBe(expected?.EvaluationValue);
        expect(actual?.depth).toBe(expected?.Depth);
        expect(actual?.selDepth).toBe(expected?.SelDepth);
        expect(actual?.nodes).toBe(expected?.Nodes.toString());
        expect(actual?.variation).toBe(expected?.Variation);
        expect(actual?.engineName).toBe(expected?.EngineName);
      }
    });
  });

  describe("updateBookPositionComment", () => {
    const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

    it("yane2016", async () => {
      await updateBookMove(defaultBookSession, initialSfen, { usi: "7g7f" });
      await updateBookPositionComment(defaultBookSession, initialSfen, "line1\nline2");
      let entry = await searchBookEntry(defaultBookSession, initialSfen);
      expect(entry?.comment).toBe("line1\nline2");

      // ファイルへ保存して読み直してもコメントが保持される。
      const filePath = path.join(tmpdir, "position-comment.db");
      await saveBook(defaultBookSession, filePath);
      clearBook(defaultBookSession);
      await openBook(defaultBookSession, filePath);
      entry = await searchBookEntry(defaultBookSession, initialSfen);
      expect(entry?.comment).toBe("line1\nline2");

      // 空文字列を指定するとコメントを削除する。
      await updateBookPositionComment(defaultBookSession, initialSfen, "");
      entry = await searchBookEntry(defaultBookSession, initialSfen);
      expect(entry?.comment).toBeUndefined();
    });

    it("sbk", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/shogigui01.sbk");
      await updateBookPositionComment(defaultBookSession, initialSfen, "sbk comment");
      const entry = await searchBookEntry(defaultBookSession, initialSfen);
      expect(entry?.comment).toBe("sbk comment");

      const filePath = path.join(tmpdir, "position-comment.sbk");
      await saveBook(defaultBookSession, filePath);
      const stored = (await loadSbkBook(fs.readFileSync(filePath))).entries.get(initialSfen);
      expect(stored?.comment).toBe("sbk comment");
    });

    it("apery: not supported", async () => {
      clearBook(defaultBookSession, "apery");
      await expect(
        updateBookPositionComment(defaultBookSession, initialSfen, "comment"),
      ).rejects.toThrow("Position comment is not supported");
    });
  });

  describe("getBookInfo", () => {
    it("empty", () => {
      const info = getBookInfo(defaultBookSession);
      expect(info.format).toBe("yane2016");
      expect(info.type).toBe("in-memory");
      expect(info.path).toBeUndefined();
      expect(info.entryCount).toBe(0);
      expect(info.unsaved).toBeFalsy();
      expect(info.sbkAuthor).toBeUndefined();
      expect(info.sbkDescription).toBeUndefined();
    });

    it("sbk (in-memory)", async () => {
      await openBook(defaultBookSession, "src/tests/testdata/book/shogigui01.sbk");
      const baseline = await loadSbkBook(fs.readFileSync("src/tests/testdata/book/shogigui01.sbk"));
      const info = getBookInfo(defaultBookSession);
      expect(info.format).toBe("sbk");
      expect(info.type).toBe("in-memory");
      expect(info.path).toBe("src/tests/testdata/book/shogigui01.sbk");
      expect(info.entryCount).toBe(baseline.entries.size);
      expect(info.unsaved).toBeFalsy();
      expect(info.sbkAuthor).toBe(baseline.sbkAuthor);
      expect(info.sbkDescription).toBe(baseline.sbkDescription);

      const initialSfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
      await updateBookPositionComment(defaultBookSession, initialSfen, "modified");
      expect(getBookInfo(defaultBookSession).unsaved).toBeTruthy();
    });
  });
});
