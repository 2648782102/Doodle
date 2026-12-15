import type { DiagramInput, Point } from "./types.js";
import type { Rect } from "./geometry.js";

export interface Size {
  w: number;
  h: number;
}

export interface LayoutResult {
  nodes: Map<string, Rect>;
  frames: Map<string, Rect>;
  bounds: Rect;
  /** meta direction used between groups */
  direction: "LR" | "TB";
  groupOf: Map<string, string>;
  /** group order along the meta direction */
  order: string[];
}

const NODE_GAP = 44;
const RANK_GAP = 64;
const GROUP_GAP = 170;
const GROUP_PAD = 26;
const GROUP_TITLE = 40;
const SOLO = "__solo__";

interface Edge {
  from: string;
  to: string;
  dashed?: boolean;
}

/** Longest-path ranks; back edges (cycles) are dropped for ranking only. */
export function ranks(ids: string[], edges: Edge[]): Map<string, number> {
  const incoming = new Map(ids.map((id) => [id, [] as string[]]));
  const outgoing = new Map(ids.map((id) => [id, [] as string[]]));
  for (const edge of edges) {
    if (!incoming.has(edge.to) || !outgoing.has(edge.from)) continue;
    incoming.get(edge.to)!.push(edge.from);
    outgoing.get(edge.from)!.push(edge.to);
  }
  // DFS cycle break
  const state = new Map<string, number>();
  const acyclic: Edge[] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    for (const next of outgoing.get(id) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 1) continue; // back edge
      acyclic.push({ from: id, to: next });
      if (s === 0) visit(next);
    }
    state.set(id, 2);
  };
  for (const id of ids) if ((state.get(id) ?? 0) === 0) visit(id);

  const inDeg = new Map(ids.map((id) => [id, 0]));
  const out = new Map(ids.map((id) => [id, [] as string[]]));
  for (const edge of acyclic) {
    inDeg.set(edge.to, (inDeg.get(edge.to) ?? 0) + 1);
    out.get(edge.from)!.push(edge.to);
  }
  const rank = new Map(ids.map((id) => [id, 0]));
  const queue = ids.filter((id) => inDeg.get(id) === 0);
  while (queue.length) {
    const id = queue.shift()!;
    for (const next of out.get(id) ?? []) {
      rank.set(next, Math.max(rank.get(next) ?? 0, (rank.get(id) ?? 0) + 1));
      inDeg.set(next, (inDeg.get(next) ?? 0) - 1);
      if (inDeg.get(next) === 0) queue.push(next);
    }
  }
  return rank;
}

/** Barycenter sweeps to order nodes within ranks, reducing crossings. */
function orderRanks(rankOf: Map<string, number>, edges: Edge[], initial: string[]): string[][] {
  const maxRank = Math.max(0, ...[...rankOf.values()]);
  const rows: string[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const id of initial) rows[rankOf.get(id) ?? 0].push(id);
  const pos = new Map<string, number>();
  const reindex = () => rows.forEach((row) => row.forEach((id, index) => pos.set(id, index)));
  reindex();
  const neighbors = new Map<string, string[]>();
  for (const edge of edges) {
    neighbors.set(edge.from, [...(neighbors.get(edge.from) ?? []), edge.to]);
    neighbors.set(edge.to, [...(neighbors.get(edge.to) ?? []), edge.from]);
  }
  for (let sweep = 0; sweep < 4; sweep += 1) {
    const downward = sweep % 2 === 0;
    const order = downward ? rows.map((_, i) => i) : rows.map((_, i) => rows.length - 1 - i);
    for (const r of order) {
      if (r === 0 && downward) continue;
      if (r === rows.length - 1 && !downward) continue;
      const bary = (id: string) => {
        const ns = (neighbors.get(id) ?? []).filter((n) => (rankOf.get(n) ?? 0) === (downward ? r - 1 : r + 1));
        if (!ns.length) return pos.get(id) ?? 0;
        return ns.reduce((sum, n) => sum + (pos.get(n) ?? 0), 0) / ns.length;
      };
      rows[r] = [...rows[r]].sort((a, b) => bary(a) - bary(b));
      reindex();
    }
  }
  return rows;
}

function union(rects: Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w));
  const y2 = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

/** Lay out one group's internals perpendicular to the meta direction. */
function layoutInternal(ids: string[], edges: Edge[], sizes: Map<string, Size>, vertical: boolean): Map<string, Rect> {
  const rankOf = ranks(ids, edges);
  const rows = orderRanks(rankOf, edges, ids);
  const result = new Map<string, Rect>();
  let cursor = 0;
  for (const row of rows) {
    if (!row.length) continue;
    const thickness = Math.max(...row.map((id) => (vertical ? sizes.get(id)!.h : sizes.get(id)!.w)));
    const breadth = row.reduce((sum, id) => sum + (vertical ? sizes.get(id)!.w : sizes.get(id)!.h), 0) + NODE_GAP * (row.length - 1);
    let offset = -breadth / 2;
    for (const id of row) {
      const size = sizes.get(id)!;
      if (vertical) {
        result.set(id, { x: offset, y: cursor, w: size.w, h: size.h });
        offset += size.w + NODE_GAP;
      } else {
        result.set(id, { x: cursor, y: offset, w: size.w, h: size.h });
        offset += size.h + NODE_GAP;
      }
    }
    cursor += thickness + RANK_GAP;
  }
  const box = union([...result.values()]);
  for (const [id, rect] of result) result.set(id, { ...rect, x: rect.x - box.x, y: rect.y - box.y });
  return result;
}

export function layoutDiagram(input: DiagramInput, sizes: Map<string, Size>): LayoutResult {
  const direction = input.direction ?? "LR";
  const vertical = direction === "LR"; // groups flow LR → internals stack TB
  const declared = new Map((input.groups ?? []).map((group) => [group.id, group.title]));
  const groupOf = new Map<string, string>();
  for (const node of input.nodes) {
    const gid = node.group ?? SOLO;
    groupOf.set(node.id!, gid);
    if (!declared.has(gid) && gid !== SOLO) declared.set(gid, gid);
  }
  const members = new Map<string, string[]>();
  for (const node of input.nodes) {
    const gid = groupOf.get(node.id!)!;
    members.set(gid, [...(members.get(gid) ?? []), node.id!]);
  }
  const edges: Edge[] = (input.edges ?? []).map((edge) => ({ from: edge.from, to: edge.to, dashed: edge.style === "dashed" }));

  // internal layout per group
  const internal = new Map<string, Map<string, Rect>>();
  const contentBox = new Map<string, Rect>();
  for (const [gid, ids] of members) {
    const intra = edges.filter((edge) => groupOf.get(edge.from) === gid && groupOf.get(edge.to) === gid);
    const placed = layoutInternal(ids, intra, sizes, vertical);
    internal.set(gid, placed);
    contentBox.set(gid, union([...placed.values()]));
  }
  const frameSize = new Map<string, Size>();
  for (const [gid, box] of contentBox) {
    frameSize.set(gid, { w: box.w + GROUP_PAD * 2, h: box.h + GROUP_PAD * 2 + GROUP_TITLE });
  }

  // meta layout over groups
  const gids = [...members.keys()];
  const metaEdges: Edge[] = [];
  for (const edge of edges) {
    const a = groupOf.get(edge.from)!;
    const b = groupOf.get(edge.to)!;
    if (a === b) continue;
    metaEdges.push({ from: a, to: b });
  }
  // Optimal linear arrangement: one group per column/row, minimizing the total
  // span of inter-group edges. Brute force for <=8 groups, greedy otherwise.
  const bySize = [...gids].sort((a, b) => members.get(b)!.length - members.get(a)!.length);
  const span = (order: string[]) => {
    const pos = new Map(order.map((gid, index) => [gid, index]));
    return metaEdges.reduce((sum, edge) => sum + Math.abs(pos.get(edge.from)! - pos.get(edge.to)!), 0);
  };
  let bestOrder = bySize;
  if (gids.length <= 8) {
    let bestScore = Infinity;
    const permute = (prefix: string[], rest: string[]) => {
      if (!rest.length) {
        // Primary: keep the largest group (the subject) first so the diagram
        // reads subject-outward; secondary: total inter-group span.
        const score = (prefix[0] === bySize[0] ? 0 : 100000) + span(prefix) * 100;
        if (score < bestScore) {
          bestScore = score;
          bestOrder = prefix;
        }
        return;
      }
      for (let i = 0; i < rest.length; i += 1) {
        permute([...prefix, rest[i]], [...rest.slice(0, i), ...rest.slice(i + 1)]);
      }
    };
    permute([], bySize);
  } else {
    bestOrder = [...bySize].sort((a, b) => {
      const degree = (gid: string) => metaEdges.filter((edge) => edge.from === gid || edge.to === gid).length;
      return degree(b) - degree(a);
    });
  }
  const metaRows = bestOrder.map((gid) => [gid]);
  const groupOrigin = new Map<string, Point>();
  let cursor = 0;
  for (const row of metaRows) {
    if (!row.length) continue;
    const thickness = Math.max(...row.map((gid) => (vertical ? frameSize.get(gid)!.w : frameSize.get(gid)!.h)));
    const breadth = row.reduce((sum, gid) => sum + (vertical ? frameSize.get(gid)!.h : frameSize.get(gid)!.w), 0) + GROUP_GAP * (row.length - 1);
    let offset = -breadth / 2;
    for (const gid of row) {
      const size = frameSize.get(gid)!;
      groupOrigin.set(gid, vertical ? { x: cursor, y: offset } : { x: offset, y: cursor });
      offset += (vertical ? size.h : size.w) + GROUP_GAP;
    }
    cursor += thickness + GROUP_GAP;
  }

  const nodes = new Map<string, Rect>();
  const frames = new Map<string, Rect>();
  for (const [gid, placed] of internal) {
    const origin = groupOrigin.get(gid)!;
    const size = frameSize.get(gid)!;
    if (gid !== SOLO) {
      frames.set(gid, { x: origin.x, y: origin.y, w: size.w, h: size.h });
    }
    for (const [id, rect] of placed) {
      nodes.set(id, {
        x: origin.x + GROUP_PAD + rect.x,
        y: origin.y + GROUP_PAD + GROUP_TITLE + rect.y,
        w: rect.w,
        h: rect.h,
      });
    }
  }
  const bounds = union([...nodes.values(), ...frames.values()]);
  return { nodes, frames, bounds, direction, groupOf, order: bestOrder };
}
