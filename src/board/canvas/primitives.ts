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

