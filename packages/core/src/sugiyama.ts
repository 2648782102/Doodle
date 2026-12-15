import type { DiagramInput, Point } from "./types.js";
import type { Rect } from "./geometry.js";
import { ranks, type Size } from "./layout.js";
import { segmentHitsRect, simplify } from "./geometry.js";

const NODE_GAP = 44;
const RANK_GAP = 72;
const GROUP_PAD = 26;
const GROUP_TITLE = 40;
const GAP_BASE = 60;
const CHANNEL_GAP = 40;
const SOLO = "__solo__";

interface ChainEdge {
  from: string;
  to: string;
}

export interface SugiyamaResult {
  nodes: Map<string, Rect>;
  frames: Map<string, Rect>;
  bounds: Rect;
  order: string[];
  routes: Map<string, Point[]>;
}

function union(rects: Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w));
  const y2 = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

/**
 * Global layered (Sugiyama-lite) layout with cluster columns.
 * Long edges get dummy nodes at intermediate ranks; dummies live in the gap
 * after their source group (or inside the group for intra edges), so every
 * vertical segment spans exactly one rank gap (laminar intervals) and crossings
 * reduce to adjacent-rank order inversions, minimized by barycenter sweeps.
 */
export function layoutSugiyama(input: DiagramInput, sizes: Map<string, Size>): SugiyamaResult {
  const ids = input.nodes.map((node) => node.id!);
  const edges: ChainEdge[] = (input.edges ?? []).map((edge) => ({ from: edge.from, to: edge.to }));
  const groupOf = new Map<string, string>();
  const declared = new Map((input.groups ?? []).map((group) => [group.id, group.title]));
  for (const node of input.nodes) {
    const gid = node.group ?? SOLO;
    groupOf.set(node.id!, gid);
    if (!declared.has(gid) && gid !== SOLO) declared.set(gid, gid);
  }
  const groups = [...new Set(ids.map((id) => groupOf.get(id)!))];

  // group column order: subject first, then minimal inter-group span
  const metaEdges = edges.filter((edge) => groupOf.get(edge.from) !== groupOf.get(edge.to));
  const span = (order: string[]) => {
    const pos = new Map(order.map((gid, index) => [gid, index]));
    return metaEdges.reduce((sum, edge) => sum + Math.abs(pos.get(groupOf.get(edge.from)!)! - pos.get(groupOf.get(edge.to)!)!), 0);
  };
  const bySize = [...groups].sort((a, b) => ids.filter((id) => groupOf.get(id) === b).length - ids.filter((id) => groupOf.get(id) === a).length);
  let groupOrder = bySize;
  if (groups.length <= 8) {
    let best = Infinity;
    const permute = (prefix: string[], rest: string[]) => {
      if (!rest.length) {
        const score = (prefix[0] === bySize[0] ? 0 : 100000) + span(prefix) * 100;
        if (score < best) {
          best = score;
          groupOrder = prefix;
        }
        return;
      }
      for (let i = 0; i < rest.length; i += 1) permute([...prefix, rest[i]], [...rest.slice(0, i), ...rest.slice(i + 1)]);
    };
    permute([], bySize);
  }
  const groupIndex = new Map(groupOrder.map((gid, index) => [gid, index]));
  const gapAfter = (gid: string) => Math.min(groupIndex.get(gid)!, groupOrder.length - 2); // gap index between gid and next

  // tiers mode: groups become horizontal bands ordered by dependency; nodes
  // align across bands by barycenter so cross-band edges stay short verticals.
  const tiers = input.layout === "tiers";
  const rankGap = tiers ? 110 : RANK_GAP;
  let rankOf = ranks(ids, edges);
  if (tiers) {
    // SCC condensation: peer subsystems (cycles) share a tier; tiers order by dependency
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const sccOf = new Map<string, number>();
    let counter = 0;
    let sccCount = 0;
    const adj = new Map<string, string[]>(groups.map((g) => [g, []]));
    for (const edge of metaEdges) adj.get(groupOf.get(edge.from)!)!.push(groupOf.get(edge.to)!);
    const strong = (v: string): void => {
      index.set(v, counter);
      low.set(v, counter);
      counter += 1;
      stack.push(v);
      onStack.add(v);
      for (const w of adj.get(v) ?? []) {
        if (!index.has(w)) {
          strong(w);
          low.set(v, Math.min(low.get(v)!, low.get(w)!));
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v)!, index.get(w)!));
        }
      }
      if (low.get(v) === index.get(v)) {
        for (;;) {
          const w = stack.pop()!;
          onStack.delete(w);
          sccOf.set(w, sccCount);
          if (w === v) break;
        }
        sccCount += 1;
      }
    };
    for (const g of groups) if (!index.has(g)) strong(g);
    const sccIds = [...new Set([...sccOf.values()])].map(String);
    const sccEdges: ChainEdge[] = [];
    for (const edge of metaEdges) {
      const a = String(sccOf.get(groupOf.get(edge.from)!)!);
      const b = String(sccOf.get(groupOf.get(edge.to)!)!);
      if (a !== b) sccEdges.push({ from: a, to: b });
    }
    const sccRank = ranks(sccIds, sccEdges);
    const tierOf = (gid: string) => sccRank.get(String(sccOf.get(gid)!)) ?? 0;
    const maxTier = Math.max(0, ...[...sccRank.values()]);
    // subject tier on top: invert dependency ranks for reading order
    rankOf = new Map(ids.map((id) => [id, maxTier - tierOf(groupOf.get(id)!)]));
    groupOrder = [...groups].sort((a, b) => tierOf(a) - tierOf(b) || ids.filter((id) => groupOf.get(id) === b).length - ids.filter((id) => groupOf.get(id) === a).length);
  }
  const maxRank = Math.max(0, ...[...rankOf.values()]);

  // dummy chains
  const dummyGroup = new Map<string, string>(); // dummy id -> column key (group id or "gap:i")
  const dummyRank = new Map<string, number>();
  const chains = new Map<string, string[]>();
  const chainEdges: ChainEdge[] = [];
  for (const edge of edges) {
    const rf = rankOf.get(edge.from)!;
    const rt = rankOf.get(edge.to)!;
    if (rf === rt) {
      chainEdges.push(edge);
      continue;
    }
    const step = rt > rf ? 1 : -1;
    const sameGroup = groupOf.get(edge.from) === groupOf.get(edge.to);
    const column = tiers ? "__all__" : sameGroup ? groupOf.get(edge.from)! : `gap:${gapAfter(groupOf.get(edge.from)!)}`;
    const chain: string[] = [];
    const dummyRanks: number[] = [];
    if (Math.abs(rf - rt) === 1) dummyRanks.push(Math.min(rf, rt));
    else for (let r = rf + step; r !== rt; r += step) dummyRanks.push(r);
    for (const r of dummyRanks) {
      const dummy = `__d_${edge.from}_${edge.to}_${r}`;
      chain.push(dummy);
      dummyGroup.set(dummy, column);
      dummyRank.set(dummy, r);
      sizes.set(dummy, { w: 24, h: 24 });
    }
    chains.set(`${edge.from}->${edge.to}`, chain);
    let prev = edge.from;
    for (const dummy of chain) {
      chainEdges.push({ from: prev, to: dummy });
      prev = dummy;
    }
    chainEdges.push({ from: prev, to: edge.to });
  }

  const entityRank = (id: string) => rankOf.get(id) ?? dummyRank.get(id)!;
  const entityColumn = (id: string) => (tiers ? "__all__" : dummyGroup.get(id) ?? groupOf.get(id)!);
  const allEntities = [...ids, ...dummyGroup.keys()];

  // rows per column: entities at each rank, ordered by barycenter sweeps
  const columns = tiers ? ["__all__"] : [...groupOrder, ...groupOrder.slice(0, -1).map((_, i) => `gap:${i}`)];
  const rowsByColumn = new Map<string, string[][]>();
  for (const column of columns) {
    const rows: string[][] = Array.from({ length: maxRank + 1 }, () => []);
    for (const id of allEntities) if (entityColumn(id) === column) rows[entityRank(id)].push(id);
    rowsByColumn.set(column, rows);
  }
  const pos = new Map<string, number>();
  const reindex = () => {
    for (const rows of rowsByColumn.values()) rows.forEach((row) => row.forEach((id, index) => pos.set(id, index)));
  };
  reindex();
  const neighbors = new Map<string, string[]>();
  for (const edge of chainEdges) {
    neighbors.set(edge.from, [...(neighbors.get(edge.from) ?? []), edge.to]);
    neighbors.set(edge.to, [...(neighbors.get(edge.to) ?? []), edge.from]);
  }
  for (let sweep = 0; sweep < 6; sweep += 1) {
    const downward = sweep % 2 === 0;
    for (let r = 0; r <= maxRank; r += 1) {
      const rr = downward ? r : maxRank - r;
      for (const rows of rowsByColumn.values()) {
        const row = rows[rr];
        if (row.length < 2) continue;
        const bary = (id: string) => {
          const ns = (neighbors.get(id) ?? []).filter((n) => entityRank(n) === (downward ? rr - 1 : rr + 1));
          if (!ns.length) return pos.get(id) ?? 0;
          return ns.reduce((sum, n) => sum + (pos.get(n) ?? 0), 0) / ns.length;
        };
        rows[rr] = [...row].sort((a, b) => bary(a) - bary(b));
      }
      reindex();
    }
  }

  // coordinates
  const rowThickness = Array.from({ length: maxRank + 1 }, (_, r) => {
    const at = allEntities.filter((id) => entityRank(id) === r);
    return at.length ? Math.max(...at.map((id) => sizes.get(id)!.h)) : 76;
  });
  const rowY: number[] = [];
  let cursorY = 0;
  for (let r = 0; r <= maxRank; r += 1) {
    rowY.push(cursorY);
    cursorY += rowThickness[r] + rankGap;
  }
  const columnWidth = new Map<string, number>();
  for (const column of columns) {
    const rows = rowsByColumn.get(column)!;
    const isGap = column.startsWith("gap:");
    const breadth = Math.max(
      isGap ? GAP_BASE : 160,
      ...rows.map((row) => row.reduce((sum, id) => sum + sizes.get(id)!.w, 0) + NODE_GAP * Math.max(0, row.length - 1)),
    );
    columnWidth.set(column, breadth);
  }
  const columnX = new Map<string, number>();
  let cursorX = 0;
  if (tiers) {
    columnX.set("__all__", 0);
  } else {
    for (let i = 0; i < groupOrder.length; i += 1) {
      columnX.set(groupOrder[i], cursorX);
      cursorX += columnWidth.get(groupOrder[i])!;
      if (i < groupOrder.length - 1) {
        columnX.set(`gap:${i}`, cursorX);
        cursorX += columnWidth.get(`gap:${i}`)!;
      }
    }
  }

  const nodes = new Map<string, Rect>();
  const dummyRect = new Map<string, Rect>();
  for (const column of columns) {
    const rows = rowsByColumn.get(column)!;
    const x0 = columnX.get(column)!;
    const width = columnWidth.get(column)!;
    for (let r = 0; r <= maxRank; r += 1) {
      const row = rows[r];
      const breadth = row.reduce((sum, id) => sum + sizes.get(id)!.w, 0) + NODE_GAP * Math.max(0, row.length - 1);
      let x = x0 + (width - breadth) / 2;
      for (const id of row) {
        const size = sizes.get(id)!;
        const rect = { x, y: rowY[r] + (rowThickness[r] - size.h) / 2, w: size.w, h: size.h };
        if (dummyGroup.has(id)) dummyRect.set(id, rect);
        else nodes.set(id, rect);
        x += size.w + NODE_GAP;
      }
    }
  }

  const frames = new Map<string, Rect>();
  for (const gid of groupOrder) {
    if (gid === SOLO) continue;
    const rects = ids.filter((id) => groupOf.get(id) === gid).map((id) => nodes.get(id)!);
    const box = union(rects);
    frames.set(gid, { x: box.x - GROUP_PAD, y: box.y - GROUP_PAD - GROUP_TITLE, w: box.w + GROUP_PAD * 2, h: box.h + GROUP_PAD * 2 + GROUP_TITLE });
  }
  const bounds = union([...nodes.values(), ...frames.values()]);

  // routes
  const gapY = (r: number) => rowY[r] + rowThickness[r] + rankGap / 2;
  const centerOf = (id: string): Point => {
    const rect = nodes.get(id) ?? dummyRect.get(id)!;
    return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  };
  const routes = new Map<string, Point[]>();
  const intraLane = new Map<string, number>();
  {
    const buckets = new Map<number, string[]>();
    for (const edge of edges) {
      const rf = rankOf.get(edge.from)!;
      if (rf !== rankOf.get(edge.to)!) continue;
      if (groupOf.get(edge.from) !== groupOf.get(edge.to)) continue;
      buckets.set(rf, [...(buckets.get(rf) ?? []), `${edge.from}->${edge.to}`]);
    }
    for (const list of buckets.values()) {
      [...list]
        .sort((a, b) => Math.abs(centerOf(b.split("->")[0]).x - centerOf(b.split("->")[1]).x) - Math.abs(centerOf(a.split("->")[0]).x - centerOf(a.split("->")[1]).x))
        .forEach((key, index) => intraLane.set(key, index));
    }
  }
  for (const edge of edges) {
    const rf = rankOf.get(edge.from)!;
    const rt = rankOf.get(edge.to)!;
    const from = nodes.get(edge.from)!;
    const to = nodes.get(edge.to)!;
    const key = `${edge.from}->${edge.to}`;
    if (rf === rt) {
      const sameGroup = groupOf.get(edge.from) === groupOf.get(edge.to);
      if (sameGroup) {
        const leftToRight = centerOf(edge.from).x < centerOf(edge.to).x;
        const start = { x: leftToRight ? from.x + from.w : from.x, y: from.y + from.h / 2 };
        const end = { x: leftToRight ? to.x : to.x + to.w, y: to.y + to.h / 2 };
        const blocked = [...nodes.values()].some((rect) => rect !== from && rect !== to && segmentHitsRect(start, end, rect));
        if (!blocked) {
          routes.set(key, [start, end]);
        } else {
          // detour through a lane above the row so sibling nodes are never crossed
          const lane = intraLane.get(key) ?? 0;
          void lane;
          // shared bus above the row: horizontals merge, verticals are drops
          const gy = rowY[rf] - 80;
          const s = { x: from.x + from.w / 2, y: from.y };
          const e = { x: to.x + to.w / 2, y: to.y };
          routes.set(key, simplify([s, { x: s.x, y: gy }, { x: e.x, y: gy }, e]));
        }
      } else {
        // detour through the row gap above so intermediate containers are never crossed
        const gy = rf === 0 ? rowY[0] - rankGap / 2 : gapY(rf - 1);
        const start = { x: from.x + from.w / 2, y: from.y };
        const end = { x: to.x + to.w / 2, y: to.y };
        routes.set(key, simplify([start, { x: start.x, y: gy }, { x: end.x, y: gy }, end]));
      }
      continue;
    }
    const down = rt > rf;
    const start = { x: from.x + from.w / 2, y: down ? from.y + from.h : from.y };
    const end = { x: to.x + to.w / 2, y: down ? to.y : to.y + to.h };
    const chain = chains.get(key) ?? [];
    const points: Point[] = [start];
    if (chain.length === 1 && Math.abs(rf - rt) === 1) {
      const gy = gapY(Math.min(rf, rt));
      const cx = dummyRect.get(chain[0])!.x + 12;
      points.push({ x: start.x, y: gy });
      points.push({ x: cx, y: gy });
      points.push({ x: end.x, y: gy });
    } else if (chain.length) {
      const first = dummyRect.get(chain[0])!;
      const firstGap = down ? gapY(rf) : gapY(rf - 1);
      const lastGap = down ? gapY(rt - 1) : gapY(rt);
      points.push({ x: start.x, y: firstGap });
      points.push({ x: first.x + 12, y: firstGap });
      for (let i = 0; i < chain.length; i += 1) {
        const dummy = chain[i];
        const rect = dummyRect.get(dummy)!;
        if (down) {
          points.push({ x: rect.x + 12, y: rect.y });
          points.push({ x: rect.x + 12, y: rect.y + rect.h });
        } else {
          points.push({ x: rect.x + 12, y: rect.y + rect.h });
          points.push({ x: rect.x + 12, y: rect.y });
        }
        if (i < chain.length - 1) {
          const next = dummyRect.get(chain[i + 1])!;
          const gy = down ? gapY(dummyRank.get(dummy)!) : gapY(dummyRank.get(dummy)! - 1);
          points.push({ x: rect.x + 12, y: gy });
          points.push({ x: next.x + 12, y: gy });
        }
      }
      const lastRect = dummyRect.get(chain[chain.length - 1])!;
      points.push({ x: lastRect.x + 12, y: lastGap });
      points.push({ x: end.x, y: lastGap });
    }
    points.push(end);
    routes.set(key, simplify(points));
  }

  return { nodes, frames, bounds, order: groupOrder, routes };
}
