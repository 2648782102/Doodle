import { describe, expect, it } from "vitest";
import { layoutDiagram } from "./layout.js";
import type { DiagramInput } from "./types.js";

const sizes = new Map([
  ["a", { w: 160, h: 80 }],
  ["b", { w: 160, h: 80 }],
  ["c", { w: 160, h: 80 }],
  ["d", { w: 160, h: 80 }],
]);

function overlaps(p: { x: number; y: number; w: number; h: number }, q: { x: number; y: number; w: number; h: number }) {
  return p.x < q.x + q.w && p.x + p.w > q.x && p.y < q.y + q.h && p.y + p.h > q.y;
}

describe("group-aware hierarchical layout", () => {
  const input: DiagramInput = {
    direction: "LR",
    groups: [
      { id: "g1", title: "客户端" },
      { id: "g2", title: "服务端" },
    ],
    nodes: [
      { id: "a", label: "A", group: "g1" },
      { id: "b", label: "B", group: "g1" },
      { id: "c", label: "C", group: "g2" },
      { id: "d", label: "D", group: "g2" },
    ],
    edges: [
      { from: "a", to: "b", relation: "调用" },
      { from: "b", to: "c", relation: "调用" },
      { from: "c", to: "d", relation: "调用" },
    ],
  };

  it("places dependent groups left-to-right as framed columns", () => {
    const layout = layoutDiagram(input, sizes);
    const g1 = layout.frames.get("g1")!;
    const g2 = layout.frames.get("g2")!;
    expect(g1.x + g1.w).toBeLessThan(g2.x);
    for (const id of ["a", "b"]) {
      const rect = layout.nodes.get(id)!;
      expect(rect.x).toBeGreaterThanOrEqual(g1.x);
      expect(rect.x + rect.w).toBeLessThanOrEqual(g1.x + g1.w);
    }
  });

  it("stacks intra-group dependencies top-to-bottom without overlaps", () => {
    const layout = layoutDiagram(input, sizes);
    const a = layout.nodes.get("a")!;
    const b = layout.nodes.get("b")!;
    expect(a.y + a.h).toBeLessThanOrEqual(b.y);
    const rects = [...layout.nodes.values()];
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        expect(overlaps(rects[i], rects[j])).toBe(false);
      }
    }
  });

  it("survives cycles", () => {
    const cyclic: DiagramInput = {
      nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
      edges: [
        { from: "a", to: "b", relation: "调用" },
        { from: "b", to: "a", relation: "调用" },
      ],
    };
    const layout = layoutDiagram(cyclic, sizes);
    expect(layout.nodes.size).toBe(2);
  });

  it("supports TB meta direction", () => {
    const layout = layoutDiagram({ ...input, direction: "TB" }, sizes);
    const g1 = layout.frames.get("g1")!;
    const g2 = layout.frames.get("g2")!;
    expect(g1.y + g1.h).toBeLessThan(g2.y);
  });
});