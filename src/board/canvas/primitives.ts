/**
 * Small pure helpers shared by both projection directions.
 *
 * `round` and `finite` exist because Excalidraw reports unrounded floats and
 * occasionally `undefined` for optional geometry; both directions must agree on
 * how that becomes a stored number.
 */

import type { BoardItem } from "../model/types.js";

export function round(value: number): number {
  return Math.round(value * 10) / 10;
}

export function finite(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Below this, a rough arrowhead covers the shaft and the mark reads as a dot.
 * The stored length stays; only the ink changes.
 */
export const SHORT_ARROW_PX = 36;

/** Arrowhead in pixels, always smaller than the shaft it sits on. */
export function readableArrowHead(length: number): number {
  const usual = 8;
  if (!(length > 0) || length >= SHORT_ARROW_PX) return usual;
  return Math.round(Math.min(usual, Math.max(3, length * 0.35)) * 10) / 10;
}

type ArrowInk = {
  type?: string;
  roughness?: number;
  width?: number;
  height?: number;
  points?: Array<[number, number] | { x?: number; y?: number }>;
};

function arrowElementLength(element: ArrowInk): number {
  const last = element.points?.[element.points.length - 1];
  if (last) {
    const x = Array.isArray(last) ? last[0] : finite(last.x);
    const y = Array.isArray(last) ? last[1] : finite(last.y);
    const span = Math.hypot(x, y);
    if (span > 0) return span;
  }
  return Math.hypot(element.width ?? 0, element.height ?? 0);
}

/** Drop the wobble on a short arrow so the shaft and the head stay separate. */
export function crispShortArrows<T extends ArrowInk>(elements: readonly T[]): T[] | null {
  let changed = false;
  const next = elements.map((element) => {
    if (element.type !== "arrow" && element.type !== "line") return element;
    const length = arrowElementLength(element);
    if (length <= 0 || length >= SHORT_ARROW_PX || element.roughness === 0) return element;
    changed = true;
    return { ...element, roughness: 0 };
  });
  return changed ? next : null;
}

export function textOf(item: BoardItem): string {
  return item.text;
}

export function labelOf(item: BoardItem): string {
  return item.title ? `${item.title}\n${item.text}` : item.text;
}

export function splitText(raw: string): { title?: string; text: string } {
  const lines = raw.split("\n");
  if (lines.length > 1) return { title: lines[0], text: lines.slice(1).join("\n") };
  return { text: raw };
}

export function isTextContainer(item: BoardItem): boolean {
  return item.type === "note" || item.type === "rect" || item.type === "ellipse";
}

const SHAPE_VARIANTS = new Set(["card", "pill", "frame", "diamond", "plain"]);

/**
 * The corners and stroke the person sees win over the variant last saved.
 *
 * `customData` still says `card` after they pick sharp corners, and writing
 * that back made the property change look saved until the next reload.
 */
export function projectedVariant(
  element: { type?: string; roundness?: unknown; strokeStyle?: string },
  stored: unknown,
): BoardItem["variant"] | undefined {
  if (element.strokeStyle === "dashed") return "frame";
  if (element.type === "diamond") return "diamond";
  if (element.roundness) return stored === "pill" ? "pill" : "card";
  if (typeof stored === "string" && !SHAPE_VARIANTS.has(stored)) return stored as BoardItem["variant"];
  return undefined;
}

/**
 * How far an arrow tip can miss a card and still belong to it.
 *
 * Excalidraw only binds when the pointer releases inside its own snap range.
 * A tip that lands on the card, or a few pixels short of it, is the same
 * gesture. Sixteen pixels is one minimum shape; farther than that stays loose.
 */
export const ARROW_BIND_GAP = 16;

function isArrowTarget(item: BoardItem): boolean {
  if (item.role === "frame" || item.role === "column" || item.variant === "frame") return false;
  return item.type === "note" || item.type === "rect" || item.type === "ellipse" || item.type === "image";
}

/** Distance from a point to a rectangle. Zero when the point is inside. */
export function distanceToBox(
  point: { x: number; y: number },
  box: { x: number; y: number; w: number; h: number },
): number {
  const dx = point.x < box.x ? box.x - point.x : point.x > box.x + box.w ? point.x - (box.x + box.w) : 0;
  const dy = point.y < box.y ? box.y - point.y : point.y > box.y + box.h ? point.y - (box.y + box.h) : 0;
  return Math.hypot(dx, dy);
}

/**
 * The card an unbound arrow tip is aiming at, if it is close enough.
 *
 * A frame is skipped: it is the backdrop, and binding every arrow that merely
 * sits inside it would hide the card the person actually pointed at. When two
 * cards are equally close, the smaller one wins.
 */
/**
 * Half a pixel, which is what Excalidraw adds when it strokes an arrow.
 *
 * The live points come back inset: the origin shifts by about 0.5 and the
 * last point is short by the same amount. Writing that measurement back as
 * the board's geometry makes the next render start from the already-inset
 * arrow and inset it again. A pan fires `onChange`, the inset looks like an
 * edit, and every move walks both ends. A real drag is many times larger.
 */
export const LINE_INSET_PX = 0.5;

export interface NormalizedLine {
  x: number;
  y: number;
  w: number;
  h: number;
  points: Array<{ x: number; y: number }>;
}

/** Arrow geometry with the first point folded into the origin. */
export function normalizeLineGeometry(element: {
  x?: unknown;
  y?: unknown;
  points?: Array<[number, number]> | Array<{ x: number; y: number }>;
}): NormalizedLine {
  const raw = (element.points ?? []).map((point) => Array.isArray(point)
    ? { x: finite(point[0]), y: finite(point[1]) }
    : { x: finite(point.x), y: finite(point.y) });
  const first = raw[0] ?? { x: 0, y: 0 };
  const points = raw.map((point) => ({ x: point.x - first.x, y: point.y - first.y }));
  const last = points[points.length - 1] ?? { x: 0, y: 0 };
  return {
    x: finite(element.x) + first.x,
    y: finite(element.y) + first.y,
    w: last.x,
    h: last.y,
    points,
  };
}

function storedLinePoints(previous: BoardItem): Array<{ x: number; y: number }> {
  const raw = previous.scene?.element?.points;
  if (Array.isArray(raw) && raw.length >= 2) {
    return raw.map((point) => Array.isArray(point)
      ? { x: finite(point[0]), y: finite(point[1]) }
      : { x: finite((point as { x?: unknown }).x), y: finite((point as { y?: unknown }).y) });
  }
  return [{ x: 0, y: 0 }, { x: previous.w, y: previous.h }];
}

/**
 * True when the live arrow is the stored one plus the stroke inset.
 *
 * Both endpoints and every bend must stay inside the inset. A translated
 * arrow, a dragged tip, or a new bend falls outside and is a real edit.
 */
export function lineWithinInset(previous: BoardItem, next: NormalizedLine): boolean {
  if (previous.type !== "line") return false;
  const near = (left: number, right: number) => Math.abs(left - right) <= LINE_INSET_PX;
  if (!near(next.x, previous.x) || !near(next.y, previous.y)) return false;
  if (!near(next.x + next.w, previous.x + previous.w)) return false;
  if (!near(next.y + next.h, previous.y + previous.h)) return false;
  const stored = storedLinePoints(previous);
  if (stored.length !== next.points.length) return false;
  /*
   * Compare where the points sit on the board, not the raw offsets.
   *
   * The inset form `x += 0.5, last -= 1` leaves the tip half a pixel from
   * where it was, while the relative last point is a whole pixel shorter.
   * Checking the relative point would treat that stroke as a real edit and
   * the walk would continue.
   */
  return next.points.every((point, index) =>
    near(next.x + point.x, previous.x + stored[index].x)
    && near(next.y + point.y, previous.y + stored[index].y));
}

export function arrowTargetAt(
  point: { x: number; y: number },
  items: readonly BoardItem[],
  gap = ARROW_BIND_GAP,
): string | undefined {
  let best: { id: string; distance: number; area: number } | undefined;
  for (const item of items) {
    if (!isArrowTarget(item)) continue;
    const distance = distanceToBox(point, item);
    if (distance > gap) continue;
    const area = Math.abs(item.w * item.h);
    const closer = !best
      || distance < best.distance - 0.5
      || (Math.abs(distance - best.distance) <= 0.5 && area < best.area);
    if (closer) best = { id: item.id, distance, area };
  }
  return best?.id;
}

