/**
 * Materialise a diagram into Board v1 objects.
 *
 * Placement comes from `diagram/layout.js`; this module builds the outer frame,
 * optional nested subgraph containers (`groups` / `node.group`), title/subtitle,
 * node cards, and obstacle-avoiding connectors that retain their edge labels
 * even across skip, vertical, and feedback links.
 */

import {
  MAX_LINE_DELTA_X, MAX_LINE_DELTA_Y, MAX_SHAPE_HEIGHT, MAX_SHAPE_WIDTH, MIN_SHAPE_SIZE,
} from "../model/limits.js";
import type { BoardAuthor, BoardItem, BoardLineShape, ExpandedDiagramInput } from "../model/types.js";
import { now } from "../model/clock.js";
import { parseBoard } from "../model/validate.js";
import { withComfortableInk } from "../model/predicates.js";
import { resolveDiagramLayout } from "./layout.js";

export const DIAGRAM_LABEL_LIMIT = 48;
export const DIAGRAM_DETAIL_LIMIT = 80;

const GROUP_PALETTE = ["#f1f5f9", "#ecfdf5", "#eff6ff", "#fef3c7", "#fdf2f8", "#f3e8ff"];

/** Labels the generator will cut. Callers should say so instead of pretending the full text was drawn. */
export function diagramTruncations(diagram: { nodes: Array<{ id: string; label: string; detail?: string }> }): Array<{ id: string; field: "label" | "detail"; limit: number }> {
  const notes: Array<{ id: string; field: "label" | "detail"; limit: number }> = [];
  for (const node of diagram.nodes) {
    if (node.label.length > DIAGRAM_LABEL_LIMIT) notes.push({ id: node.id, field: "label", limit: DIAGRAM_LABEL_LIMIT });
    if ((node.detail?.length ?? 0) > DIAGRAM_DETAIL_LIMIT) notes.push({ id: node.id, field: "detail", limit: DIAGRAM_DETAIL_LIMIT });
  }
  return notes;
}

interface NodeBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** True when the straight segment from `(x1,y1)` to `(x2,y2)` slices through an unrelated node card. */
function segmentHitsObstacle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obstacles: readonly NodeBox[],
  fromId: string,
  toId: string,
): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  for (const box of obstacles) {
    if (box.id === fromId || box.id === toId) continue;
    if (box.x + box.w < minX + 4 || box.x > maxX - 4 || box.y + box.h < minY + 4 || box.y > maxY - 4) continue;
    // Sample interior points along the segment for fast, exact card collision detection.
    for (let step = 1; step <= 7; step += 1) {
      const t = step / 8;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      if (px >= box.x - 4 && px <= box.x + box.w + 4 && py >= box.y - 4 && py <= box.y + box.h + 4) {
        return true;
      }
    }
  }
  return false;
}

export function diagramToBoardItems(
  diagram: ExpandedDiagramInput,
  author: BoardAuthor = "ai",
  reservedIds: Iterable<string> = [],
): BoardItem[] {
  const timestamp = now();
  const { origin, width, height, columnGap, rowGap, positions, rows } = resolveDiagramLayout(diagram);
  const maxRows = Math.max(...rows.values());
  const allPositions = [...positions.values()];
  const maxY = Math.max(...allPositions.map((position) => position.y));
  const leftmostX = Math.min(...allPositions.map((position) => position.x));
  const rightmostX = Math.max(...allPositions.map((position) => position.x));
  const bottom = Math.max(maxY + height + (diagram.edges.some((edge) => edge.label) ? rowGap + 28 : 0), origin.y + (maxRows + 1) * (height + rowGap) + 28);
  const bounds = { left: leftmostX, top: origin.y - 94, right: rightmostX + width, bottom };
  const items: BoardItem[] = [];
  const taken = new Set(reservedIds);
  const renames = new Map<string, string>();

  const claim = (id: string): string => {
    if (!taken.has(id)) {
      taken.add(id);
      renames.set(id, id);
      return id;
    }
    let attempt = 2;
    while (taken.has(`${id}_${attempt}`)) attempt += 1;
    const next = `${id}_${attempt}`;
    taken.add(next);
    renames.set(id, next);
    return next;
  };
  const base = (id: string): Pick<BoardItem, "id" | "author" | "createdAt" | "updatedAt"> => ({
    id: claim(id), author, createdAt: timestamp, updatedAt: timestamp,
  });

  const frameTop = bounds.top - 12;
  const frame: BoardItem = {
    ...base("diagram_frame"), type: "rect" as const, x: bounds.left - 20, y: frameTop,
    w: bounds.right - bounds.left + 40, h: bounds.bottom - frameTop + 24,
    text: "", color: "#ffffff", variant: "frame" as const, role: "frame" as const, z: 0,
  };
  items.push(frame);

  if (diagram.title) items.push({
    ...base("diagram_title"), type: "text", x: origin.x, y: origin.y - 94, w: 760, h: 44,
    text: diagram.title, color: "#ffffff", variant: "heading", role: "label", z: 3,
    style: { fontSize: 28, fontWeight: "bold", textAlign: "left" },
  });
  if (diagram.subtitle) items.push({
    ...base("diagram_subtitle"), type: "text", x: origin.x, y: origin.y - 48, w: 900, h: 28,
    text: diagram.subtitle, color: "#ffffff", z: 3, style: { fontSize: 14, textAlign: "left" },
  });

  // Materialise nested subgraph / swimlane containers when `groups` or `node.group` is used.
  const declaredGroups = new Map((diagram.groups ?? []).map((g) => [g.id, g]));
  const groupMembers = new Map<string, string[]>();
  for (const node of diagram.nodes) {
    if (!node.group) continue;
    const list = groupMembers.get(node.group) ?? [];
    list.push(node.id);
    groupMembers.set(node.group, list);
  }
  let groupIndex = 0;
  for (const [gid, memberIds] of groupMembers) {
    const spec = declaredGroups.get(gid);
    const memberPositions = memberIds.map((id) => positions.get(id)!);
    const hasDetails = memberIds.some((id) => Boolean(diagram.nodes.find((n) => n.id === id)?.detail));
    const gLeft = Math.min(...memberPositions.map((p) => p.x)) - 14;
    const gTop = Math.min(...memberPositions.map((p) => p.y)) - 30;
    const gRight = Math.max(...memberPositions.map((p) => p.x + width)) + 14;
    const gBottom = Math.max(...memberPositions.map((p) => p.y + height)) + (hasDetails ? 38 : 14);
    const tint = spec?.color ?? GROUP_PALETTE[groupIndex % GROUP_PALETTE.length];
    groupIndex += 1;
    const safeGroupId = gid.trim().slice(0, 64) || `group_${groupIndex}`;
    items.push({
      ...base(`diagram_group_${safeGroupId}`),
      type: "rect",
      x: Math.round(gLeft),
      y: Math.round(gTop),
      w: Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_WIDTH, Math.round(gRight - gLeft))),
      h: Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_HEIGHT, Math.round(gBottom - gTop))),
      text: "",
      color: tint,
      groupId: safeGroupId,
      variant: "frame",
      role: "frame",
      z: 1,
      style: { borderColor: "#94a3b8", borderWidth: 1.5, fillOpacity: 0.45 },
    });
    items.push({
      ...base(`diagram_group_${safeGroupId}_label`),
      type: "text",
      x: Math.round(gLeft + 10),
      y: Math.round(gTop + 4),
      w: Math.max(MIN_SHAPE_SIZE, Math.min(480, Math.round(gRight - gLeft - 20))),
      h: 20,
      text: (spec?.label || gid).slice(0, DIAGRAM_LABEL_LIMIT),
      color: tint === "transparent" ? "#ffffff" : tint,
      groupId: safeGroupId,
      role: "label",
      z: 3,
      style: { fontSize: 12, fontWeight: "bold", textAlign: "left" },
    });
  }

  const obstacleBoxes: NodeBox[] = [];
  for (const node of diagram.nodes) {
    const position = positions.get(node.id)!;
    const safeGroupId = node.group?.trim().slice(0, 64) || undefined;
    items.push({
      ...base(node.id), type: node.type ?? "rect", x: position.x, y: position.y, w: width, h: height,
      text: node.label.slice(0, DIAGRAM_LABEL_LIMIT), color: node.color ?? "#f6d365", variant: "card", role: node.role ?? "step",
      ...(node.emphasis ? { emphasis: node.emphasis } : {}),
      ...(safeGroupId ? { groupId: safeGroupId } : {}),
      z: 2,
      style: { fontSize: 15, textAlign: "center" },
    });
    obstacleBoxes.push({ id: node.id, x: position.x, y: position.y, w: width, h: height });
    if (node.detail) items.push({
      ...base(`${node.id}_detail`), type: "text", x: position.x, y: position.y + height + 6, w: width, h: 24,
      text: node.detail.slice(0, DIAGRAM_DETAIL_LIMIT), color: "#ffffff",
      ...(safeGroupId ? { groupId: safeGroupId } : {}),
      z: 3, style: { fontSize: 12, textAlign: "center" },
    });
  }

  let edgeIndex = 0;
  diagram.edges.forEach((edge) => {
    const from = positions.get(edge.from)!;
    const to = positions.get(edge.to)!;
    const centerFrom = { x: from.x + width / 2, y: from.y + height / 2 };
    const centerTo = { x: to.x + width / 2, y: to.y + height / 2 };
    const dx = centerTo.x - centerFrom.x;
    const dy = centerTo.y - centerFrom.y;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    let startX = horizontal ? (dx >= 0 ? from.x + width + 8 : from.x - 8) : centerFrom.x;
    let startY = horizontal ? centerFrom.y : (dy >= 0 ? from.y + height + 8 : from.y - 8);
    let endX = horizontal ? (dx >= 0 ? to.x - 8 : to.x + width + 8) : centerTo.x;
    let endY = horizontal ? centerTo.y : (dy >= 0 ? to.y - 8 : to.y + height + 8);
    let shape: BoardLineShape = horizontal ? "straight" : "orthogonal";

    // Obstacle-avoiding detour: when a skip or feedback link would slice through
    // an intermediate card on the same row, bow above (forward skip) or below
    // (reverse feedback loop) using top/bottom anchors and a curved arc.
    const blocked = segmentHitsObstacle(startX, startY, endX, endY, obstacleBoxes, edge.from, edge.to);
    if (blocked && Math.abs(dy) < height * 0.6) {
      const above = dx >= 0;
      startX = centerFrom.x;
      endX = centerTo.x;
      startY = above ? from.y - 6 : from.y + height + 6;
      endY = above ? to.y - 6 : to.y + height + 6;
      shape = "curve";
    } else if (blocked) {
      shape = "orthogonal";
    }

    const deltaX = Math.max(-MAX_LINE_DELTA_X, Math.min(MAX_LINE_DELTA_X, Math.round(endX - startX)));
    const deltaY = Math.max(-MAX_LINE_DELTA_Y, Math.min(MAX_LINE_DELTA_Y, Math.round(endY - startY)));
    if (deltaX === 0 && deltaY === 0) return;
    edgeIndex += 1;
    items.push({
      ...base(`diagram_edge_${edgeIndex}`), type: "line",
      x: Math.round(startX), y: Math.round(startY), w: deltaX, h: deltaY,
      // Retain edge labels on every routed connector instead of dropping cross-column labels.
      text: edge.label ? edge.label.slice(0, 60) : "",
      color: "#64748b",
      shape,
      startItemId: renames.get(edge.from) ?? edge.from,
      endItemId: renames.get(edge.to) ?? edge.to,
      z: 1,
    });
  });

  const legendLabels = [...new Set(diagram.edges.map((edge) => edge.label?.trim()).filter(Boolean))].join(" · ");
  if (legendLabels) {
    const legendWidth = Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_WIDTH, bounds.right - bounds.left));
    items.push({
      ...base("diagram_legend"), type: "text", x: origin.x, y: bottom - 28,
      w: legendWidth, h: 28, text: `连接：${legendLabels}`.slice(0, 120), color: "#ffffff", z: 3, style: { fontSize: 12, textAlign: "left" },
    });
  }

  const drawn = items.filter((item) => item !== frame);
  if (drawn.length > 0) {
    const left = Math.min(...drawn.map((item) => item.x));
    const top = Math.min(...drawn.map((item) => item.y));
    const right = Math.max(...drawn.map((item) => item.x + (item.type === "line" ? Math.max(0, item.w) : item.w)));
    const minLeft = Math.min(left, ...drawn.filter((item) => item.type === "line").map((item) => item.x + item.w));
    const minTop = Math.min(top, ...drawn.filter((item) => item.type === "line").map((item) => item.y + item.h));
    const maxBottom = Math.max(...drawn.map((item) => item.y + (item.type === "line" ? Math.max(0, item.h) : item.h)));
    frame.x = minLeft - 20;
    frame.y = minTop - 12;
    frame.w = right - minLeft + 40;
    frame.h = maxBottom - minTop + 32;
  }
  frame.w = Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_WIDTH, frame.w));
  frame.h = Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_HEIGHT, frame.h));
  const drawnItems = author === "ai" ? items.map((item) => withComfortableInk(item)) : items;
  const candidate = { version: 1 as const, id: "diagram_validation", title: diagram.title ?? "diagram", revision: 0, updatedAt: timestamp, items: drawnItems, notes: [] };
  parseBoard(candidate);
  return drawnItems;
}
