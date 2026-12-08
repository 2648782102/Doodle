import { describe, expect, it } from "vitest";
import {
  boardItemsFromExcalidrawBoard,
  boardItemsToExcalidrawSkeleton,
  boardToExcalidrawFiles,
  boardToExcalidrawInitialData,
} from "../dist/board/excalidraw-adapter.js";
import { addBoardItems, createEmptyBoard, parseBoard } from "../dist/board/types.js";

const png = "data:image/png;base64,iVBORw0KGgo=";

describe("Doodle to Excalidraw adapter", () => {
  it("keeps an unfilled shape unfilled across a round trip", () => {
    // Regression: an outline-only rectangle used to come back as a solid block.
    // `elementColor` fell back to `strokeColor` whenever `backgroundColor` was
    // `transparent`, so the stored `color` became the ink colour and the next
    // render filled the shape with it — the black box on a light board.
    const outlineOnly = {
      id: "outline", type: "rectangle", x: 10, y: 10, width: 180, height: 100, angle: 0,
      strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100,
      groupIds: [], roundness: { type: 3 }, frameId: null, boundElements: null,
      version: 1, versionNonce: 1, seed: 1, updated: 1, isDeleted: false,
    };
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [outlineOnly]);
    expect(board.items).toHaveLength(1);
    expect(board.items[0].color).toBe("transparent");
    // The stroke colour must still survive on the style, not be lost with it.
    expect(board.items[0].style?.borderColor).toBe("#1e1e1e");

    const back = boardItemsToExcalidrawSkeleton(board.items, "light");
    const rect = back.find((element) => element.type === "rectangle");
    expect(rect?.backgroundColor).toBe("transparent");
    expect(rect?.strokeColor).toBe("#1e1e1e");
  });

  it("still fills a shape that has a real background colour", () => {
    // The guard above must not turn every filled shape transparent.
    const filled = {
      id: "filled", type: "rectangle", x: 10, y: 10, width: 180, height: 100, angle: 0,
      strokeColor: "#1e1e1e", backgroundColor: "#f6d365", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100,
      groupIds: [], roundness: { type: 3 }, frameId: null, boundElements: null,
      version: 1, versionNonce: 1, seed: 1, updated: 1, isDeleted: false,
    };
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [filled]);
    expect(board.items[0].color).toBe("#f6d365");
  });

  it("projects common Board v1 objects with official skeleton labels", () => {
    const board = addBoardItems(createEmptyBoard(), [
      { type: "rect", x: 10, y: 20, w: 180, h: 100, text: "输入", title: "开始", role: "step", variant: "card", author: "ai" },
      { type: "ellipse", x: 260, y: 20, w: 120, h: 100, text: "判断", author: "human" },
      { type: "stroke", x: 20, y: 160, w: 100, h: 40, points: [{ x: 0, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 10 }], author: "human" },
      { type: "line", x: 190, y: 70, w: 70, h: 0, text: "下一步", startItemId: "item_a", endItemId: "item_b", author: "ai" },
    ]);
    const skeletons = boardItemsToExcalidrawSkeleton(board.items);
    expect(skeletons.map((element) => element.type)).toEqual([
      "rectangle", "text", "ellipse", "text", "freedraw", "arrow",
    ]);
    expect(skeletons[0].id).toBe(board.items[0].id);
    expect(skeletons[1]).toMatchObject({ containerId: board.items[0].id, text: "开始\n输入", x: 100, y: 70, width: 164, height: 84, verticalAlign: "middle" });
    const standalone = boardItemsToExcalidrawSkeleton([{
      id: "standalone", type: "text", x: 20, y: 40, w: 200, h: 32,
      text: "独立文字", color: "#ffffff", author: "ai",
      createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
    }]);
    expect(standalone[0]).toMatchObject({ type: "text", verticalAlign: "top" });
    expect(skeletons[0].customData?.doodle).toMatchObject({ role: "step", variant: "card", author: "ai" });
    expect(skeletons[4].points).toHaveLength(3);
    expect(skeletons[5]).toMatchObject({ start: { id: "item_a" }, end: { id: "item_b" }, label: { text: "下一步" } });
    const roundTrip = boardItemsFromExcalidrawBoard(board, skeletons.map((skeleton, index) => ({
      ...skeleton,
      x: skeleton.x,
      y: skeleton.y,
      width: skeleton.width ?? 100,
      height: skeleton.height ?? 60,
      customData: index === 0 ? skeleton.customData : undefined,
    })));
    expect(roundTrip.items[0]).toMatchObject({ id: board.items[0].id, title: "开始", text: "输入", x: 10, y: 20 });
    const initial = boardToExcalidrawInitialData(board);
    expect(initial.elements).toHaveLength(6);
    expect(initial.files).toEqual({});
  });

  it("folds bound text back into one Board v1 object", () => {
    const board = createEmptyBoard();
    const elements = [
      { id: "ex_rect", type: "rectangle", x: 5, y: 10, width: 100, height: 60, backgroundColor: "#f6d365", groupIds: ["group_a"], customData: { doodle: { author: "ai", role: "step", z: 2 } }, boundElements: [{ type: "text", id: "ex_rect_text" }] },
      { id: "ex_rect_text", type: "text", x: 13, y: 18, width: 84, height: 44, text: "标题\n正文", originalText: "标题\n正文", containerId: "ex_rect", fontSize: 16, fontFamily: 3 },
      { id: "ex_draw", type: "freedraw", x: 0, y: 100, width: 30, height: 20, points: [[0, 0], [10, 20], [30, 5]], strokeColor: "#1f2937" },
      { id: "ex_arrow", type: "arrow", x: 100, y: 100, width: 80, height: 0, points: [[0, 0], [80, 0]], text: "next", startBinding: { elementId: "ex_rect" }, endBinding: { elementId: "ex_draw" } },
    ];
    const projected = boardItemsFromExcalidrawBoard(board, elements);
    expect(projected.items).toHaveLength(3);
    expect(() => parseBoard(projected)).not.toThrow();
    expect(projected.items[0]).toMatchObject({ id: "ex_rect", title: "标题", text: "正文", groupId: "group_a", role: "step", z: 2 });
    /*
     * The label is folded into `title`/`text`; the Excalidraw text element is
     * not stored. It was ~half the item's scene bytes and nothing read it back
     * — the canvas rebuilds the label from the board object — so keeping it
     * duplicated data the board already had. Rendering is unchanged, which the
     * round-trip below pins.
     */
    expect(projected.items[0].scene).toMatchObject({ element: { id: "ex_rect" } });
    expect(projected.items[0].scene).not.toHaveProperty("boundText");
    const rebuilt = boardItemsToExcalidrawSkeleton(projected.items, "light");
    const label = rebuilt.find((element) => element.id === "ex_rect_text");
    expect(label).toMatchObject({ type: "text", containerId: "ex_rect", text: "标题\n正文" });
    expect(projected.items[1]).toMatchObject({ id: "ex_draw", type: "stroke" });
    expect(projected.items[2]).toMatchObject({ id: "ex_arrow", type: "line", startItemId: "ex_rect", endItemId: "ex_draw" });
  });

  it("keeps image file data and scene fidelity inside version 1 state", () => {
    const board = addBoardItems(createEmptyBoard(), [
      {
        type: "image", x: 0, y: 0, w: 120, h: 80, text: "截图", src: png,
        mime: "image/png", author: "human",
        scene: { fileId: "file_1", fileMime: "image/png", fileCreated: 123 },
      },
    ]);
    expect(() => parseBoard(JSON.parse(JSON.stringify(board)))).not.toThrow();
    const files = boardToExcalidrawFiles(board);
    expect(files.file_1).toMatchObject({ id: "file_1", mimeType: "image/png", dataURL: png, created: 123 });
    const elements = [
      { id: board.items[0].id, type: "image", x: 0, y: 0, width: 120, height: 80, fileId: "file_1", backgroundColor: "transparent" },
    ];
    const projected = boardItemsFromExcalidrawBoard(board, elements, files);
    expect(projected.items[0]).toMatchObject({ src: png, mime: "image/png" });
    expect(projected.items[0].scene).toMatchObject({ fileId: "file_1", fileMime: "image/png", fileCreated: 123 });
  });

  it("keeps a short text element inside the stored size floor", () => {
    // A single line of Excalidraw text measures ~15px tall. Writing that
    // verbatim failed the whole board write (the server requires 16px), so one
    // new label erased everything the person had just drawn.
    const board = createEmptyBoard();
    const projected = boardItemsFromExcalidrawBoard(board, [
      { id: "tiny", type: "text", x: 10, y: 10, width: 48, height: 15, text: "小" },
    ]);
    expect(projected.items[0].h).toBeGreaterThanOrEqual(16);
    expect(() => parseBoard(JSON.parse(JSON.stringify(projected)))).not.toThrow();
  });

  it("does not shrink a text box to its glyphs on the way back", () => {
    // Excalidraw re-measures text from its content, so a centred caption stored
    // at the card's width came back as the width of its two characters, and the
    // caption drifted left. The stored box must survive the round trip.
    const board = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "card", x: 40, y: 120, w: 190, h: 90, text: "开始", author: "ai" },
    ]);
    const withCaption = addBoardItems(board, [
      { type: "text", id: "cap", x: 40, y: 216, w: 190, h: 16, text: "需求冻结", author: "ai", style: { textAlign: "center" } },
    ]);
    const projected = boardItemsFromExcalidrawBoard(withCaption, [
      { id: "card", type: "rectangle", x: 40, y: 120, width: 190, height: 90 },
      // Excalidraw reports the shrunk width and nudged x for a text element.
      { id: "cap", type: "text", x: 16, y: 216, width: 48, height: 16, text: "需求冻结" },
    ]);
    const caption = projected.items.find((item) => item.id === "cap");

    expect(caption.w).toBe(190);
    expect(caption.x).toBe(40);
  });

  it("allows dragging an existing text element horizontally without snapping back", () => {
    const board = addBoardItems(createEmptyBoard(), [
      {
        type: "text", id: "cap", x: 40, y: 216, w: 190, h: 16, text: "需求冻结", author: "ai",
        style: { textAlign: "center" },
        scene: { element: { id: "cap", type: "text", x: 111, y: 216, width: 48, height: 16 } },
      },
    ]);
    const dragged = boardItemsFromExcalidrawBoard(board, [
      { id: "cap", type: "text", x: 311, y: 216, width: 48, height: 16, text: "需求冻结" },
    ]);
    expect(dragged.items[0].x).toBe(240);
  });

  it("preserves server-assigned item ids via scene.element.id mapping on subsequent edits", () => {
    const serverBoard = addBoardItems(createEmptyBoard(), [
      {
        type: "rect", id: "item_server_1", x: 10, y: 10, w: 120, h: 60, text: "新框", author: "human",
        scene: { element: { id: "excalidraw_local_1", type: "rectangle", x: 10, y: 10, width: 120, height: 60 } },
      },
    ]);
    const moved = boardItemsFromExcalidrawBoard(serverBoard, [
      { id: "excalidraw_local_1", type: "rectangle", x: 150, y: 40, width: 120, height: 60 },
      {
        id: "excalidraw_arrow_1", type: "arrow", x: 150, y: 70, width: 80, height: 0,
        points: [[0, 0], [80, 0]], startBinding: { elementId: "excalidraw_local_1" },
      },
    ]);
    expect(moved.items[0].id).toBe("item_server_1");
    expect(moved.items[0].x).toBe(150);
    expect(moved.items[1].startItemId).toBe("item_server_1");
  });

  it("produces a board the server accepts after a human edit", () => {
    // End-to-end guard for the "drawing disappears" regression: project a real
    // scene and parse it the way `/api/board/replace` does.
    const board = createEmptyBoard();
    const projected = boardItemsFromExcalidrawBoard(board, [
      { id: "r1", type: "rectangle", x: 40, y: 40, width: 190, height: 90 },
      { id: "t1", type: "text", x: 60, y: 150, width: 48, height: 15, text: "需求冻结" },
      { id: "l1", type: "arrow", x: 20, y: 20, width: 0, height: 0, points: [[0, 0], [80, 40]] },
    ]);
    expect(projected.items.map((item) => item.type)).toEqual(["rect", "text", "line"]);
    expect(() => parseBoard(JSON.parse(JSON.stringify(projected)))).not.toThrow();
  });
});

describe("projection timestamps", () => {
  /*
   * The canvas skips a save when its projection equals the board it already
   * has. That comparison could never succeed while every projection stamped a
   * fresh `updatedAt` on every object, so every pointer move rewrote the whole
   * document.
   */
  it("keeps updatedAt when nothing about the object changed", () => {
    const stamp = "2020-01-01T00:00:00.000Z";
    const first = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "r1", type: "rectangle", x: 40, y: 40, width: 190, height: 90 },
    ]);
    first.items[0].updatedAt = stamp;

    const second = boardItemsFromExcalidrawBoard(first, [
      { id: "r1", type: "rectangle", x: 40, y: 40, width: 190, height: 90 },
    ]);

    expect(second.items[0].updatedAt).toBe(stamp);
    expect(JSON.stringify(second.items)).toBe(JSON.stringify(first.items));
  });

  it("stamps updatedAt when the object actually moved", () => {
    const stamp = "2020-01-01T00:00:00.000Z";
    const first = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "r1", type: "rectangle", x: 40, y: 40, width: 190, height: 90 },
    ]);
    first.items[0].updatedAt = stamp;

    const second = boardItemsFromExcalidrawBoard(first, [
      { id: "r1", type: "rectangle", x: 60, y: 40, width: 190, height: 90 },
    ]);

    expect(second.items[0].updatedAt).not.toBe(stamp);
  });
});

describe("arrow routes", () => {
  it("draws a 12px arrow sharp and leaves its endpoints where they were", () => {
    const [short] = boardItemsToExcalidrawSkeleton([{
      id: "tiny", type: "line", x: 4, y: 8, w: 12, h: 0, text: "", color: "#e04a4a", author: "human",
    }], "light");
    const [long] = boardItemsToExcalidrawSkeleton([{
      id: "long", type: "line", x: 4, y: 8, w: 80, h: 0, text: "", color: "#e04a4a", author: "human",
    }], "light");
    expect(short.roughness).toBe(0);
    expect(short.points).toEqual([[0, 0], [12, 0]]);
    expect(long.roughness).toBe(1);
    expect(long.points).toEqual([[0, 0], [80, 0]]);
  });

  it("keeps a saved bend when it still ends at the stored delta", () => {
    const skeleton = boardItemsToExcalidrawSkeleton([{
      id: "bend", type: "line", x: 0, y: 0, w: 100, h: 40, text: "", color: "#64748b", author: "human",
      scene: { element: { points: [[0, 0], [40, 40], [100, 40]] } },
    }], "light");
    expect(skeleton[0].points).toEqual([[0, 0], [40, 40], [100, 40]]);
    expect(skeleton[0].arrowType).toBeUndefined();
  });

  it("prefers a person's saved bend over an agent's declared route", () => {
    /*
     * `route` and `scene.element.points` are different layers. `route` is the
     * diagram generator declaring where the line should go; the scene points
     * are a bend the person dragged onto that same arrow. The drag is the
     * later and more specific statement, so it wins — and `route` answers
     * only while nobody has touched the line.
     */
    const [bent] = boardItemsToExcalidrawSkeleton([{
      id: "both", type: "line", x: 0, y: 0, w: 100, h: 40, text: "", color: "#64748b", author: "human",
      route: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }],
      scene: { element: { points: [[0, 0], [40, 40], [100, 40]] } },
    }], "light");
    expect(bent.points).toEqual([[0, 0], [40, 40], [100, 40]]);

    const [declared] = boardItemsToExcalidrawSkeleton([{
      id: "routeonly", type: "line", x: 0, y: 0, w: 100, h: 40, text: "", color: "#64748b", author: "ai",
      route: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }],
    }], "light");
    expect(declared.points).toEqual([[0, 0], [100, 0], [100, 40]]);
  });

  it("drops a saved bend that no longer ends where the board says", () => {
    const skeleton = boardItemsToExcalidrawSkeleton([{
      id: "bend", type: "line", x: 0, y: 0, w: 160, h: 0, text: "", color: "#64748b", author: "human",
      shape: "orthogonal",
      scene: { element: { points: [[0, 0], [40, 40], [100, 40]] } },
    }], "light");
    expect(skeleton[0].points).toEqual([[0, 0], [160, 0]]);
    expect(skeleton[0].arrowType).toBe("elbowed");
  });
});

describe("standalone text placement", () => {
  /*
   * `convertToExcalidrawElements` reads `x` as the centre of the run once the
   * text is not left-aligned, while Board v1 stores the box's left edge. Passing
   * the edge shifted every caption left by half its measured width: a caption
   * under a card sat over the card's border and the leftmost column's captions
   * escaped the diagram frame.
   */
  it("gives a centred caption the box centre, not its left edge", () => {
    const board = createEmptyBoard();
    const items = [
      { id: "a", type: "text", x: 40, y: 0, w: 190, h: 24, text: "centred", color: "#ffffff", style: { fontSize: 12, textAlign: "center" } },
      { id: "b", type: "text", x: 40, y: 40, w: 190, h: 24, text: "left", color: "#ffffff", style: { fontSize: 12, textAlign: "left" } },
    ];
    const skeleton = boardItemsToExcalidrawSkeleton(items, "light");
    expect(skeleton.find((element) => element.id === "a").x).toBe(135);
    expect(skeleton.find((element) => element.id === "b").x).toBe(40);
    expect(board.items).toHaveLength(0);
  });
});

describe("degenerate canvas elements", () => {
  /*
   * A click without a drag left a zero-size shape, which the stored size floor
   * clamped to 16x16 and persisted. Reported as a stray small rectangle
   * appearing during a normal first use.
   */
  it("drops a click that never became a drag", () => {
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "ghost", type: "rectangle", x: 120, y: 120, width: 0, height: 0 },
      { id: "real", type: "rectangle", x: 40, y: 40, width: 190, height: 90 },
    ]);
    expect(board.items.map((item) => item.id)).toEqual(["real"]);
  });

  it("keeps shapes whose extent is at or above the floor", () => {
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "small", type: "rectangle", x: 10, y: 10, width: 16, height: 16 },
      { id: "flat", type: "rectangle", x: 10, y: 60, width: 300, height: 1 },
    ]);
    expect(board.items.map((item) => item.id)).toEqual(["small", "flat"]);
  });

  it("keeps a perfectly horizontal or vertical arrow", () => {
    // `h === 0` is a real horizontal arrow, not a degenerate element.
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "h", type: "arrow", x: 0, y: 0, width: 120, height: 0, points: [[0, 0], [120, 0]] },
      { id: "v", type: "arrow", x: 0, y: 0, width: 0, height: 120, points: [[0, 0], [0, 120]] },
      { id: "dot", type: "arrow", x: 0, y: 0, width: 0, height: 0, points: [[0, 0], [0, 0]] },
    ]);
    expect(board.items.map((item) => item.id)).toEqual(["h", "v"]);
  });

  it("drops a freedraw that only registered one point", () => {
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "tap", type: "freedraw", x: 5, y: 5, width: 0, height: 0, points: [[0, 0]] },
      { id: "ink", type: "freedraw", x: 5, y: 5, width: 40, height: 10, points: [[0, 0], [20, 5], [40, 10]] },
    ]);
    expect(board.items.map((item) => item.id)).toEqual(["ink"]);
  });

  it("keeps a sticky note a note after it comes back from the canvas", () => {
    const skeletons = boardItemsToExcalidrawSkeleton([{
      id: "sticky", type: "note", x: 40, y: 40, w: 210, h: 120, text: "随手", color: "#f6d365", author: "human", variant: "card",
    }], "light");
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), skeletons.map((skeleton) => ({
      ...skeleton,
      width: skeleton.width ?? 210,
      height: skeleton.height ?? 24,
    })));
    expect(board.items).toHaveLength(1);
    expect(board.items[0].type).toBe("note");
    expect(board.items[0].text).toBe("随手");
  });

  it("drops a stored card variant when the person chose sharp corners", () => {
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      {
        id: "card", type: "rectangle", x: 0, y: 0, width: 160, height: 80,
        roundness: null, strokeStyle: "solid",
        customData: { doodle: { variant: "card", author: "human" } },
      },
    ]);
    expect(board.items[0].variant).toBeUndefined();
    const rounded = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      {
        id: "card", type: "rectangle", x: 0, y: 0, width: 160, height: 80,
        roundness: { type: 3 }, strokeStyle: "solid",
        customData: { doodle: { variant: "card" } },
      },
    ]);
    expect(rounded.items[0].variant).toBe("card");
    const heading = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      {
        id: "title", type: "text", x: 0, y: 0, width: 200, height: 40, text: "标题",
        customData: { doodle: { variant: "heading" } },
      },
    ]);
    expect(heading.items[0].variant).toBe("heading");
  });

  it("keeps an arrow attached when it was released on the card's label", () => {
    // The middle of a labelled card is the text element. Excalidraw binds the
    // arrow there, and that id is not a board object — dropping it left the
    // arrow behind when the card moved.
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "card", type: "rectangle", x: 40, y: 40, width: 180, height: 90, backgroundColor: "#f6d365" },
      { id: "card_text", type: "text", containerId: "card", x: 50, y: 60, width: 160, height: 40, text: "评审" },
      {
        id: "arrow", type: "arrow", x: 220, y: 85, width: 80, height: 0,
        points: [[0, 0], [-80, 0]],
        startBinding: { elementId: "card_text" },
      },
    ]);
    const arrow = board.items.find((item) => item.id === "arrow");
    expect(arrow.startItemId).toBe("card");
    expect(() => parseBoard(JSON.parse(JSON.stringify(board)))).not.toThrow();
  });

  it("keeps an arrow still when the canvas only reports the stroke inset", () => {
    // Excalidraw strokes an arrow half a pixel inside its box. A pan fires
    // onChange, and writing that inset back made the next render inset it
    // again: every move of the board walked both ends. Thirty passes is the
    // accumulation the person sees; a real drag still moves the arrow.
    let board = addBoardItems(createEmptyBoard(), [
      { type: "line", id: "arrow", x: 380, y: 240, w: 80, h: 16, text: "", author: "ai" },
    ]);
    const insets = [
      { x: 380.5, y: 240.5, points: [[0, 0], [79, 15]] },
      { x: 380, y: 240, points: [[0.5, 0.5], [79.5, 15.5]] },
    ];
    for (let step = 0; step < 30; step += 1) {
      const inset = insets[step % 2];
      board = boardItemsFromExcalidrawBoard(board, [{
        id: "arrow", type: "arrow", width: 80, height: 16, ...inset,
      }]);
      expect(board.items[0]).toMatchObject({ x: 380, y: 240, w: 80, h: 16, shape: "straight" });
    }
    const dragged = boardItemsFromExcalidrawBoard(board, [{
      id: "arrow", type: "arrow", x: 420, y: 280, width: 80, height: 16,
      points: [[0, 0], [80, 16]],
    }]);
    expect(dragged.items[0]).toMatchObject({ x: 420, y: 280, w: 80, h: 16 });
    const shortened = boardItemsFromExcalidrawBoard(board, [{
      id: "arrow", type: "arrow", x: 380, y: 240, width: 40, height: 16,
      points: [[0, 0], [40, 16]],
    }]);
    expect(shortened.items[0]).toMatchObject({ x: 380, y: 240, w: 40, h: 16 });
  });

  it("binds an arrow tip that lands on a card or just short of it", () => {
    const stored = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "frame", x: 0, y: 0, w: 800, h: 600, text: "", role: "frame", variant: "frame", author: "ai" },
    ]);
    const board = boardItemsFromExcalidrawBoard(stored, [
      { id: "frame", type: "rectangle", x: 0, y: 0, width: 800, height: 600, customData: { doodle: { role: "frame", variant: "frame" } } },
      { id: "card", type: "rectangle", x: 200, y: 40, width: 160, height: 90, backgroundColor: "#f6d365" },
      // Tip is 10px short of the card, and the start sits inside the frame. No Excalidraw binding.
      { id: "near", type: "arrow", x: 40, y: 80, width: 150, height: 0, points: [[0, 0], [150, 0]] },
      // Far enough to stay a loose arrow.
      { id: "far", type: "arrow", x: 40, y: 200, width: 80, height: 0, points: [[0, 0], [80, 0]] },
      // An explicit binding is not replaced by a nearer card.
      {
        id: "kept", type: "arrow", x: 40, y: 80, width: 160, height: 0, points: [[0, 0], [160, 0]],
        endBinding: { elementId: "other" },
      },
      { id: "other", type: "rectangle", x: 40, y: 300, width: 80, height: 40 },
    ]);
    const near = board.items.find((item) => item.id === "near");
    const far = board.items.find((item) => item.id === "far");
    const kept = board.items.find((item) => item.id === "kept");
    expect(near.endItemId).toBe("card");
    expect(near.startItemId).toBeUndefined();
    expect(far.endItemId).toBeUndefined();
    expect(kept.endItemId).toBe("other");
    expect(() => parseBoard(JSON.parse(JSON.stringify(board)))).not.toThrow();
  });

  it("follows a label back to the board id when the scene id differs", () => {
    const stored = addBoardItems(createEmptyBoard(), [{
      type: "rect", id: "item_server_1", x: 10, y: 10, w: 120, h: 60, text: "新框", author: "human",
      scene: { element: { id: "excalidraw_local_1", type: "rectangle", x: 10, y: 10, width: 120, height: 60 } },
    }]);
    const moved = boardItemsFromExcalidrawBoard(stored, [
      { id: "excalidraw_local_1", type: "rectangle", x: 10, y: 10, width: 120, height: 60 },
      { id: "excalidraw_local_1_text", type: "text", containerId: "excalidraw_local_1", x: 20, y: 20, width: 80, height: 24, text: "新框" },
      {
        id: "arrow", type: "arrow", x: 140, y: 40, width: 60, height: 0,
        points: [[0, 0], [60, 0]],
        endBinding: { elementId: "excalidraw_local_1_text" },
      },
    ]);
    expect(moved.items.find((item) => item.type === "line").endItemId).toBe("item_server_1");
  });

  it("keeps an arrow whose bound shape was dropped, minus the dangling endpoint", () => {
    const board = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { id: "ghost", type: "rectangle", x: 0, y: 0, width: 0, height: 0 },
      {
        id: "arrow", type: "arrow", x: 0, y: 0, width: 80, height: 0, points: [[0, 0], [80, 0]],
        startBinding: { elementId: "ghost" }, endBinding: { elementId: "ghost" },
      },
    ]);
    expect(board.items).toHaveLength(1);
    expect(board.items[0].id).toBe("arrow");
    expect(board.items[0].startItemId).toBeUndefined();
    expect(board.items[0].endItemId).toBeUndefined();
    expect(() => parseBoard(JSON.parse(JSON.stringify(board)))).not.toThrow();
  });

  it("drops an arrow that was bound to a card the person deleted", () => {
    const stored = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "card", x: 40, y: 40, w: 120, h: 80, text: "卡", author: "human" },
      { type: "line", id: "arrow", x: 160, y: 80, w: 40, h: 0, startItemId: "card", endItemId: "card", author: "human" },
    ]);
    const board = boardItemsFromExcalidrawBoard(stored, [
      { id: "arrow", type: "arrow", x: 160, y: 80, width: 40, height: 0, points: [[0, 0], [40, 0]] },
    ]);
    expect(board.items.map((item) => item.id)).toEqual([]);
  });

  it("keeps a long card label as one text, wrapped only for display", () => {
    const long = "超长混合 Long label 这是一段很长的中文说明用来测试换行与裁切 ABCDEFG";
    const [card, label] = boardItemsToExcalidrawSkeleton([{
      id: "card", type: "rect", x: 0, y: 0, w: 160, h: 70, text: long, color: "#ffffff", author: "human",
    }], "light");
    expect(label.originalText).toBe(long);
    expect(label.text).not.toBe(long);
    expect(label.text.split("\n").length).toBeGreaterThan(1);
    expect(label.width).toBeLessThanOrEqual(card.width);
    const roundTrip = boardItemsFromExcalidrawBoard(createEmptyBoard(), [
      { ...card, width: card.width, height: card.height },
      { ...label, width: label.width, height: label.height },
    ]);
    expect(roundTrip.items[0].text).toBe(long);
    expect(roundTrip.items[0].title).toBeUndefined();
  });
});

describe("freehand ink", () => {
  const stroke = (color) => ({
    id: "ink", type: "stroke", x: 0, y: 0, w: 120, h: 60, color,
    author: "ai",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    points: [{ x: 0, y: 60 }, { x: 60, y: 0 }, { x: 120, y: 60 }],
  });

  /*
   * A brush stroke paints with the colour it was given.
   *
   * It used to fall through to the theme ink, so every freehand colour rendered
   * as `#1f2937` on a light page: the person picked red, drew, and watched
   * black appear. The board stored the right value and nothing rejected the
   * write, so only the rendered pixels were wrong — which is exactly the kind of
   * defect a round-trip assertion misses and a colour assertion catches.
   */
  it("renders the stored colour as the stroke colour", () => {
    const [light] = boardItemsToExcalidrawSkeleton([stroke("#e04a4a")], "light");
    expect(light.strokeColor).toBe("#e04a4a");
    // Freehand is never filled, whatever the colour.
    expect(light.backgroundColor).toBe("transparent");
  });

  it("still replaces an ink the page cannot show", () => {
    // The readability floor is not waived: near-white on a light page is
    // unreadable, so the theme ink takes over rather than painting nothing.
    const [light] = boardItemsToExcalidrawSkeleton([stroke("#ffffff")], "light");
    expect(light.strokeColor).not.toBe("#ffffff");
    const [dark] = boardItemsToExcalidrawSkeleton([stroke("#ffffff")], "dark");
    expect(dark.strokeColor).toBe("#ffffff");
  });

  /*
   * A freedraw element has to declare how pressure is derived.
   *
   * Excalidraw's stroke projection indexes `pressures` per point unless
   * `simulatePressure` is set, and the skeleton set neither. The first brush
   * stroke therefore threw inside the renderer and the entire scene painted
   * blank — every rectangle on the board with it — while the stored board was
   * perfectly valid. Asserting the field is what turns a blank canvas into a
   * failing test.
   */
  it("declares simulated pressure so the stroke projection can run", () => {
    const [element] = boardItemsToExcalidrawSkeleton([stroke("#e04a4a")], "light");
    expect(element.simulatePressure).toBe(true);
  });
});

describe("camera and change detection", () => {
  const brush = (color) => ({
    id: "ink", type: "stroke", x: 0, y: 0, w: 120, h: 60, color,
    author: "ai",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    points: [{ x: 0, y: 60 }, { x: 60, y: 0 }, { x: 120, y: 60 }],
  });

  /*
   * A brush stroke drawn on the canvas must keep its ink in `color`.
   *
   * `elementColor` reads "no background" as "this is an outline, remember
   * transparent" — correct for a shape, wrong for a stroke. A person drew,
   * the saved board re-projected the ink as transparent, and the stroke
   * disappeared a moment later. The canvas passing its own scene through this
   * adapter is exactly the path that lost it.
   */
  it("keeps a freehand stroke's ink when the canvas writes it back", () => {
    const drawn = {
      id: "brush", type: "freedraw", x: 120, y: 90, width: 260, height: 140,
      angle: 0, strokeColor: "#c62828", backgroundColor: "transparent", strokeWidth: 3,
      strokeStyle: "solid", roughness: 1, roundness: null, opacity: 100, fontSize: 16,
      fontFamily: 3, textAlign: "center", groupIds: [],
      points: [[0, 140], [52, 12], [104, 130], [156, 4], [208, 120], [260, 30]],
      pressures: [], simulatePressure: true,
      customData: { doodle: { author: "human" } },
    };
    const [item] = boardItemsFromExcalidrawBoard(createEmptyBoard("rt"), [drawn]).items;
    expect(item.color).toBe("#c62828");
    // And the stored item still paints that ink after a reload.
    const [reprojected] = boardItemsToExcalidrawSkeleton([item], "light");
    expect(reprojected.strokeColor).toBe("#c62828");
  });

  /*
   * Projecting a stored board must not look like an edit.
   *
   * Excalidraw materialises `angle`, `fillStyle`, `frameId`, `boundElements`,
   * `link`, `locked` and `lastCommittedPoint`. A skeleton that omits them
   * produced a scene differing from the stored snapshot on every read, so each
   * reload wrote the board back and bumped the revision for a change nobody
   * made. Declaring the defaults is what makes read -> write -> read a no-op.
   */
  it("declares the scene fields Excalidraw would otherwise invent", () => {
    const [element] = boardItemsToExcalidrawSkeleton([brush("#e04a4a")], "light");
    expect(element).toMatchObject({
      angle: 0,
      fillStyle: "solid",
      frameId: null,
      boundElements: [],
      link: null,
      locked: false,
      lastCommittedPoint: null,
    });
    const [item] = boardItemsFromExcalidrawBoard(createEmptyBoard("fields"), [{
      ...element, id: "fields", type: "freedraw", x: 0, y: 0, width: 40, height: 40,
      strokeColor: "#e04a4a", backgroundColor: "transparent", opacity: 100,
      points: [[0, 40], [20, 0], [40, 40]],
    }]).items;
    const [again] = boardItemsToExcalidrawSkeleton([item], "light");
    for (const field of ["angle", "frameId", "link", "locked", "lastCommittedPoint"]) {
      expect(again[field]).toEqual(element[field]);
    }
  });

  it("does not adopt a theme's render ink back into the board", () => {
    /*
     * Reported from a live board: switching appearance bumped the revision.
     * `styleFor` rewrites an outline that would be unreadable on the current
     * page, and the reverse projection stored that render value in both
     * `style.borderColor` and the scene copy, so every theme switch looked like
     * a real edit. The recorded Board value must win.
     */
    const board = addBoardItems(createEmptyBoard(), [
      { id: "card", type: "rect", x: 10, y: 10, w: 120, h: 80, text: "A", color: "#f6d365", style: { borderColor: "#1e1e1e" } },
    ]);
    const dark = boardItemsToExcalidrawSkeleton(board.items, "dark");
    expect(dark[0].strokeColor, "the dark page must render its own ink").not.toBe("#1e1e1e");

    const projected = boardItemsFromExcalidrawBoard(board, dark.map((element, index) => ({
      ...element, id: "card", index: `a${index}`, version: 1, versionNonce: 1, seed: 1, updated: 1, isDeleted: false,
    })));
    expect(projected.items[0].style?.borderColor).toBe("#1e1e1e");
    expect(projected.items[0].scene?.element?.strokeColor).toBe("#1e1e1e");
    expect(projected.items[0].color).toBe("#f6d365");
  });

  it("keeps a stroke and a label colour the person picked in the panel", () => {
    const board = addBoardItems(createEmptyBoard(), [{
      id: "card", type: "rect", x: 10, y: 10, w: 160, h: 80, text: "字", color: "#f6d365",
      style: { borderColor: "#1e1e1e", textColor: "#1f2937" }, author: "human",
    }]);
    const scene = boardItemsToExcalidrawSkeleton(board.items, "light").map((element) => ({
      ...element,
      id: element.id,
      strokeColor: element.type === "text" ? "#9a3412" : "#f08800",
    }));
    const projected = boardItemsFromExcalidrawBoard(board, scene);
    expect(projected.items[0].style?.borderColor).toBe("#f08800");
    expect(projected.items[0].style?.textColor).toBe("#9a3412");
  });

  it("round-trips a routed connector and its caption anchor", () => {
    /*
     * A routed diagram is only as good as its second edit. Before this, the
     * reverse projection rebuilt every arrow from its last point, so the first
     * drag on the canvas straightened a detour the router had computed — and
     * the line went back through the cards. The caption is its own text object
     * to sit at a stored anchor, so it must fold back into the line too.
     */
    const board = addBoardItems(createEmptyBoard(), [
      { id: "from", type: "rect", x: 40, y: 40, w: 180, h: 90, text: "A", color: "#f6d365" },
      { id: "to", type: "rect", x: 420, y: 240, w: 180, h: 90, text: "B", color: "#f6d365" },
      {
        id: "edge", type: "line", x: 220, y: 85, w: 200, h: 200, text: "POST", color: "#64748b",
        shape: "orthogonal", startItemId: "from", endItemId: "to",
        route: [{ x: 220, y: 85 }, { x: 440, y: 85 }, { x: 440, y: 240 }, { x: 420, y: 240 }],
        labelAt: { x: 340, y: 85 }, style: { fontSize: 15 },
      },
    ]);
    const skeletons = boardItemsToExcalidrawSkeleton(board.items, "light");
    const arrow = skeletons.find((element) => element.id === "edge");
    const caption = skeletons.find((element) => element.id === "edge_label");
    expect(arrow.points).toHaveLength(4);
    expect(caption).toMatchObject({ type: "text", text: "POST" });
    /*
     * The caption skeleton carries the anchor itself, not a corner.
     *
     * `convertToExcalidrawElements` reads a centre-aligned text's `x`/`y` as
     * the centre of the run — a bound card caption at 135 lands at 105 + 60/2.
     * This branch used to subtract half an estimated box anyway, so every mount
     * moved a caption 18px left and 10px up, and the reverse projection then
     * saved that shift: `查询` walked into `认证服务`'s corner one reload at a
     * time. Asserting the centre here fails for that arithmetic even though the
     * fabricated-height round trip below cannot see it.
     */
    expect({ x: caption.x, y: caption.y }).toEqual({ x: 340, y: 85 });
    expect(caption.textAlign).toBe("center");

    /*
     * Mirror what `convertToExcalidrawElements` actually does to a text run:
     * it measures the glyphs and rewrites `x`/`y` from the alignment's anchor to
     * the box's top-left. The earlier version of this fixture invented a width
     * and kept `x` as given, which is exactly why it stayed green while a real
     * mount moved the caption on every load.
     */
    const projected = boardItemsFromExcalidrawBoard(board, skeletons.map((element) => {
      const width = element.type === "text" ? (element.text ?? "").length * 9 : (element.width ?? 20);
      const height = element.type === "text" ? 20 : (element.height ?? 20);
      const anchored = element.type === "text";
      return {
        ...element, width, height,
        x: anchored ? (element.x ?? 0) - width / 2 : element.x,
        y: anchored ? (element.y ?? 0) - height / 2 : element.y,
        version: 1, versionNonce: 1, seed: 1, updated: 1, isDeleted: false,
      };
    }));
    const line = projected.items.find((item) => item.id === "edge");
    expect(line.route).toEqual([
      { x: 220, y: 85 }, { x: 440, y: 85 }, { x: 440, y: 240 }, { x: 420, y: 240 },
    ]);
    expect(line.text).toBe("POST");
    /*
     * The caption keeps both its centre and its size across a save.
     *
     * The size lives on the text element, not the arrow, so folding the text
     * back without it silently reset a labelled connector to the fallback size.
     * The centre is read back as `x + width/2` because that is what Excalidraw
     * stores for centre-aligned text — see the anchor assertion above.
     */
    expect(line.labelAt).toEqual({ x: 340, y: 85 });
    expect(line.style?.fontSize).toBe(15);
    expect(projected.items.filter((item) => item.type === "text")).toHaveLength(0);
  });

  it("removes Excalidraw's half-unit arrow endpoint inset", () => {
    /*
     * `convertToExcalidrawElements` always starts an arrow path at 0.5 and ends
     * it half a unit short of the element width, on each axis the arrow travels.
     * A stored `(0,0) → (74,0)` came back as `(0.5,0) → (73.5,0)`; using that as
     * `w` shortened the connector every time the page opened, and the canvas then
     * wrote the board and bumped the revision for a change nobody made — twice
     * was enough to make a diagram's geometry depend on how often it was
     * viewed. The inset is a render constant, so it is removed on read.
     */
    const arrow = (points, width, height) => ({
      id: "edge", type: "arrow", x: 230, y: 165, width, height, points,
      version: 1, versionNonce: 1, seed: 1, updated: 1, isDeleted: false,
    });
    const board = { id: "b", title: "", revision: 1, updatedAt: new Date(0).toISOString(), items: [] };

    const horizontal = boardItemsFromExcalidrawBoard(board, [arrow([[0.5, 0], [73.5, 0]], 74, 0)]);
    expect(horizontal.items[0]).toMatchObject({ x: 230, y: 165, w: 74, h: 0 });

    const vertical = boardItemsFromExcalidrawBoard(board, [arrow([[0, 0.5], [0, 79.5]], 0, 80)]);
    expect(vertical.items[0]).toMatchObject({ x: 230, y: 165, w: 0, h: 80 });

    const diagonal = boardItemsFromExcalidrawBoard(board, [arrow([[0.5, -0.5], [73.5, -39.5]], 74, 40)]);
    expect(diagonal.items[0]).toMatchObject({ x: 230, y: 165, w: 74, h: -40 });
  });
});
