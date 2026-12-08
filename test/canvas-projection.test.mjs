import { describe, expect, it } from "vitest";
import { boardToSvg } from "../dist/board/svg/render.js";

/*
 * The SVG projection is the one canvas a non-browser surface can inspect, so it
 * is what proves a routed connector and a chosen caption survive. Excalidraw
 * agreement is covered by `excalidraw-adapter.test.mjs`; this pins the other
 * direction — the stored Board v1 path is what gets painted, not a midpoint.
 */
function board(items) {
  return {
    version: 1,
    id: "projection",
    title: "projection",
    revision: 1,
    updatedAt: "2026-01-01T00:00:00.000Z",
    items: items.map((item, index) => ({
      id: `i${index}`,
      author: "ai",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...item,
    })),
    notes: [],
  };
}

describe("board projection of routed connectors", () => {
  it("paints every stored waypoint instead of a straight two-point arrow", () => {
    const svg = boardToSvg(board([
      { type: "rect", x: 0, y: 0, w: 120, h: 60, text: "A" },
      { type: "rect", x: 400, y: 0, w: 120, h: 60, text: "B" },
      {
        type: "line", x: 120, y: 30, w: 280, h: 0, text: "绕过", shape: "orthogonal",
        route: [{ x: 120, y: 30 }, { x: 200, y: 30 }, { x: 200, y: 200 }, { x: 400, y: 30 }],
        labelAt: { x: 200, y: 230 },
      },
    ]));

    expect(svg).toContain("M 120 30 L 200 30 L 200 200 L 400 30");
  });

  it("renders a detour that leaves the connector's endpoint box", () => {
    /*
     * A skip bus is the reason `route` exists: its y=200 waypoint is below both
     * cards, which a bounding box built from `x/y/w/h` alone would clip.
     */
    const svg = boardToSvg(board([
      { type: "rect", x: 0, y: 0, w: 120, h: 60, text: "A" },
      { type: "rect", x: 400, y: 0, w: 120, h: 60, text: "B" },
      {
        type: "line", x: 120, y: 30, w: 280, h: 0, text: "", shape: "orthogonal",
        route: [{ x: 120, y: 30 }, { x: 140, y: 30 }, { x: 140, y: 200 }, { x: 380, y: 200 }, { x: 380, y: 30 }, { x: 400, y: 30 }],
      },
    ]));
    const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1].split(" ").map(Number) ?? [];
    const [, top, , height] = viewBox;

    expect(viewBox).toHaveLength(4);
    expect(top + height).toBeGreaterThan(200);
  });
});
