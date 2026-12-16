import { describe, expect, it } from "vitest";
import { separateOverlaps } from "./deoverlap.js";
import { collinearOverlap, polylinesCross } from "./geometry.js";

describe("separateOverlaps", () => {
  it("nudges stacked horizontals apart without adding crossings", () => {
    const routes = new Map<string, Array<{ x: number; y: number }>>([
      ["a", [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }]],
      ["b", [{ x: 100, y: 0 }, { x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 200 }]],
    ]);
    const before = collinearOverlap(routes.get("a")!, routes.get("b")!);
    expect(before).toBeGreaterThanOrEqual(24);
    const out = separateOverlaps(routes);
    const a = out.get("a")!;
    const b = out.get("b")!;
    expect(collinearOverlap(a, b)).toBeLessThan(24);
    expect(polylinesCross(a, b)).toBe(false);
  });

  it("keeps routes untouched when every shift would add a crossing", () => {
    const routes = new Map<string, Array<{ x: number; y: number }>>([
      ["a", [{ x: 0, y: 100 }, { x: 200, y: 100 }]],
      ["b", [{ x: 100, y: 100 }, { x: 300, y: 100 }]],
      ["wall", [{ x: 150, y: 60 }, { x: 150, y: 140 }]],
    ]);
    const out = separateOverlaps(routes);
    const crossingBefore = polylinesCross(routes.get("a")!, routes.get("wall")!);
    const crossingAfter = polylinesCross(out.get("a")!, out.get("wall")!);
    expect(crossingAfter).toBe(crossingBefore);
  });
});