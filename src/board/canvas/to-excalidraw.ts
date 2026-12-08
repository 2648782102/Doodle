/**
 * Projection: Board v1 objects to an Excalidraw scene.
 *
 * Pure and deterministic. Used for the initial mount, for remote updates, and
 * for snapshot export; the canvas never invents its own representation.
 */

import type { BoardItem, SimpleBoard } from "../model/types.js";
import type {
  CanvasTheme,
  ExcalidrawFileData,
  ExcalidrawLikeElement,
  ExcalidrawSkeleton,
} from "./types.js";
import { MIN_STORED_SIZE } from "./types.js";
import {
  boardOpacityToExcalidraw,
  inkOn,
  readableStroke,
  styleFor,
  themedFill,
} from "./theme.js";
import {
  finite,
  isTextContainer,
  labelOf,
  round,
  SHORT_ARROW_PX,
  splitText,
  textOf,
} from "./primitives.js";

function skeletonType(item: BoardItem): string {
  if (item.type === "note" || item.type === "rect") {
    if (item.variant === "diamond" || item.role === "decision") return "diamond";
    return "rectangle";
  }
  if (item.type === "ellipse") return "ellipse";
  if (item.type === "text") return "text";
  if (item.type === "line") return "arrow";
  if (item.type === "stroke") return "freedraw";
  if (item.type === "image") return "image";
  return "rectangle";
}

/**
 * Board v1 stores opacity as a 0-1 fraction; Excalidraw stores it as 0-100.
 *
 * Treating the fraction as a percentage is not a rounding error: `1` becomes
 * 1% opacity, which renders nearly invisible, and that is how an entire board
 * can look empty while the data is correct.
 */

function baseSkeleton(item: BoardItem, theme: CanvasTheme): ExcalidrawSkeleton {
  return {
    id: item.id,
    type: skeletonType(item),
    x: skeletonTextX(item),
    y: item.y,
    width: item.type === "line" ? Math.abs(item.w) : item.w,
    height: item.type === "line" ? Math.abs(item.h) : item.h,
    verticalAlign: item.type === "text" ? "top" : "middle",
    /*
     * Fields Excalidraw always materialises, declared here too.
     *
     * The reverse projection stores the full scene element on the item, and
     * `convertToExcalidrawElements` fills these in with defaults. A stored item
     * that predates one of them therefore projects to a scene that differs from
     * the stored snapshot on *every* read, and the canvas reports an "edit"
     * nobody made — which rewrote the board and bumped the revision on each
     * reload. Declaring the defaults makes read → write → read stable.
     */
    angle: 0,
    roundness: null,
    fillStyle: "solid",
    frameId: null,
    boundElements: [],
    link: null,
    locked: false,
    lastCommittedPoint: null,
    ...styleFor(item, theme),
  };
}

/**
 * A person's bent arrow, when the saved route still ends where the board says.
 *
 * Board v1's `w`/`h` are only the last point. The bends live in scene fidelity.
 * They are used only while the last point still matches that delta: an agent
 * that moved the endpoint must win, or the arrow would keep a route to a place
 * it no longer ends.
 */
function routedLinePoints(item: BoardItem): Array<[number, number]> | undefined {
  const raw = item.scene?.element?.points;
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 64) return undefined;
  const points: Array<[number, number]> = [];
  for (const point of raw) {
    const pair = Array.isArray(point)
      ? [Number(point[0]), Number(point[1])]
      : point && typeof point === "object"
        ? [Number((point as { x?: unknown }).x), Number((point as { y?: unknown }).y)]
        : [Number.NaN, Number.NaN];
    if (!pair.every((value) => Number.isFinite(value))) return undefined;
    points.push([pair[0], pair[1]]);
  }
  const last = points[points.length - 1];
  if (Math.abs(last[0] - item.w) > 1.5 || Math.abs(last[1] - item.h) > 1.5) return undefined;
  return points;
}

/**
 * Standalone text: `x` means left edge in Board v1, but the centre for
 * `convertToExcalidrawElements` once the text is not left-aligned.
 *
 * Board v1 stores a text box as (x, w) with an alignment inside it. Excalidraw's
 * skeleton API reads `x` as the *centre* of the run for centre-aligned text, so
 * passing the box's left edge shifted every caption left by half its measured
 * width — a caption under a card sat over the card's left border, and the
 * leftmost column's captions escaped the frame. Three samples made it exact:
 * x=40 with a 141px caption landed at -30, x=560 → 481, x=820 → 760.
 */
function skeletonTextX(item: BoardItem): number {
  if (item.type !== "text") return item.x;
  const align = item.style?.textAlign ?? "left";
  if (align === "center") return item.x + item.w / 2;
  if (align === "right") return item.x + item.w;
  return item.x;
}

/** Break a long label into lines the card can show. The source stays in `originalText`. */
function wrapLabel(text: string, innerWidth: number, fontSize: number): string {
  const perLine = Math.max(1, Math.floor(innerWidth / Math.max(8, fontSize * 0.95)));
  return text.split("\n").flatMap((line) => {
    const chars = [...line];
    if (chars.length <= perLine) return [line];
    const chunks: string[] = [];
    for (let index = 0; index < chars.length; index += perLine) chunks.push(chars.slice(index, index + perLine).join(""));
    return chunks;
  }).join("\n");
}

function boundTextSkeleton(item: BoardItem, parent: ExcalidrawSkeleton, theme: CanvasTheme): ExcalidrawSkeleton {
  const raw = labelOf(item);
  const fontSize = item.style?.fontSize ?? 16;
  const align = item.style?.textAlign ?? "center";
  const parentWidth = parent.width ?? 0;
  const parentHeight = parent.height ?? 0;
  const padding = 8;
  const x = align === "center" ? parent.x + parentWidth / 2
    : align === "right" ? parent.x + parentWidth - padding
      : parent.x + padding;
  return {
    id: `${item.id}_text`,
    type: "text",
    x,
    y: parent.y + parentHeight / 2,
    width: Math.max(1, parentWidth - padding * 2),
    height: Math.max(1, parentHeight - padding * 2),
    text: wrapLabel(raw, Math.max(1, parentWidth - padding * 2), fontSize),
    originalText: raw,
    fontSize,
    fontFamily: 3,
    textAlign: item.style?.textAlign ?? "center",
    verticalAlign: "middle",
    strokeColor: item.style?.textColor ?? inkOn(item.color, theme),
    backgroundColor: "transparent",
    containerId: item.id,
    autoResize: false,
    lineHeight: 1.25,
    opacity: boardOpacityToExcalidraw(item.style?.opacity),
    groupIds: item.groupId ? [item.groupId] : [],
    customData: { doodle: { id: `${item.id}_text`, author: item.author, role: "label", z: item.z, color: item.color } },
  };
}

export function boardItemsToExcalidrawSkeleton(items: BoardItem[], theme: CanvasTheme = "light"): ExcalidrawSkeleton[] {
  return items.flatMap((item) => {
    const base = baseSkeleton(item, theme);
    if (item.type === "line") {
      const endX = item.w;
      const endY = item.h;
      /*
       * Two route sources, on different layers, and neither replaces the other.
       *
       * `routedLinePoints` reads `scene.element.points`: a bend the person
       * dragged, kept in canvas fidelity. Its two guards (3-64 points, last
       * point within 1.5px of `w`/`h`) exist so an agent that moved the
       * endpoint wins over a stale bend, and they stay untouched.
       *
       * `route` is a Board v1 field the diagram generator writes: absolute
       * waypoints chosen to avoid the cards. It is a *declaration* of where the
       * line should go, so it must not override a bend a person made to that
       * same arrow. The person's drag is the later, more specific statement;
       * `route` answers only while nobody has touched the line.
       */
      const declared = item.route ?? [];
      const routed = routedLinePoints(item)
        ?? (declared.length >= 2
          ? declared.map((point) => [point.x - item.x, point.y - item.y] as [number, number])
          : undefined);
      base.points = routed ?? [[0, 0], [endX, endY]];
      /*
       * A caption with a stored anchor becomes its own text object.
       *
       * Excalidraw places a `label` at the midpoint of the arrow, and that
       * midpoint is frequently a card: the whole reason `labelAt` exists is
       * that the readable spot is not the middle. A separate text element is
       * the only way to honour the stored position.
       */
      if (item.text && item.labelAt) {
        /*
         * The caption keeps the connector's own size.
         *
         * This branch used to hard-code 12px, so the `style.fontSize` a diagram
         * set for readability was ignored on the canvas while the SVG honoured
         * it — the same board read at two different sizes depending on which
         * renderer you looked at.
         */
        const fontSize = item.style?.fontSize ?? 12;
        const width = Math.min(180, Math.max(36, item.text.length * fontSize * 0.62));
        const height = 20;
        /*
         * `labelAt` is the caption's centre, and for centre-aligned text the
         * skeleton's `x`/`y` *are* that centre.
         *
         * This branch subtracted half the estimated box, on the belief that
         * `convertToExcalidrawElements` wanted a top-left corner for text too.
         * It does not: geometry is measured per alignment, so a centre-aligned
         * element's `x` is the run's midpoint. The subtraction therefore moved
         * every caption 18px left and 10px up on mount, and the reverse
         * projection — correctly reading `x + width/2` back as the centre —
         * persisted that shift. Each load walked the caption another step
         * toward the card's corner.
         */
        return [base, {
          id: `${item.id}_label`, type: "text",
          x: item.labelAt.x, y: item.labelAt.y,
          width, height, text: item.text, originalText: item.text,
          fontSize, fontFamily: 3, textAlign: "center", verticalAlign: "middle",
          strokeColor: styleFor(item, theme).strokeColor,
          backgroundColor: "transparent", opacity: boardOpacityToExcalidraw(item.style?.opacity),
          groupIds: [], customData: { doodle: { id: `${item.id}_label`, author: item.author, role: "label", z: (item.z ?? 1) + 1 } },
        }];
      }
      if (item.text) base.label = { text: item.text, fontSize: item.style?.fontSize ?? 14 };
      if (item.startItemId) base.start = { id: item.startItemId };
      if (item.endItemId) base.end = { id: item.endItemId };
      /*
       * A saved elbow is the points themselves.
       *
       * `arrowType: "elbowed"` tells Excalidraw to rebuild the route from the
       * two endpoints, which throws away every bend the person dragged. Use
       * that mode only when the board has no route of its own.
       */
      if (!routed && item.shape === "orthogonal") base.arrowType = "elbowed";
      if (!routed && item.shape === "curve") base.arrowType = "round";
      if (Math.hypot(endX, endY) > 0 && Math.hypot(endX, endY) < SHORT_ARROW_PX) base.roughness = 0;
      return [base];
    }
    if (item.type === "stroke") {
      base.points = (item.points ?? []).map((point) => [point.x, point.y] as [number, number]);
      /*
       * A freedraw element must say how its pressure map is produced.
       *
       * Excalidraw's perfect-freehand projection reads `pressures[i]` for every
       * point unless `simulatePressure` is on. The skeleton supplied neither, so
       * the very first brush stroke threw `Cannot read properties of undefined`
       * inside the renderer and the whole scene stayed blank — rectangles and
       * all — while `get_board` reported every object present. Stroke thickness
       * is already carried by `strokeWidth`, so pressure is simulated rather
       * than invented per point.
       *
       * Do not also add `version` / `versionNonce` here. This field pair exists
       * precisely so Excalidraw can rebuild the pressure map: a hand-supplied
       * version makes it reuse the path cache instead, and the freedraw's
       * `fill()` then paints a cached, empty path — drawn every frame, visible
       * never. The adapter's own elements go through `convertToExcalidrawElements`,
       * which derives both fields itself.
       */
      base.simulatePressure = true;
      base.width = item.w;
      base.height = item.h;
      return [base];
    }
    if (item.type === "text") {
      base.text = textOf(item);
      base.originalText = base.text;
      base.width = item.w;
      base.height = item.h;
      base.autoResize = false;
      base.lineHeight = 1.25;
      return [base];
    }
    if (item.type === "image") {
      base.fileId = item.scene?.fileId ?? item.id;
    } else if (isTextContainer(item) && textOf(item)) {
      base.boundElements = [{ type: "text", id: `${item.id}_text` }];
      return [base, boundTextSkeleton(item, base, theme)];
    }
    return [base];
  });
}

export function boardToExcalidrawFiles(board: SimpleBoard): Record<string, ExcalidrawFileData> {
  const files: Record<string, ExcalidrawFileData> = {};
  for (const item of board.items) {
    if (item.type !== "image" || !item.src) continue;
    const fileId = item.scene?.fileId ?? item.id;
    files[fileId] = {
      id: fileId,
      mimeType: item.scene?.fileMime ?? item.mime ?? "image/png",
      dataURL: item.src,
      created: item.scene?.fileCreated ?? Date.parse(item.createdAt) ?? Date.now(),
    };
  }
  return files;
}

export function boardToExcalidrawInitialData(board: SimpleBoard, theme: CanvasTheme = "light"): Record<string, unknown> {
  return {
    elements: boardItemsToExcalidrawSkeleton(board.items, theme),
    files: boardToExcalidrawFiles(board),
    appState: {
      viewBackgroundColor: "#fbfbfc",
      currentItemFontFamily: 1,
      currentItemRoughness: 1,
      currentItemStrokeSharpness: "round",
      gridSize: null,
      zenModeEnabled: false,
      viewModeEnabled: false,
    },
    scrollToContent: true,
  };
}
