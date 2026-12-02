import { flushPromises, mount } from "@vue/test-utils";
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
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("does not keep pages of a previous search", async () => {
    mockAPI.cancelPrecedentSearch.mockResolvedValue();
    mockAPI.requestRecordIndexAutoUpdate.mockResolvedValue();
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
});
