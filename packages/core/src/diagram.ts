import { createId } from "./ids.js";
import { labelBox } from "./text.js";
import { layoutDiagram, type Size } from "./layout.js";
import { layoutSugiyama } from "./sugiyama.js";
import { profileFor } from "./profiles.js";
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

function sideBlocked(rect: Rect, side: ConnectorSide, all: Rect[]): boolean {
  if (side === "left" || side === "right") {
    const row = all.filter((r) => r !== rect && Math.abs(r.y - rect.y) < Math.max(r.h, rect.h));
    return side === "left" ? row.some((r) => r.x < rect.x) : row.some((r) => r.x > rect.x);
  }
  const column = all.filter((r) => r !== rect && r.x < rect.x + rect.w && r.x + r.w > rect.x);
  return side === "top" ? column.some((r) => r.y < rect.y) : column.some((r) => r.y > rect.y);
}

function sidesFor(from: Rect, to: Rect, sameGroup: boolean, all: Rect[]): [ConnectorSide, ConnectorSide] {
  const dx = to.x + to.w / 2 - (from.x + from.w / 2);
  const dy = to.y + to.h / 2 - (from.y + from.h / 2);
  const far = Math.abs(dy) > (Math.max(from.h, to.h) + 64) * 1.5;
  if (sameGroup && Math.abs(dy) >= Math.abs(dx) && far) {
    // Long intra-group verticals hug a free margin channel.
    const side: ConnectorSide = sideBlocked(from, "left", all) ? "right" : "left";
    return [side, side];
  }
  let fromSide: ConnectorSide;
  let toSide: ConnectorSide;
  if (Math.abs(dx) >= Math.abs(dy)) {
    fromSide = dx >= 0 ? "right" : "left";
    toSide = dx >= 0 ? "left" : "right";
  } else {
    fromSide = dy >= 0 ? "bottom" : "top";
    toSide = dy >= 0 ? "top" : "bottom";
  }
  // A horizontal port whose straight approach sweeps a same-row sibling must
  // attach vertically instead; the obstacle router takes the row gap.
  // Vertical ports escape into the row gap, which siblings never block.
  if ((fromSide === "left" || fromSide === "right") && sideBlocked(from, fromSide, all)) {
    fromSide = sideBlocked(from, "bottom", all) ? "top" : "bottom";
  }
  if ((toSide === "left" || toSide === "right") && sideBlocked(to, toSide, all)) {
    toSide = sideBlocked(to, "top", all) ? "bottom" : "top";
  }
  return [fromSide, toSide];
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
  let edges = input.edges ?? [];
  const rep = new Map<string, string>();
  if (input.detail === "overview" && input.groups?.length) {
    for (const node of input.nodes) {
      const gid = node.group ?? "__solo__";
      if (!rep.has(gid)) rep.set(gid, node.id ?? node.label);
    }
  }
  if (input.detail === "overview" && input.groups?.length) {
    const groupOfNode = new Map(input.nodes.map((node) => [node.id ?? node.label, node.group ?? "__solo__"]));
    const agg = new Map<string, { from: string; to: string; relations: Set<string>; count: number; dashed: boolean }>();
    for (const edge of edges) {
      const a = groupOfNode.get(edge.from) ?? "__solo__";
      const b = groupOfNode.get(edge.to) ?? "__solo__";
      if (a === b) continue;
      const key = `${a}->${b}`;
      const entry = agg.get(key) ?? { from: a, to: b, relations: new Set<string>(), count: 0, dashed: false };
      entry.relations.add(edge.relation);
      entry.count += 1;
      if (edge.style === "dashed") entry.dashed = true;
      agg.set(key, entry);
    }
    edges = [...agg.values()].map((entry) => ({
      from: rep.get(entry.from)!,
      to: rep.get(entry.to)!,
      relation: [...entry.relations][0],
      label: [...entry.relations].slice(0, 2).join("/") + (entry.count > 1 ? ` ×${entry.count}` : ""),
      style: entry.dashed ? ("dashed" as const) : ("solid" as const),
    }));
  }
  const ids = input.nodes.map((node, index) => node.id ?? createId(`n${index}`));
  const idOf = new Map(input.nodes.map((node, index) => [node.id ?? `__idx${index}`, ids[index]]));
  const resolve = (ref: string) => idOf.get(ref) ?? ref;

  const sizes = new Map<string, Size>();
  input.nodes.forEach((node, index) => {
    const isClass = node.shape === "class" || node.shape === "interface";
    const box = labelBox(node.label, {
      fontSize: 16,
      minW: 150,
      maxW: isClass ? 320 : 260,
      minH: 76,
      padY: node.kind || node.role ? 36 : 22,
      maxLines: isClass ? 12 : 4,
    });
    // class boxes carry a title bar above the body lines (taller when a badge sits in it)
    sizes.set(ids[index], { w: box.w, h: box.h + (isClass ? (node.kind || node.role ? 48 : 36) : 0) });
  });

  const profile = profileFor(input);
  // grid layouts only when there is nothing to route; a flow with edges gets the layered engine
  const legacy = profile.engine === "grid";
  const rects = new Map<string, Rect>();
  const frames = new Map<string, Rect>();
  let bounds: Rect;
  let groupOf = new Map<string, string>();
  let groupOrder: string[] = [];
  let sugRoutes = new Map<string, Point[]>();
  let sugHops = new Map<string, Point[]>();

  if (legacy) {
    const cell = {
      w: Math.max(...[...sizes.values()].map((size) => size.w)),
      h: Math.max(...[...sizes.values()].map((size) => size.h)),
    };
    const positions = gridPositions(input.nodes.length, profile.id, origin, cell);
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
      // layered overviews default to per-edge lanes (no shared trunks); dense bipartite
      // use case graphs keep trunk routing unless the caller opts in
      lanes: input.lanes ?? profile.lanesByDefault,
    };
    let effective = layoutInput;
    if (profile.actorFirst) {
      // actor groups first (left), then system boundary groups in declaration order
      const actorGroups = new Set(layoutInput.nodes.filter((node) => node.shape === "actor").map((node) => node.group ?? "__solo__"));
      const all = (input.groups ?? []).map((group) => group.id);
      effective = { ...layoutInput, groupOrder: [...all.filter((gid) => actorGroups.has(gid)), ...all.filter((gid) => !actorGroups.has(gid))] };
    }
    const layout = layoutSugiyama(effective, sizes);
    for (const [id, rect] of layout.nodes) rects.set(id, rect);
    for (const [gid, rect] of layout.frames) frames.set(gid, rect);
    for (const node of layoutInput.nodes) groupOf.set(node.id!, node.group ?? "__solo__");
    groupOrder = layout.order;
    bounds = layout.bounds;
    // normalize to requested origin
    const shiftX = origin.x - bounds.x;
    const shiftY = origin.y - bounds.y;
    for (const [id, rect] of rects) rects.set(id, { ...rect, x: rect.x + shiftX, y: rect.y + shiftY });
    for (const [gid, rect] of frames) frames.set(gid, { ...rect, x: rect.x + shiftX, y: rect.y + shiftY });
    if (input.equalFrames && frames.size > 1) {
      const left = Math.min(...[...frames.values()].map((rect) => rect.x));
      const right = Math.max(...[...frames.values()].map((rect) => rect.x + rect.w));
      for (const [gid, rect] of frames) frames.set(gid, { ...rect, x: left, w: right - left });
    }
    for (const [key, route] of layout.routes) {
      sugRoutes.set(key, route.map((point) => ({ x: point.x + shiftX, y: point.y + shiftY })));
    }
    for (const [key, points] of layout.hops) {
      sugHops.set(key, points.map((point) => ({ x: point.x + shiftX, y: point.y + shiftY })));
    }
    bounds = { ...bounds, x: origin.x, y: origin.y };
  }

  const items: BoardItem[] = [];
  const base = { author, createdAt: timestamp, updatedAt: timestamp };

  for (const [gid, rect] of frames) {
    const title = (input.groups ?? []).find((group) => group.id === gid)?.title ?? gid;
    items.push({ id: createId("frame"), type: "frame", ...rect, text: title, color: MUTED, z: 1, groupId: gid, ...base });
  }

  const nodeObstacles = [...rects.values()];
  const usedStyles = new Set<"solid" | "dashed">();
  const sideOf = new Map<(typeof edges)[number], [ConnectorSide, ConnectorSide]>();
  for (const edge of edges) {
    const from = rects.get(resolve(edge.from));
    const to = rects.get(resolve(edge.to));
    if (!from || !to) continue;
    sideOf.set(edge, sidesFor(from, to, groupOf.get(resolve(edge.from)) === groupOf.get(resolve(edge.to)), nodeObstacles));
  }
  // Long intra-group verticals pick the margin crossed by fewer inter-group
  // attachments within their span.
  for (const edge of edges) {
    const from = rects.get(resolve(edge.from));
    const to = rects.get(resolve(edge.to));
    if (!from || !to) continue;
    const sides = sideOf.get(edge)!;
    if (sides[0] !== sides[1] || (sides[0] !== "left" && sides[0] !== "right")) continue;
    if (groupOf.get(resolve(edge.from)) !== groupOf.get(resolve(edge.to))) continue;
    const lo = Math.min(from.y + from.h / 2, to.y + to.h / 2);
    const hi = Math.max(from.y + from.h / 2, to.y + to.h / 2);
    const count = (side: ConnectorSide) => {
      let n = 0;
      for (const other of edges) {
        if (other === edge) continue;
        const a = resolve(other.from);
        const b = resolve(other.to);
        if (groupOf.get(a) === groupOf.get(b)) continue;
        const [fa, ta] = sideOf.get(other)!;
        for (const [id, s] of [[a, fa], [b, ta]] as Array<[string, ConnectorSide]>) {
          if (s !== side) continue;
          const y = rects.get(id)!.y + rects.get(id)!.h / 2;
          if (y > lo && y < hi) n += 1;
        }
      }
      return n;
    };
    const left = count("left");
    const right = count("right");
    const pick: ConnectorSide = right < left ? "right" : "left";
    sideOf.set(edge, [pick, pick]);
  }
  edges.forEach((edge) => {
    const fromId = resolve(edge.from);
    const toId = resolve(edge.to);
    const from = rects.get(fromId) ?? frames.get(fromId);
    const to = rects.get(toId) ?? frames.get(toId);
    if (!from || !to) return;
    const sameGroup = groupOf.get(fromId) === groupOf.get(toId);
    const pre = sugRoutes.get(`${fromId}->${toId}`);
    let fromSide: ConnectorSide;
    let toSide: ConnectorSide;
    let start: Point;
    let end: Point;
    let route: Point[];
    if (pre) {
      route = pre;
      start = pre[0];
      end = pre[pre.length - 1];
      const sideAt = (rect: Rect, point: Point): ConnectorSide => {
        if (point.y === rect.y + rect.h) return "bottom";
        if (point.y === rect.y) return "top";
        return point.x === rect.x + rect.w ? "right" : "left";
      };
      fromSide = sideAt(from, start);
      toSide = sideAt(to, end);
    } else {
      const preset = sideOf.get(edge);
      if (preset) {
        [fromSide, toSide] = preset;
      } else {
        [fromSide, toSide] = sidesFor(from, to, false, nodeObstacles);
      }
      start = portPoint(from, fromSide);
      end = portPoint(to, toSide);
      const fromGroup = groupOf.get(fromId);
      const toGroup = groupOf.get(toId);
      const obstacles = [
        ...nodeObstacles.filter((rect) => rect !== from && rect !== to),
        ...[...frames.entries()].filter(([gid]) => gid !== fromId && gid !== toId && gid !== fromGroup && gid !== toGroup).map(([, rect]) => rect),
      ];
      route = routeOrthogonal(start, fromSide, end, toSide, obstacles);
    }
    const style = edge.style ?? "solid";
    usedStyles.add(style);
    const labelText = edge.label !== undefined ? edge.label : edge.relation;
    const longest = route.reduce(
      (best, point, index) => (index === 0 ? 0 : Math.max(best, Math.hypot(point.x - route[index - 1].x, point.y - route[index - 1].y))),
      0,
    );
    const labelWidth = [...labelText].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 14 : 8), 0);
    // a label wider than the edge would be covered by the neighbouring node
    const labelFits = longest >= labelWidth + 24;
    items.push({
      id: createId("edge"),
      type: "line",
      x: start.x,
      y: start.y,
      w: end.x - start.x,
      h: end.y - start.y,
      text: labelText,
      relation: edge.relation,
      ...(edge.label === "" || !labelFits ? { labelHidden: true } : {}),
      color: style === "dashed" ? DATA_INK : SOLID_INK,
      style,
      ...(edge.arrow === false ? { arrow: false } : {}),
      ...(edge.marker ? { marker: edge.marker } : {}),
      autoRoute: true,
      startItemId: fromId,
      endItemId: toId,
      fromPortId: edge.fromPort ?? fromSide,
      toPortId: edge.toPort ?? toSide,
      route,
      routeMode: "orthogonal",
      labelAt: labelAnchor(route),
      ...(sugHops.get(`${fromId}->${toId}`)?.length ? { hops: sugHops.get(`${fromId}->${toId}`) } : {}),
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
      ...(node.group ? { groupId: node.group } : {}),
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

  // legend: derived from what this diagram actually uses, not engine defaults
  const MEANING: Record<string, string> = {
    "«include»": "包含",
    "«extend»": "扩展",
    调用: "调用/依赖",
    依赖: "依赖",
    数据流向: "数据流",
    关联: "关联",
  };
  const combos = new Map<string, { style: "solid" | "dashed"; arrow: boolean; texts: string[] }>();
  for (const edge of edges) {
    const style = edge.style ?? "solid";
    const text = edge.label || edge.relation;
    const key = `${style}|${edge.arrow !== false}`;
    const entry = combos.get(key) ?? { style, arrow: edge.arrow !== false, texts: [] };
    if (!entry.texts.includes(text)) entry.texts.push(text);
    combos.set(key, entry);
  }
  const legend: Array<{ sample: "solid" | "dashed" | NodeKind | "frame"; arrow?: boolean; label: string }> = [];
  for (const combo of combos.values()) {
    const line = `${combo.style === "dashed" ? "虚线" : "实线"}${combo.arrow ? "" : "（无箭头）"}`;
    const texts = combo.texts.length ? combo.texts : [""];
    const shown = texts.slice(0, 4).map((text) => (text ? `${text}${MEANING[text] ? `（${MEANING[text]}）` : ""}` : "关联"));
    const meaning = shown.join(" / ") + (texts.length > 4 ? ` 等 ${texts.length} 种` : "");
    legend.push({ sample: combo.style, arrow: combo.arrow, label: `${line} = ${meaning}` });
  }
  for (const kind of usedKinds) legend.push({ sample: kind, label: `节点色 = ${KIND_LABELS[kind]}` });
  if (frames.size) legend.push({ sample: "frame", label: "虚线容器 = 子系统分组 / 系统边界" });
  if (input.legend === false) return items;
  const legendTop = bounds.y + bounds.h + 48;
  const perColumn = Math.ceil(legend.length / 2);
  legend.forEach((entry, index) => {
    const columnX = bounds.x + (index >= perColumn ? 620 : 0);
    const legendY = legendTop + (index % perColumn) * 30;
    if (entry.sample === "solid" || entry.sample === "dashed") {
      items.push({
        id: createId("legend"), type: "line", x: columnX, y: legendY + 10, w: 44, h: 0, text: "", color: entry.sample === "dashed" ? DATA_INK : SOLID_INK,
        style: entry.sample, ...(entry.arrow === false ? { arrow: false } : {}),
        z: 4, ...base,
      });
    } else if (entry.sample === "frame") {
      items.push({ id: createId("legend"), type: "frame", x: columnX, y: legendY, w: 44, h: 22, text: "", color: MUTED, z: 4, ...base });
    } else {
      items.push({ id: createId("legend"), type: "rect", x: columnX, y: legendY, w: 22, h: 22, text: "", color: NODE_COLORS[entry.sample], z: 4, ...base });
    }
    items.push({ id: createId("legend"), type: "text", x: columnX + 56, y: legendY + 16, w: 540, h: 22, text: entry.label, color: MUTED, fontSize: 13, z: 4, ...base });
  });

  return items;
}
