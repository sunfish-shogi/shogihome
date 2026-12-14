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

function isApplicable(node: ImmutableNode, patch: RecordPatchNode): boolean {
  if (patch.elapsedMs === undefined) {
    return true;
  }
  // KIF には秒未満を切り捨てた値が入っているので、それと食い違う場合は別の棋譜のデータとみなす。
  return (
    Number.isFinite(patch.elapsedMs) && Math.floor(patch.elapsedMs / 1000) * 1000 === node.elapsedMs
  );
}

/**
 * KIF 形式から読み込んだ棋譜に補正データを適用します。
 * 棋譜と補正データが食い違う場合は何も変更せずに false を返します。
 */
export function applyRecordPatch(record: Record, patch: RecordPatch): boolean {
  const nodes = listNodes<Node>(record);
  if (nodes.length !== patch.nodeCount) {
    return false;
  }
  for (const patchNode of patch.nodes) {
    const node = nodes[patchNode.index];
    if (!node || !isApplicable(node, patchNode)) {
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
