import {
  exportKIF,
  importKIF,
  ImmutableRecord,
  Move,
  Record,
  specialMove,
  SpecialMoveType,
} from "tsshogi";
import { RecordPatch } from "@/common/file/history.js";
import { applyRecordPatch, createRecordPatch } from "@/renderer/record/patch.js";

function dump(record: ImmutableRecord) {
  const nodes: unknown[] = [];
  record.forEach((node) => {
    const move = node.move instanceof Move ? node.move.usi : node.move;
    nodes.push([
      node.ply,
      node.branchIndex,
      move,
      node.elapsedMs,
      node.totalElapsedMs,
      node.comment,
      node.bookmark,
    ]);
  });
  return nodes;
}

function roundTrip(record: Record): { patch?: RecordPatch; restored: Record } {
  const kif = exportKIF(record);
  const patch = createRecordPatch(record, kif);
  const restored = importKIF(kif) as Record;
  if (patch) {
    expect(applyRecordPatch(restored, patch)).toBeTruthy();
  }
  return { patch, restored };
}

const kifSpecialMoveCases = `手合割：平手
手数----指手---------消費時間--
   1 ７六歩(77)   ( 0:01/00:00:01)
   2 持将棋       ( 0:02/00:00:02)+
*comment
&bookmark

変化：2手
   2 ３四歩(33)   ( 0:03/00:00:03)
   3 トライ       ( 0:04/00:00:05)
`;

describe("record/patch", () => {
  it("specialMoveTypes", () => {
    for (const type of Object.values(SpecialMoveType)) {
      if (type === SpecialMoveType.START) {
        continue;
      }
      const record = new Record();
      record.append(record.position.createMoveByUSI("7g7f")!);
      record.append(specialMove(type));
      record.current.setElapsedMs(2000);
      record.current.comment = "comment\n";
      record.current.bookmark = "bookmark";
      const { patch, restored } = roundTrip(record);
      expect(dump(restored)).toEqual(dump(record));
      const lost = [SpecialMoveType.MAX_MOVES, SpecialMoveType.DRAW, SpecialMoveType.TRY].includes(
        type,
      );
      expect(patch).toEqual(
        lost ? { nodeCount: 3, nodes: [{ index: 2, specialMoveType: type }] } : undefined,
      );
    }
  });

  it("branches", () => {
    const record = new Record();
    record.append(record.position.createMoveByUSI("7g7f")!);
    record.append(record.position.createMoveByUSI("3c3d")!);
    record.current.setElapsedMs(1500);
    record.goto(1);
    record.append(specialMove(SpecialMoveType.DRAW));
    record.current.setElapsedMs(2500);
    record.goto(1);
    record.append(record.position.createMoveByUSI("8c8d")!);
    record.append(specialMove(SpecialMoveType.TRY));
    record.current.setElapsedMs(3500);
    record.goto(1);
    record.append(specialMove(SpecialMoveType.TIMEOUT));
    const { patch, restored } = roundTrip(record);
    expect(patch).toEqual({
      nodeCount: 7,
      nodes: [
        { index: 2, elapsedMs: 1500 },
        { index: 3, elapsedMs: 2500, specialMoveType: SpecialMoveType.DRAW },
        { index: 5, elapsedMs: 3500, specialMoveType: SpecialMoveType.TRY },
      ],
    });
    expect(dump(restored)).toEqual(dump(record));
    expect(restored.current.ply).toBe(0);
    expect(restored.moves.map((node) => node.branchIndex)).toEqual([0, 0, 0]);
  });

  it("mergedSiblings", () => {
    // KIF では同じ表記になる兄弟ノードが 1 つに統合されるので、補正データを作らない。
    const record = new Record();
    record.append(record.position.createMoveByUSI("7g7f")!);
    record.append(specialMove(SpecialMoveType.DRAW));
    record.current.setElapsedMs(1500);
    record.goto(1);
    record.append(specialMove(SpecialMoveType.IMPASS));
    expect(createRecordPatch(record, exportKIF(record))).toBeUndefined();
  });

  it("mismatch", () => {
    const patches: unknown[] = [
      // KIF 上の指し手と矛盾する
      { nodeCount: 5, nodes: [{ index: 2, specialMoveType: SpecialMoveType.RESIGN }] },
      { nodeCount: 5, nodes: [{ index: 4, specialMoveType: SpecialMoveType.DRAW }] },
      { nodeCount: 5, nodes: [{ index: 1, specialMoveType: SpecialMoveType.DRAW }] },
      // 不正な値
      { nodeCount: 5, nodes: [{ index: 2, specialMoveType: "unknown" }] },
      { nodeCount: 5, nodes: [{ index: 2, specialMoveType: SpecialMoveType.START }] },
      { nodeCount: 5, nodes: [{ index: 2, specialMoveType: null }] },
      // 同じノードへの補正が重複している
      {
        nodeCount: 5,
        nodes: [
          { index: 2, specialMoveType: SpecialMoveType.DRAW },
          { index: 2, specialMoveType: SpecialMoveType.MAX_MOVES },
        ],
      },
      // 後半だけが不正
      {
        nodeCount: 5,
        nodes: [
          { index: 2, specialMoveType: SpecialMoveType.DRAW },
          { index: 4, specialMoveType: SpecialMoveType.DRAW },
        ],
      },
    ];
    for (const patch of patches) {
      const record = importKIF(kifSpecialMoveCases) as Record;
      const before = dump(record);
      expect(applyRecordPatch(record, patch as RecordPatch)).toBeFalsy();
      expect(dump(record)).toEqual(before);
    }
  });

  it("apply", () => {
    const record = importKIF(kifSpecialMoveCases) as Record;
    expect(
      applyRecordPatch(record, {
        nodeCount: 5,
        nodes: [
          { index: 2, specialMoveType: SpecialMoveType.DRAW },
          { index: 4, elapsedMs: 4200, specialMoveType: SpecialMoveType.TRY },
        ],
      }),
    ).toBeTruthy();
    expect(dump(record)).toEqual([
      [0, 0, { type: SpecialMoveType.START }, 0, 0, "", ""],
      [1, 0, "7g7f", 1000, 1000, "", ""],
      [2, 0, { type: SpecialMoveType.DRAW }, 2000, 2000, "comment\n", "bookmark"],
      [2, 1, "3c3d", 3000, 3000, "", ""],
      [3, 0, { type: SpecialMoveType.TRY }, 4200, 5200, "", ""],
    ]);
  });
});
