import { describe, expect, it } from "vitest";
import { keepNonStrokes, rebindArrowsToContainers } from "../dist/infra/templates/client/canvas-sync.js";
import { addBoardItems, createEmptyBoard, parseBoard } from "../dist/board/types.js";
import { diffBoardItems } from "../dist/board/model/diff.js";

describe("live scene repair", () => {
  it("binds an arrow to the card when it was released on the label", () => {
    const repaired = rebindArrowsToContainers([
      { id: "card", type: "rectangle", boundElements: [{ id: "label", type: "text" }] },
      { id: "label", type: "text", containerId: "card", boundElements: [{ id: "arrow", type: "arrow" }] },
      { id: "arrow", type: "arrow", startBinding: { elementId: "label" }, endBinding: { elementId: "other" } },
      { id: "other", type: "rectangle" },
    ]);
    const arrow = repaired.find((element) => element.id === "arrow");
    expect(arrow.startBinding.elementId).toBe("card");
    expect(arrow.endBinding.elementId).toBe("other");
    expect(repaired.find((element) => element.id === "card").boundElements).toEqual([
      { id: "label", type: "text" },
      { id: "arrow", type: "arrow" },
    ]);
    expect(rebindArrowsToContainers(repaired)).toBeNull();
  });

  it("restores a shape the eraser deleted and keeps the ink it removed", () => {
    const before = [
      { id: "card", type: "rectangle" },
      { id: "ink", type: "freedraw" },
    ];
    const after = [
      { id: "card", type: "rectangle", isDeleted: true },
      { id: "ink", type: "freedraw", isDeleted: true },
    ];
    const repaired = keepNonStrokes(before, after);
    expect(repaired.find((element) => element.id === "card").isDeleted).toBeUndefined();
    expect(repaired.find((element) => element.id === "ink").isDeleted).toBe(true);
    expect(keepNonStrokes(before, before)).toBeNull();
  });

  it("saves a new arrow against the ids the canvas drew", () => {
    const canvasId = "LsRVyWL6GTQz2k5rQ0241";
    const existing = { id: "kept", type: "rect", x: 0, y: 0, w: 80, h: 40, text: "", color: "#f6d365", author: "human", createdAt: "t", updatedAt: "t" };
    const drawn = { ...existing, id: canvasId, x: 200 };
    const arrow = { ...existing, id: "arrow", type: "line", x: 80, w: 120, h: 0, startItemId: "kept", endItemId: canvasId };
    const diff = diffBoardItems([existing], [existing, drawn, arrow]);
    expect(diff.added.map((item) => item.id)).toEqual([canvasId, "arrow"]);
    let board = addBoardItems(createEmptyBoard(), [existing]);
    board = addBoardItems(board, diff.added);
    const parsed = parseBoard(JSON.parse(JSON.stringify(board)));
    expect(parsed.items.find((item) => item.id === "arrow").endItemId).toBe(canvasId);
  });

  it("drops a connector that names a shape the board does not have", () => {
    const board = addBoardItems(createEmptyBoard(), [
      { type: "line", id: "arrow", x: 0, y: 0, w: 40, h: 0, text: "", startItemId: "missing", author: "human" },
    ]);
    const parsed = parseBoard(JSON.parse(JSON.stringify(board)));
    expect(parsed.items[0].startItemId).toBeUndefined();
    expect(parsed.items[0].id).toBe("arrow");
  });

  it("keeps a connector that names a shape later in the same payload", () => {
    const board = addBoardItems(createEmptyBoard(), [
      { type: "line", id: "arrow", x: 0, y: 0, w: 80, h: 0, text: "", startItemId: "card", endItemId: "card", author: "human" },
      { type: "rect", id: "card", x: 120, y: 0, w: 80, h: 40, text: "", color: "#f6d365", author: "human" },
    ]);
    const parsed = parseBoard(JSON.parse(JSON.stringify(board)));
    expect(parsed.items.find((item) => item.id === "arrow").startItemId).toBe("card");
    expect(parsed.items.find((item) => item.id === "arrow").endItemId).toBe("card");
  });
});