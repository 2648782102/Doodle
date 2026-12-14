import type { BoardItem, BoardState, BoardWarning, Point } from "./types.js";

function boxOf(item: BoardItem) {
  if (item.type === "line") {
    return {
      x: Math.min(item.x, item.x + item.w),
      y: Math.min(item.y, item.y + item.h),
      w: Math.abs(item.w),
      h: Math.abs(item.h),
    };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

function overlaps(a: BoardItem, b: BoardItem): boolean {
  const boxA = boxOf(a);
  const boxB = boxOf(b);
  const width = Math.min(boxA.x + boxA.w, boxB.x + boxB.w) - Math.max(boxA.x, boxB.x);
  const height = Math.min(boxA.y + boxA.h, boxB.y + boxB.h) - Math.max(boxA.y, boxB.y);
  if (width <= 0 || height <= 0) return false;
  const area = width * height;
  const minArea = Math.min(boxA.w * boxA.h, boxB.w * boxB.h);
  return minArea > 0 && area / minArea > 0.15;
}

function ccw(a: Point, b: Point, c: Point): number {
  return (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
}

function segmentsCross(a: BoardItem, b: BoardItem): boolean {
  if (a.id === b.id) return false;
  const a1 = { x: a.x, y: a.y };
  const a2 = { x: a.x + a.w, y: a.y + a.h };
  const b1 = { x: b.x, y: b.y };
  const b2 = { x: b.x + b.w, y: b.y + b.h };
  if (a.startItemId && a.startItemId === b.endItemId) return false;
  if (a.endItemId && a.endItemId === b.startItemId) return false;
  const d1 = ccw(a1, a2, b1);
  const d2 = ccw(a1, a2, b2);
  const d3 = ccw(b1, b2, a1);
  const d4 = ccw(b1, b2, a2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Soft diagnosis for AI. It reports quality issues without rejecting the write. */
export function diagnoseBoard(state: BoardState): BoardWarning[] {
  const warnings: BoardWarning[] = [];
  const items = Object.values(state.items);
  const ids = new Set(items.map((item) => item.id));

  const dangling = items.filter(
    (item) =>
      item.type === "line" &&
      ((item.startItemId && !ids.has(item.startItemId)) || (item.endItemId && !ids.has(item.endItemId))),
  );
  if (dangling.length) {
    warnings.push({
      code: "DANGLING_CONNECTOR",
      message: `${dangling.length} 条连线引用了不存在的对象`,
      fix: "用 board_get(view=structure) 获取存在的 id，再用 item.update 修正连线端点",
      itemIds: dangling.map((item) => item.id),
    });
  }

  const rawRects = items.filter((item) => item.type === "rect" && !item.kind && item.text);
  if (rawRects.length >= 3) {
    warnings.push({
      code: "NO_SEMANTIC_NODES",
      message: `${rawRects.length} 个矩形没有语义类型`,
      fix: "优先使用 kind: idea / decision / task / risk / question，让 AI 更容易理解图",
    });
  }

  const unlabeledLines = items.filter((item) => item.type === "line" && !item.relation && !item.text);
  if (unlabeledLines.length >= 2) {
    warnings.push({
      code: "UNLABELED_CONNECTORS",
      message: `${unlabeledLines.length} 条连线没有关系标签`,
      fix: "给连线加 relation，例如 依赖 / 导致 / 下一步",
      itemIds: unlabeledLines.map((item) => item.id),
    });
  }

  const semanticNodes = items.filter((item) => item.kind);
  const overlapping: string[] = [];
  for (let i = 0; i < semanticNodes.length; i += 1) {
    for (let j = i + 1; j < semanticNodes.length; j += 1) {
      if (overlaps(semanticNodes[i], semanticNodes[j])) overlapping.push(semanticNodes[i].id, semanticNodes[j].id);
    }
  }
  if (overlapping.length) {
    warnings.push({
      code: "NODE_OVERLAP",
      message: "语义节点存在重叠",
      fix: "用 item.update 调整坐标，或改用 diagram 重新布局",
      itemIds: [...new Set(overlapping)],
    });
  }

  const lines = items.filter((item) => item.type === "line");
  let crossings = 0;
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      if (segmentsCross(lines[i], lines[j])) crossings += 1;
    }
  }
  if (crossings > 0) {
    warnings.push({
      code: "LINE_CROSSING",
      message: `${crossings} 处连线交叉`,
      fix: "调整节点位置或改用 diagram(layout=architecture) 重新布局",
    });
  }

  const connectedIds = new Set<string>();
  for (const line of lines) {
    if (line.startItemId) connectedIds.add(line.startItemId);
    if (line.endItemId) connectedIds.add(line.endItemId);
  }
  const isolated = semanticNodes.filter((item) => !connectedIds.has(item.id));
  if (semanticNodes.length >= 3 && isolated.length) {
    warnings.push({
      code: "ISOLATED_NODE",
      message: `${isolated.length} 个语义节点没有连线`,
      fix: "补上关系连线，或确认这些节点确实是独立说明",
      itemIds: isolated.slice(0, 5).map((item) => item.id),
    });
  }

  return warnings.slice(0, 5);
}
