import type { ConnectorSide, DiagramInput, Point } from "./types.js";
import type { Rect } from "./geometry.js";
import { ranks, type Size } from "./layout.js";
import { collinearOverlap, crossingPoints, polylineHitsRect, segmentHitsRect, simplify } from "./geometry.js";
import { separateOverlaps } from "./deoverlap.js";
import { profileFor } from "./profiles.js";
import { computeHops } from "./hops.js";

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
  hops: Map<string, Point[]>;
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
  const explicitOrder = (input.groupOrder ?? []).filter((gid) => groups.includes(gid));
  if (explicitOrder.length) {
    groupOrder = [...explicitOrder, ...groups.filter((gid) => !explicitOrder.includes(gid))];
  } else if (groups.length <= 8) {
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
  const profile = profileFor(input);
  const tiers = profile.columns === "single";
  // lane offsets and port spreading help layered views; component layouts keep plain routing
  // Lane offsets and port spreading were measured to regress crossings (usecase 0 -> 54)
  // without removing channel overlaps, so they stay off until corridor channel assignment exists.
  const fancy = false;
  const rankGap = tiers ? 110 : RANK_GAP;
  let rankOf = ranks(ids, edges);
  if (tiers) {
    // Architecture tiers are author-defined: declaration order of groups is the
    // top-to-bottom layer order (conceptual layers, not dependency SCCs).
    const declaredOrder = (input.groups ?? []).map((group) => group.id).filter((gid) => groups.includes(gid));
    const tierIndex = new Map(declaredOrder.map((gid, index) => [gid, index]));
    for (const gid of groups) if (!tierIndex.has(gid)) tierIndex.set(gid, declaredOrder.length);
    rankOf = new Map(ids.map((id) => [id, tierIndex.get(groupOf.get(id)!) ?? 0]));
    groupOrder = [...groups].sort((a, b) => (tierIndex.get(a) ?? 0) - (tierIndex.get(b) ?? 0));
  }
  const maxRank = Math.max(0, ...[...rankOf.values()]);

  // dummy chains
  const dummyGroup = new Map<string, string>(); // dummy id -> column key (group id or "gap:i")
  const dummyRank = new Map<string, number>();
  const chains = new Map<string, string[]>();
  const chainEdges: ChainEdge[] = [];
  // chains and same-rank edges first, so adjacent edges can be checked against them
  const isAdjacent = (edge: ChainEdge) => {
    const rf = rankOf.get(edge.from);
    const rt = rankOf.get(edge.to);
    return rf !== undefined && rt !== undefined && Math.abs(rf - rt) === 1;
  };
  const ordered = [...edges].sort((a, b) => Number(isAdjacent(a)) - Number(isAdjacent(b)));
  for (const edge of ordered) {
    if (!rankOf.has(edge.from) || !rankOf.has(edge.to)) continue; // frame-level flows are routed by the caller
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
  // explicit node order wins over barycenter reshuffling
  const nodeOrderIndex = new Map((input.nodeOrder ?? []).map((id, index) => [id, index]));
  if (nodeOrderIndex.size) {
    const ownerOf = (id: string) => {
      const match = id.match(/^__d_(.+?)_(.+?)_\d+$/);
      return match ? match[1] : id;
    };
    const key = (id: string) => nodeOrderIndex.get(ownerOf(id)) ?? Number.MAX_SAFE_INTEGER;
    for (const rows of rowsByColumn.values()) {
      for (let r = 0; r < rows.length; r += 1) {
        rows[r] = [...rows[r]].sort((a, b) => key(a) - key(b));
      }
    }
    reindex();
  }

  // crossing-minimizing adjacent swaps (skipped when the caller fixed the order)
  if (!nodeOrderIndex.size) {
    const pairsByRank = new Map<number, Array<[string, string]>>();
    for (const edge of chainEdges) {
      const ra = entityRank(edge.from);
      const rb = entityRank(edge.to);
      if (Math.abs(ra - rb) !== 1) continue;
      const low = ra < rb ? edge.from : edge.to;
      const high = ra < rb ? edge.to : edge.from;
      const r = Math.min(ra, rb);
      pairsByRank.set(r, [...(pairsByRank.get(r) ?? []), [low, high]]);
    }
    const globalPos = () => {
      const pos = new Map<string, number>();
      for (let r = 0; r <= maxRank; r += 1) {
        let index = 0;
        for (const column of columns) {
          for (const id of rowsByColumn.get(column)![r] ?? []) pos.set(id, index++);
        }
      }
      return pos;
    };
    const countCrossings = (pos: Map<string, number>, r: number) => {
      const list = pairsByRank.get(r) ?? [];
      let total = 0;
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const dl = pos.get(list[i][0])! - pos.get(list[j][0])!;
          const dh = pos.get(list[i][1])! - pos.get(list[j][1])!;
          if (dl * dh < 0) total += 1;
        }
      }
      return total;
    };
    for (let pass = 0; pass < 6; pass += 1) {
      let improved = false;
      for (let r = 0; r <= maxRank; r += 1) {
        for (const column of columns) {
          const row = rowsByColumn.get(column)![r];
          for (let i = 0; i + 1 < row.length; i += 1) {
            const before = countCrossings(globalPos(), r - 1) + countCrossings(globalPos(), r);
            [row[i], row[i + 1]] = [row[i + 1], row[i]];
            const after = countCrossings(globalPos(), r - 1) + countCrossings(globalPos(), r);
            if (after < before) improved = true;
            else [row[i], row[i + 1]] = [row[i + 1], row[i]];
          }
        }
      }
      if (!improved) break;
    }
    reindex();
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
    const cellW = input.alignColumns && tiers ? Math.max(...[...sizes.values()].map((size) => size.w)) + NODE_GAP : 0;
    for (let r = 0; r <= maxRank; r += 1) {
      const row = rows[r];
      if (cellW) {
        row.forEach((id, index) => {
          const size = sizes.get(id)!;
          const rect = { x: x0 + index * cellW + (cellW - NODE_GAP - size.w) / 2, y: rowY[r] + (rowThickness[r] - size.h) / 2, w: size.w, h: size.h };
          if (dummyGroup.has(id)) dummyRect.set(id, rect);
          else nodes.set(id, rect);
        });
        continue;
      }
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
  const buildRoutes = (lanesOn: boolean): Map<string, Point[]> => {
  const adjMeta = new Map<string, { start: Point; end: Point; gap: number }>();
  const routeOrder = [...edges].sort((a, b) => Number(isAdjacent(a)) - Number(isAdjacent(b)));
  // port spreading: fan-outs from one node no longer share a single point
  const sideFor = (edge: ChainEdge): [ConnectorSide, ConnectorSide] => {
    const rf = rankOf.get(edge.from) ?? 0;
    const rt = rankOf.get(edge.to) ?? 0;
    if (rf === rt) return centerOf(edge.from).x < centerOf(edge.to).x ? ["right", "left"] : ["left", "right"];
    return rt > rf ? ["bottom", "top"] : ["top", "bottom"];
  };
  const portUse = new Map<string, number>();
  for (const edge of edges) {
    if (!rankOf.has(edge.from) || !rankOf.has(edge.to)) continue;
    const [fs, ts] = sideFor(edge);
    for (const [id, side] of [[edge.from, fs], [edge.to, ts]] as Array<[string, ConnectorSide]>) {
      const key = `${id}:${side}`;
      portUse.set(key, (portUse.get(key) ?? 0) + 1);
    }
  }
  const portIndex = new Map<string, number>();
  const portPoint = (id: string, side: ConnectorSide, spread = true): Point => {
    const rect = nodes.get(id)!;
    const key = `${id}:${side}`;
    const total = portUse.get(key) ?? 1;
    const index = portIndex.get(key) ?? 0;
    portIndex.set(key, index + 1);
    // spreading only adjacent edges keeps chain geometry identical to the trunk variant,
    // so lane separation can never introduce crossings the trunk did not have
    const offset = spread && (fancy || lanesOn) ? (index - (total - 1) / 2) * 14 : 0;
    if (side === "top") return { x: rect.x + rect.w / 2 + offset, y: rect.y };
    if (side === "bottom") return { x: rect.x + rect.w / 2 + offset, y: rect.y + rect.h };
    if (side === "left") return { x: rect.x, y: rect.y + rect.h / 2 + offset };
    return { x: rect.x + rect.w, y: rect.y + rect.h / 2 + offset };
  };
  // lane offsets inside each row gap so horizontals do not stack on one line
  const gapLane = new Map<number, number>();
  const laneY = (r: number) => {
    if (!fancy) return gapY(r);
    const used = gapLane.get(r) ?? 0;
    gapLane.set(r, used + 1);
    return gapY(r) + Math.min(used * 10, Math.max(0, rankGap / 2 - 10));
  };
  const routes = new Map<string, Point[]>();
  // optional per-edge lanes: every edge that traverses a gap gets its own y in it
  const laneOf = new Map<string, { y: number; slot: number }>();
  if (lanesOn) {
    const byGap = new Map<number, Array<{ key: string; x: number; tx: number }>>();
    for (const edge of edges) {
      const rf = rankOf.get(edge.from);
      const rt = rankOf.get(edge.to);
      if (rf === undefined || rt === undefined) continue;
      const base = `${edge.from}->${edge.to}`;
      const gaps: number[] = [];
      if (rf === rt) {
        if (rf > 0) gaps.push(rf - 1);
      } else if (Math.abs(rf - rt) === 1) {
        gaps.push(Math.min(rf, rt));
      } else {
        const step = rt > rf ? 1 : -1;
        for (let r = rf; r !== rt; r += step) gaps.push(Math.min(r, r + step));
      }
      for (const gap of gaps) {
        // same source: the farther target takes the lane closer to the source row,
        // otherwise the nearer edge's vertical crosses the farther edge's horizontal
        byGap.set(gap, [...(byGap.get(gap) ?? []), { key: `${base}@${gap}`, x: centerOf(edge.from).x, tx: centerOf(edge.to).x }]);
      }
    }
    for (const [gap, list] of byGap) {
      const sorted = [...list].sort((a, b) => a.x - b.x || b.tx - a.tx);
      const top = rowY[gap] + rowThickness[gap] + 8;
      const spacing = Math.min(10, Math.max(4, (rankGap - 16) / Math.max(1, sorted.length)));
      sorted.forEach((entry, index) => laneOf.set(entry.key, { y: top + index * spacing, slot: index }));
    }
  }
  const gapYFor = (key: string, gap: number) => (lanesOn ? laneOf.get(`${key}@${gap}`)?.y ?? gapY(gap) : laneY(gap));
  const gapSlot = (key: string, gap: number) => (lanesOn ? laneOf.get(`${key}@${gap}`)?.slot ?? 0 : 0);
  // in lanes mode chains stay on the trunk; only adjacent edges are separated (never adding crossings)
  const chainGapY = (key: string, gap: number) => (lanesOn ? gapY(gap) : gapYFor(key, gap));
  const chainSlot = (key: string, gap: number) => (lanesOn ? 0 : gapSlot(key, gap));
  const intraLane = new Map<string, number>();
  {
    const buckets = new Map<number, string[]>();
    for (const edge of edges) {
      if (!rankOf.has(edge.from) || !rankOf.has(edge.to)) continue;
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
  for (const edge of routeOrder) {
    const rf = rankOf.get(edge.from);
    const rt = rankOf.get(edge.to);
    if (rf === undefined || rt === undefined) continue;
    const from = nodes.get(edge.from)!;
    const to = nodes.get(edge.to)!;
    const key = `${edge.from}->${edge.to}`;
    const [fromSide, toSide] = sideFor(edge);
    if (rf === rt) {
      const sameGroup = groupOf.get(edge.from) === groupOf.get(edge.to);
      if (sameGroup) {
        const start = portPoint(edge.from, fromSide, false);
        const end = portPoint(edge.to, toSide, false);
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
        const gy = rf === 0 ? rowY[0] - rankGap / 2 : gapYFor(key, rf - 1);
        const start = portPoint(edge.from, "top", false);
        const end = portPoint(edge.to, "top", false);
        routes.set(key, simplify([start, { x: start.x, y: gy }, { x: end.x, y: gy }, end]));
      }
      continue;
    }
    const down = rt > rf;
    const chain = chains.get(key) ?? [];
    const adjacent = chain.length === 1 && Math.abs(rf - rt) === 1;
    const start = portPoint(edge.from, fromSide, adjacent);
    const end = portPoint(edge.to, toSide, adjacent);
    const points: Point[] = [start];
    if (adjacent) {
      const gap = Math.min(rf, rt);
      // lanes mode starts every adjacent edge on the trunk; separation happens afterwards
      const gy = lanesOn ? gapY(gap) : gapYFor(key, gap);
      adjMeta.set(key, { start, end, gap });
      const cx = dummyRect.get(chain[0])!.x + 12 + gapSlot(key, gap) * 6;
      points.push({ x: start.x, y: gy });
      points.push({ x: cx, y: gy });
      points.push({ x: end.x, y: gy });
    } else if (chain.length) {
      const first = dummyRect.get(chain[0])!;
      const firstGap = chainGapY(key, down ? rf : rf - 1);
      const lastGap = chainGapY(key, down ? rt - 1 : rt);
      points.push({ x: start.x, y: firstGap });
      points.push({ x: first.x + 12, y: firstGap });
      for (let i = 0; i < chain.length; i += 1) {
        const dummy = chain[i];
        const rect = dummyRect.get(dummy)!;
        const channelX = rect.x + 12 + chainSlot(key, down ? dummyRank.get(dummy)! : dummyRank.get(dummy)! - 1) * 6;
        if (down) {
          points.push({ x: channelX, y: rect.y });
          points.push({ x: channelX, y: rect.y + rect.h });
        } else {
          points.push({ x: channelX, y: rect.y + rect.h });
          points.push({ x: channelX, y: rect.y });
        }
        if (i < chain.length - 1) {
          const next = dummyRect.get(chain[i + 1])!;
          const gy = chainGapY(key, down ? dummyRank.get(dummy)! : dummyRank.get(dummy)! - 1);
          points.push({ x: channelX, y: gy });
          points.push({ x: next.x + 12 + chainSlot(key, down ? dummyRank.get(dummy)! : dummyRank.get(dummy)! - 1) * 6, y: gy });
        }
      }
      const lastRect = dummyRect.get(chain[chain.length - 1])!;
      points.push({ x: lastRect.x + 12 + chainSlot(key, down ? rt - 1 : rt) * 6, y: lastGap });
      points.push({ x: end.x, y: lastGap });
    }
    points.push(end);
    routes.set(key, simplify(points));
  }

  // lane separation: move an edge off the trunk only when it adds no crossing and removes overlap
  if (lanesOn) {
    for (let pass = 0; pass < 6; pass += 1) {
      let improved = false;
      for (const [key, meta] of adjMeta) {
        const current = routes.get(key)!;
        const others = [...routes.entries()].filter(([other]) => other !== key).map(([, route]) => route);
        const cost = (route: Point[]) => ({
          crossings: others.reduce((sum, other) => sum + crossingPoints(route, other).length, 0),
          overlaps: others.filter((other) => collinearOverlap(route, other) >= 24).length,
        });
        const base = cost(current);
        const top = rowY[meta.gap] + rowThickness[meta.gap] + 8;
        for (let k = 0; k < 24; k += 1) {
          const y = top + k * 10;
          const candidate = simplify([meta.start, { x: meta.start.x, y }, { x: meta.end.x, y }, meta.end]);
          if ([...nodes.values()].some((rect) => polylineHitsRect(candidate, rect))) continue;
          const next = cost(candidate);
          if (next.crossings > base.crossings) continue;
          if (next.crossings === base.crossings && next.overlaps >= base.overlaps) continue;
          routes.set(key, candidate);
          improved = true;
          break;
        }
      }
      if (!improved) break;
    }
  }
  return routes;
  };

  // lanes are an optimisation: keep them only when they do not make the picture worse
  const crossingCount = (routes: Map<string, Point[]>): number => {
    const list = [...routes.entries()].filter(([key]) => {
      const [from, to] = key.split("->");
      return rankOf.has(from) && rankOf.has(to);
    });
    let total = 0;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) total += crossingPoints(list[i][1], list[j][1]).length;
    }
    return total;
  };
  const throughCount = (routes: Map<string, Point[]>): number => {
    let total = 0;
    for (const [key, route] of routes) {
      const [from, to] = key.split("->");
      if (!rankOf.has(from) || !rankOf.has(to)) continue;
      if ([...nodes.entries()].some(([id, rect]) => id !== from && id !== to && polylineHitsRect(route, rect))) total += 1;
    }
    return total;
  };

  let routes = buildRoutes(false);
  if (input.lanes) {
    const lanesRoutes = buildRoutes(true);
    if (crossingCount(lanesRoutes) <= crossingCount(routes) && throughCount(lanesRoutes) <= throughCount(routes)) {
      routes = lanesRoutes;
    }
  }

  const finalRoutes = separateOverlaps(routes, [...nodes.values()]);
  return { nodes, frames, bounds, order: groupOrder, routes: finalRoutes, hops: computeHops(finalRoutes) };
}
