/**
 * Geometry bounds for Board v1 items.
 *
 * Split out of `validate.ts` because this is the part that decides whether a
 * caller's coordinates and sizes survive into the persisted board. It is
 * deliberately separate from text, colour, and semantic-field checks: those
 * describe meaning, while these describe where the ink lands.
 *
 * The rule across the whole file is *reject, do not clamp*. Only an omitted
 * value earns a default; an explicit value outside the bounds fails with the
 * bound spelled out, so the caller's request and the stored board never
 * silently disagree.
 */

import {
  MAX_COORDINATE, MAX_LINE_DELTA_X, MAX_LINE_DELTA_Y,
  MAX_SHAPE_HEIGHT, MAX_SHAPE_WIDTH, MIN_SHAPE_SIZE, MIN_STROKE_SPAN,
} from "./limits.js";
import { BoardValidationError } from "../errors.js";
import type { BoardItem } from "./types.js";

export interface GeometryBounds {
  signedWidth: number;
  signedHeight: number;
}

/**
 * Validate `x`, `y`, `w`, `h` for one item and return the signed sizes the
 * board should store.
 *
 * A `line` uses `w`/`h` as endpoint deltas and may go negative; every other
 * type uses them as positive box dimensions.
 */
export function resolveGeometry(
  type: string,
  x: number,
  y: number,
  w: number | undefined,
  h: number | undefined,
): GeometryBounds {
  if (x < -MAX_COORDINATE || x > MAX_COORDINATE
    || y < -MAX_COORDINATE || y > MAX_COORDINATE) {
    const axis = Math.abs(x) > MAX_COORDINATE ? "x" : "y";
    throw new BoardValidationError(
      `Item ${axis} must be within ±${MAX_COORDINATE}`,
      "COORDINATE_OUT_OF_RANGE",
      `items[].${axis}`,
      `a finite number between -${MAX_COORDINATE} and ${MAX_COORDINATE}`,
      `Move the object inside the bounded canvas and retry.`,
    );
  }
  if (w !== undefined && !Number.isFinite(w)) {
    throw new BoardValidationError(
      "Item w is not a finite number",
      "INVALID_ITEM_GEOMETRY",
      "items[].w",
      "a finite number",
      `Send w as a number. A line treats it as a signed endpoint delta; other types treat it as width.`,
    );
  }
  if (h !== undefined && !Number.isFinite(h)) {
    throw new BoardValidationError(
      "Item h is not a finite number",
      "INVALID_ITEM_GEOMETRY",
      "items[].h",
      "a finite number",
      `Send h as a number. A line treats it as a signed endpoint delta; other types treat it as height.`,
    );
  }
  if (type === "line") {
    if (w === undefined && h === undefined) {
      throw new BoardValidationError(
        "A line needs a direction",
        "LINE_WITHOUT_DIRECTION",
        "items[].w",
        "w or h non-zero",
        `Set the endpoint delta: a horizontal arrow 160px long uses w: 160, h: 0. Both zero is not a direction.`,
      );
    }
  }

  const width = type === "line" ? 1
    : type === "stroke" ? Math.max(MIN_STROKE_SPAN, w ?? 1)
      : Math.max(MIN_SHAPE_SIZE, w ?? 180);
  const height = type === "line" ? 1
    : type === "stroke" ? Math.max(MIN_STROKE_SPAN, h ?? 1)
      : Math.max(MIN_SHAPE_SIZE, h ?? 120);

  /*
   * The floor is a bound, not a suggestion.
   *
   * `Math.max(MIN_SHAPE_SIZE, w)` let an explicit `w: 12` through and stored
   * 16, so the caller's request and the board disagreed and nothing reported
   * it - the same failure the coordinate ceiling already rejects.
   */
  const spatialMin = type === "stroke" ? MIN_STROKE_SPAN : MIN_SHAPE_SIZE;
  if (type !== "line" && w !== undefined && Math.abs(w) < spatialMin) {
    throw new BoardValidationError(
      `Item w must be at least ${spatialMin}`,
      "SIZE_OUT_OF_RANGE",
      "items[].w",
      `a number between ${spatialMin} and ${MAX_SHAPE_WIDTH}`,
      `Increase w to ${spatialMin} or more; omit w to use the default width.`,
    );
  }
  if (type !== "line" && h !== undefined && Math.abs(h) < spatialMin) {
    throw new BoardValidationError(
      `Item h must be at least ${spatialMin}`,
      "SIZE_OUT_OF_RANGE",
      "items[].h",
      `a number between ${spatialMin} and ${MAX_SHAPE_HEIGHT}`,
      `Increase h to ${spatialMin} or more; omit h to use the default height.`,
    );
  }
  if (type !== "line" && (width > MAX_SHAPE_WIDTH || height > MAX_SHAPE_HEIGHT)) {
    const axis = width > MAX_SHAPE_WIDTH ? "w" : "h";
    const maximum = axis === "w" ? MAX_SHAPE_WIDTH : MAX_SHAPE_HEIGHT;
    throw new BoardValidationError(
      `Item ${axis} must not exceed ${maximum}`,
      "SIZE_OUT_OF_RANGE",
      `items[].${axis}`,
      `a number between ${spatialMin} and ${maximum}`,
      `Split the content into smaller objects instead of oversizing one shape.`,
    );
  }

  const signedWidth = w !== undefined
    ? (type === "line" ? w : width)
    : (type === "line" ? 0 : width);
  const signedHeight = h !== undefined
    ? (type === "line" ? h : height)
    : (type === "line" ? 0 : height);

  if (type === "line"
    && (Math.abs(signedWidth) > MAX_LINE_DELTA_X || Math.abs(signedHeight) > MAX_LINE_DELTA_Y)) {
    const axis = Math.abs(signedWidth) > MAX_LINE_DELTA_X ? "w" : "h";
    const maximum = axis === "w" ? MAX_LINE_DELTA_X : MAX_LINE_DELTA_Y;
    throw new BoardValidationError(
      `Line endpoint delta ${axis} must not exceed ${maximum}`,
      "LINE_DELTA_OUT_OF_RANGE",
      `items[].${axis}`,
      `a signed number between -${maximum} and ${maximum}`,
      `Bind the line to nearby objects or shorten the endpoint delta.`,
    );
  }

  return { signedWidth, signedHeight };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type EdgeSide = "left" | "right" | "top" | "bottom";

/** The side of `source` that faces `target`. */
export function edgeBetween(source: Box, target: Box): EdgeSide {
  const dx = (target.x + target.w / 2) - (source.x + source.w / 2);
  const dy = (target.y + target.h / 2) - (source.y + source.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

export function edgeLength(box: Box, side: EdgeSide): number {
  return side === "left" || side === "right" ? Math.abs(box.h) : Math.abs(box.w);
}

/** A point `t` of the way along one side, 0 at the top or left. */
export function pointOnEdge(box: Box, side: EdgeSide, t: number): { x: number; y: number } {
  const along = Math.min(1, Math.max(0, t));
  if (side === "left") return { x: box.x, y: box.y + box.h * along };
  if (side === "right") return { x: box.x + box.w, y: box.y + box.h * along };
  if (side === "top") return { x: box.x + box.w * along, y: box.y };
  return { x: box.x + box.w * along, y: box.y + box.h };
}

export interface StackedAnchor {
  t: number;
  order: number;
}

/**
 * Slots for anchors piled on one spot.
 *
 * A single anchor, or anchors already spread along the side, come back unchanged
 * (`null`). The rest are ordered by `order` and spaced inside the edge.
 */
export function spreadStackedAnchors(anchors: readonly StackedAnchor[], sideLength: number): number[] | null {
  if (anchors.length < 2) return null;
  let min = 1;
  let max = 0;
  for (const anchor of anchors) {
    if (anchor.t < min) min = anchor.t;
    if (anchor.t > max) max = anchor.t;
  }
  if (max - min > 0.12) return null;
  const order = anchors.map((anchor, index) => ({ index, order: anchor.order }));
  order.sort((left, right) => left.order - right.order || left.index - right.index);
  const inset = Math.min(0.22, 16 / Math.max(sideLength, 1));
  const next = new Array<number>(anchors.length);
  const last = anchors.length - 1;
  for (let rank = 0; rank < order.length; rank += 1) {
    next[order[rank].index] = inset + (1 - 2 * inset) * (rank / last);
  }
  return next;
}

type BoundHit = { index: number; end: "start" | "end"; side: EdgeSide; order: number; box: BoardItem };

/** Move bound arrows onto the sides of the shapes that moved, fanning out a shared side. */
export function retargetBoundLines(
  items: readonly BoardItem[],
  moved: ReadonlySet<string>,
  explicitIds: ReadonlySet<string>,
): BoardItem[] {
  const boxes = new Map(items.map((item) => [item.id, item]));
  const groups = new Map<string, BoundHit[]>();
  const selected = new Set<number>();
  items.forEach((item, index) => {
    if (item.type !== "line" || !item.startItemId || !item.endItemId || explicitIds.has(item.id)) return;
    if (!moved.has(item.startItemId) && !moved.has(item.endItemId)) return;
    const source = boxes.get(item.startItemId);
    const target = boxes.get(item.endItemId);
    if (!source || !target || source.type === "line" || target.type === "line") return;
    selected.add(index);
    const startSide = edgeBetween(source, target);
    const endSide = edgeBetween(target, source);
    const push = (key: string, hit: BoundHit) => {
      const list = groups.get(key);
      if (list) list.push(hit);
      else groups.set(key, [hit]);
    };
    push(`${source.id}|start|${startSide}`, {
      index, end: "start", side: startSide, box: source,
      order: startSide === "left" || startSide === "right" ? target.y : target.x,
    });
    push(`${target.id}|end|${endSide}`, {
      index, end: "end", side: endSide, box: target,
      order: endSide === "left" || endSide === "right" ? source.y : source.x,
    });
  });
  const along = new Map<string, number>();
  for (const hits of groups.values()) {
    const spread = spreadStackedAnchors(
      hits.map((hit) => ({ t: 0.5, order: hit.order })),
      edgeLength(hits[0].box, hits[0].side),
    );
    hits.forEach((hit, index) => along.set(`${hit.index}|${hit.end}`, spread ? spread[index] : 0.5));
  }
  if (!selected.size) return items as BoardItem[];
  return items.map((item, index) => {
    if (!selected.has(index) || !item.startItemId || !item.endItemId) return item;
    const source = boxes.get(item.startItemId);
    const target = boxes.get(item.endItemId);
    if (!source || !target) return item;
    const start = pointOnEdge(source, edgeBetween(source, target), along.get(`${index}|start`) ?? 0.5);
    const end = pointOnEdge(target, edgeBetween(target, source), along.get(`${index}|end`) ?? 0.5);
    const x = Math.round(start.x);
    const y = Math.round(start.y);
    const w = Math.round(end.x - start.x);
    const h = Math.round(end.y - start.y);
    if ((w === 0 && h === 0) || (x === item.x && y === item.y && w === item.w && h === item.h)) return item;
    return { ...item, x, y, w, h };
  });
}
