import { createId } from "./ids.js";
import type {
  BoardItem,
  DiagramEdgeInput,
  DiagramInput,
  DiagramLayout,
  DiagramNodeInput,
  NodeKind,
  Point,
  RelationKind,
} from "./types.js";

export const RELATION_KINDS = [
  "依赖",
  "导致",
  "属于",
  "对比",
  "下一步",
  "数据流向",
  "调用",
  "关联",
] as const;

const NODE_W = 190;
const NODE_H = 76;
const GAP_X = 110;
const GAP_Y = 90;

const NODE_COLORS: Record<NodeKind, string> = {
  idea: "#fde68a",
  decision: "#bbf7d0",
  task: "#bfdbfe",
  risk: "#fecaca",
  question: "#ddd6fe",
};

function gridPositions(count: number, layout: DiagramLayout, origin: Point): Point[] {
  const columns = layout === "timeline" ? count : layout === "compare" ? 2 : Math.min(4, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / columns);
  return Array.from({ length: count }, (_, index) => ({
    x: origin.x + (index % columns) * (NODE_W + GAP_X),
    y: origin.y + Math.floor(index / columns) * (NODE_H + GAP_Y),
  }));
}

function architecturePositions(nodes: DiagramNodeInput[], edges: DiagramEdgeInput[], origin: Point): Point[] {
  const ids = nodes.map((node, index) => node.id ?? `n${index}`);
  const indexById = new Map(ids.map((id, index) => [id, index]));
  const incoming = new Map(ids.map((id) => [id, 0]));
  for (const edge of edges) {
    if (indexById.has(edge.to)) incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  }
  const roots = ids.filter((id) => incoming.get(id) === 0);
  const queue = roots.length ? [...roots] : ids.slice(0, 1);
  const depth = new Map(ids.map((id) => [id, 0]));
  const visited = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const edge of edges) {
      if (edge.from !== id || !indexById.has(edge.to)) continue;
      depth.set(edge.to, Math.max(depth.get(edge.to) ?? 0, (depth.get(id) ?? 0) + 1));
      queue.push(edge.to);
    }
  }
  const layers = new Map<number, number[]>();
  ids.forEach((id, index) => {
    const level = depth.get(id) ?? 0;
    layers.set(level, [...(layers.get(level) ?? []), index]);
  });
  const positions = new Array<Point>(ids.length);
  let layerIndex = 0;
  for (const level of [...layers.keys()].sort((a, b) => a - b)) {
    const members = layers.get(level)!;
    members.forEach((index, row) => {
      positions[index] = {
        x: origin.x + layerIndex * (NODE_W + GAP_X),
        y: origin.y + row * (NODE_H + GAP_Y),
      };
    });
    layerIndex += 1;
  }
  return positions;
}

function anchor(box: { x: number; y: number; w: number; h: number }, toward: Point): Point {
  const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { x: dx >= 0 ? box.x + box.w : box.x, y: center.y };
  }
  return { x: center.x, y: dy >= 0 ? box.y + box.h : box.y };
}

export function diagramToItems(input: DiagramInput, author: "human" | "ai", timestamp: number): BoardItem[] {
  const origin = input.origin ?? { x: 80, y: 120 };
  const edges = input.edges ?? [];
  const positions =
    input.layout === "architecture"
      ? architecturePositions(input.nodes, edges, origin)
      : gridPositions(input.nodes.length, input.layout ?? "flow", origin);

  const ids = input.nodes.map((node, index) => node.id ?? createId("n"));
  const items: BoardItem[] = [];

  input.nodes.forEach((node, index) => {
    const position = positions[index];
    items.push({
      id: ids[index],
      type: "rect",
      x: position.x,
      y: position.y,
      w: NODE_W,
      h: NODE_H,
      text: node.label,
      color: NODE_COLORS[node.kind ?? "idea"],
      kind: node.kind ?? "idea",
      author,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  });

  edges.forEach((edge) => {
    const fromIndex = ids.indexOf(edge.from);
    const toIndex = ids.indexOf(edge.to);
    if (fromIndex < 0 || toIndex < 0) return;
    const from = items[fromIndex];
    const to = items[toIndex];
    const fromCenter = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
    const toCenter = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
    const start = anchor(from, toCenter);
    const end = anchor(to, fromCenter);
    items.push({
      id: createId("edge"),
      type: "line",
      x: start.x,
      y: start.y,
      w: end.x - start.x,
      h: end.y - start.y,
      text: edge.relation,
      color: "#64748b",
      relation: edge.relation,
      startItemId: from.id,
      endItemId: to.id,
      author,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  });

  return items;
}
