import { describe, expect, it } from "vitest";
import { addBoardItems, createEmptyBoard, updateBoardItems } from "../dist/board/types.js";
import { diagramToBoardItems } from "../dist/board/diagram/generate.js";

function ratio(ink, surface) {
  const lum = (hex) => {
    const value = hex.replace("#", "");
    const channels = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255)
      .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const [hi, lo] = [lum(ink), lum(surface)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

function expectComfortable(ink, surface) {
  expect(ratio(ink, surface)).toBeGreaterThanOrEqual(4.5);
  expect(ratio(ink, surface)).toBeLessThanOrEqual(15);
  expect(ink).not.toBe("#000000");
  expect(ink).not.toBe("#ffffff");
}

describe("AI drawings pair text with its background", () => {
  it("replaces light ink on a light note and keeps a human's colours", () => {
    const board = addBoardItems(createEmptyBoard(), [
      { type: "note", x: 40, y: 40, w: 210, h: 120, text: "浅字浅底", color: "#fff4cc", style: { textColor: "#ffffff" }, author: "ai" },
      { type: "note", x: 280, y: 40, w: 210, h: 120, text: "人的便签", color: "#fff4cc", style: { textColor: "#ffffff" }, author: "human" },
    ]);
    expectComfortable(board.items[0].style.textColor, "#fff4cc");
    expect(board.items[1].style.textColor).toBe("#ffffff");
  });

  it("uses soft light ink on a dark card instead of pure white", () => {
    const board = addBoardItems(createEmptyBoard(), [
      { type: "rect", x: 40, y: 40, w: 180, h: 90, text: "夜", color: "#1a2744", style: { textColor: "#000000" }, author: "ai" },
    ]);
    expectComfortable(board.items[0].style.textColor, "#1a2744");
  });

  it("keeps an accent that already contrasts", () => {
    const board = addBoardItems(createEmptyBoard(), [
      { type: "note", x: 40, y: 40, w: 210, h: 120, text: "重点", color: "#f6d365", style: { textColor: "#9a3412" }, author: "ai" },
    ]);
    expect(board.items[0].style.textColor).toBe("#9a3412");
    expectComfortable("#9a3412", "#f6d365");
  });

  it("repairs an AI colour update and leaves a text-only update alone", () => {
    let board = addBoardItems(createEmptyBoard(), [
      { type: "note", id: "n", x: 40, y: 40, w: 210, h: 120, text: "原", color: "#f6d365", author: "human" },
    ]);
    board = updateBoardItems(board, [{ id: "n", patch: { text: "只改字" } }], "ai");
    expect(board.items[0].style?.textColor).toBeUndefined();
    board = updateBoardItems(board, [{ id: "n", patch: { color: "#102033", style: { textColor: "#111111" } } }], "ai");
    expectComfortable(board.items[0].style.textColor, "#102033");
  });

  it("gives a diagram title and a dark node readable ink", () => {
    const items = diagramToBoardItems({
      mode: "flow",
      title: "发布",
      nodes: [
        { id: "a", label: "浅", color: "#f6d365" },
        { id: "b", label: "深", color: "#102033" },
      ],
      edges: [{ from: "a", to: "b", label: "到" }],
    });
    const title = items.find((item) => item.id === "diagram_title");
    const light = items.find((item) => item.id === "a");
    const dark = items.find((item) => item.id === "b");
    expectComfortable(title.style.textColor, "#f5f6f0");
    expectComfortable(light.style.textColor, "#f6d365");
    expectComfortable(dark.style.textColor, "#102033");
  });
});
