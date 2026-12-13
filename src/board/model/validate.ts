/**
 * Write-path validation for Board v1.
 *
 * Every byte accepted from an MCP/HTTP caller passes through `normalizeItem`.
 * Validation is strict on purpose: an invalid value raises a descriptive,
 * repairable error instead of being coerced, so the persisted board always
 * matches what the caller asked for. The persisted-state rules live beside this
 * in `parse-board.ts`, and the shared predicates in `predicates.ts`, so the two
 * paths cannot drift.
 */

import {
  COLORS, IMAGE_MIMES, ITEM_TYPES, MAX_COORDINATE, MAX_GROUP_ID, MAX_IMAGE_SRC,
  MAX_STROKE_POINTS, MAX_TEXT, MAX_TITLE, ROLES, VARIANTS,
} from "./limits.js";
import type { BoardItem, BoardItemInput, BoardLineShape } from "./types.js";
import { makeId } from "./clock.js";
import { resolveGeometry } from "./size.js";
import { BoardValidationError } from "../errors.js";
import {
  isAuthor, isEmphasis, isFiniteNumber, isImageSource, isLineShape, isPoint,
  isRole, isVariant, isFillColor, isRoutePoint, normalizeScene, normalizeStyle,
} from "./predicates.js";

/*
 * Re-exported for compatibility: callers and tests reach `parseBoard` and the
 * author predicate through this module, and `types.ts` re-exports both.
 */
export { parseBoard } from "./parse-board.js";
export { isAuthor } from "./predicates.js";

export function normalizeItem(input: BoardItemInput): Omit<BoardItem, "createdAt" | "updatedAt"> {
  if (!input || typeof input !== "object") {
    throw new BoardValidationError(
      "An item must be an object",
      "INVALID_ITEM",
      "items[]",
      "a board object",
      `Send a complete object with type, x, y, and text. Use draw_board.diagram when you have several.`,
    );
  }
  if (!ITEM_TYPES.includes(input.type)) {
    throw new BoardValidationError(
      `Item type ${JSON.stringify(input.type)} is not one of ${ITEM_TYPES.join(", ")}`,
      "INVALID_ITEM_TYPE",
      "items[].type",
      ITEM_TYPES.join(", "),
      `Use "note" for a labelled card or "rect" for a plain box; "line" is a directed arrow.`,
    );
  }
  if (![input.x, input.y].every(isFiniteNumber)) {
    const bad = isFiniteNumber(input.x) ? "y" : "x";
    throw new BoardValidationError(
      `Item ${bad} is not a finite number`,
      "INVALID_ITEM_GEOMETRY",
      `items[].${bad}`,
      "a finite number",
      `Send x and y as numbers, e.g. x: 40, y: 120.`,
    );
  }
  const { signedWidth, signedHeight } = resolveGeometry(input.type, input.x, input.y, input.w, input.h);
  const text = (input.text ?? "").slice(0, MAX_TEXT);
  if ((input.text ?? "").length > MAX_TEXT) throw new BoardValidationError(
    `Item text must not exceed ${MAX_TEXT} characters`,
    "TEXT_TOO_LONG",
    "items[].text",
    `at most ${MAX_TEXT} characters`,
    `Shorten the label; put long explanations in a note or a separate text item.`,
  );
  if (input.color !== undefined && !isFillColor(input.color)) {
    throw new BoardValidationError(
      "Item color must be a six-digit hex value like #f6d365, or transparent for no fill",
      "INVALID_COLOR",
      "items[].color",
      "#rrggbb or transparent",
      `Use one of the palette colours from get_board capabilities, a six-digit hex value, or transparent.`,
    );
  }
  const color = input.color ?? COLORS[0];
  if (input.author !== undefined && !isAuthor(input.author)) {
    throw new BoardValidationError(
      "Item author must be human or ai",
      "INVALID_AUTHOR",
      "author",
      `"human" or "ai"`,
      `Set author once at the draw_board top level; do not put custom names inside items.`,
    );
  }
  if (input.createdBy !== undefined && !isAuthor(input.createdBy)) {
    throw new BoardValidationError(
      "Item createdBy must be human or ai",
      "INVALID_AUTHOR",
      "items[].createdBy",
      `"human" or "ai"`,
      `Keep createdBy as "human" or "ai", or omit it so the board derives it from initial creation.`,
    );
  }
  const author = input.author ?? "human";
  if (input.type === "line" && signedWidth === 0 && signedHeight === 0) {
    throw new BoardValidationError(
      "Line needs a direction",
      "LINE_WITHOUT_DIRECTION",
      "items[].w",
      "w or h non-zero",
      `Give the arrow an endpoint: set w (and/or h) to the delta from its start. A horizontal arrow 160px long uses w: 160, h: 0.`,
    );
  }
  if (input.type === "image" && !isImageSource(input.src)) {
    throw new BoardValidationError(
      "Image source is required",
      "IMAGE_SOURCE_MISSING",
      "items[].src",
      "data:image/<png|jpeg|gif|webp|bmp|avif|svg+xml>;base64,...",
      `Send the image bytes as a base64 data URL in src, with mime set to the same image type.`,
    );
  }
  if (input.type === "line" && input.shape !== undefined && !isLineShape(input.shape)) {
    throw new BoardValidationError(
      "Invalid line shape",
      "INVALID_LINE_SHAPE",
      "items[].shape",
      `"straight", "curve", or "orthogonal"`,
      `Use "straight" for a direct arrow, "curve" for a bowed one, or "orthogonal" for right-angled routing.`,
    );
  }
  if (input.emphasis !== undefined && !isEmphasis(input.emphasis)) {
    throw new BoardValidationError(
      "Invalid item emphasis",
      "INVALID_EMPHASIS",
      "items[].emphasis",
      `"normal" or "focus"`,
      `Use emphasis: "focus" to mark the one item the current exchange is about, or omit the field.`,
    );
  }
  const style = normalizeStyle(input.style);
  const scene = normalizeScene(input.scene);
  const rawVariant = input.variant as string | undefined;
  if (rawVariant && !isVariant(rawVariant)) {
    throw new BoardValidationError(
      "Invalid item variant",
      "INVALID_VARIANT",
      "items[].variant",
      VARIANTS.join(", "),
      `Pick a variant from get_board capabilities.variants; "card" is the usual choice for a labelled box.`,
    );
  }
  if (input.role !== undefined && !isRole(input.role)) {
    throw new BoardValidationError(
      "Invalid item role",
      "INVALID_ROLE",
      "items[].role",
      ROLES.join(", "),
      `Pick a role from get_board capabilities.roles; "step" is the usual choice in a flow.`,
    );
  }
  if (input.z !== undefined && (!isFiniteNumber(input.z) || input.z < -1000 || input.z > 1000)) {
    throw new BoardValidationError(
      "Invalid item z-order",
      "INVALID_Z",
      "items[].z",
      "a number between -1000 and 1000",
      `Leave z out unless you need explicit stacking; frames and columns already render behind their contents.`,
    );
  }
  if ((input.startItemId || input.endItemId) && input.type !== "line") {
    throw new BoardValidationError(
      "Only line items can bind connectors",
      "CONNECTOR_ON_NON_LINE",
      "items[].startItemId",
      "a line item, or omit both connector fields",
      `Draw the connector as its own type: "line" item with startItemId / endItemId. The arrow follows the bound shapes.`,
    );
  }
  /*
   * `route` is the ordered waypoints of a connector. It is what lets the layout
   * engine avoid the cards between two nodes instead of drawing one diagonal
   * through them; a non-line object has nothing to route.
   */
  if (input.route !== undefined && input.type !== "line") {
    throw new BoardValidationError(
      "Only line items can carry a route",
      "ROUTE_ON_NON_LINE",
      "items[].route",
      "a line item, or omit route",
      `A route is the corner list of a connector. Draw it as type "line", or remove the field.`,
    );
  }
  if (input.route !== undefined && (!Array.isArray(input.route) || input.route.length < 2 || input.route.length > MAX_STROKE_POINTS)) {
    throw new BoardValidationError(
      "Line route needs bounded points",
      "ROUTE_POINTS_INVALID",
      "items[].route",
      `an array of 2-${MAX_STROKE_POINTS} absolute {x,y} points`,
      `Omit route for a plain arrow, or send its corners from the start point to the arrowhead.`,
    );
  }
  if (input.route !== undefined && !input.route.every(isRoutePoint)) {
    throw new BoardValidationError(
      "Line route has a point outside the canvas",
      "ROUTE_POINTS_INVALID",
      "items[].route",
      `an array of 2-${MAX_STROKE_POINTS} absolute {x,y} points within +/-${MAX_COORDINATE}`,
      `Send route as [{x: 40, y: 100}, {x: 220, y: 100}, ...] using absolute coordinates.`,
    );
  }
  if (input.labelAt !== undefined && (input.type !== "line" || !isRoutePoint(input.labelAt))) {
    throw new BoardValidationError(
      "labelAt must be a finite point on a line",
      "LABEL_AT_INVALID",
      "items[].labelAt",
      "a {x,y} point, only on a line",
      `Omit labelAt to put the caption at the middle of the connector, or send a point on a free stretch of its route.`,
    );
  }
  if (input.type === "stroke") {
    if (!Array.isArray(input.points) || input.points.length < 2 || input.points.length > MAX_STROKE_POINTS) {
      throw new BoardValidationError(
        "Stroke needs bounded points",
        "STROKE_POINTS_INVALID",
        "items[].points",
        `an array of 2-${MAX_STROKE_POINTS} {x,y} points relative to the item bounds`,
        `Send at least two local points, e.g. points: [{x:0,y:0},{x:40,y:20}]. For a straight arrow use type "line" instead.`,
      );
    }
  }
  const points = input.type === "stroke"
    ? (input.points ?? []).map((point) => ({
      x: Math.max(0, Math.min(signedWidth, point.x)),
      y: Math.max(0, Math.min(signedHeight, point.y)),
    }))
    : undefined;
  /*
   * A title and a group id are bounds too, so they are rejected, not truncated.
   *
   * `slice(0, MAX_TITLE)` silently dropped the tail of a 121-character heading
   * and still reported success — the same disagreement the size and coordinate
   * bounds already refuse. A caller that wrote a heading meant to keep all of
   * it.
   */
  if (input.title !== undefined && input.title.trim().length > MAX_TITLE) {
    throw new BoardValidationError(
      `Item title is ${input.title.trim().length} characters; the limit is ${MAX_TITLE}`,
      "TITLE_TOO_LONG",
      "items[].title",
      `at most ${MAX_TITLE} characters`,
      `Shorten the heading and move the rest into text or a note.`,
    );
  }
  if (input.groupId !== undefined && input.groupId.trim().length > MAX_GROUP_ID) {
    throw new BoardValidationError(
      `Item groupId is ${input.groupId.trim().length} characters; the limit is ${MAX_GROUP_ID}`,
      "GROUP_ID_TOO_LONG",
      "items[].groupId",
      `at most ${MAX_GROUP_ID} characters`,
      `Use one short shared marker such as "auth" on the objects that belong together.`,
    );
  }
  /*
   * A mime the image list does not contain was dropped silently.
   *
   * `...(input.mime && IMAGE_MIMES.includes(input.mime) ? { mime } : {})` left
   * an `image/tiff` item stored with no `mime` at all, so the caller's request
   * and the board disagreed — and `parseBoard` rejects the same value, which
   * means the two paths already disagreed about what is valid.
   */
  if (input.mime !== undefined && !IMAGE_MIMES.includes(input.mime)) {
    throw new BoardValidationError(
      `Item mime ${JSON.stringify(input.mime)} is not one of ${IMAGE_MIMES.join(", ")}`,
      "INVALID_IMAGE_MIME",
      "items[].mime",
      IMAGE_MIMES.join(", "),
      `Use the same type as the data URL in src. Omit mime when src already names it.`,
    );
  }
  const title = input.title?.trim().slice(0, MAX_TITLE) || undefined;
  const groupId = input.groupId?.trim().slice(0, MAX_GROUP_ID) || undefined;
  const groupIds = Array.isArray(input.groupIds)
    ? input.groupIds.map((g) => String(g).trim()).filter((g) => g.length > 0 && g.length <= MAX_GROUP_ID).slice(0, 8)
    : undefined;
  return {
    id: input.id?.trim() || makeId("item"),
    type: input.type,
    // `resolveGeometry` already proved both are inside the bound.
    x: input.x,
    y: input.y,
    w: signedWidth,
    h: signedHeight,
    text,
    color,
    author,
    ...(input.createdBy && input.createdBy !== author ? { createdBy: input.createdBy } : {}),
    ...(title ? { title } : {}),
    ...(input.type === "line" ? { shape: isLineShape(input.shape) ? input.shape : "straight" as BoardLineShape } : {}),
    ...(input.type === "line" && input.route ? { route: input.route.map((point) => ({ x: point.x, y: point.y })) } : {}),
    ...(input.type === "line" && input.labelAt ? { labelAt: { x: input.labelAt.x, y: input.labelAt.y } } : {}),
    ...(points ? { points } : {}),
    ...(input.src ? { src: input.src } : {}),
    // Validated above, so the value is kept verbatim.
    ...(input.mime ? { mime: input.mime } : {}),
    ...(groupId ? { groupId } : {}),
    ...(groupIds && groupIds.length > 1 ? { groupIds } : {}),
    ...(isEmphasis(input.emphasis) ? { emphasis: input.emphasis } : {}),
    ...(isVariant(input.variant) ? { variant: input.variant } : {}),
    ...(isRole(input.role) ? { role: input.role } : {}),
    ...(isFiniteNumber(input.z) ? { z: input.z } : {}),
    ...(style ? { style } : {}),
    ...(input.startItemId ? { startItemId: input.startItemId } : {}),
    ...(input.endItemId ? { endItemId: input.endItemId } : {}),
    ...(scene ? { scene } : {}),
  };
}
