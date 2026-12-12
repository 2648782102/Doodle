/**
 * Obstacle-avoiding orthogonal connector routing.
 *
 * Build the Hanan grid (the x and y lines through every obstacle's expanded
 * corners), mark the grid edges that cross a card, and run A* with a bend
 * penalty. Shortest path, no crossings, deterministic.
 *
 * Pure: no clocks, no randomness, no scene state.
 */

import type { BoardPoint } from "../model/types.js";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RouteRequest {
  id: string;
  from: Rect;
  to: Rect;
}

/** Clearance kept between a connector and a card. */
const CLEARANCE = 12;
/** A port is a short stub off the card; the grid starts at its end. */
const STUB = 14;

const SIDES = ["left", "right", "top", "bottom"] as const;
const STEP: Record<Side, BoardPoint> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

function port(box: Rect, side: Side, offset = 0): BoardPoint {
  switch (side) {
    case "left": return { x: box.x, y: box.y + box.h / 2 + offset };
    case "right": return { x: box.x + box.w, y: box.y + box.h / 2 + offset };
    case "top": return { x: box.x + box.w / 2 + offset, y: box.y };
    default: return { x: box.x + box.w / 2 + offset, y: box.y + box.h };
  }
}

function escape(point: BoardPoint, side: Side): BoardPoint {
  return { x: point.x + STEP[side].x * STUB, y: point.y + STEP[side].y * STUB };
}

function inflate(box: Rect): Rect {
  return { x: box.x - CLEARANCE, y: box.y - CLEARANCE, w: box.w + CLEARANCE * 2, h: box.h + CLEARANCE * 2 };
}

/** True when the open segment passes through the box's interior. */
function cuts(a: BoardPoint, b: BoardPoint, box: Rect): boolean {
  const left = Math.max(Math.min(a.x, b.x), box.x);
  const right = Math.min(Math.max(a.x, b.x), box.x + box.w);
  const top = Math.max(Math.min(a.y, b.y), box.y);
  const bottom = Math.min(Math.max(a.y, b.y), box.y + box.h);
  if (left > right || top > bottom) return false;
  // A segment that lies exactly on the boundary is allowed; one crossing the
  // interior is not.
  return (a.x === b.x)
    ? left < right && top < bottom && a.x > box.x && a.x < box.x + box.w
    // A horizontal segment has no thickness on y: its overlap is decided by
    // the x interval *and* whether its y lies strictly inside the box. The
    // earlier `top < bottom` test was always false here, so every card was
    // treated as transparent and the route ran straight through it.
    : left < right && a.y > box.y && a.y < box.y + box.h;
}

function buildGrid(requests: RouteRequest[], blockers: Rect[]): Grid {
  const xs = new Set<number>();
  const ys = new Set<number>();
  for (const box of blockers) {
    const outer = inflate(box);
    xs.add(outer.x);
    xs.add(outer.x + outer.w);
    ys.add(outer.y);
    ys.add(outer.y + outer.h);
    xs.add(box.x + box.w / 2);
    ys.add(box.y + box.h / 2);
  }
  const all = requests.flatMap((request) => [request.from, request.to]);
  for (const box of all) {
    for (const side of SIDES) {
      const point = escape(port(box, side), side);
      xs.add(point.x);
      ys.add(point.y);
    }
  }
  const minY = Math.min(...[...ys], 0) - CLEARANCE * 3;
  const maxY = Math.max(...[...ys], 0) + CLEARANCE * 3;
  const minX = Math.min(...[...xs], 0) - CLEARANCE * 3;
  const maxX = Math.max(...[...xs], 0) + CLEARANCE * 3;
  xs.add(minX);
  xs.add(maxX);
  ys.add(minY);
  ys.add(maxY);
  /*
   * A gap between two columns needs its own corridor line, or a path has to
   * hug a card's edge the whole way instead of using the middle of the gutter.
   */
  const sortedX = [...xs].sort((a, b) => a - b);
  for (let index = 1; index < sortedX.length; index += 1) {
    const gap = sortedX[index] - sortedX[index - 1];
    if (gap > CLEARANCE * 2.5) xs.add(Math.round((sortedX[index] + sortedX[index - 1]) / 2));
  }
  const sortedY = [...ys].sort((a, b) => a - b);
  for (let index = 1; index < sortedY.length; index += 1) {
    const gap = sortedY[index] - sortedY[index - 1];
    if (gap > CLEARANCE * 2.5) ys.add(Math.round((sortedY[index] + sortedY[index - 1]) / 2));
  }
  const xList = [...xs].sort((a, b) => a - b);
  const yList = [...ys].sort((a, b) => a - b);
  const index = new Map<string, number>();
  xList.forEach((x, xi) => yList.forEach((y, yi) => index.set(key(x, y), xi * yList.length + yi)));
  const open = new Map<string, boolean>();
  const segmentKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (let xi = 0; xi < xList.length; xi += 1) {
    for (let yi = 0; yi < yList.length; yi += 1) {
      const here = { x: xList[xi], y: yList[yi] };
      if (xi + 1 < xList.length) {
        const next = { x: xList[xi + 1], y: yList[yi] };
        open.set(segmentKey(key(here.x, here.y), key(next.x, next.y)),
          !blockers.some((box) => cuts(here, next, inflate(box))));
      }
      if (yi + 1 < yList.length) {
        const next = { x: xList[xi], y: yList[yi + 1] };
        open.set(segmentKey(key(here.x, here.y), key(next.x, next.y)),
          !blockers.some((box) => cuts(here, next, inflate(box))));
      }
    }
  }
  return { xs: xList, ys: yList, index, open };
}

/** Collapse collinear middle points; a route should name only its turns. */
function simplify(points: BoardPoint[]): BoardPoint[] {
  const output: BoardPoint[] = [];
  for (const point of points) {
    const last = output.at(-1);
    if (last && last.x === point.x && last.y === point.y) continue;
    output.push(point);
    while (output.length >= 3) {
      const c = output[output.length - 1];
      const b = output[output.length - 2];
      const a = output[output.length - 3];
      const collinear = (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
      if (!collinear) break;
      output.splice(output.length - 2, 1);
    }
  }
  return output;
}

/**
 * Route one connector around every obstacle. The caller's port offset
 * separates siblings leaving the same side of the same card.
 */
export function routeAround(
  from: Rect,
  to: Rect,
  blockers: Rect[],
  startOffset = 0,
  endOffset = 0,
): BoardPoint[] {
  /*
   * Fast path: a shared centre line is the clearest possible connector.
   *
   * A* always found *a* legal path, but its bend penalty could prefer a detour
   * around a wide card over a straight line through the same rank, which is
   * how an ordinary chain grew an S-curve. If the direct horizontal or vertical
   * segment is clear, that is the answer.
   */
  const fromCentre = { x: from.x + from.w / 2, y: from.y + from.h / 2 + startOffset };
  const toCentre = { x: to.x + to.w / 2, y: to.y + to.h / 2 + endOffset };
  const sameRow = Math.abs(fromCentre.y - toCentre.y) < 0.5;
  const sameColumn = Math.abs(fromCentre.x - toCentre.x) < 0.5;
  if (sameRow) {
    // Edge to edge, never centre to centre: a stored route that starts inside
    // a card paints a line across its caption in SVG and in any export.
    const rightward = toCentre.x >= fromCentre.x;
    const start = { x: rightward ? from.x + from.w : from.x, y: fromCentre.y };
    const end = { x: rightward ? to.x : to.x + to.w, y: toCentre.y };
    if (blockers.every((box) => !cuts(start, end, inflate(box)))) {
      return [{ x: Math.round(start.x), y: Math.round(start.y) }, { x: Math.round(end.x), y: Math.round(end.y) }];
    }
  } else if (sameColumn) {
    const downward = toCentre.y >= fromCentre.y;
    const start = { x: fromCentre.x, y: downward ? from.y + from.h : from.y };
    const end = { x: toCentre.x, y: downward ? to.y : to.y + to.h };
    if (blockers.every((box) => !cuts(start, end, inflate(box)))) {
      return [{ x: Math.round(start.x), y: Math.round(start.y) }, { x: Math.round(end.x), y: Math.round(end.y) }];
    }
  }
  /*
   * A fan-out exits at its own offset but rejoins the centre line immediately.
   *
   * A* snaps both escape points onto the grid, so a 6px port offset became a
   * 3px jog in and out of the search. Separating only the first stub gives the
   * arrows distinct starts without the S-curve, and both still land on the
   * target's centre.
   */
  if (Math.abs(startOffset) > 0.5 && blockers.length === 0) {
    const rightward = toCentre.x >= fromCentre.x;
    const start = {
      x: rightward ? from.x + from.w : from.x,
      y: from.y + from.h / 2 + startOffset,
    };
    const rejoin = { x: start.x + (rightward ? 28 : -28), y: start.y };
    if (blockers.every((box) => !cuts(start, rejoin, inflate(box)))) {
      return [
        { x: Math.round(start.x), y: Math.round(start.y) },
        { x: Math.round(rejoin.x), y: Math.round(rejoin.y) },
        { x: Math.round(rejoin.x), y: Math.round(toCentre.y) },
        { x: Math.round(rightward ? to.x : to.x + to.w), y: Math.round(toCentre.y) },
      ];
    }
  }
  const grid = buildGrid([{ id: "edge", from, to }], blockers);
  let best: { points: BoardPoint[]; score: number } | undefined;
  for (const startSide of SIDES) {
    const startPort = port(from, startSide, startOffset);
    const start = escape(startPort, startSide);
    for (const endSide of SIDES) {
      const endPort = port(to, endSide, endOffset);
      const end = escape(endPort, endSide);
      /*
       * Entering from the side that faces the source avoids a visible U-turn at
       * the arrowhead. A same-side link is usually a sibling, so it is allowed
       * too; the path cost decides.
       */
      const path = search(grid, start, end, startSide);
      if (!path) continue;
      /*
       * The port carries a sibling offset that the grid snaps away, so joining
       * it directly to the first grid point can produce a 6px diagonal. Insert
       * the corner that keeps the first and last segments axis-aligned.
       */
      const joined = joinPorts(startPort, startSide, path, endPort, endSide);
      const points = simplify(joined);
      const length = points.slice(1).reduce((sum, point, index) => (
        sum + Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y)
      ), 0);
      const score = length + points.length * BEND_COST;
      if (!best || score < best.score) best = { points, score };
    }
  }
  return best?.points ?? [];
}

/**
 * Connect a port to the searched path without a diagonal seam: the grid snaps
 * a hand-placed port onto the nearest line, so one extra corner keeps every
 * segment orthogonal.
 */
function joinPorts(
  startPort: BoardPoint,
  startSide: Side,
  path: BoardPoint[],
  endPort: BoardPoint,
  endSide: Side,
): BoardPoint[] {
  const horizontalStart = startSide === "left" || startSide === "right";
  const horizontalEnd = endSide === "left" || endSide === "right";
  const points: BoardPoint[] = [startPort];
  if (path.length) {
    const first = path[0];
    if (horizontalStart && first.y !== startPort.y) {
      points.push({ x: first.x, y: startPort.y });
    } else if (!horizontalStart && first.x !== startPort.x) {
      points.push({ x: startPort.x, y: first.y });
    }
    points.push(...path);
    const last = path.at(-1)!;
    if (horizontalEnd && last.y !== endPort.y) {
      points.push({ x: last.x, y: endPort.y });
    } else if (!horizontalEnd && last.x !== endPort.x) {
      points.push({ x: endPort.x, y: last.y });
    }
  }
  points.push(endPort);
  return points;
}

/** Cost of one 90-degree turn, in canvas units. */
const BEND_COST = 26;

interface Grid {
  xs: number[];
  ys: number[];
  index: Map<string, number>;
  /** Openness of the edge between two adjacent grid points, by key. */
  open: Map<string, boolean>;
}

function key(x: number, y: number): string {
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

type Side = "left" | "right" | "top" | "bottom";

/**
 * A* over grid points, with direction in the state so a turn can cost more.
 * The caller tries the four sides and keeps the cheapest complete path.
 */
function search(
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
