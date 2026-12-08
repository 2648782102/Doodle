/**
 * Where a double-click on empty canvas should put a sticky note.
 *
 * Pure on purpose: the gesture decision is what the tests pin, and it must not
 * pull the Excalidraw renderer into Node.
 */

import { inkOn } from "../../../board/canvas/theme.js";
import type { BoardItem } from "../../../board/model/types.js";
import type { ExcalidrawLikeElement } from "../../../board/canvas/types.js";

export const STICKY_WIDTH = 210;
export const STICKY_HEIGHT = 120;
/** The same yellow as the human note on the old starter board. */
export const STICKY_COLOR = "#f6d365";
/** Dark ink on that yellow. The active stroke colour is not readable here. */
export const STICKY_INK = inkOn(STICKY_COLOR, "light");

export interface ScenePoint {
  x: number;
  y: number;
}

export interface SceneView {
  offsetLeft: number;
  offsetTop: number;
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface AiTouchRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Screen boxes for the objects an AI write just changed.
 *
 * Coordinates are viewport pixels. A negative line delta still boxes the
 * shaft, and a very short one stays large enough for the badge.
 */
export function aiTouchRects(
  items: readonly { id?: string; x?: number; y?: number; w?: number; h?: number }[],
  ids: readonly string[],
  view: SceneView,
): AiTouchRect[] {
  const wanted = new Set(ids);
  const zoom = view.zoom > 0 ? view.zoom : 1;
  const rects: AiTouchRect[] = [];
  for (const item of items) {
    if (!item.id || !wanted.has(item.id) || typeof item.x !== "number" || typeof item.y !== "number") continue;
    const width = typeof item.w === "number" ? item.w : 0;
    const height = typeof item.h === "number" ? item.h : 0;
    const origin = clientPointFromScene({
      x: Math.min(item.x, item.x + width),
      y: Math.min(item.y, item.y + height),
    }, view);
    rects.push({
      id: item.id,
      x: origin.x - 4,
      y: origin.y - 4,
      width: Math.max(24, Math.abs(width) * zoom) + 8,
      height: Math.max(24, Math.abs(height) * zoom) + 8,
    });
  }
  return rects;
}

/** Inverse of `scenePointFromClient`, so a follow-up click can land on the note. */
export function clientPointFromScene(point: ScenePoint, view: SceneView): { x: number; y: number } {
  const zoom = view.zoom > 0 ? view.zoom : 1;
  return {
    x: (point.x + view.scrollX) * zoom + view.offsetLeft,
    y: (point.y + view.scrollY) * zoom + view.offsetTop,
  };
}

/** Excalidraw's viewport-to-scene conversion. A non-positive zoom is treated as 1. */
export function scenePointFromClient(
  client: { x: number; y: number },
  view: SceneView,
): ScenePoint {
  const zoom = view.zoom > 0 ? view.zoom : 1;
  return {
    x: (client.x - view.offsetLeft) / zoom - view.scrollX,
    y: (client.y - view.offsetTop) / zoom - view.scrollY,
  };
}

/**
 * The topmost object under a point, ignoring a card's own label.
 *
 * Bound text is not a separate target: it belongs to the shape underneath,
 * and hitting it must edit that shape rather than drop a second note on the words.
 */
export function elementAt(
  elements: readonly ExcalidrawLikeElement[],
  point: ScenePoint,
): ExcalidrawLikeElement | undefined {
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index];
    if (element.isDeleted) continue;
    if (element.type === "text" && element.containerId) continue;
    const pad = element.type === "arrow" || element.type === "line" ? 8 : 0;
    const width = Math.abs(element.width);
    const height = Math.abs(element.height);
    if (width < 1 && height < 1) continue;
    if (
      point.x >= element.x - pad
      && point.x <= element.x + width + pad
      && point.y >= element.y - pad
      && point.y <= element.y + height + pad
    ) return element;
  }
  return undefined;
}

/** Only the resting selection tool turns an empty double-click into a note. */
export function shouldPlaceNote(tool: string | undefined, hit: unknown, editing: boolean): boolean {
  if (editing) return false;
  if (tool && tool !== "selection") return false;
  return !hit;
}

/**
 * A yellow card whose top-left is the click.
 *
 * Text stays empty here. Excalidraw opens the editor itself when it receives a
 * second double-click on the card, and that is what creates the bound label.
 */
export function stickyNoteAt(point: ScenePoint, id: string): BoardItem {
  const timestamp = new Date().toISOString();
  return {
    id,
    type: "note",
    x: point.x,
    y: point.y,
    w: STICKY_WIDTH,
    h: STICKY_HEIGHT,
    text: "",
    color: STICKY_COLOR,
    author: "human",
    variant: "card",
    style: { textColor: STICKY_INK },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}
