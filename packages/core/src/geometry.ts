import type { Point } from "./types.js";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function inflate(rect: Rect, margin: number): Rect {
  return { x: rect.x - margin, y: rect.y - margin, w: rect.w + margin * 2, h: rect.h + margin * 2 };
}

export function pointInRect(point: Point, rect: Rect): boolean {
  return point.x > rect.x && point.x < rect.x + rect.w && point.y > rect.y && point.y < rect.y + rect.h;
}

/** Proper segment/rect intersection (touching the boundary does not count). */
export function segmentHitsRect(a: Point, b: Point, rect: Rect): boolean {
  if (pointInRect(a, rect) || pointInRect(b, rect)) return true;
  const corners: Point[] = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.w, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h },
    { x: rect.x, y: rect.y + rect.h },
  ];
  for (let i = 0; i < 4; i += 1) {
    if (segmentsCross(a, b, corners[i], corners[(i + 1) % 4])) return true;
  }
  return false;
}

function ccw(a: Point, b: Point, c: Point): number {
  return (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
}

/** Proper crossing of two segments (shared endpoints / collinear touch do not count). */
export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = ccw(a, b, c);
  const d2 = ccw(a, b, d);
  const d3 = ccw(c, d, a);
  const d4 = ccw(c, d, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Intersection point of two properly crossing segments. */
export function segmentCrossing(a: Point, b: Point, c: Point, d: Point): Point | null {
  const denominator = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (denominator === 0) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / denominator;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / denominator;
  if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

/**
 * All proper crossing points of two polylines, ignoring crossings that happen
 * right at a shared endpoint (chained edges meeting at a node port).
 */
export function crossingPoints(p: Point[], q: Point[], tolerance = 10): Point[] {
  const found: Point[] = [];
  const endpoints = [p[0], p[p.length - 1], q[0], q[q.length - 1]];
  for (let i = 0; i < p.length - 1; i += 1) {
    for (let j = 0; j < q.length - 1; j += 1) {
      const point = segmentCrossing(p[i], p[i + 1], q[j], q[j + 1]);
      if (!point) continue;
      if (endpoints.some((end) => end && Math.hypot(end.x - point.x, end.y - point.y) <= tolerance)) continue;
      found.push(point);
    }
  }
  return found;
}

export type EdgeMarker = "arrow" | "generalization" | "composition" | "aggregation";

/** Polygon for a line-end marker. Triangles sit at the end, diamonds at the start. */
export function markerShape(points: Point[], marker: EdgeMarker, size = 12): Point[] {
  const atEnd = marker === "arrow" || marker === "generalization";
  const tip = atEnd ? points[points.length - 1] : points[0];
  const neighbour = atEnd ? points[points.length - 2] ?? { x: tip.x - 1, y: tip.y } : points[1] ?? { x: tip.x + 1, y: tip.y };
  const angle = Math.atan2(tip.y - neighbour.y, tip.x - neighbour.x);
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const perpX = Math.cos(angle + Math.PI / 2);
  const perpY = Math.sin(angle + Math.PI / 2);
  const at = (along: number, side: number): Point => ({ x: tip.x - dirX * along + perpX * side, y: tip.y - dirY * along + perpY * side });
  if (marker === "arrow" || marker === "generalization") {
    return [tip, at(size, size / 2), at(size, -size / 2)];
  }
  // diamond: tip at the node, body along the line
  return [tip, at(size / 2, size / 2.4), at(size, 0), at(size / 2, -size / 2.4)];
}

export function polylinesCross(p: Point[], q: Point[]): boolean {
  for (let i = 0; i < p.length - 1; i += 1) {
    for (let j = 0; j < q.length - 1; j += 1) {
      if (segmentsCross(p[i], p[i + 1], q[j], q[j + 1])) return true;
    }
  }
  return false;
}

export function polylineHitsRect(points: Point[], rect: Rect): boolean {
  for (let i = 0; i < points.length - 1; i += 1) {
    if (segmentHitsRect(points[i], points[i + 1], rect)) return true;
  }
  return false;
}

/** Drop collinear middle points. */
export function simplify(points: Point[]): Point[] {
  if (points.length <= 2) return points;
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = out[out.length - 1];
    const b = points[i];
    const c = points[i + 1];
    const collinear = (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
    if (!collinear) out.push(b);
  }
  out.push(points[points.length - 1]);
  return out;
}

export function polylineLength(points: Point[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  return total;
}

/** Longest shared collinear (axis-aligned) overlap between two polylines, in px. */
export function collinearOverlap(p: Point[], q: Point[]): number {
  let best = 0;
  for (let i = 0; i < p.length - 1; i += 1) {
    for (let j = 0; j < q.length - 1; j += 1) {
      const a1 = p[i];
      const a2 = p[i + 1];
      const b1 = q[j];
      const b2 = q[j + 1];
      if (a1.x === a2.x && b1.x === b2.x && a1.x === b1.x) {
        const overlap = Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y)) - Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y));
        if (overlap > best) best = overlap;
      } else if (a1.y === a2.y && b1.y === b2.y && a1.y === b1.y) {
        const overlap = Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x)) - Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x));
        if (overlap > best) best = overlap;
      }
    }
  }
  return best;
}

/** How much longer a route is than the straight line between its ends. */
export function detourLength(points: Point[]): number {
  if (points.length < 2) return 0;
  const first = points[0];
  const last = points[points.length - 1];
  return polylineLength(points) - Math.hypot(last.x - first.x, last.y - first.y);
}

/** Length of the longest straight run in a polyline. */
export function longestSegment(points: Point[]): number {
  let best = 0;
  for (let index = 1; index < points.length; index += 1) {
    best = Math.max(best, Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
  }
  return best;
}

/** Midpoint of the longest segment — a stable, readable label anchor. */
export function labelAnchor(points: Point[]): Point {
  let best = points[0];
  let bestLen = -1;
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    if (len > bestLen) {
      bestLen = len;
      best = { x: (points[i].x + points[i + 1].x) / 2, y: (points[i].y + points[i + 1].y) / 2 };
    }
  }
  return best;
}
