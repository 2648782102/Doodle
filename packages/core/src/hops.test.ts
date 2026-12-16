import { describe, expect, it } from "vitest";
import { computeHops, splitAtHops } from "./hops.js";

describe("line hops", () => {
  const routes = new Map<string, Array<{ x: number; y: number }>>([
    ["a", [{ x: 0, y: 100 }, { x: 200, y: 100 }]],
    ["b", [{ x: 100, y: 0 }, { x: 100, y: 200 }]],
  ]);

  it("marks the crossing on the under line", () => {
    const hops = computeHops(routes);
    expect(hops.get("a")).toBeUndefined();
    expect(hops.get("b")).toEqual([{ x: 100, y: 100 }]);
  });

  it("splits the under line into runs with a gap around the hop", () => {
    const runs = splitAtHops(routes.get("b")!, [{ x: 100, y: 100 }], 6);
    expect(runs).toHaveLength(2);
    expect(runs[0][runs[0].length - 1].y).toBeCloseTo(94);
    expect(runs[1][0].y).toBeCloseTo(106);
  });

  it("leaves lines without hops untouched", () => {
    expect(splitAtHops(routes.get("a")!, undefined)).toEqual([routes.get("a")]);
  });
});