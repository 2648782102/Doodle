import type { BoardState } from "./types.js";
import { detourLength } from "./geometry.js";
import { analyzeLines, isNodeItem, itemBounds, routeOf } from "./lines.js";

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

/** Compact layout health summary so callers can decide whether to re-layout. */
export function measureBoard(state: BoardState): BoardMetrics {
  const items = Object.values(state.items);
  const boxes = items.map(itemBounds);
  const width = boxes.length ? Math.round(Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x))) : 0;
  const height = boxes.length ? Math.round(Math.max(...boxes.map((b) => b.y + b.h)) - Math.min(...boxes.map((b) => b.y))) : 0;
  const analysis = analyzeLines(items);
  return {
    width,
    height,
    items: items.length,
    nodes: items.filter(isNodeItem).length,
    connectors: analysis.lines.length,
    frames: items.filter((item) => item.type === "frame").length,
    crossings: analysis.crossings.reduce((sum, pair) => sum + pair.points.length, 0),
    throughNodes: new Set(analysis.through.map((hit) => hit.line.id)).size,
    overlaps: analysis.overlaps.length,
    detours: analysis.lines.filter((line) => detourLength(routeOf(line)) > 240).length,
  };
}