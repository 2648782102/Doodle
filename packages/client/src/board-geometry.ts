import type { BoardItem, ConnectorSide, Point } from "@doodle/contracts";
import type { HandleId } from "./board-model.js";

export const GRID_SIZE = 20;

export function snap(value: number, enabled = true): number {
  return enabled ? Math.round(value / GRID_SIZE) * GRID_SIZE : value;
}

export function edgePoint(box: { x: number; y: number; w: number; h: number }, toward: Point): Point {
  const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { x: dx >= 0 ? box.x + box.w : box.x, y: center.y };
  }
  return { x: center.x, y: dy >= 0 ? box.y + box.h : box.y };
}

export function isNodeLike(item: BoardItem): boolean {
  return item.type !== "line" && item.type !== "stroke";
}

export function anchorPoint(
  item: BoardItem,
  side: ConnectorSide,
): Point {
  if (side === "top") return { x: item.x + item.w / 2, y: item.y };
  if (side === "right") return { x: item.x + item.w, y: item.y + item.h / 2 };
  if (side === "bottom") return { x: item.x + item.w / 2, y: item.y + item.h };
  return { x: item.x, y: item.y + item.h / 2 };
}

export function anchorPoints(item: BoardItem): Record<ConnectorSide, Point> {
  return {
    top: anchorPoint(item, "top"),
    right: anchorPoint(item, "right"),
    bottom: anchorPoint(item, "bottom"),
    left: anchorPoint(item, "left"),
  };
}

export interface AnchorHit {
  itemId: string;
  side: ConnectorSide;
  point: Point;
  distance: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function normalizeRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function findNearestAnchor(
  items: Record<string, BoardItem>,
  point: Point,
  threshold = 18,
  excludeId?: string,
): AnchorHit | null {
  let best: AnchorHit | null = null;
  for (const item of Object.values(items)) {
    if (!isNodeLike(item) || item.id === excludeId) continue;
    for (const side of ["top", "right", "bottom", "left"] as ConnectorSide[]) {
      const candidate = anchorPoint(item, side);
      const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
      if (distance <= threshold && (!best || distance < best.distance)) {
        best = { itemId: item.id, side, point: candidate, distance };
      }
    }
  }
  return best;
}

export function connectionPoints(
  from: BoardItem,
  to: BoardItem,
  fromSide?: ConnectorSide,
  toSide?: ConnectorSide,
) {
  if (fromSide && toSide) {
    return { start: anchorPoint(from, fromSide), end: anchorPoint(to, toSide) };
  }
  const fromBox = { x: from.x, y: from.y, w: from.w, h: from.h };
  const toBox = { x: to.x, y: to.y, w: to.w, h: to.h };
  const fromCenter = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const toCenter = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  return {
    start: edgePoint(fromBox, toCenter),
    end: edgePoint(toBox, fromCenter),
  };
}

export function resizeItem(item: BoardItem, width: number, height: number): BoardItem {
  const nextW = Math.max(40, width);
  const nextH = Math.max(40, height);
  if (item.type !== "stroke" || !item.points?.length) {
    return { ...item, w: nextW, h: nextH };
  }
  const xs = item.points.map((point) => point.x);
  const ys = item.points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const oldW = Math.max(1, Math.max(...xs) - minX);
  const oldH = Math.max(1, Math.max(...ys) - minY);
  const scaleX = nextW / oldW;
  const scaleY = nextH / oldH;
  return {
    ...item,
    w: nextW,
    h: nextH,
    points: item.points.map((point) => ({
      x: minX + (point.x - minX) * scaleX,
      y: minY + (point.y - minY) * scaleY,
    })),
  };
}

export function wrapText(text: string, maxChars: number, maxLines = 3): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  let truncated = false;

  for (const word of words) {
    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    if (word.length <= maxChars) {
      current = word;
      continue;
    }
    for (let index = 0; index < word.length; index += maxChars) {
      if (lines.length >= maxLines) {
        truncated = true;
        break;
      }
      lines.push(word.slice(index, index + maxChars));
    }
  }

  if (current && lines.length < maxLines) lines.push(current);
  if (truncated && lines.length) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = `${last.slice(0, Math.max(1, maxChars - 1))}…`;
  }
  return lines;
}

export const HANDLE_IDS: HandleId[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function handlePoints(box: Rect): Record<HandleId, Point> {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  return {
    nw: { x: box.x, y: box.y },
    n: { x: cx, y: box.y },
    ne: { x: right, y: box.y },
    e: { x: right, y: cy },
    se: { x: right, y: bottom },
    s: { x: cx, y: bottom },
    sw: { x: box.x, y: bottom },
    w: { x: box.x, y: cy },
  };
}

export const HANDLE_CURSORS: Record<HandleId, string> = {
  nw: "nwse-resize",
  n: "ns-resize",
  ne: "nesw-resize",
  e: "ew-resize",
  se: "nwse-resize",
  s: "ns-resize",
  sw: "nesw-resize",
  w: "ew-resize",
};

/** Resize from any of the 8 handles; the opposite edge stays anchored. */
export function resizeWithHandle(origin: BoardItem, handle: HandleId, dx: number, dy: number): BoardItem {
  const box = { x: origin.x, y: origin.y, w: origin.w, h: origin.h };
  if (origin.type === "stroke" && origin.points?.length) {
    const xs = origin.points.map((point) => point.x);
    const ys = origin.points.map((point) => point.y);
    box.x = Math.min(...xs);
    box.y = Math.min(...ys);
    box.w = Math.max(1, Math.max(...xs) - box.x);
    box.h = Math.max(1, Math.max(...ys) - box.y);
  }
  const minW = origin.type === "text" ? 60 : 40;
  const minH = origin.type === "text" ? 24 : 40;
  let { x, y, w, h } = box;
  if (handle.includes("e")) w = box.w + dx;
  if (handle.includes("w")) { x = box.x + dx; w = box.w - dx; }
  if (handle.includes("s")) h = box.h + dy;
  if (handle.includes("n")) { y = box.y + dy; h = box.h - dy; }
  if (w < minW) { if (handle.includes("w")) x = box.x + box.w - minW; w = minW; }
  if (h < minH) { if (handle.includes("n")) y = box.y + box.h - minH; h = minH; }
  if (origin.type !== "stroke" || !origin.points?.length) {
    return { ...origin, x, y, w, h };
  }
  const scaleX = w / box.w;
  const scaleY = h / box.h;
  return {
    ...origin,
    x,
    y,
    w,
    h,
    points: origin.points.map((point) => ({
      x: x + (point.x - box.x) * scaleX,
      y: y + (point.y - box.y) * scaleY,
    })),
  };
}

export interface AlignmentResult {
  dx: number;
  dy: number;
  guides: import("./board-model.js").Guide[];
}

/** Snap moving items to edges/centers of static items; returns guides to draw. */
export function computeAlignment(
  moving: BoardItem[],
  statics: BoardItem[],
  threshold: number,
): AlignmentResult {
  let bestX: { diff: number; at: number } | null = null;
  let bestY: { diff: number; at: number } | null = null;
  const movingBoxes = moving.map((item) => ({ item, box: itemBounds(item) }));
  const staticBoxes = statics.map((item) => ({ item, box: itemBounds(item) }));

  for (const { box } of movingBoxes) {
    const mxs = [box.x, box.x + box.w / 2, box.x + box.w];
    const mys = [box.y, box.y + box.h / 2, box.y + box.h];
    for (const other of staticBoxes) {
      const sxs = [other.box.x, other.box.x + other.box.w / 2, other.box.x + other.box.w];
      const sys = [other.box.y, other.box.y + other.box.h / 2, other.box.y + other.box.h];
      for (const mv of mxs) for (const sv of sxs) {
        const diff = sv - mv;
        if (Math.abs(diff) <= threshold && (!bestX || Math.abs(diff) < Math.abs(bestX.diff))) bestX = { diff, at: sv };
      }
      for (const mv of mys) for (const sv of sys) {
        const diff = sv - mv;
        if (Math.abs(diff) <= threshold && (!bestY || Math.abs(diff) < Math.abs(bestY.diff))) bestY = { diff, at: sv };
      }
    }
  }

  const dx = bestX?.diff ?? 0;
  const dy = bestY?.diff ?? 0;
  const guides: import("./board-model.js").Guide[] = [];
  if (bestX) {
    const involved = [...movingBoxes, ...staticBoxes].filter(({ box }) =>
      [box.x, box.x + box.w / 2, box.x + box.w].some((value) => Math.abs(value + dx - bestX!.at) < 0.5),
    );
    guides.push({
      axis: "x",
      at: bestX.at,
      from: Math.min(...involved.map(({ box }) => box.y)) - 12,
      to: Math.max(...involved.map(({ box }) => box.y + box.h)) + 12,
    });
  }
  if (bestY) {
    const involved = [...movingBoxes, ...staticBoxes].filter(({ box }) =>
      [box.y, box.y + box.h / 2, box.y + box.h].some((value) => Math.abs(value + dy - bestY!.at) < 0.5),
    );
    guides.push({
      axis: "y",
      at: bestY.at,
      from: Math.min(...involved.map(({ box }) => box.x)) - 12,
      to: Math.max(...involved.map(({ box }) => box.x + box.w)) + 12,
    });
  }
  return { dx, dy, guides };
}

function itemBounds(item: BoardItem): Rect {
  if (item.type === "stroke" && item.points?.length) {
    const xs = item.points.map((point) => point.x);
    const ys = item.points.map((point) => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

export type AlignMode = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";

export function alignPatches(items: BoardItem[], mode: AlignMode): Array<{ id: string; patch: { x?: number; y?: number } }> {
  if (items.length < 2) return [];
  const boxes = items.map((item) => ({ item, box: itemBounds(item) }));
  const minX = Math.min(...boxes.map(({ box }) => box.x));
  const maxX = Math.max(...boxes.map(({ box }) => box.x + box.w));
  const minY = Math.min(...boxes.map(({ box }) => box.y));
  const maxY = Math.max(...boxes.map(({ box }) => box.y + box.h));
  return boxes.map(({ item, box }) => {
    switch (mode) {
      case "left": return { id: item.id, patch: { x: item.x + (minX - box.x) } };
      case "centerX": return { id: item.id, patch: { x: item.x + ((minX + maxX) / 2 - (box.x + box.w / 2)) } };
      case "right": return { id: item.id, patch: { x: item.x + (maxX - (box.x + box.w)) } };
      case "top": return { id: item.id, patch: { y: item.y + (minY - box.y) } };
      case "centerY": return { id: item.id, patch: { y: item.y + ((minY + maxY) / 2 - (box.y + box.h / 2)) } };
      case "bottom": return { id: item.id, patch: { y: item.y + (maxY - (box.y + box.h)) } };
    }
  });
}

export function distributePatches(items: BoardItem[], axis: "h" | "v"): Array<{ id: string; patch: { x?: number; y?: number } }> {
  if (items.length < 3) return [];
  const boxes = items
    .map((item) => ({ item, box: itemBounds(item) }))
    .sort((a, b) => (axis === "h" ? a.box.x - b.box.x : a.box.y - b.box.y));
  const first = boxes[0].box;
  const last = boxes[boxes.length - 1].box;
  const span = axis === "h" ? last.x + last.w - first.x : last.y + last.h - first.y;
  const total = boxes.reduce((sum, { box }) => sum + (axis === "h" ? box.w : box.h), 0);
  const gap = (span - total) / (boxes.length - 1);
  let cursor = axis === "h" ? first.x : first.y;
  return boxes.map(({ item, box }, index) => {
    const patch = index === 0 || index === boxes.length - 1
      ? {}
      : axis === "h"
        ? { x: item.x + (cursor - box.x) }
        : { y: item.y + (cursor - box.y) };
    cursor += (axis === "h" ? box.w : box.h) + gap;
    return { id: item.id, patch };
  });
}

export type ZAction = "front" | "back" | "forward" | "backward";

/** Reorder by swapping positions in the paint order, then renumber z. */
export function zOrderPatches(all: BoardItem[], ids: string[], action: ZAction): Array<{ id: string; patch: { z: number } }> {
  const sorted = [...all].sort((a, b) => {
    const rankA = a.z === undefined ? 0 : 1;
    const rankB = b.z === undefined ? 0 : 1;
    return rankA - rankB || (a.z ?? a.createdAt) - (b.z ?? b.createdAt) || a.createdAt - b.createdAt;
  });
  const selected = new Set(ids);
  let order = sorted.map((item) => item.id);
  if (action === "front") {
    order = [...order.filter((id) => !selected.has(id)), ...order.filter((id) => selected.has(id))];
  } else if (action === "back") {
    order = [...order.filter((id) => selected.has(id)), ...order.filter((id) => !selected.has(id))];
  } else if (action === "forward") {
    for (let i = order.length - 2; i >= 0; i -= 1) {
      if (selected.has(order[i]) && !selected.has(order[i + 1])) {
        [order[i], order[i + 1]] = [order[i + 1], order[i]];
      }
    }
  } else {
    for (let i = 1; i < order.length; i += 1) {
      if (selected.has(order[i]) && !selected.has(order[i - 1])) {
        [order[i], order[i - 1]] = [order[i - 1], order[i]];
      }
    }
  }
  const byId = new Map(sorted.map((item) => [item.id, item]));
  const patches: Array<{ id: string; patch: { z: number } }> = [];
  order.forEach((id, index) => {
    const item = byId.get(id)!;
    const z = index + 1;
    if ((item.z ?? 0) !== z) patches.push({ id, patch: { z } });
  });
  return patches;
}
