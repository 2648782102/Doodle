import { NODE_SHAPE_TYPES } from "@doodle/contracts";
import type { ItemType, NodeKind, NodeShapeType, NodePort, Point } from "@doodle/core";

export type Tool = "select" | "hand" | "node" | "connect" | "stroke" | "erase";
export type DrawerTab = "ai" | "handoff" | "inspect";
export type Viewport = { x: number; y: number; scale: number };
export type Drag =
  | { mode: "pan"; start: Point; origin: { x: number; y: number } }
  | { mode: "move"; start: Point; origins: Array<[string, Point]> }
  | { mode: "resize"; start: Point; id: string; origin: import("@doodle/core").BoardItem }
  | { mode: "stroke"; points: Point[] }
  | { mode: "marquee"; start: Point; current: Point };

export const NODE_KINDS: Record<NodeKind, { label: string; color: string }> = {
  idea: { label: "想法", color: "#fde68a" },
  decision: { label: "决策", color: "#bbf7d0" },
  task: { label: "任务", color: "#bfdbfe" },
  risk: { label: "风险", color: "#fecaca" },
  question: { label: "问题", color: "#ddd6fe" },
};

export const SHAPE_TYPES = NODE_SHAPE_TYPES;
export type ShapeType = NodeShapeType;

export const SHAPE_LABELS: Record<ShapeType, string> = {
  rect: "方框",
  class: "类",
  interface: "接口",
  actor: "参与者",
  usecase: "用例",
  component: "组件",
  package: "包",
  decision: "判定",
};

export function isShapeType(type: ItemType): type is ShapeType {
  return (SHAPE_TYPES as readonly ItemType[]).includes(type);
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function boundsOf(item: import("@doodle/core").BoardItem) {
  if (item.type === "stroke" && item.points?.length) {
    const xs = item.points.map((point) => point.x);
    const ys = item.points.map((point) => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  if (item.type === "line") {
    return {
      x: Math.min(item.x, item.x + item.w),
      y: Math.min(item.y, item.y + item.h),
      w: Math.abs(item.w),
      h: Math.abs(item.h),
    };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

/** Connection handles live on the selection frame, not inside the shape. */
export function selectionPortPoint(item: import("@doodle/core").BoardItem, port: NodePort): Point {
  const box = boundsOf(item);
  const frame = { x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 };
  const ratio = Math.max(0, Math.min(1, port.offset));
  if (port.side === "top") return { x: frame.x + frame.w * ratio, y: frame.y };
  if (port.side === "right") return { x: frame.x + frame.w, y: frame.y + frame.h * ratio };
  if (port.side === "bottom") return { x: frame.x + frame.w * ratio, y: frame.y + frame.h };
  return { x: frame.x, y: frame.y + frame.h * ratio };
}
