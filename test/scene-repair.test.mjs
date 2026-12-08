import { describe, expect, it } from "vitest";
import { applyCanvasRepair, keepNonStrokes, rebindArrowsToContainers } from "../dist/infra/templates/client/canvas-sync.js";
import { addBoardItems, createEmptyBoard, parseBoard, updateBoardItems } from "../dist/board/types.js";
import { excalidrawElementsToBoardItems } from "../dist/board/canvas/from-excalidraw.js";
import { diffBoardItems } from "../dist/board/model/diff.js";

describe("live scene repair", () => {
  it("separates arrow tips that landed on the same side of a card", () => {
    const card = { id: "card", type: "rectangle", x: 200, y: 0, width: 100, height: 80 };
    const upper = {
      id: "upper", type: "arrow", x: 80, y: 10, points: [[0, 0], [120, 30]],
      endBinding: { elementId: "card" },
    };
    const lower = {
      id: "lower", type: "arrow", x: 80, y: 70, points: [[0, 0], [120, -30]],
      endBinding: { elementId: "card" },
    };
    const repaired = applyCanvasRepair([card, upper, lower], "selection", null);
    const nextUpper = repaired.elements.find((element) => element.id === "upper");
    const nextLower = repaired.elements.find((element) => element.id === "lower");
    const upperEnd = nextUpper.y + nextUpper.points[1][1];
    const lowerEnd = nextLower.y + nextLower.points[1][1];
    expect(nextUpper.x + nextUpper.points[1][0]).toBe(200);
    expect(nextLower.x + nextLower.points[1][0]).toBe(200);
    expect(upperEnd).not.toBe(lowerEnd);
    expect(upperEnd).toBeLessThan(lowerEnd);
    expect(nextUpper.endBinding).toEqual({ elementId: "card" });
  });

  it("sharpens a 12px arrow without moving its tip", () => {
    const arrow = {
      id: "tiny", type: "arrow", roughness: 1,
      points: [[0, 0], [12, 0]],
      startBinding: { elementId: "card" },
    };
    const repaired = applyCanvasRepair([arrow], "selection", null);
    const next = repaired.elements.find((element) => element.id === "tiny");
    expect(next.roughness).toBe(0);
    expect(next.points).toEqual([[0, 0], [12, 0]]);
    expect(next.startBinding).toEqual({ elementId: "card" });
    expect(applyCanvasRepair(repaired.elements, "selection", repaired.baseline).elements).toBeNull();
  });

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

  it("restores a shape after Excalidraw marks that same object deleted", () => {
    const card = { id: "card", type: "rectangle", isDeleted: false };
    const ink = { id: "ink", type: "freedraw", isDeleted: false };
    const settled = applyCanvasRepair([card, ink], "selection", null);
    card.isDeleted = true;
    ink.isDeleted = true;
    const repaired = applyCanvasRepair([card, ink], "eraser", settled.baseline);
    expect(repaired.elements.find((element) => element.id === "card").isDeleted).toBe(false);
    expect(repaired.elements.find((element) => element.id === "ink").isDeleted).toBe(true);
    const restored = repaired.elements.find((element) => element.id === "card");
    expect(restored).not.toBe(repaired.baseline.find((element) => element.id === "card"));
    restored.isDeleted = true;
    const again = applyCanvasRepair(repaired.elements, "eraser", repaired.baseline);
    expect(again.elements.find((element) => element.id === "card").isDeleted).toBe(false);
    expect(again.elements.find((element) => element.id === "ink").isDeleted).toBe(true);
    expect(repaired.baseline.find((element) => element.id === "card").isDeleted).toBe(false);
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

  it("moves an outgoing arrow with the card it starts on", () => {
    const before = [
      { id: "a", type: "rectangle", x: 0, y: 0, width: 100, height: 60 },
      { id: "b", type: "rectangle", x: 200, y: 0, width: 100, height: 60 },
      {
        id: "e", type: "arrow", x: 100, y: 30, width: 100, height: 0,
        points: [[0, 0], [100, 0]],
        startBinding: { elementId: "a" }, endBinding: { elementId: "b" },
      },
    ];
    const after = before.map((element) => element.id === "a" ? { ...element, y: 80 } : element);
    const repair = applyCanvasRepair(after, "selection", before);
    const arrow = repair.elements.find((element) => element.id === "e");
    expect(arrow.y).toBe(110);
    expect(arrow.x + arrow.points[1][0]).toBe(200);
    expect(arrow.y + arrow.points[1][1]).toBe(30);
    expect(repair.elements.find((element) => element.id === "a").boundElements).toEqual([{ id: "e", type: "arrow" }]);
  });

  it("binds an arrow tip that lands on a card even when Excalidraw did not", () => {
    const repair = applyCanvasRepair([
      { id: "a", type: "rectangle", x: 0, y: 0, width: 100, height: 60 },
      { id: "e", type: "arrow", x: 100, y: 30, width: 80, height: 0, points: [[0, 0], [80, 0]] },
    ], "selection", null);
    const arrow = repair.elements.find((element) => element.id === "e");
    expect(arrow.startBinding.elementId).toBe("a");
  });

  it("drops a wrapped card's title once the label is one line again", () => {
    let board = addBoardItems(createEmptyBoard(), [{
      type: "rect", id: "card", x: 0, y: 0, w: 160, h: 70, text: "需求",
      title: "需求确认并交给画板再给Agent处", color: "#ffffff", author: "human",
    }]);
    const projected = excalidrawElementsToBoardItems([
      { id: "card", type: "rectangle", x: 0, y: 0, width: 160, height: 70, backgroundColor: "#ffffff" },
      { id: "card_text", type: "text", containerId: "card", text: "需求", originalText: "需求", x: 8, y: 20, width: 144, height: 24 },
    ], {}, board.items);
    expect(projected.find((item) => item.id === "card").title).toBeUndefined();
    const diff = diffBoardItems(board.items, projected);
    board = updateBoardItems(board, diff.updated);
    expect(board.items.find((item) => item.id === "card").title).toBeUndefined();
    expect(board.items.find((item) => item.id === "card").text).toBe("需求");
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