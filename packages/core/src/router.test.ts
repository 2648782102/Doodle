import { describe, expect, it } from "vitest";
import { routeOrthogonal } from "./router.js";
import { inflate, polylineHitsRect, polylineLength } from "./geometry.js";

describe("obstacle-aware orthogonal router", () => {
  const obstacle = { x: 120, y: 0, w: 60, h: 100 };

  it("returns a straight segment when nothing blocks", () => {
    const route = routeOrthogonal({ x: 0, y: 50 }, "right", { x: 300, y: 50 }, "left", []);
    expect(route).toEqual([{ x: 0, y: 50 }, { x: 300, y: 50 }]);
  });

  it("detours around an obstacle without touching its inflated box", () => {
    const route = routeOrthogonal({ x: 0, y: 50 }, "right", { x: 300, y: 50 }, "left", [obstacle]);
    expect(route[0]).toEqual({ x: 0, y: 50 });
    expect(route[route.length - 1]).toEqual({ x: 300, y: 50 });
    expect(polylineHitsRect(route, inflate(obstacle, 14))).toBe(false);
    expect(polylineLength(route)).toBeGreaterThan(300);
    // orthogonal: every segment axis-aligned
    for (let i = 0; i < route.length - 1; i += 1) {
      expect(route[i].x === route[i + 1].x || route[i].y === route[i + 1].y).toBe(true);
    }
  });

  it("escapes ports along their side before routing", () => {
    const own = { x: -100, y: 0, w: 100, h: 100 };
    const route = routeOrthogonal({ x: 0, y: 50 }, "right", { x: 300, y: 50 }, "left", [own, obstacle]);
    expect(route[1].x).toBeGreaterThan(0);
    expect(route[1].y).toBe(50);
    expect(polylineHitsRect(route, inflate(obstacle, 14))).toBe(false);
  });
});