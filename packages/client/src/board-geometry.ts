import type { BoardItem, ConnectorSide, Point } from "@doodle/contracts";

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
