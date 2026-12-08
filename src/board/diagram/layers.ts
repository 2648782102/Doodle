/**
 * Layering and in-layer ordering for semantic diagrams.
 *
 * This is the half of Sugiyama that decides *structure*: break cycles, assign
 * every node to a rank, then order each rank so edges cross as little as
 * possible. Coordinates come later. Without it a graph is drawn in declaration
 * order, which is why a fan-out looked like a row of identical tiles rather
 * than a hierarchy.
 *
 * Deterministic by construction: ties keep declaration order, and every sweep
 * iterates the same arrays in the same direction.
 */

import type { DiagramNodeInput } from "../model/types.js";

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
