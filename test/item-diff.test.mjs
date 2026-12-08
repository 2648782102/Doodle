import { describe, expect, it } from "vitest";
import { aiBadgeLabel, aiBatchRevert, aiTouchedIds, aiUndoLabel, changedIds, diffBoardItems, isEmptyDiff, touchedIds } from "../dist/board/model/diff.js";
import { addBoardItems, createEmptyBoard, updateBoardItems } from "../dist/board/types.js";

const item = (id, overrides = {}) => ({
  id,
  type: "rect",
  x: 0,
  y: 0,
  w: 100,
  h: 60,
  text: "",
  color: "#f6d365",
  author: "human",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

describe("board item diff", () => {
  it("reports nothing when only updatedAt differs", () => {
    // The canvas projects the whole scene on every change; without this the
    // diff would report every object every time and save nothing.
    const diff = diffBoardItems(
      [item("a"), item("b")],
      [item("a", { updatedAt: "2026-02-02T00:00:00.000Z" }), item("b")],
    );
    expect(isEmptyDiff(diff)).toBe(true);
  });

  it("splits one edit into one update, not the whole board", () => {
    const diff = diffBoardItems(
      [item("a"), item("b"), item("c")],
      [item("a"), item("b", { x: 40 }), item("c")],
    );
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.updated.map((entry) => entry.id)).toEqual(["b"]);
    // The patch is the whole item, so a dropped field cannot survive as a stale
    // value the way a computed field delta would leave it.
    expect(diff.updated[0].patch.x).toBe(40);
    expect(diff.updated[0].patch.id).toBeUndefined();
    expect(diff.updated[0].patch.createdAt).toBeUndefined();
  });

  it("separates additions and removals", () => {
    const diff = diffBoardItems([item("a"), item("b")], [item("a"), item("c")]);
    expect(diff.removed).toEqual(["b"]);
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0].id).toBe("c");
    expect(diff.added[0]).not.toHaveProperty("createdAt");
    expect(diff.added[0].type).toBe("rect");
  });

  it("clears a title the canvas no longer has", () => {
    const previous = [item("a", { title: "需求确认并交给画板再给Agent处", text: "需求" })];
    const next = [item("a", { text: "需求" })];
    const diff = diffBoardItems(previous, next);
    expect(diff.updated[0].patch.title).toBe("");
    expect(diff.updated[0].patch.text).toBe("需求");
  });

  it("clears a group and a card variant the canvas dropped", () => {
    const previous = [item("a", { groupId: "g1", variant: "card" })];
    const next = [item("a")];
    const diff = diffBoardItems(previous, next);
    expect(diff.updated[0].patch.groupId).toBe("");
    expect(diff.updated[0].patch.variant).toBe("");
    let board = addBoardItems(createEmptyBoard(), [item("a", { groupId: "g1", variant: "card" })]);
    board = updateBoardItems(board, diff.updated);
    expect(board.items[0].groupId).toBeUndefined();
    expect(board.items[0].variant).toBeUndefined();
  });

  it("names the ids a diff touches, and nothing else", () => {
    const previous = [item("a"), item("b"), item("c")];
    const next = [item("a"), item("b", { x: 9 }), item("d")];
    // A new object's id is kept for connectors, but a conflict check only names
    // edits and removals. `changedIds` compares two persisted boards.
    expect([...touchedIds(diffBoardItems(previous, next))].sort()).toEqual(["b", "c"]);
    expect([...changedIds(previous, next)].sort()).toEqual(["b", "c", "d"]);
  });

  it("ignores key order, so a pan is not an edit", () => {
    /*
     * The canvas projects objects in its own key order and the board comes back
     * from JSON in another. A plain `JSON.stringify` comparison measured that
     * difference as a change, so every pan produced a one-item "update" whose
     * values were identical: a whole-board write and a new revision for a
     * gesture that touched no object.
     */
    const stored = item("a", { scene: { element: { id: "a", type: "rectangle" } } });
    const reordered = Object.fromEntries(Object.entries(stored).reverse());
    expect(isEmptyDiff(diffBoardItems([stored], [{ ...reordered, updatedAt: "2026-03-03T00:00:00.000Z" }]))).toBe(true);
    // Values still matter: the same key order with one moved field is an edit.
    expect(isEmptyDiff(diffBoardItems([stored], [{ ...reordered, x: 5 }]))).toBe(false);
  });

  it("names objects an AI write added or changed, and skips a human write", () => {
    const before = [item("a"), item("b", { x: 200 })];
    const after = [item("a", { x: 40, author: "ai" }), item("b", { x: 200 }), item("c", { author: "ai" })];
    expect(aiTouchedIds("ai", before, after)).toEqual(["a", "c"]);
    expect(aiTouchedIds("human", before, after)).toEqual([]);
    expect(aiTouchedIds(undefined, before, after)).toEqual(["a", "c"]);
  });

  it("reverts only the AI batch: restores the edit, drops the addition, keeps the rest", () => {
    const before = [item("a", { text: "原句", x: 0 }), item("c", { text: "别人的", x: 400 })];
    const after = [
      item("a", { text: "改过", x: 40, author: "ai" }),
      item("b", { text: "刚写的", author: "ai" }),
      item("c", { text: "别人的", x: 400 }),
    ];
    const revert = aiBatchRevert(before, after, ["a", "b"]);
    expect(revert.removed).toEqual(["b"]);
    expect(revert.added).toEqual([]);
    expect(revert.updated.map((entry) => entry.id)).toEqual(["a"]);
    expect(revert.updated[0].patch.text).toBe("原句");
    expect(aiBadgeLabel("b", revert.removed)).toBe("新");
    expect(aiBadgeLabel("a", revert.removed)).toBe("改");
    expect(revert.updated[0].patch.x).toBe(0);
    const idle = aiBatchRevert(before, after, []);
    expect(idle.removed).toEqual([]);
    expect(idle.updated).toEqual([]);
  });

  it("names an AI deletion and puts that object back", () => {
    const before = [item("keep", { text: "留下" }), item("gone", { text: "会删", author: "ai" })];
    const after = [item("keep", { text: "留下" })];
    expect(aiTouchedIds("ai", before, after)).toEqual(["gone"]);
    expect(aiTouchedIds("human", before, after)).toEqual([]);
    const revert = aiBatchRevert(before, after, ["gone"]);
    expect(revert.removed).toEqual([]);
    expect(revert.updated).toEqual([]);
    expect(revert.added.map((entry) => entry.id)).toEqual(["gone"]);
    expect(revert.added[0]).toMatchObject({ text: "会删", author: "ai" });
    expect(aiUndoLabel({
      added: revert.removed.length,
      edited: revert.updated.length,
      removed: revert.added.length,
      removedNames: revert.added.map((entry) => entry.text || ""),
    })).toBe("撤销 AI · 删了「会删」");
    expect(aiUndoLabel({ added: 0, edited: 0, removed: 3, removedNames: ["甲", "乙", "丙"] })).toBe("撤销 AI · 删了「甲」、「乙」 等 3");
    expect(aiUndoLabel({ added: 2, edited: 1, removed: 0 })).toBe("撤销 AI · 新增 2 · 改了 1");
    expect(aiUndoLabel({ added: 1, edited: 0, removed: 0, addedNames: ["刚写的"] })).toBe("撤销 AI · 新增「刚写的」");
    expect(aiUndoLabel({ added: 1, edited: 0, removed: 0, addedNames: [""], addedKinds: ["note"] })).toBe("撤销 AI · 新增一张便签");
    expect(aiUndoLabel({ added: 0, edited: 1, removed: 0, editedNames: ["改过"] })).toBe("撤销 AI · 改了「改过」");
    expect(aiUndoLabel({ added: 0, edited: 3, removed: 0, editedNames: ["甲", "乙", "丙"] })).toBe("撤销 AI · 改了「甲」、「乙」 等 3");
    expect(aiUndoLabel({ added: 0, edited: 1, removed: 0, editedNames: [""], editedKinds: ["rect"] })).toBe("撤销 AI · 改了一块矩形");
    expect(aiUndoLabel({ added: 0, edited: 0, removed: 0 })).toBe("撤销 AI");
    expect(aiUndoLabel({ added: 0, edited: 0, removed: 1, removedNames: [""], removedKinds: ["rect"] })).toBe("撤销 AI · 删了一块矩形");
    expect(aiUndoLabel({ added: 0, edited: 0, removed: 3, removedKinds: ["line", "line", "line"] })).toBe("撤销 AI · 删了 3 条箭头");
    expect(aiUndoLabel({ added: 0, edited: 0, removed: 2, removedKinds: ["rect", "stroke"] })).toBe("撤销 AI · 删了矩形、笔迹");
    expect(aiUndoLabel({ added: 0, edited: 0, removed: 1, removedNames: ["会删"], removedKinds: ["rect"] })).toBe("撤销 AI · 删了「会删」");
  });
});
