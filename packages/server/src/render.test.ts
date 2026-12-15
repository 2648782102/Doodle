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
    expect(svg).toContain("marker-end=\"url(#png-arrow)\"");
    expect(svg).toContain("依赖");
  });

  it("still renders a PNG buffer", () => {
    const png = renderBoardPng(state([item({ id: "n", type: "note", text: "你好", kind: "idea" })]));
    expect(png.length).toBeGreaterThan(100);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });
});