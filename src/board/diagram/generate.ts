/**
 * Materialise a diagram into Board v1 objects.
 *
 * Placement comes from `diagram/layout.js` and connector geometry from
 * `diagram/routing.js`; this module decides identity and rendering: the frame,
 * title, subtitle, node cards, routed connectors, and the legend. Generated ids
 * are claimed against ids already on the board so a second iteration appends
 * cleanly instead of colliding.
 */

import {
  MAX_LINE_DELTA_X, MAX_LINE_DELTA_Y, MAX_SHAPE_HEIGHT, MAX_SHAPE_WIDTH, MIN_SHAPE_SIZE,
} from "../model/limits.js";
import type { BoardAuthor, BoardItem, ExpandedDiagramInput } from "../model/types.js";
import { now } from "../model/fingerprint.js";
import { parseBoard } from "../model/validate.js";
import { withComfortableInk } from "../model/predicates.js";
import { resolveDiagramLayout } from "./layout.js";
import { findLabelSpot, routeEdges } from "./routing.js";

export type { BoardItem };

/**
 * The rectangle an item occupies, measuring a routed connector by every
 * waypoint rather than only its endpoint box. A detour below a card is the
 * whole point of a skip edge, so ignoring it clipped the frame and let the
 * legend land on the line.
 */
function extentsOf(items: BoardItem[]): Array<{ left: number; top: number; right: number; bottom: number }> {
  return items.flatMap((item) => {
    if (item.type !== "line" || !item.route?.length) {
      return [{ left: item.x, top: item.y, right: item.x + item.w, bottom: item.y + item.h }];
    }
    return item.route.map((point) => ({ left: point.x, top: point.y, right: point.x, bottom: point.y }));
  });
}

export const DIAGRAM_LABEL_LIMIT = 24;
export const DIAGRAM_DETAIL_LIMIT = 40;

/** Labels the generator will cut. Callers should say so instead of pretending the full text was drawn. */
export function diagramTruncations(diagram: { nodes: Array<{ id: string; label: string; detail?: string }> }): Array<{ id: string; field: "label" | "detail"; limit: number }> {
  const notes: Array<{ id: string; field: "label" | "detail"; limit: number }> = [];
  for (const node of diagram.nodes) {
    if (node.label.length > DIAGRAM_LABEL_LIMIT) notes.push({ id: node.id, field: "label", limit: DIAGRAM_LABEL_LIMIT });
    if ((node.detail?.length ?? 0) > DIAGRAM_DETAIL_LIMIT) notes.push({ id: node.id, field: "detail", limit: DIAGRAM_DETAIL_LIMIT });
  }
  return notes;
}

/**
 * @param reservedIds IDs already on the target board. When the diagram is added
 *   beside existing objects, fixed generated IDs such as `diagram_frame` or a
 *   reused node id (`n1` on a second iteration) would collide and the whole
 *   draw call failed with `Duplicate board item ID`. Reserved IDs get a numeric
 *   suffix, and connector bindings are rewritten to match.
 */
export function diagramToBoardItems(
  diagram: ExpandedDiagramInput,
  author: BoardAuthor = "ai",
  reservedIds: Iterable<string> = [],
): BoardItem[] {
  const timestamp = now();
  const { origin, width, height, rowGap, positions, sizes, layers } = resolveDiagramLayout(diagram);
  const boxOf = (id: string): { x: number; y: number; w: number; h: number } => {
    const point = positions.get(id) ?? { x: origin.x, y: origin.y };
    const box = sizes?.get(id) ?? { w: width, h: height };
    return { x: point.x, y: point.y, w: box.w, h: box.h };
  };
  const items: BoardItem[] = [];
  const taken = new Set(reservedIds);
  const renames = new Map<string, string>();
  /**
   * Keep a requested id when it is free; otherwise append the smallest numeric
   * suffix that is. Deterministic per call, so re-issuing the same diagram on a
   * clean board still produces the same IDs.
   */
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
  /*
   * The frame is created last so its rectangle can be measured from the real
   * objects — cards, captions, routed connectors, legend, and title. It used to
   * be emitted first from a formula that ignored captions and routing, which is
   * how a diagram ended up outside its own border.
   */
  const frame: BoardItem = {
    ...base("diagram_frame"), type: "rect", x: 0, y: 0, w: MIN_SHAPE_SIZE, h: MIN_SHAPE_SIZE,
    text: "", color: "#ffffff", variant: "frame" as const, role: "frame" as const, z: 0,
  };
  if (diagram.title) items.push({
    ...base("diagram_title"), type: "text", x: origin.x, y: origin.y - 94, w: 760, h: 44,
    text: diagram.title, color: "#ffffff", variant: "heading", role: "label", z: 3,
    style: { fontSize: 28, fontWeight: "bold", textAlign: "left" },
  });
  if (diagram.subtitle) items.push({
    ...base("diagram_subtitle"), type: "text", x: origin.x, y: origin.y - 48, w: 900, h: 28,
    text: diagram.subtitle, color: "#ffffff", z: 3, style: { fontSize: 14, textAlign: "left" },
  });
  for (const node of diagram.nodes) {
    const box = boxOf(node.id);
    items.push({
      ...base(node.id), type: node.type ?? "rect", x: box.x, y: box.y, w: box.w, h: box.h,
      text: node.label.slice(0, DIAGRAM_LABEL_LIMIT), color: node.color ?? "#f6d365",
      /*
       * A decision is a diamond on the canvas. The role already carries that
       * meaning, so the visual follows it instead of leaving every node a card
       * and asking the reader to infer which one is a branch.
       */
      variant: node.role === "decision" ? "diamond" : "card",
      role: node.role ?? "step",
      ...(node.emphasis ? { emphasis: node.emphasis } : {}),
      z: 2,
      style: { fontSize: 15, textAlign: "center" },
    });
    if (node.detail) items.push({
      ...base(`${node.id}_detail`), type: "text", x: box.x, y: box.y + box.h + 6, w: box.w, h: 24,
      text: node.detail.slice(0, DIAGRAM_DETAIL_LIMIT), color: "#ffffff", z: 3, style: { fontSize: 12, textAlign: "center" },
    });
  }
  const routed = routeEdges(
    diagram.nodes,
    diagram.edges,
    new Map(diagram.nodes.map((node) => [node.id, boxOf(node.id)])),
    new Map(layers ?? []),
  );
  routed.forEach((edge, index) => {
    const points = edge.points;
    const start = points[0] ?? { x: 0, y: 0 };
    const end = points.at(-1) ?? start;
    const dx = Math.max(-MAX_LINE_DELTA_X, Math.min(MAX_LINE_DELTA_X, Math.round(end.x - start.x)));
    const dy = Math.max(-MAX_LINE_DELTA_Y, Math.min(MAX_LINE_DELTA_Y, Math.round(end.y - start.y)));
    if (dx === 0 && dy === 0) return;
    items.push({
      ...base(`diagram_edge_${index + 1}`), type: "line",
      x: Math.round(start.x), y: Math.round(start.y), w: dx, h: dy,
      text: edge.label ? edge.label.slice(0, 40) : "",
      color: "#64748b",
      shape: edge.shape,
      ...(points.length > 2 ? { route: points } : {}),
      startItemId: renames.get(edge.from) ?? edge.from,
      endItemId: renames.get(edge.to) ?? edge.to,
      /*
       * One caption size across both projections.
       *
       * A connector without a style fell through to 14px in the SVG and a
       * hard-coded 12px in the Excalidraw caption, so the same diagram read at
       * two sizes depending on where it was opened. 13px is the largest size
       * that still fits the 74px gutter between two default cards beside the
       * bus port: at 15px a two-character caption was pushed clear of its own
       * line, and shrinking it further made a branch condition look like a
       * footnote.
       */
      style: { fontSize: 13 },
      z: 1,
    });
  });
  /*
   * A label whose anchor would land on a card stays in the legend. Drawing it
   * on the line is only better when there is empty space for it; otherwise the
   * text competes with a card caption and neither reads.
   */
  const legendLabelList = diagram.edges
    .filter((edge) => edge.label)
    .map((edge) => edge.label!)
    .filter((label, index, all) => all.indexOf(label) === index);
  const legendLabels = legendLabelList.join(" · ");
  /*
   * Reserve the legend band before placing captions.
   *
   * The legend is drawn below the deepest route. Placing labels first let
   * `读写` sit at y=421 while the legend began at y=422 — two separate passes
   * each saw free space, and the reader saw them collide. The band is part of
   * the obstacle set for exactly the same reason a card is.
   */
  const routeExtents = extentsOf(items);
  const routeLeft = Math.min(...routeExtents.map((extent) => extent.left));
  const routeRight = Math.max(...routeExtents.map((extent) => extent.right));
  const routeBottom = Math.max(...routeExtents.map((extent) => extent.bottom));
  const legendBox = legendLabels
    ? {
      x: routeLeft,
      y: routeBottom + 18,
      w: Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_WIDTH, routeRight - routeLeft)),
      h: 28,
    }
    : undefined;
  const blockers = [
    ...diagram.nodes.map((node) => boxOf(node.id)),
    ...(legendBox ? [legendBox] : []),
  ];
  const hiddenLabels: string[] = [];
  const routes = items.filter((item) => item.type === "line").map((item) => ({
    item,
    path: item.route ?? [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }],
  }));
  for (const item of items) {
    if (item.type !== "line" || !item.text) continue;
    const path = item.route ?? [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
    const spot = findLabelSpot(
      path,
      item.text,
      blockers,
      routes.filter((route) => route.item !== item).map((route) => route.path),
      item.style?.fontSize ?? 15,
    );
    if (spot) {
      item.labelAt = spot;
      continue;
    }
    /*
     * There is nowhere on the line for the caption: every segment is either
     * short or crosses a card. The legend is the honest fallback. Drawing it
     * anyway covered two captions, which is worse than a keyed legend.
     */
    hiddenLabels.push(item.text);
    item.text = "";
  }
  if (legendBox) {
    const legendText = [
      ...legendLabelList,
      ...hiddenLabels,
    ].filter((label, index, all) => all.indexOf(label) === index).join(" · ");
    items.push({
      ...base("diagram_legend"), type: "text", x: legendBox.x, y: legendBox.y,
      w: legendBox.w, h: legendBox.h,
      text: `连接：${legendText}`.slice(0, 120), color: "#ffffff", z: 3,
      style: { fontSize: 12, textAlign: "left" },
    });
  }
  /*
   * Hug what was actually drawn.
   *
   * Deriving all four sides from the emitted objects cannot drift from the
   * board, whatever the layout and router did. The title/subtitle sit above
   * `origin.y`, and a routed back edge sits below the last card, so both are
   * included automatically.
   */
  /*
   * `route` can leave the endpoint box — a detour below a card is the whole
   * point — so the frame must measure waypoints too. Measuring only x/y/w/h
   * clipped the elbow that made the connector readable.
   */
  const extents = extentsOf(items);
  const left = Math.min(...extents.map((extent) => extent.left));
  const top = Math.min(...extents.map((extent) => extent.top));
  const right = Math.max(...extents.map((extent) => extent.right));
  const bottom = Math.max(...extents.map((extent) => extent.bottom));
  frame.x = left - 20;
  frame.y = top - 12;
  frame.w = right - left + 40;
  frame.h = bottom - top + 32;
  frame.w = Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_WIDTH, frame.w));
  frame.h = Math.max(MIN_SHAPE_SIZE, Math.min(MAX_SHAPE_HEIGHT, frame.h));
  items.unshift(frame);
  void rowGap;
  const drawnItems = author === "ai" ? items.map((item) => withComfortableInk(item)) : items;
  const candidate = {
    version: 1 as const, id: "diagram_validation", title: diagram.title ?? "diagram",
    revision: 0, updatedAt: timestamp, items: drawnItems, notes: [],
  };
  parseBoard(candidate);
  return drawnItems;
}
