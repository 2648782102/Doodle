import type { BoardItem, BoardItems, ConnectorSide, EdgeRouteMode, NodePort, Point } from "./types.js";

const SIDE_PORTS: NodePort[] = [
  { id: "top", side: "top", offset: 0.5 },
  { id: "right", side: "right", offset: 0.5 },
  { id: "bottom", side: "bottom", offset: 0.5 },
  { id: "left", side: "left", offset: 0.5 },
];

const PORTS_BY_TYPE: Record<string, NodePort[]> = {
  rect: SIDE_PORTS,
  note: SIDE_PORTS,
  class: SIDE_PORTS,
  interface: SIDE_PORTS,
  decision: SIDE_PORTS,
  usecase: SIDE_PORTS,
  actor: [
    { id: "right", side: "right", offset: 0.5 },
    { id: "bottom", side: "bottom", offset: 0.5 },
  ],
  component: [
    { id: "provided", side: "right", offset: 0.32, label: "provided", role: "out", kind: "provided" },
    { id: "required", side: "left", offset: 0.32, label: "required", role: "in", kind: "required" },
  ],
  package: [
    { id: "dependency", side: "right", offset: 0.5, label: "依赖", role: "both", kind: "dependency" },
  ],
};

export function getPorts(item: BoardItem): NodePort[] {
  if (item.ports?.length) return item.ports;
  return PORTS_BY_TYPE[item.type] ?? [];
}

export function portPoint(item: BoardItem, portId: string): Point | null {
  const port = getPorts(item).find((candidate) => candidate.id === portId);
  if (!port) return null;
  return pointForPort(item, port);
}

function pointForSide(item: BoardItem, side: ConnectorSide, offset: number): Point {
  const ratio = Math.max(0, Math.min(1, offset));
  if (side === "top") return { x: item.x + item.w * ratio, y: item.y };
  if (side === "right") return { x: item.x + item.w, y: item.y + item.h * ratio };
  if (side === "bottom") return { x: item.x + item.w * ratio, y: item.y + item.h };
  return { x: item.x, y: item.y + item.h * ratio };
}

export function portBasePoint(item: BoardItem, port: NodePort): Point {
  return pointForSide(item, port.side, port.offset);
}

export function pointForPort(item: BoardItem, port: NodePort): Point {
  const base = pointForSide(item, port.side, port.offset);
  if (port.kind !== "provided" && port.kind !== "required" && port.kind !== "dependency") return base;
  const distance = port.kind === "dependency" ? 8 : 12;
  if (port.side === "right") return { x: base.x + distance, y: base.y };
  if (port.side === "left") return { x: base.x - distance, y: base.y };
  if (port.side === "top") return { x: base.x, y: base.y - distance };
  return { x: base.x, y: base.y + distance };
}

export interface PortHit {
  itemId: string;
  port: NodePort;
  point: Point;
  distance: number;
}

export function findNearestPort(
  items: BoardItems,
  point: Point,
  threshold = 20,
  excludeId?: string,
): PortHit | null {
  let best: PortHit | null = null;
  for (const item of Object.values(items)) {
    if (item.id === excludeId || item.type === "line" || item.type === "stroke") continue;
    for (const port of getPorts(item)) {
      const candidate = pointForPort(item, port);
      const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
      if (distance <= threshold && (!best || distance < best.distance)) {
        best = { itemId: item.id, port, point: candidate, distance };
      }
    }
  }
  return best;
}

export function routeEdge(
  start: Point,
  end: Point,
  mode: EdgeRouteMode = "orthogonal",
): Point[] {
  if (mode === "straight") return [start, end];
  const dx = Math.abs(end.x - start.x);
  const dy = Math.abs(end.y - start.y);
  if (dx >= dy) {
    const mid = start.x + (end.x - start.x) / 2;
    return [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end];
  }
  const mid = start.y + (end.y - start.y) / 2;
  return [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
}
