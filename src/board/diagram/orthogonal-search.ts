/**
 * A* over the rectilinear Hanan grid.
 *
 * `orthogonal.ts` owns the meaning of a route (ports, clearance, block tests);
 * this module owns only the search over the grid it builds. Keeping the search
 * separate makes both files small enough to reason about and lets the graph
 * construction stay in one place.
 */

import type { BoardPoint } from "../model/types.js";

/** Cost of one 90-degree turn, in canvas units. */
export const BEND_COST = 26;

export interface Grid {
  xs: number[];
  ys: number[];
  index: Map<string, number>;
  /** Openness of the edge between two adjacent grid points, by key. */
  open: Map<string, boolean>;
}

export function key(x: number, y: number): string {
  return `${x},${y}`;
}

interface HeapEntry {
  state: string;
  cost: number;
  estimate: number;
}

/** Binary heap; ties broken by insertion order for determinism. */
class Heap {
  private items: Array<HeapEntry & { order: number }> = [];
  private counter = 0;

  push(entry: HeapEntry): void {
    this.items.push({ ...entry, order: this.counter++ });
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.before(this.items[index], this.items[parent])) {
        [this.items[index], this.items[parent]] = [this.items[parent], this.items[index]];
        index = parent;
      } else break;
    }
  }

  pop(): HeapEntry | undefined {
    const first = this.items[0];
    const last = this.items.pop();
    if (this.items.length && last) {
      this.items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.items.length && this.before(this.items[left], this.items[smallest])) smallest = left;
        if (right < this.items.length && this.before(this.items[right], this.items[smallest])) smallest = right;
        if (smallest === index) break;
        [this.items[index], this.items[smallest]] = [this.items[smallest], this.items[index]];
        index = smallest;
      }
    }
    return first;
  }

  get size(): number {
    return this.items.length;
  }

  private before(a: HeapEntry & { order: number }, b: HeapEntry & { order: number }): boolean {
    return a.estimate < b.estimate || (a.estimate === b.estimate && a.order < b.order);
  }
}

export type Side = "left" | "right" | "top" | "bottom";

/**
 * A* over grid points, with direction in the state so a turn can cost more.
 *
 * The start and goal are fixed escape points (one per side pair); the caller
 * tries the four sides and keeps the cheapest complete path, which is what
 * keeps an arrow leaving the side that faces its target.
 */
export function search(
  grid: Grid,
  start: BoardPoint,
  goal: BoardPoint,
  startSide: Side,
): BoardPoint[] | undefined {
  /*
   * Snap the escape points onto the grid. They were added as candidates, so an
   * exact match exists unless two boxes share an edge exactly; rounding keeps
   * that case working instead of returning no route.
   */
  const snap = (point: BoardPoint): BoardPoint => ({
    x: grid.xs.reduce((best, value) => (Math.abs(value - point.x) < Math.abs(best - point.x) ? value : best), grid.xs[0]),
    y: grid.ys.reduce((best, value) => (Math.abs(value - point.y) < Math.abs(best - point.y) ? value : best), grid.ys[0]),
  });
  const from = snap(start);
  const to = snap(goal);
  const goalId = key(to.x, to.y);
  const initial = key(from.x, from.y);
  const h = (point: BoardPoint): number => Math.abs(point.x - to.x) + Math.abs(point.y - to.y);
  const best = new Map<string, number>();
  const cameFrom = new Map<string, string>();
  const heap = new Heap();
  const dirs: Array<{ dx: number; dy: number; side: Side }> = [
    { dx: 1, dy: 0, side: "right" },
    { dx: -1, dy: 0, side: "left" },
    { dx: 0, dy: 1, side: "bottom" },
    { dx: 0, dy: -1, side: "top" },
  ];
  const stateKey = (id: string, side: Side): string => `${id}:${side}`;
  for (const dir of dirs) {
    if (dir.side !== startSide) continue;
    const state = stateKey(initial, dir.side);
    best.set(state, 0);
    heap.push({ state, cost: 0, estimate: h(from) });
  }
  if (heap.size === 0) {
    best.set(stateKey(initial, startSide), 0);
    heap.push({ state: stateKey(initial, startSide), cost: 0, estimate: h(from) });
  }
  const pointOf = (id: string): BoardPoint => {
    const index = grid.index.get(id)!;
    const yi = index % grid.ys.length;
    const xi = (index - yi) / grid.ys.length;
    return { x: grid.xs[xi], y: grid.ys[yi] };
  };
  let found: { state: string; cost: number } | undefined;
  let guard = 0;
  while (heap.size && guard++ < 200_000) {
    const entry = heap.pop()!;
    if (entry.cost !== best.get(entry.state)) continue;
    const [id, side] = entry.state.split(":") as [string, Side];
    if (id === goalId) {
      if (!found || entry.cost < found.cost) found = { state: entry.state, cost: entry.cost };
      break;
    }
    const point = pointOf(id);
    const xi = grid.xs.indexOf(point.x);
    const yi = grid.ys.indexOf(point.y);
    for (const dir of dirs) {
      const nx = xi + dir.dx;
      const ny = yi + dir.dy;
      if (nx < 0 || ny < 0 || nx >= grid.xs.length || ny >= grid.ys.length) continue;
      const nextPoint = { x: grid.xs[nx], y: grid.ys[ny] };
      const nextId = key(nextPoint.x, nextPoint.y);
      const segment = id < nextId ? `${id}|${nextId}` : `${nextId}|${id}`;
      if (!grid.open.get(segment)) continue;
      const step = Math.abs(nextPoint.x - point.x) + Math.abs(nextPoint.y - point.y);
      const cost = entry.cost + step + (dir.side === side ? 0 : BEND_COST);
      const nextState = stateKey(nextId, dir.side);
      if (cost >= (best.get(nextState) ?? Infinity)) continue;
      best.set(nextState, cost);
      cameFrom.set(nextState, entry.state);
      heap.push({ state: nextState, cost, estimate: cost + h(nextPoint) });
    }
  }
  if (!found) return undefined;
  const path: BoardPoint[] = [];
  let cursor: string | undefined = found.state;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    path.push(pointOf(cursor.split(":")[0]));
    cursor = cameFrom.get(cursor);
  }
  path.reverse();
  return path.length >= 2 ? path : undefined;
}
