import { describe, expect, it } from "vitest";
import type { BoardItem, BoardState } from "@doodle/contracts";
import { boardToSvg, renderBoardPng } from "./render.js";

const item = (overrides: Partial<BoardItem> & { id: string }): BoardItem => ({
  type: "rect",
  x: 0,
  y: 0,
  w: 200,
  h: 100,
  text: "",
  color: "#fde68a",
  author: "ai",
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const state = (items: BoardItem[]): BoardState => ({
  id: "b",
  revision: 1,
  items: Object.fromEntries(items.map((entry) => [entry.id, entry])),
  updatedAt: 1,
});

describe("render", () => {
  it("paints items in z order, with z-less items first by createdAt", () => {
    const svg = boardToSvg(
      state([
        item({ id: "top", z: 9, text: "TOP" }),
        item({ id: "legacy", createdAt: 2, text: "LEGACY" }),
        item({ id: "bottom", z: 1, text: "BOTTOM" }),
      ]),
    );
    expect(svg.indexOf("LEGACY")).toBeLessThan(svg.indexOf("BOTTOM"));
    expect(svg.indexOf("BOTTOM")).toBeLessThan(svg.indexOf("TOP"));
  });

  it("renders decision as a diamond polygon", () => {
    const svg = boardToSvg(state([item({ id: "d", type: "decision", text: "选哪个", kind: "decision" })]));
    expect(svg).toContain("<polygon");
    expect(svg).toContain("选哪个");
    expect(svg).toContain("决策");
  });

  it("renders note with fold triangle and shadow", () => {
    const svg = boardToSvg(state([item({ id: "n", type: "note", text: "便签" })]));
    expect(svg).toContain('opacity="0.08"');
    expect(svg).toContain('opacity="0.15"');
    expect(svg).toContain("<polygon");
    expect(svg).toContain("便签");
  });

  it("renders text without a frame and honors fontSize", () => {
    const svg = boardToSvg(state([item({ id: "t", type: "text", text: "纯文本" })]));
    expect(svg).toContain('font-size="18"');
    expect(svg).not.toContain("<rect x=\"0\"");

    const sized = boardToSvg(state([item({ id: "t", type: "text", text: "纯文本", fontSize: 32 })]));
    expect(sized).toContain('font-size="32"');
  });

  it("honors fontSize on rect and draws kind badges", () => {
    const svg = boardToSvg(state([item({ id: "r", type: "rect", text: "内容", fontSize: 22, kind: "risk" })]));
    expect(svg).toContain('font-size="22"');
    expect(svg).toContain("风险");
  });

  it("keeps connector polyline, arrow and relation chip", () => {
    const svg = boardToSvg(
      state([item({ id: "e", type: "line", w: 100, h: 0, color: "#64748b", relation: "依赖" })]),
    );
    expect(svg).toContain("<polyline");
    // arrowheads are explicit polygons (tip on the route end), never SVG <marker>
    expect(svg).toContain('<polygon points="100,0 ');
    expect(svg).not.toContain("marker-end");
    expect(svg).toContain("依赖");
  });

  it("renders frame as a dashed container with its title", () => {
    const svg = boardToSvg(
      state([item({ id: "f", type: "frame", x: 40, y: 40, w: 420, h: 300, text: "支付子系统", color: "#6f7c88", z: 1 })]),
    );
    expect(svg).toContain('stroke-dasharray="7 5"');
    expect(svg).toContain("支付子系统");
    // title ink is fixed so a white/custom fill never hides it
    expect(svg).toContain('font-size="14" font-weight="700" fill="#475569"');
  });

  it("renders dashed connectors with stroke-dasharray, solid ones without", () => {
    const dashed = boardToSvg(
      state([item({ id: "e", type: "line", w: 120, h: 0, color: "#4c8dff", relation: "数据流向", style: "dashed" })]),
    );
    expect(dashed).toContain('stroke-dasharray="8 6"');
    expect(dashed).toContain("数据流向");

    const solid = boardToSvg(
      state([item({ id: "e", type: "line", w: 120, h: 0, color: "#64748b", relation: "调用", style: "solid" })]),
    );
    expect(solid).not.toContain("stroke-dasharray");
  });

  it("places the relation chip at labelAt, falling back to the longest-segment midpoint", () => {
    const labelAt = { x: 500, y: 240 };
    const svg = boardToSvg(
      state([item({
        id: "e", type: "line", x: 0, y: 0, w: 300, h: 0, color: "#64748b", relation: "调用",
        route: [{ x: 0, y: 0 }, { x: 300, y: 0 }], labelAt,
      })]),
    );
    const labelWidth = Math.max(36, "调用".length * 14 + 12);
    expect(svg).toContain(`<rect x="${labelAt.x - labelWidth / 2}" y="${labelAt.y - 22}"`);
    expect(svg).toContain(`<text x="${labelAt.x}" y="${labelAt.y - 8}"`);

    const fallback = boardToSvg(
      state([item({
        id: "e", type: "line", x: 0, y: 0, w: 400, h: 200, color: "#64748b", relation: "调用",
        route: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 400, y: 200 }],
      })]),
    );
    // longest segment (100,200)->(400,200), midpoint (250,200)
    expect(fallback).toContain('<text x="250" y="192"');
  });

  it("prefers the role badge over the kind badge", () => {
    const svg = boardToSvg(state([item({ id: "n", type: "rect", text: "网关", kind: "task", role: "gate" })]));
    expect(svg).toContain("gate");
    expect(svg).not.toContain("任务");
  });

  it("omits the arrowhead for plain association lines and empty labels", () => {
    const plain = boardToSvg(
      state([item({
        id: "e", type: "line", x: 0, y: 0, w: 300, h: 0, color: "#64748b", relation: "关联", text: "", arrow: false, labelHidden: true,
        route: [{ x: 0, y: 0 }, { x: 300, y: 0 }],
      })]),
    );
    expect(plain).not.toContain("<polygon");
    expect(plain).not.toContain("关联");

    const arrowed = boardToSvg(
      state([item({
        id: "e", type: "line", x: 0, y: 0, w: 300, h: 0, color: "#64748b", relation: "调用",
        route: [{ x: 0, y: 0 }, { x: 300, y: 0 }],
      })]),
    );
    expect(arrowed).toContain('<polygon points="300,0 ');
  });

  it("draws UML markers as polygons at the right end", () => {
    const generalization = boardToSvg(
      state([item({
        id: "g", type: "line", x: 0, y: 0, w: 200, h: 0, color: "#64748b", relation: "属于",
        route: [{ x: 0, y: 0 }, { x: 200, y: 0 }], marker: "generalization",
      })]),
    );
    // hollow triangle at the end
    expect(generalization).toMatch(/<polygon points="200,0 [^>]*fill="#fffdf6"/);

    const composition = boardToSvg(
      state([item({
        id: "c", type: "line", x: 0, y: 0, w: 200, h: 0, color: "#64748b", relation: "属于",
        route: [{ x: 0, y: 0 }, { x: 200, y: 0 }], marker: "composition",
      })]),
    );
    // filled diamond at the start
    expect(composition).toMatch(/<polygon points="0,0 [^>]*fill="#64748b"/);
  });

  it("renders a line hop as a gap in the polyline", () => {
    const svg = boardToSvg(
      state([item({
        id: "e", type: "line", x: 100, y: 0, w: 0, h: 200, color: "#64748b",
        route: [{ x: 100, y: 0 }, { x: 100, y: 200 }], hops: [{ x: 100, y: 100 }],
      })]),
    );
    const polylines = svg.match(/<polyline/g) ?? [];
    expect(polylines.length).toBe(2);
  });

  it("still renders a PNG buffer", () => {
    const png = renderBoardPng(state([item({ id: "n", type: "note", text: "你好", kind: "idea" })]));
    expect(png.length).toBeGreaterThan(100);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });
});
