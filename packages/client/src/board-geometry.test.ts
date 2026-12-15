import { describe, expect, it } from "vitest";
import type { BoardItem } from "@doodle/contracts";
import { edgePoint, findNearestAnchor, resizeItem, snap, wrapText } from "./board-geometry.js";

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
});
