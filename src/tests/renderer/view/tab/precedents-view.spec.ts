import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { Mocked } from "vitest";
import api, { API } from "@/renderer/ipc/api.js";
import PrecedentsView from "@/renderer/view/tab/PrecedentsView.vue";
import { RectSize } from "@/common/assets/geometry.js";
import {
  PrecedentGameResult,
  PrecedentItem,
  PrecedentSearchSummary,
  RecordIndexRootState,
  RecordIndexStatus,
} from "@/common/record-index.js";
import { useRecordIndexStore } from "@/renderer/store/record_index.js";
import { useStore } from "@/renderer/store/index.js";
import { t } from "@/common/i18n/index.js";

vi.mock("@/renderer/ipc/api.js");

const mockAPI = api as Mocked<API>;

function status(gameCount: number): RecordIndexStatus {
  return {
    writable: true,
    roots: [
      {
        id: "0",
        path: "/records",
        options: { autoUpdate: true },
        state: RecordIndexRootState.UPDATING,
        gameCount,
        errorCount: 0,
        diskUsage: 0,
        rebuilding: false,
        paused: false,
      },
    ],
  };
}

function summary(searchId: number): PrecedentSearchSummary {
  return {
    searchId,
    total: 2,
    blackWin: 1,
    whiteWin: 1,
    draw: 0,
    unknown: 0,
    nextMoves: [],
  };
}

function item(index: number, black: string): PrecedentItem {
  return {
    index,
    ply: 0,
    result: PrecedentGameResult.BLACK_WIN,
    date: 19844,
    rootPath: "/records",
    relPath: `${black}.kif`,
    black,
    white: "W",
    tournament: "",
    startDatetime: "",
  };
}

describe("PrecedentsView", () => {
  // 前のテストの部品が検索のモックを消費しないように、テストごとに外す
  enableAutoUnmount(afterEach);

  beforeEach(() => {
    vi.useFakeTimers();
    // 部品を外すときに呼ばれるので、どのテストでも用意しておく
    mockAPI.cancelPrecedentSearch.mockResolvedValue();
    mockAPI.requestRecordIndexAutoUpdate.mockResolvedValue();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("does not keep pages of a previous search", async () => {
    mockAPI.getRecordIndexStatus.mockResolvedValue(status(1));
    let resolveSecond: (s: PrecedentSearchSummary) => void = () => {};
    mockAPI.searchPrecedents
      .mockResolvedValueOnce(summary(1))
      .mockReturnValueOnce(new Promise((resolve) => (resolveSecond = resolve)));
    let firstSearchCanceled = false;
    mockAPI.getPrecedentPage.mockImplementation(async (searchId: number) => {
      if (searchId === 1) {
        // 新しい検索が始まると、前の検索セッションは破棄されて空の結果が返る
        return firstSearchCanceled ? [] : [item(0, "A1"), item(1, "A2")];
      }
      return [item(0, "B1"), item(1, "B2")];
    });
    const recordIndexStore = useRecordIndexStore();
    recordIndexStore.updateStatus(status(1));

    const wrapper = mount(PrecedentsView, { props: { size: new RectSize(600, 300) } });
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();
    expect(wrapper.findAll(".list-item .black").map((e) => e.text())).toEqual(["A1", "A2"]);

    // インデクスの更新中に状態が変わると検索し直す (2 回目の検索は応答待ち)
    recordIndexStore.updateStatus(status(2));
    await vi.advanceTimersByTimeAsync(500);
    firstSearchCanceled = true;
    // 応答待ちの間に表示範囲が変わり、前の検索のページを読みにいく
    await wrapper.setProps({ size: new RectSize(600, 1000) });
    await flushPromises();

    resolveSecond(summary(2));
    await flushPromises();
    expect(wrapper.findAll(".list-item .black").map((e) => e.text())).toEqual(["B1", "B2"]);
  });

  it("searches again when the index host is restarted", async () => {
    mockAPI.getRecordIndexStatus.mockResolvedValue({ ...status(1), instanceId: 1 });
    mockAPI.searchPrecedents.mockResolvedValueOnce(summary(1)).mockResolvedValueOnce(summary(2));
    mockAPI.getPrecedentPage.mockImplementation(async (searchId: number) =>
      searchId === 1 ? [item(0, "A1"), item(1, "A2")] : [item(0, "B1"), item(1, "B2")],
    );
    const recordIndexStore = useRecordIndexStore();
    recordIndexStore.updateStatus({ ...status(1), instanceId: 1 });
    const wrapper = mount(PrecedentsView, { props: { size: new RectSize(600, 300) } });
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();
    expect(mockAPI.searchPrecedents).toBeCalledTimes(1);
    expect(wrapper.findAll(".list-item .black").map((e) => e.text())).toEqual(["A1", "A2"]);
    // 検索結果はインデクスホストが保持しているため、棋譜の数などが同じでも検索し直す
    recordIndexStore.updateStatus({ ...status(1), instanceId: 2 });
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();
    expect(mockAPI.searchPrecedents).toBeCalledTimes(2);
    expect(wrapper.findAll(".list-item .black").map((e) => e.text())).toEqual(["B1", "B2"]);
  });

  it("does not show results of the previous position while waiting", async () => {
    mockAPI.getRecordIndexStatus.mockResolvedValue(status(1));
    const nextMove = (usi: string) => ({
      usi,
      end: false,
      count: 2,
      blackWin: 1,
      whiteWin: 1,
      draw: 0,
      unknown: 0,
    });
    let resolveSecond: (s: PrecedentSearchSummary) => void = () => {};
    mockAPI.searchPrecedents
      .mockResolvedValueOnce({ ...summary(1), nextMoves: [nextMove("7g7f")] })
      .mockReturnValueOnce(new Promise((resolve) => (resolveSecond = resolve)));
    mockAPI.getPrecedentPage.mockImplementation(async (searchId: number) =>
      searchId === 1 ? [item(0, "A1"), item(1, "A2")] : [item(0, "B1"), item(1, "B2")],
    );
    useRecordIndexStore().updateStatus(status(1));
    const store = useStore();
    store.resetRecord();

    const wrapper = mount(PrecedentsView, { props: { size: new RectSize(600, 300) } });
    // 最初の検索結果を待っている間
    expect(wrapper.find(".waiting").text()).toBe(t.processingPleaseWait);
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();
    expect(wrapper.find(".waiting").exists()).toBe(false);
    expect(wrapper.find(".next-move").text()).toContain("７六歩");
    // 次の手ごとには局数だけを表示し、勝率 (パーセンテージ) は表示しない
    expect(wrapper.find(".next-move-stats").text()).toBe(t.nGames(2));
    expect(wrapper.findAll(".list-item .black").map((e) => e.text())).toEqual(["A1", "A2"]);

    // 局面を進めると、結果が届くまで前の局面の結果 (USI に変換できない次の手を含む) を表示しない
    store.doMove(store.record.position.createMoveByUSI("7g7f")!);
    await flushPromises();
    expect(wrapper.find(".waiting").text()).toBe(t.processingPleaseWait);
    expect(wrapper.find(".next-moves").exists()).toBe(false);
    expect(wrapper.find(".list-item").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("7g7f");
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();
    expect(wrapper.find(".waiting").exists()).toBe(true);

    resolveSecond({ ...summary(2), nextMoves: [nextMove("3c3d")] });
    await flushPromises();
    expect(wrapper.find(".waiting").exists()).toBe(false);
    expect(wrapper.find(".next-move").text()).toContain("３四歩");
    expect(wrapper.findAll(".list-item .black").map((e) => e.text())).toEqual(["B1", "B2"]);
  });

  it("disables the add folder button when not available", async () => {
    mockAPI.getRecordIndexStatus.mockResolvedValue({ writable: true, roots: [] });
    useRecordIndexStore().updateStatus({ writable: true, roots: [] });
    const store = useStore();

    const wrapper = mount(PrecedentsView, { props: { size: new RectSize(600, 300) } });
    await flushPromises();
    const button = wrapper.find("button");
    expect(button.text()).toBe(t.addFolder);
    expect(button.attributes("disabled")).toBeUndefined();

    // ダイアログを開いている間は押せない
    store.showRecordIndexDialog();
    await flushPromises();
    expect(button.attributes("disabled")).toBeDefined();

    store.closeModalDialog();
    await flushPromises();
    expect(button.attributes("disabled")).toBeUndefined();
  });

  it("disables the settings button when not available", async () => {
    mockAPI.getRecordIndexStatus.mockResolvedValue(status(1));
    mockAPI.searchPrecedents.mockResolvedValue(summary(1));
    mockAPI.getPrecedentPage.mockResolvedValue([item(0, "A1"), item(1, "A2")]);
    useRecordIndexStore().updateStatus(status(1));
    const store = useStore();

    const wrapper = mount(PrecedentsView, { props: { size: new RectSize(600, 300) } });
    await flushPromises();
    const button = wrapper.find(".headers button");
    expect(button.text()).toBe(t.settings);
    expect(button.attributes("disabled")).toBeUndefined();

    // ダイアログを開いている間は押せない
    store.showRecordIndexDialog();
    await flushPromises();
    expect(button.attributes("disabled")).toBeDefined();

    store.closeModalDialog();
    await flushPromises();
    expect(button.attributes("disabled")).toBeUndefined();
  });
});
