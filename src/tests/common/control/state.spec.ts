import { AppState, isEngineBusy, ResearchState } from "@/common/control/state.js";

describe("control/state", () => {
  it("isEngineBusy", () => {
    expect(isEngineBusy(AppState.NORMAL, ResearchState.IDLE)).toBe(false);
    expect(isEngineBusy(AppState.GAME_DIALOG, ResearchState.IDLE)).toBe(false);
    expect(isEngineBusy(AppState.GAME, ResearchState.IDLE)).toBe(true);
    expect(isEngineBusy(AppState.CSA_GAME, ResearchState.IDLE)).toBe(true);
    expect(isEngineBusy(AppState.MATE_SEARCH, ResearchState.IDLE)).toBe(true);
    // 検討は ResearchState で判断する
    expect(isEngineBusy(AppState.NORMAL, ResearchState.STARTUP_DIALOG)).toBe(false);
    expect(isEngineBusy(AppState.NORMAL, ResearchState.RUNNING)).toBe(true);
    expect(isEngineBusy(AppState.RECORD_INDEX_DIALOG, ResearchState.RUNNING)).toBe(true);
  });
});
