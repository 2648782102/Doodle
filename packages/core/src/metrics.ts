import type { BoardItem, BoardState } from "./types.js";
import { collinearOverlap, detourLength, polylinesCross, polylineHitsRect, type Rect } from "./geometry.js";

export interface BoardMetrics {
  width: number;
  height: number;
  items: number;
  nodes: number;
  connectors: number;
  frames: number;
  crossings: number;
  throughNodes: number;
  overlaps: number;
  detours: number;
}

function routeOf(item: BoardItem) {
  return item.route?.length ? item.route : [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
}

function boundsOf(item: BoardItem): Rect {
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

/** Compact layout health summary so callers can decide whether to re-layout. */
export function measureBoard(state: BoardState): BoardMetrics {
  const items = Object.values(state.items);
  const boxes = items.map(boundsOf);
  const width = boxes.length ? Math.round(Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x))) : 0;
  const height = boxes.length ? Math.round(Math.max(...boxes.map((b) => b.y + b.h)) - Math.min(...boxes.map((b) => b.y))) : 0;
  const lines = items.filter((item) => item.type === "line" && item.startItemId);
  const nodes = items.filter((item) => item.type !== "line" && item.type !== "stroke" && item.type !== "frame" && item.type !== "text");
  let crossings = 0;
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      const a = lines[i];
      const b = lines[j];
      if (a.startItemId === b.endItemId || a.endItemId === b.startItemId) continue;
      if (polylinesCross(routeOf(a), routeOf(b))) crossings += 1;
    }
  }
  let throughNodes = 0;
  for (const line of lines) {
    const route = routeOf(line);
    if (nodes.some((node) => node.id !== line.startItemId && node.id !== line.endItemId && polylineHitsRect(route, { x: node.x, y: node.y, w: node.w, h: node.h }))) {
      throughNodes += 1;
    }
  }
  return {
    width,
    height,
    items: items.length,
    nodes: nodes.length,
    connectors: lines.length,
    frames: items.filter((item) => item.type === "frame").length,
    crossings,
    throughNodes,
    overlaps: countOverlaps(lines),
    detours: lines.filter((line) => detourLength(routeOf(line)) > 240).length,
  };
}

function countOverlaps(lines: BoardItem[]): number {
  let overlaps = 0;
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      if (collinearOverlap(routeOf(lines[i]), routeOf(lines[j])) >= 24) overlaps += 1;
    }
  }
  return overlaps;
}
