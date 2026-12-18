import type { Point } from "./types.js";
import { polylinesCross, polylineHitsRect, type Rect } from "./geometry.js";

const STEP = 6;
const MIN_OVERLAP = 24;

function segmentOverlap(a1: Point, a2: Point, b1: Point, b2: Point): { length: number; horizontal: boolean } {
  if (a1.y === a2.y && b1.y === b2.y && a1.y === b1.y) {
    const length = Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x)) - Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x));
    return { length, horizontal: true };
  }
  if (a1.x === a2.x && b1.x === b2.x && a1.x === b1.x) {
    const length = Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y)) - Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y));
    return { length, horizontal: false };
  }
  return { length: 0, horizontal: false };
}

/** Longest collinear overlap between two polylines. */
function overlapLength(p: Point[], q: Point[]): number {
  let best = 0;
  for (let i = 0; i < p.length - 1; i += 1) {
    for (let j = 0; j < q.length - 1; j += 1) {
      const { length } = segmentOverlap(p[i], p[i + 1], q[j], q[j + 1]);
      if (length > best) best = length;
    }
  }
  return best;
}

function overlappingSegments(target: Point[], other: Point[]): Array<{ index: number; horizontal: boolean }> {
  const found: Array<{ index: number; horizontal: boolean }> = [];
  for (let i = 0; i < target.length - 1; i += 1) {
    for (let j = 0; j < other.length - 1; j += 1) {
      const { length, horizontal } = segmentOverlap(target[i], target[i + 1], other[j], other[j + 1]);
      if (length >= MIN_OVERLAP) found.push({ index: i, horizontal });
    }
  }
  return found;
}

function shift(points: Point[], index: number, delta: number, horizontal: boolean): Point[] {
  const next = points.map((point) => ({ ...point }));
  if (horizontal) {
    next[index].y += delta;
    next[index + 1].y += delta;
  } else {
    next[index].x += delta;
    next[index + 1].x += delta;
  }
  return next;
}

/**
 * Nudge collinear overlapping segments apart, but only when the move adds no
 * crossing and reduces the overlap — crossings never increase.
 */
export function separateOverlaps(routes: Map<string, Point[]>, obstacles: Rect[] = [], maxPasses = 40): Map<string, Point[]> {
  const entries = [...routes.entries()].map(([key, points]) => ({ key, points: points.map((point) => ({ ...point })) }));
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let changed = false;
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const a = entries[i];
        const b = entries[j];
        const before = overlapLength(a.points, b.points);
        if (before < MIN_OVERLAP) continue;
        const others = entries.filter((_, index) => index !== i && index !== j).map((entry) => entry.points);
        let applied = false;
        for (const [target, other] of [[b, a], [a, b]] as const) {
          for (const segment of overlappingSegments(target.points, other.points)) {
            for (const delta of [STEP, -STEP]) {
              const candidate = shift(target.points, segment.index, delta, segment.horizontal);
              // never push a segment into a node
              if (obstacles.some((rect) => polylineHitsRect(candidate, rect))) continue;
              if (overlapLength(candidate, other.points) >= before) continue;
              if (polylinesCross(candidate, other.points)) continue;
              if (others.some((route) => polylinesCross(candidate, route))) continue;
              if (others.some((route) => overlapLength(candidate, route) >= MIN_OVERLAP)) continue;
              target.points = candidate;
              applied = true;
              changed = true;
              break;
            }
            if (applied) break;
          }
          if (applied) break;
        }
      }
    }
    if (!changed) break;
  }
  const out = new Map<string, Point[]>();
  for (const entry of entries) out.set(entry.key, entry.points);
  return out;
}

export { overlapLength };
