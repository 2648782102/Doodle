/**
 * Structure and explicit-row placement for semantic diagrams.
 *
 * Two jobs that both answer "where does this node go", and neither needs the
 * other: `buildStructure` is the half of Sugiyama that decides *structure* —
 * break cycles, rank every node, order each rank so edges cross as little as
 * possible — and `placeRowAlignedGrid` is the one thing that differs when the
 * author stated a `row`: pages are vertical slices of rows, folded in reading
 * order, with every card keeping its stated baseline.
 *
 * Without the first, a graph is drawn in declaration order, which is why a
 * fan-out looked like a row of identical tiles rather than a hierarchy.
 * Keeping the second apart from `layout.ts` is what stops that file growing
 * back into a single placement monolith.
 *
 * Deterministic by construction: ties keep declaration order, and every sweep
 * iterates the same arrays in the same direction.
 */

import type { BoardPoint, DiagramNodeInput } from "../model/types.js";
import type { NodeBox } from "./layout.js";

export interface GraphEdge {
  from: string;
  to: string;
  /** Layout runs left-to-right; a back edge is drawn but not ranked by. */
  reversed: boolean;
}

export interface GraphStructure {
  ranks: Map<string, number>;
  order: Map<string, number>;
  /** Nodes per rank after ordering. */
  rows: string[][];
  edges: GraphEdge[];
  /** Edges that span more than one rank, split into virtual waypoints. */
  longEdges: Array<{ edge: GraphEdge; via: string[] }>;
}

/**
 * Break cycles by depth-first search.
 *
 * A cycle has no valid layered drawing: some edge must point backwards. DFS
 * marks the edge that closes the cycle and only that edge is reversed for
 * ranking; it is still drawn, with the arrow pointing the way the author asked.
 */
function breakCycles(nodes: DiagramNodeInput[], edges: Array<{ from: string; to: string }>): GraphEdge[] {
  const outgoing = new Map<string, number[]>();
  edges.forEach((edge, index) => {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), index]);
  });
  const state = new Map<string, 0 | 1 | 2>();
  const reversed = new Set<number>();
  const visit = (id: string): void => {
    state.set(id, 1);
    for (const index of outgoing.get(id) ?? []) {
      const target = edges[index].to;
      if (target === id) continue;
      const seen = state.get(target) ?? 0;
      if (seen === 1) reversed.add(index);
      else if (seen === 0) visit(target);
    }
    state.set(id, 2);
  };
  for (const node of nodes) if (!state.has(node.id)) visit(node.id);
  return edges.map((edge, index) => ({ ...edge, reversed: reversed.has(index) }));
}

/**
 * Longest-path ranking.
 *
 * Every node sits one rank past its deepest predecessor. A breadth-first walk
 * (the previous behaviour) put every node at its *shortest* distance, so a
 * node reachable by both a short and a long path was pulled left and its long
 * edge became a diagonal across the diagram.
 */
function longestPath(nodes: DiagramNodeInput[], edges: GraphEdge[]): Map<string, number> {
  const indegree = new Map(nodes.map((node) => [node.id, 0]));
  const outgoing = new Map(nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of edges) {
    const from = edge.reversed ? edge.to : edge.from;
    const to = edge.reversed ? edge.from : edge.to;
    outgoing.get(from)!.push(to);
    indegree.set(to, (indegree.get(to) ?? 0) + 1);
  }
  const rank = new Map(nodes.map((node) => [node.id, 0]));
  const queue = nodes.filter((node) => (indegree.get(node.id) ?? 0) === 0).map((node) => node.id);
  const processed = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (processed.has(id)) continue;
    processed.add(id);
    for (const target of outgoing.get(id) ?? []) {
      rank.set(target, Math.max(rank.get(target) ?? 0, (rank.get(id) ?? 0) + 1));
      indegree.set(target, (indegree.get(target) ?? 1) - 1);
      if ((indegree.get(target) ?? 0) === 0 && !processed.has(target)) queue.push(target);
    }
  }
  // A residual cycle (only self loops remain after DFS breaking) keeps rank 0.
  return rank;
}

/**
 * Order each rank by the median of its neighbours, sweeping down then up.
 *
 * This is the cheap barycenter/median heuristic from Sugiyama. It is not the
 * optimal crossing count, but it reliably untangles a fan-out and a diamond,
 * which is what a semantic diagram is made of.
 */
function orderRanks(rows: string[][], parents: Map<string, string[]>, children: Map<string, string[]>): void {
  const position = new Map<string, number>();
  const reindex = (): void => {
    rows.forEach((row) => row.forEach((id, index) => position.set(id, index)));
  };
  reindex();
  const sweep = (down: boolean): void => {
    const indices = down
      ? rows.map((_, index) => index).filter((index) => index > 0)
      : rows.map((_, index) => index).filter((index) => index < rows.length - 1).reverse();
    for (const index of indices) {
      const neighbours = down ? parents : children;
      const current = rows[index];
      const scored = current.map((id, declared) => {
        const values = (neighbours.get(id) ?? [])
          .map((other) => position.get(other))
          .filter((value): value is number => value !== undefined)
          .sort((left, right) => left - right);
        // Median, not mean: one wildly placed neighbour should not drag a node
        // across the whole rank.
        const median = values.length === 0
          ? declared
          : values.length % 2 === 1
            ? values[(values.length - 1) / 2]
            : (values[values.length / 2 - 1] + values[values.length / 2]) / 2;
        return { id, median, declared };
      });
      scored.sort((left, right) => (left.median - right.median) || (left.declared - right.declared));
      rows[index] = scored.map((entry) => entry.id);
      rows[index].forEach((id, at) => position.set(id, at));
    }
  };
  for (let pass = 0; pass < 4; pass += 1) {
    sweep(pass % 2 === 0);
  }
}

export function buildStructure(
  nodes: DiagramNodeInput[],
  edges: Array<{ from: string; to: string }>,
  explicitRank: (node: DiagramNodeInput) => number | undefined,
): GraphStructure {
  const broken = breakCycles(nodes, edges);
  const derived = longestPath(nodes, broken);
  const ranks = new Map<string, number>();
  for (const node of nodes) {
    const explicit = explicitRank(node);
    ranks.set(node.id, explicit ?? derived.get(node.id) ?? 0);
  }
  const rows: string[][] = [];
  for (const node of nodes) {
    const rank = ranks.get(node.id)!;
    while (rows.length <= rank) rows.push([]);
    rows[rank].push(node.id);
  }
  const parents = new Map(nodes.map((node) => [node.id, [] as string[]]));
  const children = new Map(nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of broken) {
    const from = edge.reversed ? edge.to : edge.from;
    const to = edge.reversed ? edge.from : edge.to;
    if ((ranks.get(from) ?? 0) >= (ranks.get(to) ?? 0)) continue;
    children.get(from)!.push(to);
    parents.get(to)!.push(from);
  }
  orderRanks(rows, parents, children);
  const order = new Map<string, number>();
  rows.forEach((row) => row.forEach((id, index) => order.set(id, index)));
  const longEdges = broken
    .map((edge) => {
      const from = edge.reversed ? edge.to : edge.from;
      const to = edge.reversed ? edge.from : edge.to;
      const a = ranks.get(from) ?? 0;
      const b = ranks.get(to) ?? 0;
      const via = Array.from({ length: Math.max(0, b - a - 1) }, (_, index) => `__via_${from}_${to}_${index}`);
      return { edge, via };
    })
    .filter((entry) => entry.via.length > 0);
  return { ranks, order, rows, edges: broken, longEdges };
}

/** A frame is at most 2000x1200; keep its title, legend, and margins inside. */
const CONTENT_WIDTH = 2000 - 120;

export interface GridPlacement {
  diagram: { nodes: DiagramNodeInput[] };
  origin: BoardPoint;
  columns: number[];
  ranks: Map<string, number>;
  rows: string[][];
  positions: Map<string, BoardPoint>;
  sizes: Map<string, NodeBox>;
  widthOf: (id: string) => number;
  heightOf: (id: string) => number;
  baseHeight: number;
  widthFloor: number;
  columnGap: number;
  rowGap: number;
  rowValues: number[];
  rowHeights: Map<number, number>;
  pages: number[][];
}

/**
 * Row-aligned grids are placed by *reading order*: page 0's columns, then
 * page 1's columns.
 *
 * A page is a vertical slice of stated rows; a column slice is a horizontal
 * slice of stated columns. When there is more than one column slice the grid
 * is too wide, so slices stack downward and each page starts after the
 * previous page's slices. When there is only one column slice, the page split
 * is vertical overflow and the pages sit side by side, which is what keeps a
 * 22-step timeline readable instead of one 3k-tall strip.
 */
export function placeRowAlignedGrid({
  diagram,
  origin,
  columns,
  ranks,
  rows,
  positions,
  sizes,
  widthOf,
  heightOf,
  baseHeight,
  widthFloor,
  columnGap,
  rowGap,
  rowValues,
  rowHeights,
  pages,
}: GridPlacement): void {
  const columnWidth = (rank: number): number => Math.max(...(rows[rank] ?? []).map(widthOf), widthFloor);
  const columnPages: number[][] = [];
  let columnPage: number[] = [];
  let columnUsed = 0;
  for (const rank of columns) {
    const next = columnWidth(rank) + (columnPage.length ? columnGap : 0);
    if (columnPage.length && columnUsed + next > CONTENT_WIDTH) {
      columnPages.push(columnPage);
      columnPage = [];
      columnUsed = 0;
    }
    columnPage.push(rank);
    columnUsed += next;
  }
  if (columnPage.length) columnPages.push(columnPage);
  const wide = columnPages.length > 1;
  let cursorX = origin.x;
  let cursorY = origin.y;
  for (const page of pages) {
    let pageWidth = 0;
    for (const columnSlice of columnPages) {
      const offsets = new Map<number, number>();
      let used = 0;
      for (const value of page) {
        offsets.set(value, used);
        used += (rowHeights.get(value) ?? baseHeight) + rowGap;
      }
      const tileHeight = page.reduce((sum, value) => sum + (rowHeights.get(value) ?? baseHeight), 0)
        + Math.max(0, page.length - 1) * rowGap;
      /*
       * A wide grid's slices stack (`tileX` stays at the cursor); a narrow one's
       * pages sit side by side (`pageWidth` advances the cursor after each
       * page). Mixing the two is what put the second matrix block to the right
       * of the first and then scaled the whole diagram to fit.
       */
      const tileX = wide ? cursorX : cursorX + pageWidth;
      let x = tileX;
      for (const rank of columnSlice) {
        for (const value of page) {
          const ids = diagram.nodes
            .filter((node) => node.row === value && ranks.get(node.id) === rank)
            .map((node) => node.id);
          for (const id of ids) {
            const box = sizes.get(id)!;
            positions.set(id, {
              x: Math.round(x + Math.max(0, (columnWidth(rank) - box.w) / 2)),
              y: Math.round(cursorY + (offsets.get(value) ?? 0)),
            });
          }
        }
        x += columnWidth(rank) + columnGap;
      }
      const sliceWidth = columnSlice.reduce((sum, rank) => sum + columnWidth(rank), 0)
        + Math.max(0, columnSlice.length - 1) * columnGap;
      if (wide) {
        cursorY += tileHeight + rowGap * 2;
      } else {
        pageWidth = Math.max(pageWidth, sliceWidth + columnGap * 2);
      }
    }
    if (wide) {
      cursorX = origin.x;
    } else {
      cursorX += pageWidth;
    }
  }
  void rowValues;
}
