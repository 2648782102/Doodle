import type { BoardItem, BoardItems, ConnectorSide, Point } from "./types.js";
import type { Rect } from "./geometry.js";
import { routeOrthogonal } from "./router.js";

const SIDES: ConnectorSide[] = ["top", "right", "bottom", "left"];

function sideOf(portId: string | undefined, fallback: ConnectorSide): ConnectorSide {
  return portId && (SIDES as string[]).includes(portId) ? (portId as ConnectorSide) : fallback;
}

function portPoint(rect: Rect, side: ConnectorSide): Point {
  if (side === "top") return { x: rect.x + rect.w / 2, y: rect.y };
  if (side === "bottom") return { x: rect.x + rect.w / 2, y: rect.y + rect.h };
  if (side === "left") return { x: rect.x, y: rect.y + rect.h / 2 };
  return { x: rect.x + rect.w, y: rect.y + rect.h / 2 };
}

function isNode(item: BoardItem): boolean {
  return item.type !== "line" && item.type !== "stroke" && item.type !== "frame" && item.type !== "text";
}

/**
 * Re-route engine-generated connectors whose endpoint nodes moved.
 * Manual connectors (autoRoute unset) are left untouched.
 */
export function rerouteMoved(
  items: BoardItems,
  movedIds: Set<string>,
  options: { includeRouteless?: boolean; pinned?: Set<string>; skip?: Set<string> } = {},
): Array<{ id: string; patch: { x: number; y: number; w: number; h: number; route: Point[] } }> {
  const patches: Array<{ id: string; patch: { x: number; y: number; w: number; h: number; route: Point[] } }> = [];
  const nodes = Object.values(items).filter(isNode);
  for (const item of Object.values(items)) {
    if (item.type !== "line") continue;
    if (options.pinned?.has(item.id)) continue;
    if (options.skip?.has(item.id)) continue;
    const routeless = options.includeRouteless === true && !item.route?.length;
    if (!item.autoRoute && !routeless) continue;
    const fromId = item.startItemId;
    const toId = item.endItemId;
    if (!fromId || !toId) continue;
    if (!routeless && !movedIds.has(fromId) && !movedIds.has(toId)) continue;
    const from = items[fromId];
    const to = items[toId];
    if (!from || !to) continue;
    const fromRect: Rect = { x: from.x, y: from.y, w: from.w, h: from.h };
    const toRect: Rect = { x: to.x, y: to.y, w: to.w, h: to.h };
    const dx = toRect.x + toRect.w / 2 - (fromRect.x + fromRect.w / 2);
    const dy = toRect.y + toRect.h / 2 - (fromRect.y + fromRect.h / 2);
    const fromSide = sideOf(item.fromPortId, Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top");
    const toSide = sideOf(item.toPortId, Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom");
    const start = portPoint(fromRect, fromSide);
    const end = portPoint(toRect, toSide);
    const obstacles = nodes
      .filter((node) => node.id !== fromId && node.id !== toId)
      .map((node) => ({ x: node.x, y: node.y, w: node.w, h: node.h }));
    patches.push({
      id: item.id,
      patch: { x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y, route: routeOrthogonal(start, fromSide, end, toSide, obstacles) },
    });
  }
  return patches;
}
