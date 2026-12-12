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
import type { BoardAuthor, BoardItem, ExpandedDiagramInput } from "../model/types.js";
import { now } from "../model/clock.js";
import { parseBoard } from "../model/validate.js";
import { withComfortableInk } from "../model/predicates.js";
import { resolveDiagramLayout } from "./layout.js";
import { findLabelSpot, routeEdges } from "./routing.js";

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
  const routeBoxes = new Map<string, { x: number; y: number; w: number; h: number }>();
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
    routeBoxes.set(node.id, { x: position.x, y: position.y, w: width, h: height });
    if (node.detail) items.push({
      ...base(`${node.id}_detail`), type: "text", x: position.x, y: position.y + height + 6, w: width, h: 24,
      text: node.detail.slice(0, DIAGRAM_DETAIL_LIMIT), color: "#ffffff",
      ...(safeGroupId ? { groupId: safeGroupId } : {}),
      z: 3, style: { fontSize: 12, textAlign: "center" },
    });
  }

  /*
   * Rank by placed column, so `routeEdges` can tell a forward neighbour from a
   * skip or a feedback link. The layout already decided the column order; the
   * router only needs the relation, not the exact layer.
   */
  const distinctX = [...new Set([...positions.values()].map((position) => position.x))].sort((a, b) => a - b);
  const ranks = new Map(diagram.nodes.map((node) => [node.id, Math.max(0, distinctX.indexOf(positions.get(node.id)!.x))]));
  const routed = routeEdges(diagram.nodes, diagram.edges, routeBoxes, ranks);
  const hiddenLabels: string[] = [];
  routed.forEach((edge, index) => {
    const points = edge.points;
    const start = points[0] ?? { x: 0, y: 0 };
    const end = points.at(-1) ?? start;
    const deltaX = Math.max(-MAX_LINE_DELTA_X, Math.min(MAX_LINE_DELTA_X, Math.round(end.x - start.x)));
    const deltaY = Math.max(-MAX_LINE_DELTA_Y, Math.min(MAX_LINE_DELTA_Y, Math.round(end.y - start.y)));
    if (deltaX === 0 && deltaY === 0) return;
    items.push({
      ...base(`diagram_edge_${index + 1}`), type: "line",
      x: Math.round(start.x), y: Math.round(start.y), w: deltaX, h: deltaY,
      text: edge.label ? edge.label.slice(0, 40) : "",
      color: "#64748b",
      shape: edge.shape,
      ...(points.length > 2 ? { route: points } : {}),
      startItemId: renames.get(edge.from) ?? edge.from,
      endItemId: renames.get(edge.to) ?? edge.to,
      z: 1,
    });
  });

  /*
   * A label whose anchor would land on a card stays in the legend. Drawing it
   * on the line is only better when there is empty space for it; otherwise the
   * text competes with a card caption and neither reads.
   */
  const paths = items.filter((item) => item.type === "line").map((item) => ({
    item,
    path: item.route ?? [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }],
  }));
  for (const item of items) {
    if (item.type !== "line" || !item.text) continue;
    const path = item.route ?? [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
    const spot = findLabelSpot(
      path,
      item.text,
      obstacleBoxes,
      paths.filter((entry) => entry.item !== item).map((entry) => entry.path),
      item.style?.fontSize ?? 15,
    );
    if (spot) {
      item.labelAt = spot;
      continue;
    }
    hiddenLabels.push(item.text);
    item.text = "";
  }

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
