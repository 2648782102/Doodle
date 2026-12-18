/**
 * Renderer-agnostic scene description: "what to draw", in paint order.
 *
 * `buildScene(state)` turns a board into a flat list of drawing primitives
 * (rect / ellipse / polygon / polyline / line / text / textLines). Both
 * renderers are pure mappers:
 *   - server: `sceneToSvg(ops)` → SVG string → resvg PNG
 *   - client: `canvas.tsx` maps the same ops to React SVG elements
 *
 * Arrowheads and UML markers are emitted as explicit polygons (never SVG
 * `<marker>`), so the two renderers cannot drift apart.
 */

import { labelAnchor, markerShape } from "./geometry.js";
import { splitAtHops } from "./hops.js";
import { wrapLabel } from "./text.js";
import type { BoardItem, BoardState, NodeKind, Point } from "./types.js";

export const SCENE_INK = "#26323d";
export const SCENE_PAPER = "#fffdf6";
export const SCENE_FONT_FAMILY =
  "Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif";

const INK = SCENE_INK;
const PAPER = SCENE_PAPER;
const CHIP_STROKE = "#d8d2c4";
const TITLE_INK = "#475569";
const BADGE_INK = "#8b8574";
const RECT_STROKE = "#1f2937";

const KIND_BADGES: Record<NodeKind, string> = {
  idea: "想法",
  decision: "决策",
  task: "任务",
  risk: "风险",
  question: "问题",
};

export type SceneAnchor = "start" | "middle" | "end";
export type SceneLineCap = "round" | "butt" | "square";
export type SceneLineJoin = "round" | "miter" | "bevel";

/** Paint + text attributes shared by every primitive. */
export interface SceneStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  /** stroke-dasharray, e.g. "8 6". Omitted = solid. */
  dash?: string;
  lineCap?: SceneLineCap;
  lineJoin?: SceneLineJoin;
  opacity?: number;
  fontSize?: number;
  fontWeight?: number;
  italic?: boolean;
  anchor?: SceneAnchor;
}

/** Semantic role of an op — lets renderers and tests address parts of an item. */
export type SceneTag =
  | "shape"
  | "shadow"
  | "fold"
  | "port"
  | "divider"
  | "title"
  | "body"
  | "label"
  | "badge"
  | "connector"
  | "arrowhead"
  | "marker"
  | "chip"
  | "frame";

interface SceneOpBase {
  /** Board item this op belongs to; renderers group their interaction layer by it. */
  itemId: string;
  tag: SceneTag;
  style: SceneStyle;
}

export interface SceneRect extends SceneOpBase {
  kind: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  rx?: number;
}

export interface SceneEllipse extends SceneOpBase {
  kind: "ellipse";
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface ScenePolygon extends SceneOpBase {
  kind: "polygon";
  points: Point[];
}

export interface ScenePolyline extends SceneOpBase {
  kind: "polyline";
  points: Point[];
}

export interface SceneLine extends SceneOpBase {
  kind: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SceneText extends SceneOpBase {
  kind: "text";
  /** Baseline of the single line. */
  x: number;
  y: number;
  text: string;
}

export interface SceneTextLines extends SceneOpBase {
  kind: "textLines";
  x: number;
  /** Baseline of the first line; later lines step down by `lineHeight`. */
  y: number;
  lines: string[];
  lineHeight: number;
}

export type SceneOp = SceneRect | SceneEllipse | ScenePolygon | ScenePolyline | SceneLine | SceneText | SceneTextLines;

export type SceneMarker = "none" | "arrow" | "generalization" | "composition" | "aggregation";

/** Paint order: z ascending; items without z fall back to createdAt and paint first. */
export function scenePaintOrder(items: BoardItem[]): BoardItem[] {
  return [...items].sort((a, b) => {
    if (a.z !== undefined && b.z !== undefined) return a.z - b.z || a.createdAt - b.createdAt;
    if (a.z === undefined && b.z === undefined) return a.createdAt - b.createdAt;
    return a.z === undefined ? -1 : 1;
  });
}

function linePoints(item: BoardItem): Point[] {
  if (item.route?.length) return item.route;
  return [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
}

function linesOp(
  itemId: string,
  tag: SceneTag,
  lines: string[],
  x: number,
  firstBaseline: number,
  fontSize: number,
  anchor: SceneAnchor = "start",
  fill: string = INK,
): SceneOp[] {
  if (!lines.length || (lines.length === 1 && lines[0] === "")) return [];
  return [
    {
      kind: "textLines",
      itemId,
      tag,
      x,
      y: firstBaseline,
      lines,
      lineHeight: fontSize * 1.3,
      style: { fill, fontSize, anchor },
    },
  ];
}

function textOp(
  itemId: string,
  tag: SceneTag,
  x: number,
  y: number,
  text: string,
  style: SceneStyle,
): SceneOp[] {
  if (!text) return [];
  return [{ kind: "text", itemId, tag, x, y, text, style }];
}

/** Vertically centred multi-line block inside a box. */
function centeredLines(
  item: BoardItem,
  maxWidth: number,
  fontSize: number,
): { lines: string[]; firstBaseline: number; cx: number } {
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  const lines = item.text ? wrapLabel(item.text, maxWidth, fontSize, 6) : [];
  const firstBaseline = cy - ((lines.length - 1) * fontSize * 1.3) / 2 + fontSize * 0.35;
  return { lines, firstBaseline: lines.length ? firstBaseline : cy, cx };
}

function badgeOps(item: BoardItem): SceneOp[] {
  const label = item.role || (item.kind ? KIND_BADGES[item.kind] : "");
  if (!label) return [];
  const width = label.length * 11 + 12;
  return [
    {
      kind: "rect",
      itemId: item.id,
      tag: "badge",
      x: item.x + 6,
      y: item.y + 5,
      w: width,
      h: 16,
      rx: 8,
      style: { fill: PAPER, stroke: CHIP_STROKE },
    },
    {
      kind: "text",
      itemId: item.id,
      tag: "badge",
      x: item.x + 6 + width / 2,
      y: item.y + 17,
      text: label,
      style: { fill: BADGE_INK, fontSize: 10, fontWeight: 700, anchor: "middle" },
    },
  ];
}

function connectorOps(item: BoardItem): SceneOp[] {
  const points = linePoints(item);
  const ops: SceneOp[] = [];
  const dashed = item.style === "dashed" ? "8 6" : undefined;
  // every hop leaves a gap, so one crossing line becomes several runs
  for (const run of splitAtHops(points, item.hops)) {
    ops.push({
      kind: "polyline",
      itemId: item.id,
      tag: "connector",
      points: run,
      style: {
        fill: "none",
        stroke: item.color,
        strokeWidth: 3.5,
        lineCap: "round",
        lineJoin: "round",
        ...(dashed ? { dash: dashed } : {}),
      },
    });
  }

  const marker: SceneMarker = item.marker ?? (item.arrow === false ? "none" : "arrow");
  if (marker === "arrow") {
    ops.push({
      kind: "polygon",
      itemId: item.id,
      tag: "arrowhead",
      points: markerShape(points, "arrow"),
      style: { fill: item.color },
    });
  } else if (marker === "generalization") {
    ops.push({
      kind: "polygon",
      itemId: item.id,
      tag: "marker",
      points: markerShape(points, "generalization"),
      style: { fill: PAPER, stroke: item.color, strokeWidth: 2 },
    });
  } else if (marker === "composition" || marker === "aggregation") {
    ops.push({
      kind: "polygon",
      itemId: item.id,
      tag: "marker",
      points: markerShape(points, marker),
      style: { fill: marker === "composition" ? item.color : PAPER, stroke: item.color, strokeWidth: 2 },
    });
  }

  const label = item.labelHidden ? "" : item.text || item.relation || "";
  if (label) {
    const width = Math.max(36, label.length * 14 + 12);
    const at = item.labelAt ?? labelAnchor(points);
    ops.push({
      kind: "rect",
      itemId: item.id,
      tag: "chip",
      x: at.x - width / 2,
      y: at.y - 22,
      w: width,
      h: 20,
      rx: 8,
      style: { fill: PAPER, stroke: CHIP_STROKE },
    });
    ops.push({
      kind: "text",
      itemId: item.id,
      tag: "chip",
      x: at.x,
      y: at.y - 8,
      text: label,
      style: { fill: TITLE_INK, fontSize: 12, fontWeight: 700, anchor: "middle" },
    });
  }
  return ops;
}

function strokeOps(item: BoardItem): SceneOp[] {
  const points = item.points ?? [];
  if (!points.length) return [];
  return [
    {
      kind: "polyline",
      itemId: item.id,
      tag: "shape",
      points,
      style: { fill: "none", stroke: item.color, strokeWidth: 4, lineCap: "round", lineJoin: "round" },
    },
  ];
}

function textItemOps(item: BoardItem): SceneOp[] {
  const fontSize = item.fontSize ?? 18;
  const lines = wrapLabel(item.text, item.w - 8, fontSize, 6);
  // text items carry their own ink (diagram titles, legend labels, pen colour),
  // but a light fill colour would make the text invisible on paper
  return linesOp(item.id, "label", lines, item.x, item.y + fontSize, fontSize, "start", readableInk(item.color));
}

/** Light colours (the default note yellow) are unreadable as text: fall back to ink. */
function readableInk(color: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return color;
  const value = parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? INK : color;
}

function frameOps(item: BoardItem): SceneOp[] {
  return [
    {
      kind: "rect",
      itemId: item.id,
      tag: "frame",
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      rx: 12,
      style: { fill: "rgba(38,50,61,0.035)", stroke: item.color, strokeWidth: 1.5, dash: "7 5" },
    },
    // title ink is fixed so a white/custom fill never hides it
    ...textOp(item.id, "title", item.x + 14, item.y + 26, item.text, {
      fill: TITLE_INK,
      fontSize: 14,
      fontWeight: 700,
    }),
  ];
}

function decisionOps(item: BoardItem): SceneOp[] {
  const fontSize = item.fontSize ?? 16;
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  const lines = wrapLabel(item.text, item.w * 0.6, fontSize, 6);
  const firstBaseline = cy - ((lines.length - 1) * fontSize * 1.3) / 2 + fontSize * 0.35;
  return [
    {
      kind: "polygon",
      itemId: item.id,
      tag: "shape",
      points: [
        { x: cx, y: item.y },
        { x: item.x + item.w, y: cy },
        { x: cx, y: item.y + item.h },
        { x: item.x, y: cy },
      ],
      style: { fill: item.color, stroke: INK, strokeWidth: 2.5, lineJoin: "round" },
    },
    ...linesOp(item.id, "label", lines, cx, firstBaseline, fontSize, "middle"),
    ...badgeOps(item),
  ];
}

function noteOps(item: BoardItem): SceneOp[] {
  const fontSize = item.fontSize ?? 16;
  const fold = Math.min(18, item.w / 4, item.h / 4);
  const lines = wrapLabel(item.text, item.w - 24, fontSize, 6);
  const firstBaseline = item.y + (item.role || item.kind ? 38 : 14) + fontSize;
  return [
    {
      kind: "rect",
      itemId: item.id,
      tag: "shadow",
      x: item.x + 3,
      y: item.y + 4,
      w: item.w,
      h: item.h,
      rx: 10,
      style: { fill: INK, opacity: 0.08 },
    },
    {
      kind: "rect",
      itemId: item.id,
      tag: "shape",
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      rx: 10,
      style: { fill: item.color, stroke: CHIP_STROKE, strokeWidth: 1.5 },
    },
    {
      kind: "polygon",
      itemId: item.id,
      tag: "fold",
      points: [
        { x: item.x + item.w - fold, y: item.y + item.h },
        { x: item.x + item.w, y: item.y + item.h - fold },
        { x: item.x + item.w - fold, y: item.y + item.h - fold },
      ],
      style: { fill: INK, opacity: 0.15 },
    },
    ...linesOp(item.id, "label", lines, item.x + 12, firstBaseline, fontSize),
    ...badgeOps(item),
  ];
}

function ellipseOps(item: BoardItem): SceneOp[] {
  const fontSize = item.fontSize ?? 16;
  const { lines, firstBaseline, cx } = centeredLines(item, item.w * 0.7, fontSize);
  return [
    {
      kind: "ellipse",
      itemId: item.id,
      tag: "shape",
      cx,
      cy: item.y + item.h / 2,
      rx: item.w / 2,
      ry: item.h / 2,
      style: { fill: item.color, stroke: INK, strokeWidth: 2 },
    },
    ...linesOp(item.id, "label", lines, cx, firstBaseline, fontSize, "middle"),
    ...badgeOps(item),
  ];
}

function usecaseOps(item: BoardItem): SceneOp[] {
  const fontSize = item.fontSize ?? 16;
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  return [
    {
      kind: "ellipse",
      itemId: item.id,
      tag: "shape",
      cx,
      cy,
      rx: item.w / 2,
      ry: item.h / 2,
      style: { fill: item.color, stroke: INK, strokeWidth: 3 },
    },
    ...textOp(item.id, "label", cx, cy + fontSize * 0.35, item.text, { fill: INK, fontSize, anchor: "middle" }),
    ...badgeOps(item),
  ];
}

function actorOps(item: BoardItem): SceneOp[] {
  const cx = item.x + item.w / 2;
  const top = item.y;
  const bottom = item.y + item.h;
  const hip = bottom - 25;
  const limb = { stroke: INK, strokeWidth: 3 };
  return [
    {
      kind: "ellipse",
      itemId: item.id,
      tag: "shape",
      cx,
      cy: top + 22,
      rx: 13,
      ry: 13,
      style: { fill: item.color, stroke: INK, strokeWidth: 3 },
    },
    { kind: "line", itemId: item.id, tag: "shape", x1: cx, y1: top + 35, x2: cx, y2: hip, style: limb },
    { kind: "line", itemId: item.id, tag: "shape", x1: cx - 24, y1: top + 50, x2: cx + 24, y2: top + 50, style: limb },
    { kind: "line", itemId: item.id, tag: "shape", x1: cx, y1: hip, x2: cx - 20, y2: bottom, style: limb },
    { kind: "line", itemId: item.id, tag: "shape", x1: cx, y1: hip, x2: cx + 20, y2: bottom, style: limb },
    ...textOp(item.id, "label", cx, bottom + 18, item.text, {
      fill: INK,
      fontSize: item.fontSize ?? 14,
      anchor: "middle",
    }),
    ...badgeOps(item),
  ];
}

/** class / interface / component / package: title bar + body lines. */
function boxOps(item: BoardItem): SceneOp[] {
  const fontSize = item.fontSize ?? 16;
  const suffix = item.type === "interface" ? "«interface» " : "";
  const raw = item.text.split(/\r?\n/);
  const title = raw[0] ?? "";
  const body = raw.slice(1).flatMap((line) => wrapLabel(line, item.w - 24, fontSize * 0.9, 2));
  // a role/kind badge sits in the title bar: give the title room below it
  const hasBadge = Boolean(item.role || item.kind);
  const header = hasBadge ? 48 : 36;
  const ops: SceneOp[] = [];

  if (item.type === "package") {
    // folder tab: flat top on the left, body top edge 16px lower
    const tab = item.w * 0.35;
    ops.push({
      kind: "polygon",
      itemId: item.id,
      tag: "shape",
      points: [
        { x: item.x, y: item.y },
        { x: item.x + tab, y: item.y },
        { x: item.x + tab + 12, y: item.y + 16 },
        { x: item.x + item.w, y: item.y + 16 },
        { x: item.x + item.w, y: item.y + item.h },
        { x: item.x, y: item.y + item.h },
      ],
      style: { fill: item.color, stroke: INK, strokeWidth: 2, lineJoin: "round" },
    });
  } else {
    ops.push({
      kind: "rect",
      itemId: item.id,
      tag: "shape",
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      rx: 10,
      style: { fill: item.color, stroke: INK, strokeWidth: 3 },
    });
  }

  if (item.type === "component") {
    for (const ratio of [0.2, 0.55]) {
      ops.push({
        kind: "rect",
        itemId: item.id,
        tag: "port",
        x: item.x - 9,
        y: item.y + item.h * ratio,
        w: 16,
        h: 16,
        style: { fill: item.color, stroke: INK, strokeWidth: 2 },
      });
    }
  }

  if (item.type === "class" || item.type === "interface") {
    ops.push({
      kind: "line",
      itemId: item.id,
      tag: "divider",
      x1: item.x,
      y1: item.y + header,
      x2: item.x + item.w,
      y2: item.y + header,
      style: { stroke: INK, strokeWidth: 2 },
    });
  }

  const titleBaseline = (item.type === "package" ? item.y + 16 + fontSize : item.y + 28) + (hasBadge ? 12 : 0);
  ops.push(...textOp(item.id, "title", item.x + 12, titleBaseline, suffix + title, { fill: INK, fontSize }));
  ops.push(...linesOp(item.id, "body", body, item.x + 12, item.y + header + fontSize, fontSize * 0.9));
  ops.push(...badgeOps(item));
  return ops;
}

/** rect and any remaining node shapes. */
function rectOps(item: BoardItem): SceneOp[] {
  const fontSize = item.fontSize ?? 16;
  const lines = wrapLabel(item.text, item.w - 24, fontSize, 6);
  const firstBaseline = item.y + (item.role || item.kind ? 38 : 14) + fontSize;
  return [
    {
      kind: "rect",
      itemId: item.id,
      tag: "shape",
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      rx: 8,
      style: { fill: item.color, stroke: RECT_STROKE, strokeWidth: 1 },
    },
    ...linesOp(item.id, "label", lines, item.x + 12, firstBaseline, fontSize),
    ...badgeOps(item),
  ];
}

function itemOps(item: BoardItem): SceneOp[] {
  switch (item.type) {
    case "line":
      return connectorOps(item);
    case "stroke":
      return strokeOps(item);
    case "text":
      return textItemOps(item);
    case "frame":
      return frameOps(item);
    case "decision":
      return decisionOps(item);
    case "note":
      return noteOps(item);
    case "ellipse":
      return ellipseOps(item);
    case "usecase":
      return usecaseOps(item);
    case "actor":
      return actorOps(item);
    case "class":
    case "interface":
    case "component":
    case "package":
      return boxOps(item);
    default:
      return rectOps(item);
  }
}

/** The whole board as renderer-agnostic primitives, in paint order. */
export function buildScene(state: BoardState): SceneOp[] {
  const ops: SceneOp[] = [];
  for (const item of scenePaintOrder(Object.values(state.items))) {
    ops.push(...itemOps(item));
  }
  return ops;
}

function escapeXml(value: string): string {
  return value
    // characters that are illegal in XML 1.0 would make the renderer fail
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function pointsAttr(points: Point[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

function paintAttrs(style: SceneStyle): string {
  let out = "";
  if (style.fill !== undefined) out += ` fill="${style.fill}"`;
  if (style.stroke !== undefined) out += ` stroke="${style.stroke}"`;
  if (style.strokeWidth !== undefined) out += ` stroke-width="${style.strokeWidth}"`;
  if (style.dash !== undefined) out += ` stroke-dasharray="${style.dash}"`;
  if (style.lineCap !== undefined) out += ` stroke-linecap="${style.lineCap}"`;
  if (style.lineJoin !== undefined) out += ` stroke-linejoin="${style.lineJoin}"`;
  if (style.opacity !== undefined) out += ` opacity="${style.opacity}"`;
  return out;
}

function textAttrs(style: SceneStyle): string {
  let out = ` font-family="${SCENE_FONT_FAMILY}"`;
  if (style.fontSize !== undefined) out += ` font-size="${style.fontSize}"`;
  if (style.fontWeight !== undefined) out += ` font-weight="${style.fontWeight}"`;
  if (style.fill !== undefined) out += ` fill="${style.fill}"`;
  if (style.anchor !== undefined) out += ` text-anchor="${style.anchor}"`;
  if (style.italic) out += ` font-style="italic"`;
  if (style.opacity !== undefined) out += ` opacity="${style.opacity}"`;
  return out;
}

/** Exactly one SVG element per primitive — the server mapping. */
export function sceneOpToSvg(op: SceneOp): string {
  switch (op.kind) {
    case "rect":
      return `<rect x="${op.x}" y="${op.y}" width="${op.w}" height="${op.h}"${op.rx !== undefined ? ` rx="${op.rx}"` : ""}${paintAttrs(op.style)} />`;
    case "ellipse":
      return `<ellipse cx="${op.cx}" cy="${op.cy}" rx="${op.rx}" ry="${op.ry}"${paintAttrs(op.style)} />`;
    case "polygon":
      return `<polygon points="${pointsAttr(op.points)}"${paintAttrs(op.style)} />`;
    case "polyline":
      return `<polyline points="${pointsAttr(op.points)}"${paintAttrs(op.style)} />`;
    case "line":
      return `<line x1="${op.x1}" y1="${op.y1}" x2="${op.x2}" y2="${op.y2}"${paintAttrs(op.style)} />`;
    case "text":
      return `<text x="${op.x}" y="${op.y}"${textAttrs(op.style)}>${escapeXml(op.text)}</text>`;
    case "textLines": {
      const spans = op.lines
        .map((line, index) => `<tspan x="${op.x}" y="${op.y + index * op.lineHeight}">${escapeXml(line)}</tspan>`)
        .join("");
      return `<text x="${op.x}" y="${op.y}"${textAttrs(op.style)}>${spans}</text>`;
    }
  }
}

/** SVG markup for a scene: one element per op, in the same order, no wrapper. */
export function sceneToSvg(ops: SceneOp[]): string {
  return ops.map(sceneOpToSvg).join("\n");
}
