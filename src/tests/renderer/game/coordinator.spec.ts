import { buildGameCoordinator } from "@/renderer/game/coordinator.js";
import { RecordManager } from "@/renderer/record/manager.js";
import { gameSettings10m30s } from "@/tests/mock/game.js";
import api from "@/renderer/ipc/api.js";
import { RecordFormatType, SpecialMoveType } from "tsshogi";

describe("game/coordinator", () => {
  it("buildGameCoordinator/startPositionSFEN", async () => {
    const sfen = "ln2kgsnl/1r1sg2b1/p1pppp1pp/6p2/1p7/2PP5/PPBSPPPPP/7R1/LN1GKGSNL b - 1";
    const coordinator = await buildGameCoordinator({
      settings: {
        ...gameSettings10m30s,
        startPosition: "sfen",
        startPositionSFEN: sfen,
      },
      currentPly: 1,
    });
    const recordManager = new RecordManager();

    const result = coordinator.next(recordManager);
    expect(result).not.toBeNull();
    expect(result).not.toBeInstanceOf(Error);
    expect(recordManager.record.usi).toBe(`position sfen ${sfen}`);
  });

  // 現在の局面から連続対局をする場合も、1局ごとに別の棋譜として扱う。
  describe("buildGameCoordinator/current/nextGame", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function setup() {
      vi.spyOn(api, "addRecordFileHistory").mockReturnValue();
      const saveBackup = vi.spyOn(api, "saveRecordFileBackup").mockResolvedValue();
      const recordManager = new RecordManager();
      recordManager.importRecord("position startpos moves 7g7f 3c3d", {
        type: RecordFormatType.USI,
        markAsSaved: true,
      });
      recordManager.changePly(2);
      const coordinator = await buildGameCoordinator({
        settings: { ...gameSettings10m30s, startPosition: "current", repeat: 2 },
        currentPly: 2,
      });
      const play = (usi: string) => {
        const move = recordManager.record.position.createMoveByUSI(usi)!;
        expect(recordManager.appendMove({ move })).toBeTruthy();
        recordManager.appendMove({ move: SpecialMoveType.RESIGN });
      };
      expect(coordinator.next(recordManager)).not.toBeNull();
      play("2g2f");
      return { recordManager, coordinator, saveBackup, play };
    }

    it("saved", async () => {
      const { recordManager, coordinator, saveBackup, play } = await setup();
      const saving = recordManager.saveRecordFile("/game1.kif", {}, async () => {});
      expect(coordinator.next(recordManager)).not.toBeNull();
      expect(recordManager.record.usi).toBe("position startpos moves 7g7f 3c3d");
      await saving;
      play("6g6f");
      // 2局目の保存に失敗しても、1局目のファイルを保存先にしない。
      await expect(
        recordManager.saveRecordFile("/game2.kif", {}, () => Promise.reject(new Error("EACCES"))),
      ).rejects.toThrow();
      expect(recordManager.recordFilePath).toBeUndefined();
      expect(recordManager.unsaved).toBeTruthy();
      expect(saveBackup).not.toBeCalled();
    });

    it("savedBeforeNextGame", async () => {
      const { recordManager, coordinator, saveBackup } = await setup();
      await recordManager.saveRecordFile("/game1.kif", {}, async () => {});
      expect(recordManager.recordFilePath).toBe("/game1.kif");
      expect(coordinator.next(recordManager)).not.toBeNull();
      expect(recordManager.recordFilePath).toBeUndefined();
      await recordManager.saveBackup();
      expect(saveBackup.mock.calls.every(([kif]) => !kif.includes("２六歩"))).toBeTruthy();
    });

    it("failedToSave", async () => {
      const { recordManager, coordinator, saveBackup } = await setup();
      const saving = recordManager.saveRecordFile("/game1.kif", {}, () =>
        Promise.reject(new Error("EACCES")),
      );
      expect(coordinator.next(recordManager)).not.toBeNull();
      await expect(saving).rejects.toThrow();
      await vi.waitFor(() => expect(saveBackup).toBeCalledTimes(1));
      expect(saveBackup.mock.calls[0][0]).toContain("２六歩");
    });
  });

  it("buildGameCoordinator/startPositionSFEN-invalid", async () => {
    await expect(
      buildGameCoordinator({
        settings: {
          ...gameSettings10m30s,
          startPosition: "sfen",
          startPositionSFEN: "invalid sfen",
        },
        currentPly: 1,
      }),
    ).rejects.toThrow("Invalid USI");
  });
});
