import { ImmutableNode, importKIF, ImmutableRecord, Node, Record } from "tsshogi";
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
    if (node.elapsedMs !== restoredNodes[index].elapsedMs) {
      patchNodes.push({ index, elapsedMs: node.elapsedMs });
    }
  });
  if (patchNodes.length === 0) {
    return;
  }
  return { nodeCount: nodes.length, nodes: patchNodes };
}

function isApplicable(node: ImmutableNode | undefined, patch: RecordPatchNode): boolean {
  if (!node) {
    return false;
  }
  if (patch.elapsedMs === undefined) {
    return true;
  }
  // KIF には秒未満を切り捨てた値が入っているので、それと食い違う場合は別の棋譜のデータとみなす。
  return (
    Number.isFinite(patch.elapsedMs) && Math.floor(patch.elapsedMs / 1000) * 1000 === node.elapsedMs
  );
}

// 補正データはファイルから読み込んだものなので、型どおりの形をしているとは限らない。
function isValidPatchNode(patchNode: unknown, nodeCount: number): patchNode is RecordPatchNode {
  if (typeof patchNode !== "object" || patchNode === null) {
    return false;
  }
  const index = (patchNode as RecordPatchNode).index;
  return Number.isInteger(index) && index >= 0 && index < nodeCount;
}

/**
 * KIF 形式から読み込んだ棋譜に補正データを適用します。
 * 補正データが壊れている場合や棋譜と食い違う場合は、何も変更せずに false を返します。
 */
export function applyRecordPatch(record: Record, patch: RecordPatch): boolean {
  const nodes = listNodes<Node>(record);
  if (
    typeof patch !== "object" ||
    patch === null ||
    patch.nodeCount !== nodes.length ||
    !Array.isArray(patch.nodes)
  ) {
    return false;
  }
  for (const patchNode of patch.nodes) {
    if (
      !isValidPatchNode(patchNode, nodes.length) ||
      !isApplicable(nodes[patchNode.index], patchNode)
    ) {
      return false;
    }
  }
  for (const patchNode of patch.nodes) {
    if (patchNode.elapsedMs !== undefined) {
      nodes[patchNode.index].setElapsedMs(patchNode.elapsedMs);
    }
  }
  return true;
}
