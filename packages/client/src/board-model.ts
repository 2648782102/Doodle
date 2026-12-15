import type { BoardItem, ItemType, NodeKind, NodePort, Point } from "@doodle/contracts";

export type Tool =
  | "select"
  | "hand"
  | "note"
  | "rect"
  | "ellipse"
  | "diamond"
  | "text"
  | "connector"
  | "pen"
  | "erase";

export type ShapeTool = "note" | "rect" | "ellipse" | "diamond" | "text";
export type HandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export type DrawerTab = "outline" | "activity" | "ai";
export type Theme = "paper" | "desk";
export type Viewport = { x: number; y: number; scale: number };

export type Drag =
  | { mode: "pan"; start: Point; origin: { x: number; y: number } }
  | { mode: "move"; start: Point; origins: Array<[string, Point]> }
  | { mode: "resize"; start: Point; id: string; origin: BoardItem; handle: HandleId }
  | { mode: "create"; start: Point; current: Point; tool: ShapeTool }
  | { mode: "stroke"; points: Point[] }
  | { mode: "marquee"; start: Point; current: Point };

export interface Guide {
  axis: "x" | "y";
  at: number;
  from: number;
  to: number;
}

export interface Toast {
  id: number;
  kind: "info" | "error" | "ai" | "human";
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  ids: string[];
}

export const NODE_KINDS: Record<NodeKind, { label: string; color: string }> = {
  idea: { label: "想法", color: "#fde68a" },
  decision: { label: "决策", color: "#bbf7d0" },
  task: { label: "任务", color: "#bfdbfe" },
  risk: { label: "风险", color: "#fecaca" },
  question: { label: "问题", color: "#ddd6fe" },
};

export const FILL_PALETTE = [
  "#fde68a",
  "#bbf7d0",
  "#bfdbfe",
  "#fecaca",
  "#ddd6fe",
  "#fed7aa",
  "#99f6e4",
  "#fbcfe8",
  "#e2e8f0",
  "#fffdf6",
];

export const INK_PALETTE = ["#26323d", "#64748b", "#4c8dff", "#ff735c", "#58b57c", "#b45309"];

export const SHAPE_LABELS: Record<ShapeTool, string> = {
  note: "便签",
  rect: "方框",
  ellipse: "椭圆",
  diamond: "判定",
  text: "文字",
};

export const TOOL_ITEM_TYPE: Record<ShapeTool, ItemType> = {
  note: "note",
  rect: "rect",
  ellipse: "ellipse",
  diamond: "decision",
  text: "text",
};

export const DEFAULT_SIZE: Record<ShapeTool, { w: number; h: number }> = {
  note: { w: 180, h: 140 },
  rect: { w: 200, h: 96 },
  ellipse: { w: 180, h: 120 },
  diamond: { w: 180, h: 120 },
  text: { w: 240, h: 48 },
};

export const UML_SHAPES: Array<{ type: ItemType; label: string }> = [
  { type: "class", label: "类" },
  { type: "interface", label: "接口" },
  { type: "actor", label: "参与者" },
  { type: "usecase", label: "用例" },
  { type: "component", label: "组件" },
  { type: "package", label: "包" },
];

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function boundsOf(item: BoardItem) {
  if (item.type === "stroke" && item.points?.length) {
    const xs = item.points.map((point) => point.x);
    const ys = item.points.map((point) => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  if (item.type === "line") {
    const xs = item.route?.length ? item.route.map((point) => point.x) : [item.x, item.x + item.w];
    const ys = item.route?.length ? item.route.map((point) => point.y) : [item.y, item.y + item.h];
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

/** Paint order: legacy items without z first (by creation time), then explicit z. */
export function sortItems(items: Record<string, BoardItem>): BoardItem[] {
  return Object.values(items).sort((a, b) => {
    const rankA = a.z === undefined ? 0 : 1;
    const rankB = b.z === undefined ? 0 : 1;
    return rankA - rankB || (a.z ?? a.createdAt) - (b.z ?? b.createdAt) || a.createdAt - b.createdAt;
  });
}

export function isResizable(item: BoardItem): boolean {
  return item.type !== "line";
}

/** Connection handles live on the selection frame, not inside the shape. */
export function selectionPortPoint(item: BoardItem, port: NodePort): Point {
  const box = boundsOf(item);
  const frame = { x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 };
  const ratio = Math.max(0, Math.min(1, port.offset));
  if (port.side === "top") return { x: frame.x + frame.w * ratio, y: frame.y };
  if (port.side === "right") return { x: frame.x + frame.w, y: frame.y + frame.h * ratio };
  if (port.side === "bottom") return { x: frame.x + frame.w * ratio, y: frame.y + frame.h };
  return { x: frame.x, y: frame.y + frame.h * ratio };
}