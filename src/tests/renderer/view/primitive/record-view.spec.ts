import { mount } from "@vue/test-utils";
import { Record } from "tsshogi";
import RecordView from "@/renderer/view/primitive/RecordView.vue";
import { getRecordShortcutKeys } from "@/renderer/view/primitive/board/shortcut";

function append(record: Record, usi: string, elapsedMs: number): void {
  const move = record.position.createMoveByUSI(usi);
  if (!move || !record.append(move)) {
    throw new Error(`failed to append move: ${usi}`);
  }
  record.current.setElapsedMs(elapsedMs);
}

function buildRecord(): Record {
  const record = new Record();
  append(record, "7g7f", 12000);
  append(record, "3c3d", 5000);
  return record;
}

function mountRecordView(omitTotalElapsedTime: boolean, showMilliseconds = false) {
  const record = buildRecord();
  if (showMilliseconds) {
    // CSA V3 の小数秒から変換した値は誤差を含むことがある。
    append(record, "2g2f", 1.005 * 1000);
    append(record, "8c8d", 61070);
  }
  return mount(RecordView, {
    props: {
      record,
      showElapsedTime: true,
      shortcutKeys: getRecordShortcutKeys("vertical"),
      omitTotalElapsedTime,
      showMilliseconds,
    },
  });
}

describe("RecordView", () => {
  beforeAll(() => {
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  it("shows elapsed time with total elapsed time", () => {
    const wrapper = mountRecordView(false);
    const times = wrapper.findAll(".move-list .move-time");
    expect(times).toHaveLength(3);
    expect(times[0].text()).toBe("");
    expect(times[1].text()).toBe("0:12/00:00:12");
    expect(times[2].text()).toBe("0:05/00:00:05");
  });

  it("omits total elapsed time when omitTotalElapsedTime is set", () => {
    const wrapper = mountRecordView(true);
    const times = wrapper.findAll(".move-list .move-time");
    expect(times).toHaveLength(3);
    expect(times[0].text()).toBe("");
    expect(times[1].text()).toBe("0:12");
    expect(times[2].text()).toBe("0:05");
  });

  it("shows milliseconds when showMilliseconds is set", () => {
    const wrapper = mountRecordView(false, true);
    const times = wrapper.findAll(".move-list .move-time");
    expect(times).toHaveLength(5);
    expect(times[0].text()).toBe("");
    expect(times[1].text()).toBe("0:12.000/00:00:12.000");
    expect(times[2].text()).toBe("0:05.000/00:00:05.000");
    expect(times[3].text()).toBe("0:01.005/00:00:13.005");
    expect(times[4].text()).toBe("1:01.070/00:01:06.070");
    const ms = times[3].findAll(".milliseconds");
    expect(ms.map((e) => e.text())).toStrictEqual([".005", ".005"]);
  });

  it("shows milliseconds without total elapsed time", () => {
    const wrapper = mountRecordView(true, true);
    const times = wrapper.findAll(".move-list .move-time");
    expect(times[3].text()).toBe("0:01.005");
    expect(times[4].text()).toBe("1:01.070");
  });
});
