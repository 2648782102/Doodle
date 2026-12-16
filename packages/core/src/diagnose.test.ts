import { describe, expect, it } from "vitest";
import { diagnoseBoard } from "./diagnose.js";
import type { BoardItem, BoardState } from "./types.js";

const line = (id: string, route: Array<{ x: number; y: number }>, extra: Partial<BoardItem> = {}): BoardItem => ({
  id,
  type: "line",
  x: route[0].x,
  y: route[0].y,
  w: route[route.length - 1].x - route[0].x,
  h: route[route.length - 1].y - route[0].y,
  text: "关联",
  relation: "关联",
  color: "#64748b",
  author: "ai",
  createdAt: 1,
  updatedAt: 1,
  route,
  ...extra,
});

const node = (id: string, x: number, y: number): BoardItem => ({
  id, type: "rect", x, y, w: 100, h: 60, text: id, color: "#fff", author: "ai", createdAt: 1, updatedAt: 1,
});

const state = (items: BoardItem[]): BoardState => ({
  id: "t", revision: 1, updatedAt: 1, items: Object.fromEntries(items.map((item) => [item.id, item])),
});

describe("diagnose with real polyline geometry", () => {
  it("detects true route crossings", () => {
    const warnings = diagnoseBoard(state([
      line("l1", [{ x: 0, y: 0 }, { x: 100, y: 100 }], { startItemId: "s1", endItemId: "t1" }),
      line("l2", [{ x: 0, y: 100 }, { x: 100, y: 0 }], { startItemId: "s2", endItemId: "t2" }),
    ]));
    expect(warnings.some((warning) => warning.code === "LINE_CROSSING")).toBe(true);
  });

  it("does not flag orthogonal routes that merely share a corridor", () => {
    const warnings = diagnoseBoard(state([
      line("l1", [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }], { startItemId: "s1", endItemId: "t1" }),
      line("l2", [{ x: 20, y: 0 }, { x: 20, y: 100 }, { x: 120, y: 100 }], { startItemId: "s2", endItemId: "t2" }),
    ]));
    expect(warnings.some((warning) => warning.code === "LINE_CROSSING")).toBe(false);
  });

  it("flags edges passing through unrelated nodes", () => {
    const warnings = diagnoseBoard(state([
      node("n", 100, 0),
      line("l", [{ x: 0, y: 30 }, { x: 300, y: 30 }], { startItemId: "s", endItemId: "t" }),
    ]));
    expect(warnings.some((warning) => warning.code === "EDGE_THROUGH_NODE")).toBe(true);
  });

  it("ignores the edge's own endpoints", () => {
    const warnings = diagnoseBoard(state([
      node("s", 0, 0),
      node("t", 200, 0),
      line("l", [{ x: 100, y: 30 }, { x: 200, y: 30 }], { startItemId: "s", endItemId: "t" }),
    ]));
    expect(warnings.some((warning) => warning.code === "EDGE_THROUGH_NODE")).toBe(false);
  });

  it("flags collinear overlaps and long detours", () => {
    const warnings = diagnoseBoard(state([
      line("l1", [{ x: 0, y: 0 }, { x: 0, y: 200 }], { startItemId: "s1", endItemId: "t1" }),
      line("l2", [{ x: 0, y: 50 }, { x: 0, y: 250 }], { startItemId: "s2", endItemId: "t2" }),
      line("l3", [{ x: 400, y: 0 }, { x: 900, y: 0 }, { x: 900, y: 500 }, { x: 400, y: 500 }], { startItemId: "s3", endItemId: "t3" }),
    ]));
    const overlap = warnings.find((warning) => warning.code === "EDGE_OVERLAP");
    expect(overlap?.edgeRefs?.map((ref) => ref.id).sort()).toEqual(["l1", "l2"]);
    const detour = warnings.find((warning) => warning.code === "EDGE_DETOUR");
    expect(detour?.edgeRefs?.[0].id).toBe("l3");
  });

  it("flags untracked lines, stacked shapes and overflowing text", () => {
    const warnings = diagnoseBoard(state([
      line("free", [{ x: 0, y: 0 }, { x: 300, y: 0 }], {}),
      node("a", 0, 100),
      node("b", 40, 120),
      { ...node("c", 400, 100), text: "很长很长很长很长很长很长很长很长很长的文字", w: 80, h: 30 },
    ]));
    const codes = warnings.map((warning) => warning.code);
    expect(codes).toContain("UNCOUNTED_LINES");
    expect(codes).toContain("ITEM_OVERLAP");
    expect(codes).toContain("TEXT_OVERFLOW");
  });
});
