import { describe, expect, it } from "vitest";
import type { BoardItem, BoardItems } from "./types.js";
import { rerouteMoved } from "./relayout.js";
import { polylineHitsRect } from "./geometry.js";

const node = (id: string, x: number, y: number): BoardItem => ({
  id, type: "rect", x, y, w: 100, h: 60, text: id, color: "#fff", author: "ai", createdAt: 1, updatedAt: 1,
});

const line = (id: string, autoRoute: boolean): BoardItem => ({
  id, type: "line", x: 100, y: 30, w: 200, h: 0, text: "", color: "#64748b", author: "ai", createdAt: 1, updatedAt: 1,
  startItemId: "a", endItemId: "b", fromPortId: "right", toPortId: "left",
  route: [{ x: 100, y: 30 }, { x: 300, y: 30 }],
  ...(autoRoute ? { autoRoute: true } : {}),
});

describe("rerouteMoved", () => {
  it("re-routes engine connectors and leaves manual ones untouched", () => {
    const items: BoardItems = {
      a: node("a", 0, 0),
      b: node("b", 300, 0),
      auto: line("auto", true),
      manual: line("manual", false),
    };
    items.a = { ...items.a, x: -200 };
    const patches = rerouteMoved(items, new Set(["a"]));
    expect(patches.map((patch) => patch.id)).toEqual(["auto"]);
    const route = patches[0].patch.route;
    expect(route[0]).toEqual({ x: -100, y: 30 });
    expect(route[route.length - 1]).toEqual({ x: 300, y: 30 });
  });

  it("routes around nodes that end up in the way", () => {
    const items: BoardItems = {
      a: node("a", 0, 0),
      b: node("b", 300, 0),
      blocker: node("blocker", 150, -40),
      auto: line("auto", true),
    };
    const patches = rerouteMoved(items, new Set(["a"]));
    const route = patches[0].patch.route;
    const blocker = { x: 150, y: -40, w: 100, h: 60 };
    expect(polylineHitsRect(route, { x: blocker.x - 14, y: blocker.y - 14, w: blocker.w + 28, h: blocker.h + 28 })).toBe(false);
  });

  it("gives connectors without a route an initial route", () => {
    const items: BoardItems = {
      a: node("a", 0, 0),
      b: node("b", 300, 0),
      fresh: { ...line("fresh", false), route: undefined },
    };
    const patches = rerouteMoved(items, new Set(), { includeRouteless: true });
    expect(patches.map((patch) => patch.id)).toEqual(["fresh"]);
    expect(patches[0].patch.route.length).toBeGreaterThanOrEqual(2);
  });
});
