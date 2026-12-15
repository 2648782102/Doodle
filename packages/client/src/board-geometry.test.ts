import { describe, expect, it } from "vitest";
import type { BoardItem } from "@doodle/contracts";
import {
  alignPatches,
  computeAlignment,
  distributePatches,
  edgePoint,
  findNearestAnchor,
  resizeItem,
  resizeWithHandle,
  snap,
  wrapText,
  zOrderPatches,
} from "./board-geometry.js";

const stroke = (): BoardItem => ({
  id: "s",
  type: "stroke",
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  text: "",
  color: "#000",
  author: "human",
  createdAt: 1,
  updatedAt: 1,
  points: [{ x: 0, y: 0 }, { x: 100, y: 50 }],
});

describe("board geometry", () => {
  it("snaps to grid", () => {
    expect(snap(23)).toBe(20);
    expect(snap(27)).toBe(20);
    expect(snap(31)).toBe(40);
  });

  it("anchors connector on box edge", () => {
    expect(edgePoint({ x: 0, y: 0, w: 100, h: 50 }, { x: 200, y: 25 })).toEqual({ x: 100, y: 25 });
  });

  it("scales stroke points on resize", () => {
    const resized = resizeItem(stroke(), 200, 100);
    expect(resized.points?.[1]).toEqual({ x: 200, y: 100 });
  });

  it("wraps long text", () => {
    expect(wrapText("abcdefghij", 4, 3)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("snaps to the nearest anchor on a node side", () => {
    const node: BoardItem = {
      id: "a", type: "class", x: 100, y: 100, w: 200, h: 96,
      text: "A", color: "#fff", author: "ai", createdAt: 1, updatedAt: 1,
    };
    const hit = findNearestAnchor({ a: node }, { x: 205, y: 100 });
    expect(hit).toMatchObject({ itemId: "a", side: "top" });
  });

  const box = (id: string, x: number, y: number, w = 100, h = 60): BoardItem => ({
    id, type: "rect", x, y, w, h, text: id, color: "#fff", author: "human", createdAt: 1, updatedAt: 1,
  });

  it("resizes from the nw handle keeping the opposite corner anchored", () => {
    const resized = resizeWithHandle(box("a", 100, 100), "nw", -20, -10);
    expect(resized).toMatchObject({ x: 80, y: 90, w: 120, h: 70 });
  });

  it("clamps resize to a minimum size", () => {
    const resized = resizeWithHandle(box("a", 100, 100), "se", -500, -500);
    expect(resized.w).toBeGreaterThanOrEqual(40);
    expect(resized.h).toBeGreaterThanOrEqual(40);
  });

  it("snaps moving items to static edges and reports a guide", () => {
    const moving = [box("m", 103, 300)];
    const statics = [box("s", 200, 100)];
    const result = computeAlignment(moving, statics, 6);
    expect(result.dx).toBe(-3);
    expect(result.guides.some((guide) => guide.axis === "x" && guide.at === 200)).toBe(true);
  });

  it("aligns selected items to the left edge", () => {
    const patches = alignPatches([box("a", 100, 0), box("b", 150, 80)], "left");
    expect(patches.find((patch) => patch.id === "b")?.patch.x).toBe(100);
  });

  it("distributes three items with equal gaps", () => {
    const patches = distributePatches([box("a", 0, 0), box("b", 120, 0), box("c", 400, 0)], "h");
    const b = patches.find((patch) => patch.id === "b")?.patch.x;
    expect(b).toBe(200);
  });

  it("brings selected items to the front via z renumbering", () => {
    const all = [
      { ...box("a", 0, 0), z: 1 },
      { ...box("b", 0, 0), z: 2 },
      { ...box("c", 0, 0), z: 3 },
    ];
    const patches = zOrderPatches(all, ["a"], "front");
    expect(patches.find((patch) => patch.id === "a")?.patch.z).toBe(3);
  });
});
