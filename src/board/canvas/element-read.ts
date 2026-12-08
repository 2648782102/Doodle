/**
 * Reading one Excalidraw element's own Board v1 values.
 *
 * Type, text, style, and colour are all "what does this single element say",
 * with no board state and no geometry. Keeping them apart from the projection
 * that assembles a board leaves both files inside the module budget and makes
 * each rule testable on its own.
 */

import type { BoardItem, BoardItemType } from "../model/types.js";
import type { ExcalidrawLikeElement } from "./types.js";
import { splitText } from "./primitives.js";
import { borderSubstitutes, chosenColor } from "./theme.js";

export function elementType(element: ExcalidrawLikeElement): BoardItemType {
  /*
   * Notes and rectangles share one Excalidraw shape. The recorded board type is
   * the only thing that keeps a sticky note a note after the person edits it.
   */
  const recorded = (element.customData?.doodle as { boardType?: string } | undefined)?.boardType;
  if (element.type === "rectangle" && recorded === "note") return "note";
  if (element.type === "freedraw") return "stroke";
  if (element.type === "image") return "image";
  if (element.type === "text") return "text";
  if (element.type === "arrow" || element.type === "line") return "line";
  if (element.type === "ellipse") return "ellipse";
  return "rect";
}

export function itemText(element: ExcalidrawLikeElement): { title?: string; text: string } {
  // `text` is the wrapped rendering. `originalText` is what the person wrote.
  return splitText(element.originalText ?? element.text ?? "");
}

export function itemStyle(element: ExcalidrawLikeElement): NonNullable<BoardItem["style"]> {
  /*
   * Prefer the style recorded at projection time over the rendered colour.
   *
   * `styleFor` deliberately changes a stored colour when it would be unreadable
   * on the current page: a saved `#1e1e1e` outline becomes the theme's ink on a
   * dark page. Reading `element.strokeColor` back therefore adopted the *render*
   * value into Board v1, so every theme switch rewrote the board and bumped its
   * revision for a change the person never made. `customData.doodle` carries the
   * values the board actually holds; the element fields stay as the fallback for
   * elements Excalidraw created without Doodle metadata.
   */
  const recorded = element.customData?.doodle as Record<string, unknown> | undefined;
  const recordedBorder = typeof recorded?.borderColor === "string" ? recorded.borderColor : undefined;
  const borderColor = chosenColor(element.strokeColor, recordedBorder, borderSubstitutes(recordedBorder));
  /*
   * An arrow has no `fontSize` field of its own.
   *
   * The caption is a separate text element, and Excalidraw drops the size from
   * the arrow, so reading only `element.fontSize` returned `undefined` for every
   * labelled connector. The projection then wrote a line with no style, and the
   * next render put its caption back at the 12px fallback — a readable diagram
   * became a fuzzy one after the first save.
   */
  const recordedFontSize = typeof recorded?.fontSize === "number" ? recorded.fontSize : undefined;
  return {
    ...(typeof element.opacity === "number" ? { opacity: Math.max(0.1, Math.min(1, element.opacity / 100)) } : {}),
    ...(typeof element.strokeWidth === "number" ? { strokeWidth: element.strokeWidth } : {}),
    ...(recordedFontSize !== undefined
      ? { fontSize: recordedFontSize }
      : typeof element.fontSize === "number" ? { fontSize: element.fontSize } : {}),
    ...(borderColor ? { borderColor } : {}),
    ...(typeof element.textAlign === "string" && ["left", "center", "right"].includes(element.textAlign)
      ? { textAlign: element.textAlign as "left" | "center" | "right" } : {}),
  };
}

/**
 * The colour a Board v1 item should remember.
 *
 * `color` is the *fill* for shapes and the ink for text, so an unfilled shape
 * must not borrow its stroke colour: doing so round-tripped an outline-only
 * rectangle into a solid block on the next render. The stroke lives in
 * `style.borderColor`, so falling back to it here silently turned a frame into
 * a black card. `transparent` is preserved so the canvas keeps drawing the
 * shape as an outline.
 */
export function elementColor(element: ExcalidrawLikeElement): string {
  /*
   * A freehand stroke has no fill; its ink is the stroke colour.
   *
   * The "unfilled shape keeps `transparent`" rule above is about *fills*, and
   * applying it to a brush stroke stored `color: "transparent"` for every stroke
   * a person drew. The canvas was correct until the write landed, then the saved
   * board re-projected the ink as transparent and the stroke vanished — the
   * "draw it, and a moment later it is gone" report. The chosen colour belongs
   * in `color` for a stroke exactly as it does for an arrow.
   */
  if (elementType(element) === "stroke") {
    const ink = element.strokeColor ?? "#1e1e1e";
    return /^#[0-9a-fA-F]{6}$/i.test(ink) ? ink : "#1e1e1e";
  }
  if (element.backgroundColor === "transparent") return "transparent";
  const color = element.backgroundColor && element.backgroundColor !== "transparent"
    ? element.backgroundColor : element.strokeColor ?? "#f6d365";
  return /^#[0-9a-fA-F]{6}$/i.test(color) ? color : "#f6d365";
}
