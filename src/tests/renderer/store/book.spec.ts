import api, { API } from "@/renderer/ipc/api.js";
import { defaultAppSettings } from "@/common/settings/app.js";
import { BookStore } from "@/renderer/store/book.js";
import { useAppSettings } from "@/renderer/store/settings.js";
import { useErrorStore } from "@/renderer/store/error.js";
import { useBusyState } from "@/renderer/store/busy.js";
import { flippedSFEN } from "@/common/helpers/sfen.js";
import { Record } from "tsshogi";
import { Mocked } from "vitest";
import { defaultBookSession } from "@/common/book";

vi.mock("@/renderer/ipc/api.js");

const mockAPI = api as Mocked<API>;

describe("store/book", () => {
  afterEach(async () => {
    vi.clearAllMocks();
    await useAppSettings().updateAppSettings(defaultAppSettings());
  });

  describe("openBookFile", () => {
    it("show book view after opening", async () => {
      mockAPI.showOpenBookDialog.mockResolvedValue("/path/to/book.db");
      mockAPI.openBook.mockResolvedValue();
      mockAPI.getBookFormat.mockResolvedValue("yane2016");
      mockAPI.searchBookEntry.mockResolvedValue(null);
      const store = new BookStore(new Record()).reactive;
      expect(store.visible).toBeFalsy();
      store.openBookFile();
      await vi.waitFor(() => expect(store.visible).toBeTruthy());
      expect(mockAPI.openBook).toHaveBeenCalledTimes(1);
    });

    it("canceled", async () => {
      mockAPI.showOpenBookDialog.mockResolvedValue("");
      const store = new BookStore(new Record()).reactive;
      store.openBookFile();
      await vi.waitFor(() => expect(mockAPI.showOpenBookDialog).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve));
      expect(mockAPI.openBook).not.toHaveBeenCalled();
      expect(store.visible).toBeFalsy();
    });
  });

  describe("errors", () => {
    it("clear moves when search fails", async () => {
      mockAPI.searchBookEntry.mockResolvedValue({
        moves: [{ usi: "7g7f", count: 1 }],
        comment: "comment",
      });
      const store = new BookStore(new Record());
      await store.reloadBookMoves();
      expect(store.moves).toHaveLength(1);
      expect(store.positionProperties.comment).toBe("comment");

      // 定跡が閉じられた場合など
      mockAPI.searchBookEntry.mockRejectedValue(new Error("closed"));
      await store.reloadBookMoves();
      expect(store.moves).toHaveLength(0);
      expect(store.positionProperties).toEqual({});
      expect(useErrorStore().hasError).toBeTruthy();
      useErrorStore().clear();
    });

    it("reload moves when save fails", async () => {
      mockAPI.searchBookEntry.mockResolvedValue({ moves: [{ usi: "7g7f", count: 1 }] });
      const store = new BookStore(new Record());
      await store.reloadBookMoves();
      expect(store.moves).toHaveLength(1);

      mockAPI.showSaveBookDialog.mockResolvedValue("/path/to/book.sbk");
      mockAPI.saveBook.mockRejectedValue(new Error("crashed"));
      mockAPI.searchBookEntry.mockResolvedValue(null);
      store.saveBookFile();
      await vi.waitFor(() => expect(store.moves).toHaveLength(0));
      expect(mockAPI.saveBook).toHaveBeenCalledTimes(1);
      expect(useErrorStore().hasError).toBeTruthy();
      useErrorStore().clear();
    });
  });

  describe("searchMoves", () => {
    const sfen = "lr5nl/3g1kg2/2n1p1sp1/p1ppspp1p/1p3P1P1/P1PPS1P1P/1PS1P1N2/2GK1G3/LN5RL w Bb 1";
    const sfen_r = "lr5nl/3g1kg2/2n1p1sp1/p1p1spp1p/1p1p3P1/P1PPSPP1P/1PS1P1N2/2GK1G3/LN5RL b Bb 1";

    it("match", async () => {
      await useAppSettings().updateAppSettings({
        flippedBook: true,
      });
      mockAPI.searchBookEntry.mockResolvedValue({
        moves: [
          { usi: "8a4a", comment: "foo" },
          { usi: "4d4e", comment: "bar" },
        ],
      });
      const record = new Record();
      const store = new BookStore(record);
      const moves = store.searchMoves(sfen);
      await expect(moves).resolves.toEqual([
        { usi: "8a4a", comment: "foo" },
        { usi: "4d4e", comment: "bar" },
      ]);
      expect(mockAPI.searchBookEntry).toHaveBeenCalledTimes(1);
      expect(mockAPI.searchBookEntry).toHaveBeenNthCalledWith(1, defaultBookSession, sfen);
    });

    it("match/flipped", async () => {
      await useAppSettings().updateAppSettings({
        flippedBook: true,
      });
      mockAPI.searchBookEntry.mockResolvedValueOnce(null);
      mockAPI.searchBookEntry.mockResolvedValueOnce({
        moves: [
          { usi: "8a4a", comment: "foo" },
          { usi: "4d4e", comment: "bar" },
        ],
      });
      const record = new Record();
      const store = new BookStore(record);
      const moves = store.searchMoves(sfen_r);
      await expect(moves).resolves.toEqual([
        { usi: "2i6i", comment: "foo" },
        { usi: "6f6e", comment: "bar" },
      ]);
      expect(mockAPI.searchBookEntry).toHaveBeenCalledTimes(2);
      expect(mockAPI.searchBookEntry).toHaveBeenNthCalledWith(1, defaultBookSession, sfen_r);
      expect(mockAPI.searchBookEntry).toHaveBeenNthCalledWith(2, defaultBookSession, sfen);
    });

    it("no match", async () => {
      await useAppSettings().updateAppSettings({
        flippedBook: false,
      });
      mockAPI.searchBookEntry.mockResolvedValue(null);
      const record = new Record();
      const store = new BookStore(record);
      const moves = store.searchMoves(sfen);
      await expect(moves).resolves.toEqual([]);
      expect(mockAPI.searchBookEntry).toHaveBeenCalledTimes(1);
      expect(mockAPI.searchBookEntry).toHaveBeenNthCalledWith(1, defaultBookSession, sfen);
    });
  });

  describe("reloadBookMoves", () => {
    it("positionProperties", async () => {
      await useAppSettings().updateAppSettings({
        flippedBook: false,
      });
      mockAPI.searchBookEntry.mockResolvedValue({
        moves: [{ usi: "7g7f", usi2: "3c3d", score: 42, sbkId: 123 }],
        comment: "positional comment",
        minPly: 10,
        games: 8,
        wonBlack: 5,
        wonWhite: 3,
      });
      const record = new Record();
      const store = new BookStore(record);
      await store.reloadBookMoves();
      expect(store.moves).toEqual([
        { usi: "7g7f", usi2: "3c3d", score: 42, sbkId: 123, repetition: 0 },
      ]);
      expect(store.positionProperties).toEqual({
        comment: "positional comment",
        minPly: 10,
        games: 8,
        wonBlack: 5,
        wonWhite: 3,
        sbkEvals: undefined,
      });
    });

    it("positionProperties/flipped", async () => {
      await useAppSettings().updateAppSettings({
        flippedBook: true,
      });
      mockAPI.searchBookEntry.mockResolvedValueOnce(null);
      mockAPI.searchBookEntry.mockResolvedValueOnce({
        moves: [{ usi: "7g7f" }],
        games: 8,
        wonBlack: 5,
        wonWhite: 3,
      });
      const record = new Record();
      const store = new BookStore(record);
      await store.reloadBookMoves();
      // 反転局面の定跡を利用する場合は先手勝ちと後手勝ちを入れ替える。
      expect(store.positionProperties.wonBlack).toBe(3);
      expect(store.positionProperties.wonWhite).toBe(5);
      expect(store.moves[0].usi).toBe("3c3d");
    });

    it("updatePositionComment/flipped", async () => {
      await useAppSettings().updateAppSettings({
        flippedBook: true,
      });
      mockAPI.searchBookEntry.mockImplementation(async (_, sfen) =>
        sfen.includes(" w ") ? { moves: [{ usi: "7g7f" }] } : null,
      );
      mockAPI.updateBookPositionComment.mockResolvedValue();
      const record = new Record();
      const store = new BookStore(record);
      await store.reloadBookMoves();
      await store.updatePositionComment("new");
      // 反転局面の定跡を表示している場合はコメントも反転局面に対して書き込む。
      expect(mockAPI.updateBookPositionComment).toHaveBeenCalledWith(
        defaultBookSession,
        expect.stringContaining(" w "),
        "new",
      );
    });
  });

  // 反転局面の定跡を表示している場合は、編集も反転局面に対して行う。
  describe("edit/flipped", () => {
    const sfen = new Record().position.sfen;
    const flipped = flippedSFEN(sfen);

    // 局面ごとに登録した内容を返す。
    function setup(entries: { [sfen: string]: string[] }) {
      mockAPI.searchBookEntry.mockImplementation(async (_, sfen) =>
        entries[sfen] ? { moves: entries[sfen].map((usi) => ({ usi })) } : null,
      );
      mockAPI.updateBookMove.mockResolvedValue();
      mockAPI.removeBookMove.mockResolvedValue();
      mockAPI.updateBookMoveOrder.mockResolvedValue();
      return new BookStore(new Record());
    }

    it("flippedPosition", async () => {
      const store = setup({ [flipped]: ["3c3d", "8c8d"] });
      await store.reloadBookMoves();
      expect(store.moves.map((move) => move.usi)).toEqual(["7g7f", "2g2f"]);
      const move = { usi: "7g7f", usi2: "3c3d", score: 10, comment: "foo" };
      await store.updateMove(sfen, move);
      expect(mockAPI.updateBookMove.mock.calls).toEqual([
        [defaultBookSession, flipped, { usi: "3c3d", usi2: "7g7f", score: 10, comment: "foo" }],
      ]);
      expect(move.usi).toBe("7g7f");
      store.removeMove(sfen, "7g7f");
      await vi.waitFor(() =>
        expect(mockAPI.removeBookMove.mock.calls).toEqual([[defaultBookSession, flipped, "3c3d"]]),
      );
      store.updateMoveOrder(sfen, "2g2f", 0);
      await vi.waitFor(() =>
        expect(mockAPI.updateBookMoveOrder.mock.calls).toEqual([
          [defaultBookSession, flipped, "8c8d", 0],
        ]),
      );
    });

    it.each([
      ["currentPositionHasMoves", true, { [sfen]: ["7g7f"], [flipped]: ["8c8d"] }],
      ["noMoves", true, {}],
      ["disabled", false, { [flipped]: ["3c3d"] }],
    ])("currentPosition/%s", async (_, flippedBook, entries) => {
      await useAppSettings().updateAppSettings({ flippedBook });
      const store = setup(entries as { [sfen: string]: string[] });
      await store.updateMove(sfen, { usi: "7g7f" });
      store.removeMove(sfen, "7g7f");
      store.updateMoveOrder(sfen, "7g7f", 0);
      await vi.waitFor(() => expect(mockAPI.updateBookMoveOrder).toBeCalledTimes(1));
      await vi.waitFor(() => expect(mockAPI.removeBookMove).toBeCalledTimes(1));
      expect(mockAPI.updateBookMove).lastCalledWith(defaultBookSession, sfen, { usi: "7g7f" });
      expect(mockAPI.removeBookMove).lastCalledWith(defaultBookSession, sfen, "7g7f");
      expect(mockAPI.updateBookMoveOrder).lastCalledWith(defaultBookSession, sfen, "7g7f", 0);
    });

    it("failedToSearch", async () => {
      const store = setup({});
      mockAPI.searchBookEntry.mockRejectedValue(new Error("closed"));
      await expect(store.updateMove(sfen, { usi: "7g7f" })).rejects.toThrow("closed");
      expect(mockAPI.updateBookMove).not.toBeCalled();
      store.removeMove(sfen, "7g7f");
      await vi.waitFor(() => expect(useErrorStore().hasError).toBeTruthy());
      expect(mockAPI.removeBookMove).not.toBeCalled();
      expect(useBusyState().isBusy).toBeFalsy();
      useErrorStore().clear();
    });
  });

  // 検索の途中で局面が変わった場合は、前の局面の検索結果を反映しない。
  describe("reloadBookMoves/outdated", () => {
    async function setup() {
      await useAppSettings().updateAppSettings({ flippedBook: false });
      const record = new Record();
      const store = new BookStore(record);
      const searches: { resolve: (moves: string[]) => void; reject: (e: Error) => void }[] = [];
      mockAPI.searchBookEntry.mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            searches.push({
              resolve: (moves) =>
                resolve({ moves: moves.map((usi) => ({ usi })), comment: moves[0] }),
              reject,
            });
          }),
      );
      const first = store.reloadBookMoves();
      record.append(record.position.createMoveByUSI("7g7f")!);
      const second = store.reloadBookMoves();
      return { record, store, searches, first, second };
    }

    it("reversedOrder", async () => {
      const { record, store, searches, first, second } = await setup();
      searches[1].resolve(["3c3d"]);
      await second;
      searches[0].resolve(["2g2f"]);
      await first;
      expect(store.moves.map((move) => move.usi)).toEqual(["3c3d"]);
      expect(store.positionProperties.comment).toBe("3c3d");
      // コメントも表示中の局面に書き込む。
      mockAPI.updateBookPositionComment.mockResolvedValue();
      const saving = store.updatePositionComment("new");
      await vi.waitFor(() => expect(searches).toHaveLength(3));
      searches[2].resolve(["3c3d"]);
      await vi.waitFor(() => expect(searches).toHaveLength(4));
      searches[3].resolve(["3c3d"]);
      await saving;
      expect(mockAPI.updateBookPositionComment).lastCalledWith(
        defaultBookSession,
        record.position.sfen,
        "new",
      );
    });

    // 検索が終わる前は、表示が前の局面のものなので編集を始めない。
    it("isLoaded", async () => {
      const { record, store, searches, first, second } = await setup();
      expect(store.isLoaded).toBeFalsy();
      searches[0].resolve(["2g2f"]);
      await first;
      expect(store.isLoaded).toBeFalsy();
      searches[1].resolve(["3c3d"]);
      await second;
      expect(store.isLoaded).toBeTruthy();
      record.append(record.position.createMoveByUSI("3c3d")!);
      expect(store.isLoaded).toBeFalsy();
      const third = store.reloadBookMoves();
      // 検索中に保存しても、前の局面には書き込まない。
      mockAPI.updateBookPositionComment.mockResolvedValue();
      const saving = store.updatePositionComment("new");
      searches[2].reject(new Error("failed"));
      searches[3].resolve(["2g2f"]);
      await third;
      expect(store.isLoaded).toBeTruthy();
      await vi.waitFor(() => expect(searches).toHaveLength(5));
      searches[4].resolve(["2g2f"]);
      await saving;
      expect(mockAPI.updateBookPositionComment.mock.calls).toEqual([
        [defaultBookSession, record.position.sfen, "new"],
      ]);
      useErrorStore().clear();
    });

    it("outdatedSearchFailed", async () => {
      const { store, searches, first, second } = await setup();
      searches[1].resolve(["3c3d"]);
      await second;
      searches[0].reject(new Error("failed"));
      await first;
      expect(store.moves.map((move) => move.usi)).toEqual(["3c3d"]);
      expect(useErrorStore().hasError).toBeTruthy();
      useErrorStore().clear();
    });
  });
});
