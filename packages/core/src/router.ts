import type { ConnectorSide, Point } from "./types.js";
import { inflate, pointInRect, simplify, type Rect } from "./geometry.js";

const BEND_PENALTY = 28;
const SIDE_DIR: Record<ConnectorSide, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

function fallbackRoute(start: Point, end: Point): Point[] {
  const dx = Math.abs(end.x - start.x);
  const dy = Math.abs(end.y - start.y);
  if (dx >= dy) {
    const mid = start.x + (end.x - start.x) / 2;
    return [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end];
  }
  const mid = start.y + (end.y - start.y) / 2;
  return [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
}

/**
 * Obstacle-aware orthogonal router: Dijkstra over the grid induced by obstacle
 * boundaries, with a bend penalty. Ports escape their own node along the given
 * side before entering the free-space grid.
 */
export function routeOrthogonal(
  start: Point,
  startSide: ConnectorSide,
  end: Point,
  endSide: ConnectorSide,
  obstacles: Rect[],
  margin = 14,
): Point[] {
  const boxes = obstacles.map((rect) => inflate(rect, margin));
  const escape = margin + 6;
  const sDir = SIDE_DIR[startSide];
  const eDir = SIDE_DIR[endSide];
  const sOut: Point = { x: start.x + sDir.x * escape, y: start.y + sDir.y * escape };
  const eOut: Point = { x: end.x + eDir.x * escape, y: end.y + eDir.y * escape };

  const xs = [...new Set([sOut.x, eOut.x, ...boxes.flatMap((b) => [b.x, b.x + b.w])])].sort((a, b) => a - b);
  const ys = [...new Set([sOut.y, eOut.y, ...boxes.flatMap((b) => [b.y, b.y + b.h])])].sort((a, b) => a - b);
  const xi = new Map(xs.map((value, index) => [value, index]));
  const yi = new Map(ys.map((value, index) => [value, index]));
  const W = xs.length;
  const H = ys.length;

  const free = (i: number, j: number): boolean => {
    const point = { x: xs[i], y: ys[j] };
    return !boxes.some((box) => pointInRect(point, box));
  };
  const clearSegment = (i1: number, j1: number, i2: number, j2: number): boolean => {
    const mid = { x: (xs[i1] + xs[i2]) / 2, y: (ys[j1] + ys[j2]) / 2 };
    return !boxes.some((box) => pointInRect(mid, box));
  };

  const si = xi.get(sOut.x)!;
  const sj = yi.get(sOut.y)!;
  const ei = xi.get(eOut.x)!;
  const ej = yi.get(eOut.y)!;
  if (!free(si, sj) || !free(ei, ej)) return simplify([start, ...fallbackRoute(sOut, eOut).slice(1, -1), end]);

  // state = (i, j, axis) axis 0=horizontal arrival, 1=vertical arrival, 2=start
  const key = (i: number, j: number, axis: number) => (i * H + j) * 3 + axis;
  const dist = new Map<number, number>();
  const prev = new Map<number, number>();
  const heap: Array<{ cost: number; state: number }> = [];
  const push = (cost: number, state: number) => {
    heap.push({ cost, state });
    let child = heap.length - 1;
    while (child > 0) {
      const parent = (child - 1) >> 1;
      if (heap[parent].cost <= heap[child].cost) break;
      [heap[parent], heap[child]] = [heap[child], heap[parent]];
      child = parent;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let parent = 0;
      for (;;) {
        const left = parent * 2 + 1;
        const right = left + 1;
        let smallest = parent;
        if (left < heap.length && heap[left].cost < heap[smallest].cost) smallest = left;
        if (right < heap.length && heap[right].cost < heap[smallest].cost) smallest = right;
        if (smallest === parent) break;
        [heap[parent], heap[smallest]] = [heap[smallest], heap[parent]];
        parent = smallest;
      }
    }
    return top;
  };

  const startState = key(si, sj, 2);
  dist.set(startState, 0);
  push(0, startState);
  let goalState = -1;

  while (heap.length) {
    const { cost, state } = pop();
    if (cost > (dist.get(state) ?? Infinity)) continue;
    const axis = state % 3;
    const cell = (state - axis) / 3;
    const i = Math.floor(cell / H);
    const j = cell % H;
    if (i === ei && j === ej) {
      goalState = state;
      break;
    }
    const neighbors: Array<[number, number, number]> = [];
    if (i > 0) neighbors.push([i - 1, j, 0]);
    if (i < W - 1) neighbors.push([i + 1, j, 0]);
    if (j > 0) neighbors.push([i, j - 1, 1]);
    if (j < H - 1) neighbors.push([i, j + 1, 1]);
    for (const [ni, nj, naxis] of neighbors) {
      if (!free(ni, nj) || !clearSegment(i, j, ni, nj)) continue;
      const step = Math.abs(xs[ni] - xs[i]) + Math.abs(ys[nj] - ys[j]);
      const bend = axis !== 2 && axis !== naxis ? BEND_PENALTY : 0;
      const nextCost = cost + step + bend;
      const nextState = key(ni, nj, naxis);
      if (nextCost < (dist.get(nextState) ?? Infinity)) {
        dist.set(nextState, nextCost);
        prev.set(nextState, state);
        push(nextCost, nextState);
      }
    }
  }

  if (goalState < 0) return simplify([start, ...fallbackRoute(sOut, eOut).slice(1, -1), end]);

  const path: Point[] = [];
  let cursor = goalState;
  while (cursor !== startState) {
    const axis = cursor % 3;
    const cell = (cursor - axis) / 3;
    path.push({ x: xs[Math.floor(cell / H)], y: ys[cell % H] });
    cursor = prev.get(cursor)!;
  }
  path.push(sOut);
  path.reverse();
  return simplify([start, ...path, end]);
}
