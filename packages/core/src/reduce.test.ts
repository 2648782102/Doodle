import { describe, expect, it } from "vitest";
import { createBoard, reduce } from "./reduce.js";

describe("board reducer", () => {
  it("adds an item and bumps revision", () => {
    const board = createBoard("test");
    const next = reduce(board, {
      type: "item.add",
      actor: "human",
      item: { type: "note", x: 10, y: 20, w: 100, h: 60, text: "hi", color: "#fde68a" },
    });

    expect(next.revision).toBe(1);
    expect(Object.keys(next.items)).toHaveLength(1);
  });

  it("updates only the targeted item", () => {
    let board = createBoard("test");
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "a", type: "note", x: 0, y: 0, w: 80, h: 40, text: "a", color: "#fff" },
    });
    board = reduce(board, {
      type: "item.update",
      actor: "human",
      id: "a",
      patch: { text: "changed" },
    });

    expect(board.items.a.text).toBe("changed");
    expect(board.items.a.author).toBe("human");
  });

  it("removes items", () => {
    let board = createBoard("test");
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "a", type: "note", x: 0, y: 0, w: 80, h: 40, text: "", color: "#fff" },
    });
    board = reduce(board, { type: "item.remove", actor: "human", ids: ["a"] });

    expect(Object.keys(board.items)).toHaveLength(0);
  });
});
