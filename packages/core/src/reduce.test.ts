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

  it("assigns increasing z when omitted and respects explicit z", () => {
    let board = createBoard("test");
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "a", type: "note", x: 0, y: 0, w: 80, h: 40, text: "a", color: "#fff" },
    });
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "b", type: "rect", x: 0, y: 0, w: 80, h: 40, text: "b", color: "#fff" },
    });
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "c", type: "rect", x: 0, y: 0, w: 80, h: 40, text: "c", color: "#fff", z: 10 },
    });
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "d", type: "rect", x: 0, y: 0, w: 80, h: 40, text: "d", color: "#fff" },
    });

    expect(board.items.a.z).toBe(1);
    expect(board.items.b.z).toBe(2);
    expect(board.items.c.z).toBe(10);
    expect(board.items.d.z).toBe(11);
  });

  it("assigns z to diagram items above existing items", () => {
    let board = createBoard("test");
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "a", type: "note", x: 0, y: 0, w: 80, h: 40, text: "a", color: "#fff", z: 5 },
    });
    board = reduce(board, {
      type: "diagram",
      actor: "ai",
      diagram: { nodes: [{ id: "n1", label: "一" }, { id: "n2", label: "二" }] },
    });

    expect(board.items.n1.z).toBe(6);
    expect(board.items.n2.z).toBe(7);
  });

  it("updates z, fontSize and locked through item.update", () => {
    let board = createBoard("test");
    board = reduce(board, {
      type: "item.add",
      actor: "ai",
      item: { id: "a", type: "text", x: 0, y: 0, w: 80, h: 40, text: "a", color: "#fff" },
    });
    board = reduce(board, {
      type: "item.update",
      actor: "human",
      id: "a",
      patch: { z: 42, fontSize: 24, locked: true },
    });

    expect(board.items.a.z).toBe(42);
    expect(board.items.a.fontSize).toBe(24);
    expect(board.items.a.locked).toBe(true);
  });
});
