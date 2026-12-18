import type { BoardItem, Point } from "./types.js";
import { collinearOverlap, crossingPoints, polylineHitsRect, type Rect } from "./geometry.js";

/** Connector geometry: the explicit route, or the bounding box diagonal for legacy-free manual lines. */
export function routeOf(item: BoardItem): Point[] {
  return item.route?.length ? item.route : [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
}

export function isNodeItem(item: BoardItem): boolean {
  return item.type !== "line" && item.type !== "stroke" && item.type !== "frame" && item.type !== "text";
}

export function itemBounds(item: BoardItem): Rect {
  if (item.type === "stroke" && item.points?.length) {
    const xs = item.points.map((point) => point.x);
    const ys = item.points.map((point) => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  if (item.type === "line") {
    const points = routeOf(item);
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

export interface LinePair {
  a: BoardItem;
  b: BoardItem;
  points: Point[];
}

export interface LineAnalysis {
  /** connectors that participate in geometry (they have a start endpoint) */
  lines: BoardItem[];
  crossings: LinePair[];
  overlaps: Array<{ a: BoardItem; b: BoardItem }>;
  through: Array<{ line: BoardItem; node: BoardItem }>;
}

/**
 * One geometric pass shared by metrics and diagnosis, so the two can never disagree.
 * Only connectors with endpoints are analysed; decorative lines stay out.
 */
export function analyzeLines(items: BoardItem[]): LineAnalysis {
  const lines = items.filter((item) => item.type === "line" && item.startItemId);
  const nodes = items.filter(isNodeItem);
  const crossings: LinePair[] = [];
  const overlaps: Array<{ a: BoardItem; b: BoardItem }> = [];
  const through: Array<{ line: BoardItem; node: BoardItem }> = [];

  for (let i = 0; i < lines.length; i += 1) {
    const a = lines[i];
    const routeA = routeOf(a);
    for (let j = i + 1; j < lines.length; j += 1) {
      const b = lines[j];
      const points = crossingPoints(routeA, routeOf(b));
      if (points.length) crossings.push({ a, b, points });
      if (collinearOverlap(routeA, routeOf(b)) >= 24) overlaps.push({ a, b });
    }
  }

  for (const line of lines) {
    const route = routeOf(line);
    for (const node of nodes) {
      if (node.id === line.startItemId || node.id === line.endItemId) continue;
      if (polylineHitsRect(route, { x: node.x, y: node.y, w: node.w, h: node.h })) through.push({ line, node });
    }
  }

  return { lines, crossings, overlaps, through };
}