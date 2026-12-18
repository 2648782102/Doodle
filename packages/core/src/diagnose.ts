import type { BoardItem, BoardState, BoardWarning } from "./types.js";
import { collinearOverlap, crossingPoints, detourLength, polylineHitsRect, type Rect } from "./geometry.js";
import { wrapLabel } from "./text.js";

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

function routeOf(item: BoardItem) {
  return item.route?.length ? item.route : [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
}

function nodeRect(item: BoardItem): Rect {
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

/** Map connector ids back to their diagram endpoints so callers can locate them. */
function edgeRefsOf(items: BoardItem[], ids: string[]): Array<{ id: string; from?: string; to?: string }> {
  const byId = new Map(items.map((item) => [item.id, item]));
  return [...new Set(ids)].slice(0, 12).map((id) => {
    const item = byId.get(id);
    return { id, from: item?.startItemId, to: item?.endItemId };
  });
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
      edgeRefs: edgeRefsOf(items, dangling.map((item) => item.id)),
    });
  }

  const rawRects = items.filter((item) => item.type === "rect" && !item.kind && !item.role && item.text);
  if (rawRects.length >= 3 && !items.some((item) => item.type === "frame")) {
    warnings.push({
      code: "NO_SEMANTIC_NODES",
      message: `${rawRects.length} 个矩形没有语义类型`,
      fix: "优先使用 kind: idea / decision / task / risk / question，让 AI 更容易理解图",
    });
  }

  const unlabeledLines = items.filter((item) => item.type === "line" && item.startItemId && !item.relation && !item.text && !item.labelHidden);
  if (unlabeledLines.length >= 2) {
    warnings.push({
      code: "UNLABELED_CONNECTORS",
      message: `${unlabeledLines.length} 条连线没有关系标签`,
      fix: "给连线加 relation，例如 依赖 / 导致 / 下一步",
      itemIds: unlabeledLines.map((item) => item.id),
      edgeRefs: edgeRefsOf(items, unlabeledLines.map((item) => item.id)),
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
  const crossingIds: string[] = [];
  const crossingPairs: NonNullable<BoardWarning["crossings"]> = [];
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      const a = lines[i];
      const b = lines[j];
      if (!a.startItemId || !b.startItemId) continue; // legend samples etc.
      const points = crossingPoints(routeOf(a), routeOf(b));
      if (!points.length) continue;
      crossings += points.length;
      crossingIds.push(a.id, b.id);
      if (crossingPairs.length < 8) {
        crossingPairs.push({
          a: { id: a.id, from: a.startItemId, to: a.endItemId },
          b: { id: b.id, from: b.startItemId, to: b.endItemId },
          x: Math.round(points[0].x),
          y: Math.round(points[0].y),
        });
      }
    }
  }
  if (crossings > 0) {
    warnings.push({
      code: "LINE_CROSSING",
      message: `${crossings} 处连线交叉（明细仅列前 ${Math.min(8, crossingPairs.length)} 对）`,
      fix: "优先 item.update 移动交叉对端点节点的位置后重新 diagram（布局级消交叉）；或用 board_edit 只改这两条边的 route（无需移动节点）",
      itemIds: [...new Set(crossingIds)].slice(0, 12),
      edgeRefs: edgeRefsOf(items, crossingIds),
      ...(crossingPairs.length ? { crossings: crossingPairs } : {}),
    });
  }

  const nodes = items.filter((item) => item.type !== "line" && item.type !== "stroke" && item.type !== "frame" && item.type !== "text");
  const through: string[] = [];
  for (const line of lines) {
    if (!line.startItemId) continue; // legend samples
    const route = routeOf(line);
    for (const node of nodes) {
      if (node.id === line.startItemId || node.id === line.endItemId) continue;
      if (polylineHitsRect(route, nodeRect(node))) through.push(line.id);
    }
  }
  if (through.length) {
    const throughLines = new Set(through).size;
    warnings.push({
      code: "EDGE_THROUGH_NODE",
      message: `${throughLines} 条连线穿过无关节点（共 ${through.length} 处）`,
      fix: "用 diagram 重新生成（自动避障布线），或 item.update 修正 route",
      itemIds: [...new Set(through)].slice(0, 8),
      edgeRefs: edgeRefsOf(items, through),
    });
  }

  const overlappingPairs: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      const a = lines[i];
      const b = lines[j];
      if (!a.startItemId || !b.startItemId) continue;
      if (collinearOverlap(routeOf(a), routeOf(b)) >= 24) overlappingPairs.push(a.id, b.id);
    }
  }
  if (overlappingPairs.length) {
    warnings.push({
      code: "EDGE_OVERLAP",
      message: `${overlappingPairs.length / 2} 对连线共线重叠（视觉上分不清谁连谁）`,
      fix: "默认版式会让多条边共用主干：传 lanes:true 让每条边走独立 lane（重叠换交叉），或用 board_edit 给冲突的边改 route；nodeOrder 只影响组内顺序",
      itemIds: [...new Set(overlappingPairs)].slice(0, 8),
      edgeRefs: edgeRefsOf(items, overlappingPairs),
    });
  }

  const detoured = lines.filter((line) => line.startItemId && detourLength(routeOf(line)) > 240);
  if (detoured.length) {
    warnings.push({
      code: "EDGE_DETOUR",
      message: `${detoured.length} 条连线绕远（路径比两端直线距离长 240px 以上）`,
      fix: "调整分层或节点顺序让端点相邻；跨多层的边可考虑在中间层补一个节点",
      itemIds: detoured.slice(0, 8).map((line) => line.id),
      edgeRefs: edgeRefsOf(items, detoured.map((line) => line.id)),
    });
  }

  const connectedIds = new Set<string>();
  for (const line of lines) {
    if (line.startItemId) connectedIds.add(line.startItemId);
    if (line.endItemId) connectedIds.add(line.endItemId);
  }
  const isolated = semanticNodes.filter((item) => !connectedIds.has(item.id));
  const overviewLike = items.some((item) => item.type === "frame") && semanticNodes.every((item) => item.role);
  if (!overviewLike && semanticNodes.length >= 3 && isolated.length) {
    warnings.push({
      code: "ISOLATED_NODE",
      message: `${isolated.length} 个语义节点没有连线`,
      fix: "补上关系连线，或确认这些节点确实是独立说明",
      itemIds: isolated.slice(0, 5).map((item) => item.id),
    });
  }

  // lines without endpoints are invisible to every geometric metric above
  const untracked = items.filter(
    (item) => item.type === "line" && !item.startItemId && !item.endItemId && Math.hypot(item.w, item.h) > 80,
  );
  if (untracked.length) {
    warnings.push({
      code: "UNCOUNTED_LINES",
      message: `${untracked.length} 条连线没有端点，未计入交叉/重叠/穿节点统计`,
      fix: "给这些 line 补上 startItemId/endItemId（纯装饰线除外），否则 metrics 全 0 是假象",
      itemIds: untracked.slice(0, 8).map((item) => item.id),
    });
  }

  const shapes = items.filter((item) => item.type !== "line" && item.type !== "stroke" && item.type !== "frame" && item.type !== "text");
  const stacked: string[] = [];
  for (let i = 0; i < shapes.length; i += 1) {
    for (let j = i + 1; j < shapes.length; j += 1) {
      const a = shapes[i];
      const b = shapes[j];
      if (a.groupId && a.groupId === b.groupId) continue; // members of one container may touch
      // actors draw their name below the declared box
      const bottom = (item: BoardItem) => item.y + item.h + (item.type === "actor" ? 26 : 0);
      const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const dy = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
      if (dx > 8 && dy > 8) stacked.push(a.id, b.id);
    }
  }
  if (stacked.length) {
    warnings.push({
      code: "ITEM_OVERLAP",
      message: `${stacked.length / 2} 对图形互相压盖`,
      fix: "调整坐标让图形互不重叠（文字叠加在图形上属于正常，不在此列）",
      itemIds: [...new Set(stacked)].slice(0, 8),
    });
  }

  const overflowing = shapes.filter((item) => {
    if (!item.text) return false;
    const fontSize = item.fontSize ?? 16;
    // same measurement as the renderers
    const lines = wrapLabel(item.text, item.w - 24, fontSize, 6);
    const titleBar = item.type === "class" || item.type === "interface" ? (item.role || item.kind ? 48 : 36) : 0;
    return lines.length * fontSize * 1.3 > item.h - titleBar + 4;
  });
  if (overflowing.length) {
    warnings.push({
      code: "TEXT_OVERFLOW",
      message: `${overflowing.length} 个图形的文字放不下`,
      fix: "加高或加宽该图形，或精简文字",
      itemIds: overflowing.slice(0, 8).map((item) => item.id),
    });
  }

  const labelWidth = (text: string) => [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 14 : 8), 0);
  const longestSegment = (line: BoardItem) => {
    const route = routeOf(line);
    return route.reduce((best, point, index) => (index === 0 ? 0 : Math.max(best, Math.hypot(point.x - route[index - 1].x, point.y - route[index - 1].y))), 0);
  };
  const hiddenLabels = lines.filter(
    (line) => line.text && (line.labelHidden || longestSegment(line) < labelWidth(line.text) + 24),
  );
  if (hiddenLabels.length) {
    warnings.push({
      code: "LABEL_HIDDEN",
      message: `${hiddenLabels.length} 条连线的标签比边长（已隐藏或应当隐藏）`,
      fix: "用 board_edit 设 labelHidden:false 并给 labelAt，或加长该边 / 缩短标签",
      itemIds: hiddenLabels.slice(0, 8).map((line) => line.id),
      edgeRefs: edgeRefsOf(items, hiddenLabels.map((line) => line.id)),
    });
  }

  const wideBadges = shapes.filter((item) => {
    const badge = item.role || (item.kind ? item.kind : "");
    return badge.length > 0 && badge.length * 11 + 18 > item.w;
  });
  if (wideBadges.length) {
    warnings.push({
      code: "ROLE_OVERFLOW",
      message: `${wideBadges.length} 个图形的角色徽章比图形还宽`,
      fix: "加宽该图形，或换一个更短的 role / kind",
      itemIds: wideBadges.slice(0, 8).map((item) => item.id),
    });
  }

  // the server PNG renderer does not shape complex scripts (conjuncts); the client does
  const complexScript = /[\u0900-\u0DFF\u0E00-\u0E7F]/;
  const unshaped = shapes.filter((item) => item.text && complexScript.test(item.text));
  if (unshaped.length) {
    warnings.push({
      code: "COMPLEX_SCRIPT_UNSHAPED",
      message: `${unshaped.length} 个图形含复杂文字（天城文/泰文等），服务端 PNG 导出不做连字整形`,
      fix: "需要正确连字时请在画板客户端查看，或改用拉丁/中文标签",
      itemIds: unshaped.slice(0, 8).map((item) => item.id),
    });
  }

  return warnings.slice(0, 10);
}
