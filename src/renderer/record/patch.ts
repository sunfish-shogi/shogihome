import {
  areSameMoves,
  exportKIF,
  ImmutableNode,
  importKIF,
  ImmutableRecord,
  isKnownSpecialMove,
  Move,
  Node,
  Record,
  SpecialMove,
  specialMove,
  SpecialMoveType,
} from "tsshogi";
import { RecordPatch, RecordPatchNode } from "@/common/file/history.js";

function listNodes<T extends ImmutableNode>(record: { forEach(h: (node: T) => void): void }): T[] {
  const nodes: T[] = [];
  record.forEach((node) => nodes.push(node));
  return nodes;
}

/**
 * KIF 形式で書き出したときに失われる情報を補正するためのデータを作成します。
 * 補正が不要な場合や作成できない場合は undefined を返します。
 */
export function createRecordPatch(record: ImmutableRecord, kif: string): RecordPatch | undefined {
  const restored = importKIF(kif);
  if (restored instanceof Error) {
    return;
  }
  const nodes = listNodes(record);
  const restoredNodes = listNodes(restored);
  if (nodes.length !== restoredNodes.length) {
    return;
  }
  const patchNodes: RecordPatchNode[] = [];
  nodes.forEach((node, index) => {
    const restoredNode = restoredNodes[index];
    const patchNode: RecordPatchNode = { index };
    if (node.elapsedMs !== restoredNode.elapsedMs) {
      patchNode.elapsedMs = node.elapsedMs;
    }
    if (isKnownSpecialMove(node.move) && !areSameMoves(node.move, restoredNode.move)) {
      patchNode.specialMoveType = node.move.type;
    }
    if (patchNode.elapsedMs !== undefined || patchNode.specialMoveType !== undefined) {
      patchNodes.push(patchNode);
    }
  });
  if (patchNodes.length === 0) {
    return;
  }
  return { nodeCount: nodes.length, nodes: patchNodes };
}

const specialMoveTypes = new Set<string>(Object.values(SpecialMoveType));
specialMoveTypes.delete(SpecialMoveType.START);

let kifSpecialMoves: Map<string, SpecialMove> | undefined;

/** 特殊な指し手を KIF 形式で書き出して読み込み直したときにどうなるかを返します。 */
function getKIFSpecialMove(type: SpecialMoveType): SpecialMove | undefined {
  if (!kifSpecialMoves) {
    kifSpecialMoves = new Map();
    for (const t of specialMoveTypes) {
      const record = new Record();
      record.append(specialMove(t as SpecialMoveType));
      const restored = importKIF(exportKIF(record));
      if (restored instanceof Record && !(restored.moves[1]?.move instanceof Move)) {
        kifSpecialMoves.set(t, restored.moves[1].move);
      }
    }
  }
  return kifSpecialMoves.get(type);
}

function isApplicable(node: ImmutableNode | undefined, patch: RecordPatchNode): boolean {
  if (!node) {
    return false;
  }
  // KIF には秒未満を切り捨てた値が入っているので、それと食い違う場合は別の棋譜のデータとみなす。
  if (
    patch.elapsedMs !== undefined &&
    !(
      Number.isFinite(patch.elapsedMs) &&
      Math.floor(patch.elapsedMs / 1000) * 1000 === node.elapsedMs
    )
  ) {
    return false;
  }
  if (patch.specialMoveType !== undefined) {
    if (!specialMoveTypes.has(patch.specialMoveType)) {
      return false;
    }
    const kifMove = getKIFSpecialMove(patch.specialMoveType);
    if (!kifMove || !areSameMoves(kifMove, node.move)) {
      return false;
    }
  }
  return true;
}

// 補正データはファイルから読み込んだものなので、型どおりの形をしているとは限らない。
function isValidPatchNode(patchNode: unknown, nodeCount: number): patchNode is RecordPatchNode {
  if (typeof patchNode !== "object" || patchNode === null) {
    return false;
  }
  const index = (patchNode as RecordPatchNode).index;
  return Number.isInteger(index) && index >= 0 && index < nodeCount;
}

// tsshogi にはノードの指し手を差し替える API がないので、削除して追加し直してから元の分岐の位置へ戻す。
// 特殊な指し手のノードは後続を持たず、KIF から読み込んだ兄弟ノードは互いに異なる指し手なので、
// 検証済みの補正データであれば他のノードに影響を与えずに差し替えられる。
function replaceSpecialMove(record: Record, node: Node, type: SpecialMoveType): void {
  const { branchIndex, comment, bookmark, customData, elapsedMs } = node;
  record.gotoNode(node);
  record.removeCurrentMove();
  record.append(specialMove(type));
  while (record.current.branchIndex > branchIndex && record.swapWithPreviousBranch()) {
    // 元の位置まで前の兄弟ノードと入れ替える。
  }
  const newNode = record.current as Node;
  newNode.comment = comment;
  newNode.bookmark = bookmark;
  newNode.customData = customData;
  newNode.setElapsedMs(elapsedMs);
}

/**
 * KIF 形式から読み込んだ棋譜に補正データを適用します。
 * 補正データが壊れている場合や棋譜と食い違う場合は、何も変更せずに false を返します。
 */
export function applyRecordPatch(record: Record, patch: RecordPatch): boolean {
  let nodes = listNodes<Node>(record);
  if (
    typeof patch !== "object" ||
    patch === null ||
    patch.nodeCount !== nodes.length ||
    !Array.isArray(patch.nodes)
  ) {
    return false;
  }
  const indices = new Set<number>();
  for (const patchNode of patch.nodes) {
    if (
      !isValidPatchNode(patchNode, nodes.length) ||
      indices.has(patchNode.index) ||
      !isApplicable(nodes[patchNode.index], patchNode)
    ) {
      return false;
    }
    indices.add(patchNode.index);
  }
  for (const patchNode of patch.nodes) {
    if (patchNode.specialMoveType !== undefined) {
      replaceSpecialMove(record, nodes[patchNode.index], patchNode.specialMoveType);
    }
  }
  record.goto(0);
  record.resetAllBranchSelection();
  nodes = listNodes<Node>(record);
  for (const patchNode of patch.nodes) {
    if (patchNode.elapsedMs !== undefined) {
      nodes[patchNode.index].setElapsedMs(patchNode.elapsedMs);
    }
  }
  return true;
}
