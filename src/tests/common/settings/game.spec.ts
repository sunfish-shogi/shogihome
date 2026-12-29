import {
  GameSettings,
  JishogiRule,
  TimeLimitSettings,
  normalizeGameSettings,
  defaultGameSettings,
  validateGameSettings,
  validateGameSettingsForWeb,
} from "@/common/settings/game.js";
import { InitialPositionType } from "tsshogi";
import * as uri from "@/common/uri.js";
import { SearchCommentFormat } from "@/common/settings/comment.js";

function baseGameSettings(): GameSettings {
  return {
    ...defaultGameSettings(),
    black: {
      name: "先手番",
      uri: uri.ES_HUMAN,
    },
    white: {
      name: "後手番",
      uri: uri.ES_HUMAN,
    },
    timeLimit: {
      timeSeconds: 0,
      byoyomi: 10,
      increment: 0,
    },
    repeat: 1,
    parallelism: 1,
    sprtEnabled: false,
  };
}

describe("settings/game", () => {
  it("defaultGameSettings/withAutoSaveDirectory", () => {
    const result = defaultGameSettings({ autoSaveDirectory: "/path/to/autosave" });
    expect(result.enableAutoSave).toBe(true);
    expect(result.autoSaveDirectory).toBe("/path/to/autosave");
    expect(result.startPositionSFEN).toBe("");
  });

  it("defaultGameSettings/withoutAutoSaveDirectory", () => {
    const result = defaultGameSettings();
    expect(result.enableAutoSave).toBe(false);
    expect(result.autoSaveDirectory).toBe("");
    expect(result.startPositionSFEN).toBe("");
  });

  it("defaultGameSettings/withEmptyAutoSaveDirectory", () => {
    const result = defaultGameSettings({ autoSaveDirectory: "" });
    expect(result.enableAutoSave).toBe(false);
    expect(result.autoSaveDirectory).toBe("");
    expect(result.startPositionSFEN).toBe("");
  });

  it("normalize", () => {
    const settings: GameSettings = {
      black: {
        name: "先手番",
        uri: uri.ES_HUMAN,
      },
      white: {
        name: "後手番",
        uri: uri.ES_USI_ENGINE_PREFIX + "test-engine",
        usi: {
          uri: uri.ES_USI_ENGINE_PREFIX + "test-engine",
          name: "Test Engine",
          defaultName: "test engine",
          author: "test author",
          path: "/path/to/test-engine",
          options: {
            USI_Hash: { name: "USI_Hash", type: "spin", order: 1 },
          },
          labels: {},
          enableEarlyPonder: false,
        },
      },
      timeLimit: {
        timeSeconds: 1234,
        byoyomi: 10,
        increment: 0,
      },
      startPosition: InitialPositionType.HANDICAP_2PIECES,
      startPositionSFEN: "",
      startPositionListFile: "",
      startPositionListOrder: "sequential",
      enableEngineTimeout: true,
      restartEngineOnCrash: false,
      humanIsFront: false,
      enableComment: false,
      enableAutoSave: false,
      autoSaveDirectory: "/path/to/autosave",
      repeat: 3,
      swapPlayers: false,
      parallelism: 1,
      maxMoves: 80,
      jishogiRule: JishogiRule.NONE,
      searchCommentFormat: SearchCommentFormat.SHOGIHOME,
      sprtEnabled: false,
      sprt: { elo0: 0, elo1: 3, alpha: 0.05, beta: 0.05, maxGames: 10000 },
    };
    const result = normalizeGameSettings(settings, { autoSaveDirectory: "/path/to/autosave/old" });
    expect(result).toStrictEqual(settings);

    const result2 = normalizeGameSettings(
      {
        ...settings,
        startPosition: "current",
        autoSaveDirectory: "",
      },
      { autoSaveDirectory: "/path/to/autosave/old" },
    );
    expect(result2).toStrictEqual({
      ...settings,
      startPosition: "current",
      autoSaveDirectory: "/path/to/autosave/old",
    });
  });

  it("validateGameSettings/increment", () => {
    const fischer = (timeSeconds: number, increment: number) => ({
      timeSeconds,
      byoyomi: 0,
      increment,
    });
    const validate = (timeLimit: TimeLimitSettings, whiteTimeLimit?: TimeLimitSettings) =>
      validateGameSettings({ ...baseGameSettings(), timeLimit, whiteTimeLimit })?.message;
    const message = "持ち時間は1手ごとの増加時間以上にしてください。";
    expect(validate(fischer(60, 59))).toBeUndefined();
    expect(validate(fischer(60, 60))).toBeUndefined();
    expect(validate(fischer(60, 61))).toBe(message);
    // 後手だけ異なる設定
    expect(validate(fischer(60, 10), fischer(60, 60))).toBeUndefined();
    expect(validate(fischer(60, 10), fischer(60, 61))).toBe(message);
    expect(validate(fischer(60, 61), fischer(60, 10))).toBe(message);
  });

  it("validateGameSettings/sfen-empty", () => {
    const settings: GameSettings = {
      ...baseGameSettings(),
      startPosition: "sfen",
      startPositionSFEN: "",
    };
    const result = validateGameSettings(settings);
    expect(result?.message).toBe("SFEN is empty.");
  });

  it("validateGameSettings/sfen-valid-simple", () => {
    const settings: GameSettings = {
      ...baseGameSettings(),
      startPosition: "sfen",
      startPositionSFEN: "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
    };
    expect(validateGameSettings(settings)).toBeUndefined();
  });

  it("validateGameSettings/sfen-valid-usi-position", () => {
    const settings: GameSettings = {
      ...baseGameSettings(),
      startPosition: "sfen",
      startPositionSFEN:
        "position sfen lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
    };
    expect(validateGameSettings(settings)).toBeUndefined();
  });

  it("validateGameSettings/startPositionListPly-valid", () => {
    expect(
      validateGameSettings({ ...baseGameSettings(), startPositionListPly: undefined }),
    ).toBeUndefined();
    expect(
      validateGameSettings({ ...baseGameSettings(), startPositionListPly: 1 }),
    ).toBeUndefined();
    expect(
      validateGameSettings({ ...baseGameSettings(), startPositionListPly: 100 }),
    ).toBeUndefined();
  });

  it("validateGameSettings/startPositionListPly-invalid", () => {
    const check = (ply: unknown) =>
      validateGameSettings({
        ...baseGameSettings(),
        startPositionListPly: ply as number,
      });
    expect(check(0)?.message).toBe("Start position list ply must be a positive integer.");
    expect(check(-1)?.message).toBe("Start position list ply must be a positive integer.");
    expect(check(0.5)?.message).toBe("Start position list ply must be a positive integer.");
    expect(check("")?.message).toBe("Start position list ply must be a positive integer.");
  });

  it("validateGameSettings/sfen-invalid", () => {
    const settings: GameSettings = {
      ...baseGameSettings(),
      startPosition: "sfen",
      startPositionSFEN: "invalid sfen",
    };
    const result = validateGameSettings(settings);
    expect(result).toBeInstanceOf(Error);
    expect(result?.message).toContain("Invalid USI");
  });

  it("validateGameSettingsForWeb", () => {
    const settings: GameSettings = {
      ...baseGameSettings(),
      enableAutoSave: false,
      restartEngineOnCrash: false,
    };
    expect(validateGameSettingsForWeb(settings)).toBeUndefined();
    expect(validateGameSettingsForWeb({ ...settings, enableAutoSave: true })?.message).toBe(
      "自動保存はWeb版で利用できません。",
    );
    expect(validateGameSettingsForWeb({ ...settings, restartEngineOnCrash: true })?.message).toBe(
      "エンジン異常終了時の復旧はWeb版で利用できません。",
    );
    expect(validateGameSettings({ ...settings, restartEngineOnCrash: true })).toBeUndefined();
  });
});
