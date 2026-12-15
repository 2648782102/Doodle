import { createId } from "./ids.js";
import { labelBox } from "./text.js";
import { layoutDiagram, type Size } from "./layout.js";
import { routeOrthogonal } from "./router.js";
import { labelAnchor, type Rect } from "./geometry.js";
import type {
  BoardItem,
  ConnectorSide,
  DiagramInput,
  DiagramLayout,
  NodeKind,
  Point,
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

const NODE_COLORS: Record<NodeKind, string> = {
  idea: "#fde68a",
  decision: "#bbf7d0",
  task: "#bfdbfe",
  risk: "#fecaca",
  question: "#ddd6fe",
};

const SOLID_INK = "#64748b";
const DATA_INK = "#4c8dff";
const INK = "#26323d";
const MUTED = "#6f7c88";

const KIND_LABELS: Record<NodeKind, string> = {
  idea: "想法",
  decision: "决策",
  task: "任务",
  risk: "风险",
  question: "问题",
};

function portPoint(rect: Rect, side: ConnectorSide): Point {
  if (side === "top") return { x: rect.x + rect.w / 2, y: rect.y };
  if (side === "bottom") return { x: rect.x + rect.w / 2, y: rect.y + rect.h };
  if (side === "left") return { x: rect.x, y: rect.y + rect.h / 2 };
  return { x: rect.x + rect.w, y: rect.y + rect.h / 2 };
}

function sidesFor(from: Rect, to: Rect, sameGroup: boolean): [ConnectorSide, ConnectorSide] {
  const dx = to.x + to.w / 2 - (from.x + from.w / 2);
  const dy = to.y + to.h / 2 - (from.y + from.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? ["right", "left"] : ["left", "right"];
  }
  // Long intra-group verticals hug the left margin so they never cross the
  // inter-group horizontals that attach on the right side.
  if (sameGroup && Math.abs(dy) > Math.max(from.h, to.h) * 1.6) {
    return ["left", "left"];
  }
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

/** Legacy simple grids for flow / timeline / compare. */
function gridPositions(count: number, layout: DiagramLayout, origin: Point, cell: Size): Point[] {
  const columns = layout === "timeline" ? count : layout === "compare" ? 2 : Math.min(4, Math.ceil(Math.sqrt(count)));
  return Array.from({ length: count }, (_, index) => ({
    x: origin.x + (index % columns) * (cell.w + 60),
    y: origin.y + Math.floor(index / columns) * (cell.h + 72),
  }));
}

export function diagramToItems(input: DiagramInput, author: "human" | "ai", timestamp: number): BoardItem[] {
  const origin = input.origin ?? { x: 100, y: 140 };
  const edges = input.edges ?? [];
  const ids = input.nodes.map((node, index) => node.id ?? createId(`n${index}`));
  const idOf = new Map(input.nodes.map((node, index) => [node.id ?? `__idx${index}`, ids[index]]));
  const resolve = (ref: string) => idOf.get(ref) ?? ref;

  const sizes = new Map<string, Size>();
  input.nodes.forEach((node, index) => {
    const box = labelBox(node.label, {
      fontSize: 16,
      minW: 150,
      maxW: 260,
      minH: 76,
      padY: node.kind || node.role ? 36 : 22,
    });
    sizes.set(ids[index], { w: box.w, h: box.h });
  });

  const legacy = input.layout === "flow" || input.layout === "timeline" || input.layout === "compare";
  const rects = new Map<string, Rect>();
  const frames = new Map<string, Rect>();
  let bounds: Rect;
  let groupOf = new Map<string, string>();
  let groupOrder: string[] = [];

  if (legacy) {
    const cell = {
      w: Math.max(...[...sizes.values()].map((size) => size.w)),
      h: Math.max(...[...sizes.values()].map((size) => size.h)),
    };
    const positions = gridPositions(input.nodes.length, input.layout!, origin, cell);
    ids.forEach((id, index) => rects.set(id, { x: positions[index].x, y: positions[index].y, ...sizes.get(id)! }));
    bounds = {
      x: origin.x,
      y: origin.y,
      w: Math.max(...[...rects.values()].map((rect) => rect.x + rect.w)) - origin.x,
      h: Math.max(...[...rects.values()].map((rect) => rect.y + rect.h)) - origin.y,
    };
  } else {
    const layoutInput: DiagramInput = {
      ...input,
      nodes: input.nodes.map((node, index) => ({ ...node, id: ids[index] })),
      edges: edges.map((edge) => ({ ...edge, from: resolve(edge.from), to: resolve(edge.to) })),
    };
    const layout = layoutDiagram(layoutInput, sizes);
    for (const [id, rect] of layout.nodes) rects.set(id, rect);
    for (const [gid, rect] of layout.frames) frames.set(gid, rect);
    groupOf = layout.groupOf;
    groupOrder = layout.order;
    bounds = layout.bounds;
    // normalize to requested origin
    const shiftX = origin.x - bounds.x;
    const shiftY = origin.y - bounds.y;
    for (const [id, rect] of rects) rects.set(id, { ...rect, x: rect.x + shiftX, y: rect.y + shiftY });
    for (const [gid, rect] of frames) frames.set(gid, { ...rect, x: rect.x + shiftX, y: rect.y + shiftY });
    bounds = { ...bounds, x: origin.x, y: origin.y };
  }

  const items: BoardItem[] = [];
  const base = { author, createdAt: timestamp, updatedAt: timestamp };

  for (const [gid, rect] of frames) {
    const title = (input.groups ?? []).find((group) => group.id === gid)?.title ?? gid;
    items.push({ id: createId("frame"), type: "frame", ...rect, text: title, color: MUTED, z: 1, ...base });
  }

  const nodeObstacles = [...rects.values()];
  const usedStyles = new Set<"solid" | "dashed">();
  edges.forEach((edge) => {
    const fromId = resolve(edge.from);
    const toId = resolve(edge.to);
    const from = rects.get(fromId);
    const to = rects.get(toId);
    if (!from || !to) return;
    const sameGroup = groupOf.get(fromId) === groupOf.get(toId);
    const [fromSide, toSide] = sidesFor(from, to, sameGroup);
    const start = portPoint(from, fromSide);
    const end = portPoint(to, toSide);
    const fromGroup = groupOf.get(fromId);
    const toGroup = groupOf.get(toId);
    const obstacles = [
      ...nodeObstacles.filter((rect) => rect !== from && rect !== to),
      ...[...frames.entries()].filter(([gid]) => gid !== fromGroup && gid !== toGroup).map(([, rect]) => rect),
    ];
    const route = routeOrthogonal(start, fromSide, end, toSide, obstacles);
    const style = edge.style ?? "solid";
    usedStyles.add(style);
    items.push({
      id: createId("edge"),
      type: "line",
      x: start.x,
      y: start.y,
      w: end.x - start.x,
      h: end.y - start.y,
      text: edge.relation,
      relation: edge.relation,
      color: style === "dashed" ? DATA_INK : SOLID_INK,
      style,
      startItemId: fromId,
      endItemId: toId,
      fromPortId: edge.fromPort ?? fromSide,
      toPortId: edge.toPort ?? toSide,
      route,
      routeMode: "orthogonal",
      labelAt: labelAnchor(route),
      z: 2,
      ...base,
    });
  });

  const usedKinds = new Set<NodeKind>();
  input.nodes.forEach((node, index) => {
    const rect = rects.get(ids[index])!;
    if (node.kind) usedKinds.add(node.kind);
    items.push({
      id: ids[index],
      type: node.shape ?? "rect",
      ...rect,
      text: node.label,
      color: node.kind ? NODE_COLORS[node.kind] : "#bfdbfe",
      ...(node.kind ? { kind: node.kind } : {}),
      ...(node.role ? { role: node.role } : {}),
      z: 3,
      ...base,
    });
  });

  // title block
  if (input.title) {
    items.push({ id: createId("title"), type: "text", x: bounds.x, y: bounds.y - 84, w: 640, h: 44, text: input.title, color: INK, fontSize: 28, z: 4, ...base });
  }
  if (input.description) {
    items.push({ id: createId("scope"), type: "text", x: bounds.x, y: bounds.y - 40, w: 720, h: 26, text: input.description, color: MUTED, fontSize: 13, z: 4, ...base });
  }

  // legend
  const legend: Array<{ sample: "solid" | "dashed" | NodeKind | "frame"; label: string }> = [];
  if (usedStyles.has("solid")) legend.push({ sample: "solid", label: "实线 = 调用 / 依赖" });
  if (usedStyles.has("dashed")) legend.push({ sample: "dashed", label: "虚线 = 数据流（箭头沿流向）" });
  for (const kind of usedKinds) legend.push({ sample: kind, label: `节点色 = ${KIND_LABELS[kind]}` });
  if (frames.size) legend.push({ sample: "frame", label: "虚线容器 = 子系统分组" });
  let legendY = bounds.y + bounds.h + 48;
  for (const entry of legend) {
    if (entry.sample === "solid" || entry.sample === "dashed") {
      items.push({
        id: createId("legend"), type: "line", x: bounds.x, y: legendY + 10, w: 44, h: 0, text: "", color: entry.sample === "dashed" ? DATA_INK : SOLID_INK,
        style: entry.sample, route: [{ x: bounds.x, y: legendY + 10 }, { x: bounds.x + 44, y: legendY + 10 }], routeMode: "straight", z: 4, ...base,
      });
    } else if (entry.sample === "frame") {
      items.push({ id: createId("legend"), type: "frame", x: bounds.x, y: legendY, w: 44, h: 22, text: "", color: MUTED, z: 4, ...base });
    } else {
      items.push({ id: createId("legend"), type: "rect", x: bounds.x, y: legendY, w: 22, h: 22, text: "", color: NODE_COLORS[entry.sample], z: 4, ...base });
    }
    items.push({ id: createId("legend"), type: "text", x: bounds.x + 56, y: legendY + 16, w: 420, h: 22, text: entry.label, color: MUTED, fontSize: 13, z: 4, ...base });
    legendY += 30;
  }

  return items;
}
