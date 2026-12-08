/**
 * Semantic connector routing and caption placement.
 *
 * `orthogonal.ts` answers "how do I get from A to B without crossing a card".
 * This module answers the diagram-level questions around it: which edges are
 * siblings, which skip a rank and deserve a bus, where a caption fits, and when
 * a route is straight rather than orthogonal. Keeping the two apart leaves the
 * A* grid reusable for any future diagram form and keeps both files inside the
 * module budget.
 */

import type { BoardPoint, DiagramEdgeInput, DiagramNodeInput } from "../model/types.js";
import { routeAround, type Rect } from "./orthogonal.js";

export interface RouteBox extends Rect {}

export interface RoutedEdge {
  from: string;
  to: string;
  label?: string;
  points: BoardPoint[];
  shape: "straight" | "orthogonal";
}

/** Siblings are separated along the card side by this many units. */
const SIBLING_STEP = 12;

function isBackward(edge: DiagramEdgeInput, ranks: Map<string, number>): boolean {
  return (ranks.get(edge.to) ?? 0) <= (ranks.get(edge.from) ?? 0);
}

function isAxisAligned(points: BoardPoint[]): boolean {
  return points.every((point, index) => {
    if (index === 0) return true;
    const previous = points[index - 1];
    return point.x === previous.x || point.y === previous.y;
  });
}

export function tidy(points: BoardPoint[]): BoardPoint[] {
  const output: BoardPoint[] = [];
  for (const point of points) {
    const rounded = { x: Math.round(point.x), y: Math.round(point.y) };
    const last = output.at(-1);
    if (last && last.x === rounded.x && last.y === rounded.y) continue;
    output.push(rounded);
  }
  return output;
}

/**
 * Route every semantic edge.
 *
 * The distinctions here are all visual meaning, not geometry: duplicates get
 * lanes, a fan-out gets one corridor per branch, a skip edge gets a bus below
 * the cards, and everything else asks the A* router.
 */
export function routeEdges(
  nodes: DiagramNodeInput[],
  edges: DiagramEdgeInput[],
  boxes: Map<string, RouteBox>,
  ranks: Map<string, number>,
): RoutedEdge[] {
  /*
   * Only exact duplicates need lanes.
   *
   * Spreading every sibling by port offset produced S-shaped connectors on
   * ordinary chains: two cards at the same y ended up joined by a 6px jog for
   * no reason. A* already separates edges that go to different targets, so the
   * offset is reserved for two edges that would otherwise be identical.
   */
  const duplicates = new Map<string, DiagramEdgeInput[]>();
  for (const edge of edges) {
    const key = `${edge.from}->${edge.to}`;
    duplicates.set(key, [...(duplicates.get(key) ?? []), edge]);
  }
  const rankOf = (id: string): number => ranks.get(id) ?? 0;
  /*
   * A skip edge leaves through the bus, not the gutter, so it must not claim a
   * sibling port in the gutter.
   *
   * `auth → cache` uses a bus below the cards, but it was still counted as one
   * of `auth`'s fan-out branches. `auth → user` then got a +12 port offset and
   * a forced corridor even though it was the only local edge, which turned a
   * direct 74px link into a detour and left `查询` with nowhere to sit. Count
   * only edges that actually compete for the same local exit.
   */
  const local = new Set(edges.filter((edge) => (
    !isBackward(edge, ranks)
    && Math.abs(rankOf(edge.to) - rankOf(edge.from)) <= 1
  )));
  /*
   * Siblings must leave through different ports, or two arrows overlap on the
   * first 60px and the captions swap branches.
   *
   * `测试 → 上线` and `测试 → 暂缓` share one source side. The router already
   * finds distinct paths, but they begin at the same point: the upper edge's
   * caption then sat on the lower edge's stroke, so `失败` appeared to label the
   * successful branch. A per-source ordinal separates the exits.
   */
  const fanOut = new Map<string, number>();
  const fanOutOffset = new Map<DiagramEdgeInput, number>();
  for (const edge of edges) {
    if (!local.has(edge)) continue;
    const index = fanOut.get(edge.from) ?? 0;
    fanOut.set(edge.from, index + 1);
    fanOutOffset.set(edge, index);
  }
  const blockers = nodes.map((node) => boxes.get(node.id)).filter((box): box is RouteBox => Boolean(box));
  /*
   * A skip edge — one that spans more than one rank — gets a bus below the
   * cards, not a path squeezed through the gutters between them.
   *
   * `bff → user` and `auth → cache` both pass two intermediate cards. A* found
   * a legal detour each time, but the detours used the same narrow gutters as
   * the local edges, so the picture showed stacked elbows that read as noise.
   * A dedicated horizontal lane under the row is the standard layered-drawing
   * answer: the long edge is visibly a long edge.
   */
  const lowest = Math.max(...nodes.map((node) => boxes.get(node.id)?.y ?? 0)
    .map((y, index) => y + (boxes.get(nodes[index].id)?.h ?? 0)), 0);
  let skipLane = 0;
  return edges.map((edge) => {
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    if (!from || !to) {
      return { from: edge.from, to: edge.to, label: edge.label, points: [], shape: "straight" as const };
    }
    const group = duplicates.get(`${edge.from}->${edge.to}`) ?? [];
    const duplicateIndex = group.findIndex((entry) => entry === edge);
    const duplicateOffset = group.length > 1 ? (duplicateIndex - (group.length - 1) / 2) * SIBLING_STEP : 0;
    /*
     * Fan-out offsets are only applied when the source actually branches, and
     * they alternate around the side's centre so the bundle stays balanced.
     */
    const fan = local.has(edge) ? fanOut.get(edge.from) ?? 1 : 1;
    const ordinal = fanOutOffset.get(edge) ?? 0;
    const fanOffset = fan > 1 ? (ordinal - (fan - 1) / 2) * SIBLING_STEP * 2 : 0;
    const offset = duplicateOffset;
    const span = Math.abs(rankOf(edge.to) - rankOf(edge.from));
    const usesBus = span > 1 && !isBackward(edge, ranks);
    if (usesBus) {
      const rightward = to.x + to.w / 2 >= from.x + from.w / 2;
      /*
       * A bus leaves through a side port, then drops below the row.
       *
       * Dropping out of the card's bottom edge keeps the gutter clear, but it
       * makes the arrowhead enter the target from below — which reads as a
       * return path, not a forward dependency. The side port keeps the
       * direction legible; the gutter is only 18px deep before the bus turns
       * down, so a caption for a *direct* edge beside it still has room.
       */
      const exitX = rightward ? from.x + from.w : from.x;
      const enterX = rightward ? to.x : to.x + to.w;
      const out = rightward ? 18 : -18;
      /*
       * Buses need a visible gap between them.
       *
       * Two skip edges 18px apart read as one thick stroke with a nick, not as
       * two dependencies. 26 matches the card gutter: close enough to belong to
       * the same band, far enough that the legend and a caption can sit between
       * them.
       */
      const lane = lowest + 30 + skipLane * 26;
      skipLane += 1;
      return {
        from: edge.from,
        to: edge.to,
        label: edge.label,
        points: tidy([
          { x: Math.round(exitX), y: Math.round(from.y + from.h / 2) },
          { x: Math.round(exitX + out), y: Math.round(from.y + from.h / 2) },
          { x: Math.round(exitX + out), y: Math.round(lane) },
          { x: Math.round(enterX - out), y: Math.round(lane) },
          { x: Math.round(enterX - out), y: Math.round(to.y + to.h / 2) },
          { x: Math.round(enterX), y: Math.round(to.y + to.h / 2) },
        ]),
        shape: "orthogonal" as const,
      };
    }
    /*
     * A fan-out gets an explicit corridor per branch.
     *
     * Handing A* a port offset only shifted its first search node; the path
     * re-joined the centre a few pixels later, so two branches still overlapped
     * at the junction and a caption could appear to belong to the other arrow.
     * A corridor column per ordinal keeps the branches apart for their whole
     * run, and the caption lands on its own vertical segment.
     */
    const fanPoints = fan > 1 && !isBackward(edge, ranks)
      ? (() => {
        const rightward = to.x + to.w / 2 >= from.x + from.w / 2;
        const exitX = rightward ? from.x + from.w : from.x;
        const enterX = rightward ? to.x : to.x + to.w;
        const startY = from.y + from.h / 2 + fanOffset;
        /*
         * The corridor is placed *before* the target card's left edge, not
         * measured from the source. Measuring from the source put the lower
         * branch's turn 12px past the card it enters, so that stub doubled back
         * and the route looked scribbled. The gutter between the two ranks is
         * the only interval that belongs to neither card.
         */
        const gap = rightward ? enterX - exitX : exitX - enterX;
        /*
         * Branches share one gutter, so their corridors must differ by more
         * than a few pixels: 18 and 46 are far enough apart for two labels to
         * read as belonging to different arrows, while staying inside the
         * 74px gap between two default cards.
         */
        const reach = Math.min(18 + ordinal * 28, Math.max(18, gap - 24));
        const inward = rightward ? reach : -reach;
        const corridor = Math.round(exitX + inward);
        return tidy([
          { x: Math.round(exitX), y: Math.round(startY) },
          { x: corridor, y: Math.round(startY) },
          { x: corridor, y: Math.round(to.y + to.h / 2) },
          { x: Math.round(enterX), y: Math.round(to.y + to.h / 2) },
        ]);
      })()
      : undefined;
    const points = fanPoints ?? routeAround(
      from,
      to,
      blockers.filter((box) => box !== from && box !== to),
      offset + fanOffset,
      offset,
    );
    if (points.length === 0) {
      // No legal orthogonal path exists (fully enclosed card). Fall back to the
      // direct line rather than dropping the connector: a visible edge the
      // reader can interpret beats a missing relationship.
      return {
        from: edge.from,
        to: edge.to,
        label: edge.label,
        points: tidy([
          { x: from.x + from.w / 2, y: from.y + from.h / 2 },
          { x: to.x + to.w / 2, y: to.y + to.h / 2 },
        ]),
        shape: "straight" as const,
      };
    }
    return {
      from: edge.from,
      to: edge.to,
      label: edge.label,
      points: tidy(points),
      shape: tidy(points).length > 2 && isAxisAligned(points) ? "orthogonal" as const : "straight" as const,
    };
  });
}

/**
 * The label anchor of a routed edge: the middle of its longest segment.
 *
 * A caption on the geometric midpoint can land on a corner or inside a card.
 * The longest segment is the part a reader actually follows, and its midpoint
 * leaves room for an arrowhead on the short final stub.
 */
export function routeLabelAnchor(points: BoardPoint[]): BoardPoint {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0];
  let best = { index: 0, length: -1 };
  for (let index = 1; index < points.length; index += 1) {
    const left = points[index - 1];
    const right = points[index];
    const length = Math.abs(right.x - left.x) + Math.abs(right.y - left.y);
    if (length > best.length) best = { index, length };
  }
  const start = points[best.index - 1];
  const end = points[best.index];
  return { x: Math.round((start.x + end.x) / 2), y: Math.round((start.y + end.y) / 2) };
}

/**
 * The first point along a route where a label plate fits without touching a
 * card or another connector.
 *
 * Segment midpoints are not enough: on a skip edge the midpoint of the longest
 * run is often exactly where a detour card sits, so `SQL · 读写` printed on top
 * of two captions. Walking the route and testing the *plate* — not the anchor —
 * finds the free stretch between cards.
 *
 * Avoiding only cards still let `查询` land on the `auth → cache` bus and `读写`
 * land on `查询`'s vertical stub: both captions were legible in isolation and
 * unreadable together. Every other route is an obstacle too, expanded into
 * thin boxes so a plate beside a line is fine while a plate on it is not.
 */
export function findLabelSpot(
  points: BoardPoint[],
  text: string,
  boxes: Array<{ x: number; y: number; w: number; h: number }>,
  connectors: BoardPoint[][] = [],
  fontSize = 15,
): BoardPoint | undefined {
  if (points.length < 2 || !text) return undefined;
  /*
   * Measure CJK as a full em and Latin as roughly half.
   *
   * `length * 7` under-sized a two-character Chinese caption by 30%, so the
   * white plate was narrower than the glyphs and the arrow appeared to cut into
   * the text. The plate is what the reader sees, so it has to be measured, not
   * approximated by character count.
   */
  const units = [...text].reduce((sum, character) => sum + (/[\u3000-\u9fff\uff00-\uffef]/.test(character) ? 1 : 0.55), 0);
  /*
   * Measure the plate at the size it will actually be painted.
   *
   * The caption is rendered at its connector's `fontSize` (15px for a generated
   * diagram), but this check assumed 13px. The plate came out ~15% narrower
   * than the glyphs, so `查询` was placed on the gap it appeared to fit in and
   * then drew over the card edge once the real text was painted.
   */
  const width = Math.min(240, Math.round(units * fontSize + 16));
  const height = Math.round(fontSize * 1.7);
  /** Breathing room so a stroke on the card's edge does not touch the plate. */
  const MARGIN = 3;
  /*
   * The plate must also clear the connector itself, not only the cards. A
   * caption painted at the exact midpoint sits on the stroke: `通过` and `失败`
   * read as smudges because the line ran through them. A 9px offset to one
   * side keeps the glyphs beside the arrow, the way a label is read.
   */
  const obstacles = [
    ...boxes,
    ...connectors.flatMap((route) => route.slice(1).map((point, index) => {
      const previous = route[index];
      return {
        x: Math.min(previous.x, point.x) - MARGIN,
        y: Math.min(previous.y, point.y) - MARGIN,
        w: Math.abs(point.x - previous.x) + MARGIN * 2,
        h: Math.abs(point.y - previous.y) + MARGIN * 2,
      };
    })),
  ];
  const overlaps = (x: number, y: number): boolean => obstacles.some((box) => (
    x - width / 2 - MARGIN < box.x + box.w && box.x - MARGIN < x + width / 2
    && y - height / 2 - MARGIN < box.y + box.h && box.y - MARGIN < y + height / 2
  ));
  const segments = points.slice(1)
    .map((point, index) => ({
      a: points[index],
      b: point,
      length: Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y),
    }))
    .sort((left, right) => right.length - left.length);
  /*
   * Labels sit beside the stroke, never on it.
   *
   * A caption at the exact midpoint is cut by the arrow: the white plate hides
   * the line and the glyphs smudge together. The offset is tried on both sides,
   * and a segment only needs to be wider than the plate *plus its offset*, not
   * wider than the whole run — the old `length >= width + 12` filter discarded
   * the short branch stubs where a label is actually read.
   */
  for (const segment of segments) {
    const horizontal = segment.a.y === segment.b.y;
    const steps = Math.max(2, Math.floor(segment.length / 10));
    /*
     * A caption beside a line needs room on both axes, not one.
     *
     * A horizontal run only tried ±half a plate from the stroke. At 15px the
     * plate is ~46px wide, so at the start of a 74px gutter it still reaches
     * into the source card; the free spot is a little further along. Trying
     * those distances *inside* the walk made the first sampled x push the plate
     * 44px clear of the stroke, which read as a caption floating above the row
     * instead of labelling the arrow. Distance from the line is the outer loop
     * and position along it the inner one, so the nearest readable spot wins.
     */
    const offsets = [0, 8, 18, 30, 44];
    for (const extra of offsets) {
      for (let step = 1; step < steps; step += 1) {
        const ratio = step / steps;
        const x = Math.round(segment.a.x + (segment.b.x - segment.a.x) * ratio);
        const y = Math.round(segment.a.y + (segment.b.y - segment.a.y) * ratio);
        const candidates = horizontal
          ? [{ x, y: y - height / 2 - 4 - extra }, { x, y: y + height / 2 + 4 + extra }]
          : [{ x: x + width / 2 + 5 + extra, y }, { x: x - width / 2 - 5 - extra, y }];
        for (const candidate of candidates) {
          if (!overlaps(candidate.x, candidate.y)) return { x: Math.round(candidate.x), y: Math.round(candidate.y) };
        }
      }
    }
  }
  return undefined;
}
