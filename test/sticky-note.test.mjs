import { describe, expect, it } from "vitest";
import {
  aiTouchRects,
  clientPointFromScene,
  elementAt,
  scenePointFromClient,
  shouldPlaceNote,
  stickyNoteAt,
  STICKY_COLOR,
  STICKY_INK,
  STICKY_HEIGHT,
  STICKY_WIDTH,
} from "../dist/infra/templates/client/sticky-note.js";
import { noteDrawingTool, shouldFocusCanvas } from "../dist/infra/templates/client/theme.js";

const view = { offsetLeft: 0, offsetTop: 0, scrollX: 0, scrollY: 0, zoom: 1 };

describe("AI touch marks", () => {
  it("boxes the objects the write just changed, including a backward arrow", () => {
    const view = { offsetLeft: 0, offsetTop: 0, scrollX: 0, scrollY: 0, zoom: 1 };
    const rects = aiTouchRects([
      { id: "card", x: 10, y: 20, w: 100, h: 40 },
      { id: "arrow", x: 80, y: 30, w: -60, h: 0 },
      { id: "old", x: 0, y: 0, w: 40, h: 40 },
    ], ["card", "arrow"], view);
    expect(rects.map((rect) => rect.id)).toEqual(["card", "arrow"]);
    expect(rects[0]).toMatchObject({ x: 6, y: 16, width: 108, height: 48 });
    expect(rects[1].x).toBe(16);
    expect(rects[1].width).toBeGreaterThanOrEqual(24);
  });
});

describe("empty-canvas sticky note", () => {
  it("maps a click through the camera", () => {
    expect(scenePointFromClient({ x: 900, y: 600 }, view)).toEqual({ x: 900, y: 600 });
    const zoomed = { offsetLeft: 20, offsetTop: 40, scrollX: 100, scrollY: -30, zoom: 2 };
    expect(scenePointFromClient(clientPointFromScene({ x: 80, y: 50 }, zoomed), zoomed)).toEqual({ x: 80, y: 50 });
    expect(scenePointFromClient(
      { x: 420, y: 320 },
      { offsetLeft: 20, offsetTop: 40, scrollX: 100, scrollY: -30, zoom: 2 },
    )).toEqual({ x: 100, y: 170 });
  });

  it("places a grabbable yellow note at the click, not a bare caption", () => {
    const note = stickyNoteAt({ x: 900, y: 600 }, "note_1");
    expect(note.type).toBe("note");
    expect(note.author).toBe("human");
    expect(note.color).toBe(STICKY_COLOR);
    expect(note.style?.textColor).toBe(STICKY_INK);
    expect(note.style?.textColor).not.toBe("#f08800");
    expect(note.x).toBe(900);
    expect(note.y).toBe(600);
    expect(note.w).toBe(STICKY_WIDTH);
    expect(note.h).toBe(STICKY_HEIGHT);
    expect(note.w).toBeGreaterThan(160);
    expect(note.h).toBeGreaterThan(80);
  });

  it("does not place a note on top of an existing card or its label", () => {
    const card = { id: "card", type: "rectangle", x: 100, y: 100, width: 180, height: 90 };
    const label = { id: "card_text", type: "text", containerId: "card", x: 120, y: 130, width: 140, height: 30, text: "评审" };
    expect(elementAt([card, label], { x: 150, y: 145 })?.id).toBe("card");
    expect(shouldPlaceNote("selection", elementAt([card, label], { x: 150, y: 145 }), false)).toBe(false);
    expect(shouldPlaceNote("selection", elementAt([card, label], { x: 10, y: 10 }), false)).toBe(true);
  });

  it("focuses the canvas after a board change unless text or the library owns the keyboard", () => {
    const open = { editing: false, writing: false, drawerOpen: false, alreadyInside: false };
    expect(shouldFocusCanvas(open)).toBe(true);
    expect(shouldFocusCanvas({ ...open, editing: true })).toBe(false);
    expect(shouldFocusCanvas({ ...open, writing: true })).toBe(false);
    expect(shouldFocusCanvas({ ...open, drawerOpen: true })).toBe(false);
    expect(shouldFocusCanvas({ ...open, alreadyInside: true })).toBe(false);
  });

  it("keeps the arrow tool after a stroke and lets a real switch win", () => {
    const hold = { ids: new Set() };
    expect(noteDrawingTool(hold, "arrow", [])).toBeNull();
    expect(hold.tool).toBe("arrow");
    const arrow = { id: "a1", type: "arrow" };
    expect(noteDrawingTool(hold, "selection", [arrow])).toBe("arrow");
    expect(hold.tool).toBe("arrow");
    expect(noteDrawingTool(hold, "arrow", [arrow])).toBeNull();
    expect(noteDrawingTool(hold, "selection", [arrow])).toBeNull();
    expect(hold.tool).toBe("selection");
    const lineHold = { tool: "line", ids: new Set() };
    expect(noteDrawingTool(lineHold, "selection", [{ id: "l1", type: "line" }])).toBe("line");
    const shape = { tool: "rectangle", ids: new Set() };
    expect(noteDrawingTool(shape, "selection", [{ id: "r1", type: "rectangle" }])).toBeNull();
    const eraser = { tool: "eraser", ids: new Set(["a1"]) };
    expect(noteDrawingTool(eraser, "selection", [arrow])).toBeNull();
  });

  it("leaves a chosen tool and an open text editor alone", () => {
    expect(shouldPlaceNote("freedraw", undefined, false)).toBe(false);
    expect(shouldPlaceNote("arrow", undefined, false)).toBe(false);
    expect(shouldPlaceNote("selection", undefined, true)).toBe(false);
    expect(shouldPlaceNote(undefined, undefined, false)).toBe(true);
  });
});
