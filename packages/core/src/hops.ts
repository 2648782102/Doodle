import type { Point } from "./types.js";
import { segmentCrossing } from "./geometry.js";

/**
 * Line hops: at every crossing the "under" line (deterministic pick) gets a hop
 * point so renderers can leave a small gap there — the standard engineering
 * drawing convention that keeps dense crossings readable.
 */
export function computeHops(routes: Map<string, Point[]>): Map<string, Point[]> {
  const keys = [...routes.keys()].sort();
  const hops = new Map<string, Point[]>();
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const a = routes.get(keys[i])!;
      const b = routes.get(keys[j])!;
      const under = keys[j];
      for (let p = 0; p < a.length - 1; p += 1) {
        for (let q = 0; q < b.length - 1; q += 1) {
          // near-parallel crossings read badly with a hop
          const ax = a[p + 1].x - a[p].x;
          const ay = a[p + 1].y - a[p].y;
          const bx = b[q + 1].x - b[q].x;
          const by = b[q + 1].y - b[q].y;
          const cos = Math.abs(ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
          if (cos > 0.87) continue;
          const point = segmentCrossing(a[p], a[p + 1], b[q], b[q + 1]);
          if (!point) continue;
          const existing = hops.get(under) ?? [];
          if (existing.length >= 4) continue;
          if (existing.some((hop) => Math.hypot(hop.x - point.x, hop.y - point.y) < 28)) continue;
          hops.set(under, [...existing, point]);
        }
      }
    }
  }
  return hops;
}

/** Split a polyline into visible runs, leaving a gap of `size` px around each hop. */
export function splitAtHops(points: Point[], hops: Point[] | undefined, size = 6): Point[][] {
  if (!hops?.length || points.length < 2) return [points];
  const runs: Point[][] = [];
  let current: Point[] = [points[0]];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const cuts: number[] = [];
    for (const hop of hops) {
      const t = ((hop.x - a.x) * (b.x - a.x) + (hop.y - a.y) * (b.y - a.y)) / (length * length);
      if (t <= 0 || t >= 1) continue;
      const px = a.x + t * (b.x - a.x);
      const py = a.y + t * (b.y - a.y);
      if (Math.hypot(px - hop.x, py - hop.y) > 1) continue;
      cuts.push(t);
    }
    cuts.sort((x, y) => x - y);
    for (const t of cuts) {
      const gap = size / length;
      const before = Math.max(0, t - gap);
      const after = Math.min(1, t + gap);
      current.push({ x: a.x + before * (b.x - a.x), y: a.y + before * (b.y - a.y) });
      runs.push(current);
      current = [{ x: a.x + after * (b.x - a.x), y: a.y + after * (b.y - a.y) }];
    }
    current.push(b);
  }
  runs.push(current);
  return runs.filter((run) => run.length >= 2);
}
