/**
 * Deterministic placement for semantic diagrams.
 *
 * Upgrades pure placement with three structural graph capabilities:
 *   1. DFS feedback-arc cycle breaking so cyclic state machines derive clean
 *      topological layers instead of collapsing strongly connected components.
 *   2. Sugiyama barycenter row ordering within each derived layer to reduce
 *      connector crossings while respecting subgraph (`group`) clustering.
 *   3. Subgraph swimlane band spacing when `groups` / `node.group` are used.
 */

import { DIAGRAM_MODES, MAX_SHAPE_HEIGHT } from "../model/limits.js";
import type { BoardPoint, DiagramEdgeInput, DiagramLayout, DiagramNodeInput, ExpandedDiagramInput } from "../model/types.js";
import { BoardValidationError } from "../errors.js";

/** Identify back-edges via 3-color DFS so cyclic graphs become a clean DAG for layering. */
function findFeedbackEdges(nodes: readonly DiagramNodeInput[], edges: readonly DiagramEdgeInput[]): Set<number> {
  const adj = new Map<string, Array<{ to: string; index: number }>>();
  const indeg = new Map<string, number>();
  for (const node of nodes) {
    adj.set(node.id, []);
    indeg.set(node.id, 0);
  }
  edges.forEach((edge, index) => {
    if (edge.from === edge.to) return;
    adj.get(edge.from)?.push({ to: edge.to, index });
    indeg.set(edge.to, (indeg.get(edge.to) ?? 0) + 1);
  });
  const back = new Set<number>();
  edges.forEach((edge, index) => {
    if (edge.from === edge.to) back.add(index);
  });
  const state = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 active, 2 done
  const visit = (id: string): void => {
    state.set(id, 1);
    for (const { to, index } of adj.get(id) ?? []) {
      const st = state.get(to) ?? 0;
      if (st === 1) back.add(index);
      else if (st === 0) visit(to);
    }
    state.set(id, 2);
  };
  // Visit natural sources first so forward edges win over back-edges.
  const ordered = [
    ...nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0),
    ...nodes.filter((n) => (indeg.get(n.id) ?? 0) > 0),
  ];
  for (const node of ordered) {
    if ((state.get(node.id) ?? 0) === 0) visit(node.id);
  }
  return back;
}

export function resolveDiagramLayout(diagram: ExpandedDiagramInput): DiagramLayout {
  if (diagram.nodes.length > 48 || diagram.edges.length > 96) {
    throw new BoardValidationError(
      `Diagram has ${diagram.nodes.length} nodes and ${diagram.edges.length} edges; the limit is 48 and 96`,
      "DIAGRAM_TOO_LARGE",
      "diagram.nodes",
      "at most 48 nodes and 96 edges per diagram",
      `Split into two diagrams drawn side by side, or summarize sub-steps with a single node's detail text.`,
    );
  }
  const mode = diagram.mode ?? "flow";
  if (!DIAGRAM_MODES.includes(mode)) {
    throw new BoardValidationError(
      `Diagram mode ${JSON.stringify(mode)} is not one of flow, timeline, compare, matrix`,
      "INVALID_DIAGRAM_MODE",
      "diagram.mode",
      DIAGRAM_MODES.join(", "),
      `Use "flow" for a dependency graph, "timeline" for an ordered sequence, "compare" for two sides, or "matrix" for a grid.`,
    );
  }
  const nodeIds = new Set<string>();
  const reserved = new Set(["diagram_title", "diagram_subtitle", "diagram_legend", "diagram_frame"]);
  for (const node of diagram.nodes) {
    const id = node.id?.trim();
    if (!id || nodeIds.has(id) || reserved.has(id) || id.endsWith("_detail")
      || /^diagram_edge_\d+$/.test(id) || id.startsWith("diagram_group_")) {
      throw new BoardValidationError(
        `Diagram node id ${JSON.stringify(node.id)} is empty, repeated, or reserved by the generator`,
        "INVALID_NODE_ID",
        "diagram.nodes[].id",
        "a unique short id that is not diagram_title, diagram_subtitle, diagram_legend, diagram_frame, or diagram_group_*",
        `Give every node its own id such as "auth" or "n1"; the generator reserves diagram_* and *_detail.`,
      );
    }
    if (node.column !== undefined && (!Number.isInteger(node.column) || node.column < 0 || node.column > 12)) {
      throw new BoardValidationError(
        `Diagram node ${JSON.stringify(id)} has column ${String(node.column)}; the range is 0-12`,
        "DIAGRAM_COLUMN_OUT_OF_RANGE",
        "diagram.nodes[].column",
        "an integer between 0 and 12",
        `Use column for side-by-side groups only. For a longer sequence advance row instead, or omit both to let a flow snake.`,
      );
    }
    if (node.row !== undefined && (!Number.isInteger(node.row) || node.row < 0 || node.row > 47)) {
      throw new BoardValidationError(
        `Diagram node ${JSON.stringify(id)} has row ${String(node.row)}; the range is 0-47`,
        "DIAGRAM_ROW_OUT_OF_RANGE",
        "diagram.nodes[].row",
        "an integer between 0 and 47",
        `A diagram holds at most 48 nodes, so row 0-47 covers the longest sequence. Split a longer one into two diagrams.`,
      );
    }
    nodeIds.add(id);
  }

  const origin = diagram.origin ?? { x: 40, y: 120 };
  if (Math.abs(origin.x) > 20_000 || Math.abs(origin.y) > 20_000) {
    throw new BoardValidationError(
      "Diagram origin is out of range",
      "DIAGRAM_ORIGIN_OUT_OF_RANGE",
      "diagram.origin",
      "x and y between -20000 and 20000",
      `Omit origin to place the diagram at (40, 120), or move it near the existing content.`,
    );
  }
  const longestLabel = Math.max(0, ...diagram.nodes.map((n) => n.label.length));
  const defaultWidth = longestLabel > 24 ? Math.min(240, 190 + (longestLabel - 24) * 2) : 190;
  const width = Math.max(160, Math.min(260, diagram.nodeWidth ?? defaultWidth));
  const height = Math.max(72, Math.min(130, diagram.nodeHeight ?? 90));
  const hasGroups = Boolean(diagram.groups?.length || diagram.nodes.some((n) => Boolean(n.group)));
  const columnGap = Math.max(36, Math.min(160, diagram.columnGap ?? (hasGroups ? 84 : 70)));
  const rowGap = Math.max(24, Math.min(120, diagram.rowGap ?? (hasGroups ? 68 : 44)));

  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  for (const edge of diagram.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) {
      const missing = !nodes.has(edge.from) ? edge.from : edge.to;
      throw new BoardValidationError(
        `Diagram edge references node ${JSON.stringify(missing)}, which is not declared`,
        "UNKNOWN_EDGE_NODE",
        "diagram.edges",
        "from and to must match a declared node id",
        `Declare the node first (nodes: [{ id: ${JSON.stringify(String(missing))}, label: "..." }]) or correct the edge endpoint.`,
      );
    }
  }

  const backEdges = findFeedbackEdges(diagram.nodes, diagram.edges);
  const incoming = new Map(diagram.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map(diagram.nodes.map((node) => [node.id, [] as string[]]));
  const predecessors = new Map(diagram.nodes.map((node) => [node.id, [] as string[]]));
  diagram.edges.forEach((edge, index) => {
    if (backEdges.has(index)) return;
    outgoing.get(edge.from)!.push(edge.to);
    predecessors.get(edge.to)!.push(edge.from);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  });

  const layer = new Map(diagram.nodes.map((node) => [node.id, node.column ?? -1]));
  if (mode === "flow") {
    const indegree = new Map(incoming);
    const queue = diagram.nodes.filter((node) => (indegree.get(node.id) ?? 0) === 0).map((node) => node.id);
    if (!queue.length && diagram.nodes.length) queue.push(diagram.nodes[0].id);
    for (const id of queue) if ((layer.get(id) ?? -1) < 0) layer.set(id, 0);
    const processed = new Set<string>();
    while (queue.length) {
      const id = queue.shift()!;
      if (processed.has(id)) continue;
      processed.add(id);
      for (const target of outgoing.get(id) ?? []) {
        if (nodes.get(target)?.column === undefined) {
          layer.set(target, Math.max(layer.get(target) ?? 0, (layer.get(id) ?? 0) + 1));
        }
        indegree.set(target, Math.max(0, (indegree.get(target) ?? 1) - 1));
        if ((indegree.get(target) ?? 0) === 0 && !processed.has(target)) queue.push(target);
      }
    }
  }

  let fallbackColumn = Math.max(0, ...layer.values()) + 1;
  let fallbackIndex = 0;
  const lastSequencedColumn = [...diagram.nodes].reverse().find((node) => node.column !== undefined)?.column;
  const sequenceColumn = lastSequencedColumn
    ?? (mode !== "flow" && diagram.nodes.some((node) => node.row !== undefined) ? 0 : undefined);
  for (const node of diagram.nodes) {
    if ((layer.get(node.id) ?? -1) >= 0) continue;
    if (mode === "flow") layer.set(node.id, fallbackColumn++);
    else if (node.row !== undefined && sequenceColumn !== undefined) layer.set(node.id, sequenceColumn);
    else layer.set(node.id, fallbackIndex++);
  }

  const flowWrap = 6;
  const explicitColumns = diagram.nodes.some((node) => node.column !== undefined);
  const explicitRows = diagram.nodes.some((node) => node.row !== undefined);
  const wrap = mode === "flow" && !explicitColumns && !explicitRows && !hasGroups;
  const perRow = Math.max(1, Math.min(flowWrap, fallbackColumn));

  // Group lane ordering + Sugiyama barycenter ordering within each column so
  // swimlanes stay contiguous and multi-branch DAGs minimize edge crossings.
  const groupOrder = new Map<string, number>();
  for (const g of diagram.groups ?? []) if (!groupOrder.has(g.id)) groupOrder.set(g.id, groupOrder.size);
  for (const n of diagram.nodes) if (n.group && !groupOrder.has(n.group)) groupOrder.set(n.group, groupOrder.size);
  const declOrder = new Map(diagram.nodes.map((n, i) => [n.id, i]));

  const orderedNodes = (() => {
    if (mode !== "flow" || wrap || explicitRows) return diagram.nodes;
    const byCol = new Map<number, DiagramNodeInput[]>();
    for (const node of diagram.nodes) {
      const col = Math.max(0, layer.get(node.id) ?? 0);
      const list = byCol.get(col) ?? [];
      list.push(node);
      byCol.set(col, list);
    }
    const estRow = new Map<string, number>();
    const result: DiagramNodeInput[] = [];
    for (const col of [...byCol.keys()].sort((a, b) => a - b)) {
      const bucket = byCol.get(col)!;
      bucket.sort((a, b) => {
        const ga = a.group ? (groupOrder.get(a.group) ?? 999) : 999;
        const gb = b.group ? (groupOrder.get(b.group) ?? 999) : 999;
        if (ga !== gb) return ga - gb;
        const predsA = (predecessors.get(a.id) ?? []).map((p) => estRow.get(p)).filter((v): v is number => v !== undefined);
        const predsB = (predecessors.get(b.id) ?? []).map((p) => estRow.get(p)).filter((v): v is number => v !== undefined);
        if (predsA.length && predsB.length) {
          const baryA = predsA.reduce((s, v) => s + v, 0) / predsA.length;
          const baryB = predsB.reduce((s, v) => s + v, 0) / predsB.length;
          if (Math.abs(baryA - baryB) > 1e-6) return baryA - baryB;
        }
        return (declOrder.get(a.id) ?? 0) - (declOrder.get(b.id) ?? 0);
      });
      bucket.forEach((node, idx) => {
        estRow.set(node.id, idx);
        result.push(node);
      });
    }
    return result;
  })();

  // When groups are declared without explicit rows, give each group its own starting row band
  // so subgraph frames never overlap vertically across columns.
  const groupRowFloor = new Map<string, number>();
  if (hasGroups && !explicitRows) {
    const perGroupColCounts = new Map<string, Map<number, number>>();
    for (const node of orderedNodes) {
      const gid = node.group ?? "__ungrouped__";
      const col = Math.max(0, layer.get(node.id) ?? 0);
      const cols = perGroupColCounts.get(gid) ?? new Map<number, number>();
      cols.set(col, (cols.get(col) ?? 0) + 1);
      perGroupColCounts.set(gid, cols);
    }
    let nextFloor = 0;
    const allGroupIds = [...groupOrder.keys(), ...(perGroupColCounts.has("__ungrouped__") ? ["__ungrouped__"] : [])];
    for (const gid of allGroupIds) {
      const cols = perGroupColCounts.get(gid);
      if (!cols) continue;
      groupRowFloor.set(gid, nextFloor);
      nextFloor += Math.max(1, ...cols.values());
    }
  }

  const positions = new Map<string, BoardPoint>();
  const rows = new Map<number, number>();
  const occupied = new Map<number, Set<number>>();
  const claimRow = (column: number, preferred: number): number => {
    const used = occupied.get(column) ?? new Set<number>();
    let row = preferred;
    while (used.has(row)) row += 1;
    used.add(row);
    occupied.set(column, used);
    return row;
  };

  for (const node of orderedNodes) {
    const rawColumn = Math.max(0, layer.get(node.id) ?? 0);
    const column = wrap ? rawColumn % perRow : rawColumn;
    const wrappedRow = wrap ? Math.floor(rawColumn / perRow) : 0;
    const row = node.row ?? (wrap ? wrappedRow : Math.max(rows.get(column) ?? 0, groupRowFloor.get(node.group ?? "__ungrouped__") ?? 0));
    const placedRow = node.row !== undefined ? row : claimRow(column, row);
    rows.set(column, Math.max(rows.get(column) ?? 0, placedRow + 1));
    const reversed = wrap && wrappedRow % 2 === 1;
    const xColumn = reversed ? perRow - 1 - column : column;
    const laneOffset = hasGroups && !explicitRows
      ? (groupOrder.get(node.group ?? "") ?? groupOrder.size) * 32
      : 0;
    /*
     * A stated row is an absolute slot, so a long sequence grew straight down:
     * 22 rows reached y=3024 while the frame is capped at MAX_SHAPE_HEIGHT
     * (1200), and the content escaped the border. `parseBoard` rejects an
     * oversize frame, so the frame cannot grow to fit — the rows must fold.
     * Reading order and the row a node asked for both survive: a full column
     * starts a new page at the top.
     */
    const pageRows = Math.max(1, Math.floor((MAX_SHAPE_HEIGHT - 120) / (height + rowGap)));
    const page = Math.floor(placedRow / pageRows);
    const rowInPage = placedRow % pageRows;
    positions.set(node.id, {
      x: Math.round(origin.x + (xColumn + page * perRow) * (width + columnGap)),
      y: Math.round(origin.y + rowInPage * (height + rowGap) + laneOffset),
    });
  }
  return { origin, width, height, columnGap, rowGap, positions, rows };
}

export function placeDiagramBeside<T extends { origin?: { x: number; y: number }; replace?: boolean }>(
  diagram: T,
  existing: Array<{ type?: string; x: number; y: number; w: number; h: number }>,
): T {
  if (diagram.origin || diagram.replace || existing.length === 0) return diagram;
  let right = -Infinity;
  let bottom = -Infinity;
  let top = Infinity;
  for (const item of existing) {
    const itemRight = item.type === "line" ? Math.max(item.x, item.x + item.w) : item.x + item.w;
    const itemBottom = item.type === "line" ? Math.max(item.y, item.y + item.h) : item.y + item.h;
    const itemTop = item.type === "line" ? Math.min(item.y, item.y + item.h) : item.y;
    right = Math.max(right, itemRight);
    bottom = Math.max(bottom, itemBottom);
    top = Math.min(top, itemTop);
  }
  const besideX = Math.round(right + 120);
  const topY = Math.round(Math.max(120, top));
  if (besideX <= 18_000) return { ...diagram, origin: { x: besideX, y: topY } };
  return { ...diagram, origin: { x: 40, y: Math.round(Math.min(18_000, bottom + 140)) } };
}
