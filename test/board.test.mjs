import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addBoardItem,
  addBoardItems,
  addBoardNote,
  boardCopyText,
  boardVisualDigest,
  diagramToBoardItems,
  createEmptyBoard,
  createStarterBoard,
  parseBoard,
  removeBoardItem,
  removeBoardItems,
  updateBoardItem,
  updateBoardItems,
  layoutBoardItems,
  replaceBoardContent,
  touchBoard,
} from "../dist/board/types.js";
import { BoardStore } from "../dist/board/state/store.js";
import { BoardRevisionConflictError } from "../dist/board/errors.js";
import { scanProject } from "../dist/board/project/scan.js";

describe("simple shared board", () => {
  it("keeps a bounded version 1 canvas independent of project state", () => {
    let board = createEmptyBoard();
    board = addBoardItem(board, { type: "note", x: 12, y: 24, text: "你好", author: "human" });
    board = addBoardItem(board, { type: "rect", x: 220, y: 24, text: "AI 补充", author: "ai" });
    board = addBoardNote(board, { author: "human", body: "把这两个连起来", itemId: board.items[0].id });
    expect(board).toMatchObject({ version: 1, revision: 3 });
    expect(board.items).toHaveLength(2);
    expect(board.items[1].author).toBe("ai");
    expect(boardCopyText(board)).toContain("把这两个连起来");
    expect(() => parseBoard({ ...board, version: 2 })).toThrow();
    expect(() => addBoardItem(board, { type: "note", x: Number.NaN, y: 0 })).toThrow();
  });

  it("keeps a restored author's mark only when the undo asks for it", () => {
    let board = createEmptyBoard();
    board = addBoardItems(board, [
      { id: "card", type: "note", x: 0, y: 0, w: 160, h: 80, text: "原句", color: "#ffffff", author: "ai" },
    ]);
    const edited = updateBoardItems(board, [{ id: "card", patch: { text: "改过", author: "ai" } }]);
    expect(edited.items[0]).toMatchObject({ text: "改过", author: "human" });
    const restored = updateBoardItems(board, [{ id: "card", patch: { text: "原句", author: "ai" } }], "human", { authorFromPatch: true });
    expect(restored.items[0]).toMatchObject({ text: "原句", author: "ai" });
  });

  it("fans arrows that would share one edge after a card moves", () => {
    let board = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "a", x: 0, y: 0, w: 120, h: 120, text: "A", author: "human" },
      { type: "rect", id: "b", x: 320, y: 0, w: 100, h: 60, text: "B", author: "human" },
      { type: "rect", id: "c", x: 320, y: 160, w: 100, h: 60, text: "C", author: "human" },
      { type: "line", id: "up", x: 120, y: 60, w: 200, h: -30, text: "", startItemId: "a", endItemId: "b", author: "human" },
      { type: "line", id: "down", x: 120, y: 60, w: 200, h: 130, text: "", startItemId: "a", endItemId: "c", author: "human" },
    ]);
    board = updateBoardItem(board, "a", { x: 8 });
    const up = board.items.find((item) => item.id === "up");
    const down = board.items.find((item) => item.id === "down");
    expect(up.x).toBe(down.x);
    expect(up.y).not.toBe(down.y);
    expect(up.y).toBeLessThan(down.y);
    expect(up.x + up.w).toBe(320);
    expect(down.x + down.w).toBe(320);
  });

  it("keeps signed line deltas as directed endpoints", () => {
    const board = addBoardItem(createEmptyBoard(), {
      type: "line",
      x: 320,
      y: 120,
      w: -180,
      h: 40,
      text: "返回",
      color: "#64748b",
      author: "ai",
    });
    expect(board.items[0]).toMatchObject({ w: -180, h: 40, author: "ai" });
    expect(parseBoard(JSON.parse(JSON.stringify(board))).items[0].w).toBe(-180);
    expect(() => addBoardItem(board, { type: "line", x: 0, y: 0, w: 0, h: 0 })).toThrow();
  });

  it("supports extended visual objects and deterministic board operations", () => {
    let board = createEmptyBoard();
    board = addBoardItems(board, [
      { type: "note", x: 0, y: 0, w: 160, h: 100, title: "事实", text: "用户画了三层", author: "human", groupId: "g1" },
      { type: "rect", x: 320, y: 0, w: 160, h: 100, text: "AI 理解", author: "ai", groupId: "g1" },
      { type: "line", x: 160, y: 50, w: 160, h: 0, shape: "curve", text: "回应", author: "ai" },
      { type: "stroke", x: 20, y: 140, w: 100, h: 40, points: [{ x: 0, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 10 }], author: "human" },
      {
        type: "image", x: 200, y: 140, w: 80, h: 60,
        src: "data:image/png;base64,iVBORw0KGgo=", mime: "image/png", text: "参考图", author: "human",
      },
    ]);
    expect(board.items.map((item) => item.type)).toEqual(["note", "rect", "line", "stroke", "image"]);
    expect(board.items[0]).toMatchObject({ title: "事实", groupId: "g1" });
    expect(board.items[2].shape).toBe("curve");
    expect(boardCopyText(board)).toContain("事实：用户画了三层");
    expect(parseBoard(JSON.parse(JSON.stringify(board)))).toMatchObject({ version: 1 });

    board = updateBoardItems(board, [{ id: board.items[0].id, patch: { emphasis: "focus", text: "用户改了重点" } }], "human");
    expect(board.items[0]).toMatchObject({ emphasis: "focus", text: "用户改了重点", author: "human" });

    board = layoutBoardItems(board, {
      ids: board.items.filter((item) => item.type !== "line" && item.type !== "stroke").map((item) => item.id),
      origin: { x: 100, y: 100 }, columns: 2, gap: 20, mode: "grid",
    });
    expect(board.items.find((item) => item.text === "AI 理解")).toMatchObject({ x: 280, y: 100 });

    const replacement = replaceBoardContent(board, { ...board, title: "ignored", revision: 999 });
    expect(replacement).toMatchObject({ id: board.id, title: board.title, version: 1 });
    expect(replacement.revision).toBe(board.revision + 1);

    board = removeBoardItems(board, [board.items[3].id, board.items[4].id]);
    expect(board.items.some((item) => item.type === "stroke" || item.type === "image")).toBe(false);
  });

  it("removes an arrow that was bound to a deleted node", () => {
    let board = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "n1", x: 0, y: 0, w: 120, h: 60, text: "A", author: "ai" },
      { type: "rect", id: "n2", x: 240, y: 0, w: 120, h: 60, text: "B", author: "ai" },
      { type: "line", id: "e1", x: 120, y: 30, w: 120, h: 0, startItemId: "n1", endItemId: "n2", author: "ai" },
    ]);
    const afterSingle = removeBoardItem(board, "n1");
    expect(() => parseBoard(JSON.parse(JSON.stringify(afterSingle)))).not.toThrow();
    expect(afterSingle.items.find((item) => item.id === "e1")).toBeUndefined();
    expect(afterSingle.items.map((item) => item.id).sort()).toEqual(["n2"]);

    const afterBatch = removeBoardItems(board, ["n1", "n2"]);
    expect(() => parseBoard(JSON.parse(JSON.stringify(afterBatch)))).not.toThrow();
    expect(afterBatch.items).toHaveLength(0);
  });

  it("does not raise the revision for an update that restates the stored values", () => {
    /*
     * The canvas sends the whole item back whenever it believes one moved, and
     * its idea of "moved" used to include key-order differences. Panning a board
     * therefore posted a patch whose values were identical to the stored ones,
     * which bumped the revision and rewrote the whole file. A no-op patch must
     * leave the board untouched so the revision keeps meaning "something
     * changed" — the canvas and the delta reads both depend on that.
     */
    const current = touchBoard(addBoardItem(createEmptyBoard(), {
      type: "rect", x: 10, y: 20, w: 100, h: 60, text: "unchanged", author: "human",
    }));
    const stored = current.items[0];
    const { id, createdAt: _createdAt, ...restated } = stored;
    const reordered = Object.fromEntries(Object.entries(restated).reverse());
    const next = updateBoardItems(current, [{ id, patch: reordered }], "human");
    expect(next).toBe(current);
    expect(next.revision).toBe(current.revision);
    // A genuine change still lands.
    expect(updateBoardItems(current, [{ id, patch: { x: 11 } }], "human").revision).toBe(current.revision + 1);
  });

  it("accepts a no-op write through the store instead of reporting a conflict", async () => {
    /*
     * `updateBoardItems` returns its input untouched for a patch that only
     * restates stored values. The commit paths then compared revisions and
     * threw `expected 2, found 2` — a conflict whose two numbers are equal,
     * telling the caller to reload a board that never moved. Any surface that
     * sends a full-item patch (the canvas, `draw_board`, `If-Match-Revision`)
     * could hit it. A no-op is a success: no write, no revision bump, no error.
     */
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-noop-write-"));
    try {
      const store = new BoardStore(outputDir);
      await store.init();
      const seeded = touchBoard(addBoardItem(createEmptyBoard(), {
        type: "rect", x: 10, y: 20, w: 100, h: 60, text: "same", author: "human",
      }));
      await store.replace({ ...seeded, revision: store.get().revision + 1 }, store.get().revision);
      const current = await store.snapshot();
      const { id, createdAt: _createdAt, ...patch } = current.items[0];
      const reordered = Object.fromEntries(Object.entries(patch).reverse());
      const noop = (board) => updateBoardItems(board, [{ id, patch: reordered }], "human");
      const boardPath = path.join(outputDir, ".doodle", "board.json");
      const before = await fs.stat(boardPath);

      const viaMutate = await store.mutate(noop);
      expect(viaMutate.revision).toBe(current.revision);
      const viaPinned = await store.replaceIfRevision(noop(current), current.revision);
      expect(viaPinned.revision).toBe(current.revision);
      const viaLocked = await store.runLockedWrite((board) => ({
        next: noop(board),
        expectedRevision: board.revision,
      }));
      expect(viaLocked.board.revision).toBe(current.revision);

      const after = await fs.stat(boardPath);
      expect(after.mtimeMs).toBe(before.mtimeMs);
      // A real edit still persists through the same path.
      const edited = await store.mutate((board) => updateBoardItems(board, [{ id, patch: { x: 11 } }], "human"));
      expect(edited.revision).toBe(current.revision + 1);
    } finally {
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("keeps visual-expression fields, connected lines, and deterministic layout modes", () => {
    let board = createEmptyBoard();
    board = addBoardItems(board, [
      {
        type: "rect", x: 0, y: 0, w: 180, h: 100, text: "输入", title: "开始",
        role: "step", variant: "card", z: 2,
        style: { fontSize: 18, fontWeight: "bold", textAlign: "left", fillOpacity: 0.6, radius: 14 },
        author: "ai",
      },
      { type: "rect", x: 260, y: 0, w: 180, h: 100, text: "输出", role: "step", emphasis: "focus", author: "ai" },
    ]);
    const source = board.items[0].id;
    const target = board.items[1].id;
    board = addBoardItem(board, {
      type: "line", x: 180, y: 50, w: 80, h: 0, text: "下一步", shape: "orthogonal",
      startItemId: source, endItemId: target, author: "ai",
    });
    const parsed = parseBoard(JSON.parse(JSON.stringify(board)));
    expect(parsed.items[0]).toMatchObject({ role: "step", variant: "card", z: 2 });
    expect(parsed.items[0].style).toMatchObject({ fontSize: 18, textAlign: "left", fillOpacity: 0.6 });
    expect(parsed.items[2]).toMatchObject({ startItemId: source, endItemId: target });
    const digest = boardVisualDigest(parsed);
    expect(digest.connections[0]).toMatchObject({ from: "开始", to: "输出", label: "下一步" });
    expect(digest.focus).toHaveLength(1);
    expect(digest.readingOrder[0]).toMatchObject({ role: "step", title: "开始" });

    board = layoutBoardItems(board, { mode: "timeline", origin: { x: 100, y: 100 }, gap: 40 }, "ai");
    expect(board.items.find((item) => item.text === "输入")).toMatchObject({ x: 100, y: 100 });
    expect(() => addBoardItem(board, { type: "note", x: 0, y: 0, startItemId: source })).toThrow();
    expect(() => addBoardItem(board, { type: "rect", x: 0, y: 0, style: { fontSize: 200 } })).toThrow();
  });

  it("lays out architecture layers from connected nodes", () => {
    let board = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "source", x: 0, y: 0, w: 180, h: 90, text: "入口", author: "ai" },
      { type: "rect", id: "core", x: 0, y: 0, w: 180, h: 90, text: "核心", author: "ai" },
      { type: "rect", id: "target", x: 0, y: 0, w: 180, h: 90, text: "输出", author: "ai" },
      { type: "line", id: "edge_one", x: 0, y: 0, w: 100, h: 0, text: "读", startItemId: "source", endItemId: "core", author: "ai" },
      { type: "line", id: "edge_two", x: 0, y: 0, w: 100, h: 0, text: "写", startItemId: "core", endItemId: "target", author: "ai" },
    ]);
    board = layoutBoardItems(board, { mode: "architecture", origin: { x: 40, y: 120 }, gap: 48 });
    const source = board.items.find((item) => item.id === "source");
    const core = board.items.find((item) => item.id === "core");
    const target = board.items.find((item) => item.id === "target");
    expect(source).toMatchObject({ x: 40, y: 120 });
    expect(core.x).toBeGreaterThan(source.x);
    expect(target.x).toBeGreaterThan(core.x);
    expect(board.items.find((item) => item.id === "edge_one").w).toBeGreaterThan(0);
  });

  it("builds a bounded semantic diagram from nodes and edges", () => {
    const items = diagramToBoardItems({
      title: "架构",
      subtitle: "语义生成",
      nodes: [
        { id: "a", label: "入口", detail: "Codex / MCP" },
        { id: "b", label: "内核", detail: "Board v1", color: "#b8e0d2" },
        { id: "c", label: "画布", detail: "Excalidraw" },
      ],
      edges: [{ from: "a", to: "b", label: "读" }, { from: "b", to: "c", label: "画" }],
      origin: { x: 40, y: 120 },
    }, "ai");
    expect(items.length).toBeGreaterThan(8);
    expect(items.find((item) => item.id === "a")).toMatchObject({ text: "入口", x: 40, y: 120 });
    expect(items.find((item) => item.id === "b").x).toBeGreaterThan(40);
    expect(items.find((item) => item.id === "a_detail").text).toBe("Codex / MCP");
    expect(items.some((item) => item.type === "line" && item.startItemId === "a" && item.endItemId === "b")).toBe(true);
    expect(() => parseBoard({ ...createEmptyBoard(), items })).not.toThrow();
    expect(() => diagramToBoardItems({ nodes: [{ id: "a", label: "A" }], edges: [{ from: "a", to: "missing" }] })).toThrow();
    expect(() => diagramToBoardItems({
      nodes: [{ id: "duplicate", label: "A" }, { id: "duplicate", label: "B" }],
      edges: [],
    })).toThrow();
    expect(() => diagramToBoardItems({ nodes: [{ id: "diagram_title", label: "Reserved" }], edges: [] })).toThrow();
    expect(() => diagramToBoardItems({
      nodes: Array.from({ length: 49 }, (_, index) => ({ id: `n${index}`, label: `N${index}` })),
      edges: [],
    })).toThrow();
    expect(items.every((item) => typeof item.z === "number")).toBe(true);
  });

  it("keeps edge labels in the legend instead of overlapping detail text", () => {
    const items = diagramToBoardItems({
      title: "可读性",
      nodes: [
        { id: "a", label: "A", detail: "get / show / draw / scan" },
        { id: "b", label: "B", detail: "PANEL_URL" },
      ],
      edges: [{ from: "a", to: "b", label: "HTTP" }],
      origin: { x: 40, y: 140 },
    }, "ai");
    const connectors = items.filter((item) => item.type === "line");
    const legend = items.find((item) => item.id === "diagram_legend");
    // The label lives on the connector itself; the legend keeps a de-duplicated
    // summary so a reader can scan every relationship without hunting arrows.
    expect(connectors.map((item) => item.text)).toEqual(["HTTP"]);
    expect(legend?.text).toContain("HTTP");
  });

  it("keeps cycles and back edges within version 1 bounds", () => {
    const diagram = {
      title: "Cycle",
      nodes: ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, label: id, detail: `${id} detail` })),
      edges: [
        { from: "a", to: "b", label: "one" }, { from: "b", to: "c", label: "two" },
        { from: "c", to: "d", label: "three" }, { from: "c", to: "e", label: "four" },
        { from: "d", to: "f", label: "five" }, { from: "f", to: "a", label: "back" },
      ],
    };
    const items = diagramToBoardItems(diagram, "ai");
    expect(() => parseBoard({ ...createEmptyBoard(), items })).not.toThrow();
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    expect(items.filter((item) => item.type === "line").every((item) => (
      Math.abs(item.w) <= 2000 && Math.abs(item.h) <= 1200 && (item.w !== 0 || item.h !== 0)
    ))).toBe(true);
    expect(new Set(items.filter((item) => item.type === "rect").map((item) => item.x)).size).toBeGreaterThan(2);
  });

  it("routes long semantic edges instead of omitting them", () => {
    const diagram = {
      title: "Long edge",
      nodes: ["a", "b", "c", "d", "e"].map((id, index) => ({ id, label: id, detail: `${id} detail`, column: index === 4 ? 4 : 0, row: index === 4 ? 0 : index })),
      edges: [{ from: "a", to: "e", label: "far" }],
      origin: { x: 40, y: 140 },
    };
    const items = diagramToBoardItems(diagram, "ai");
    const edges = items.filter((item) => item.type === "line");
    const middleNodes = items.filter((item) => ["b", "c", "d"].includes(item.id));
    const legend = items.find((item) => item.id === "diagram_legend");
    // A 16-step chain used to lose 5 of 15 arrows; every requested edge now
    // produces a routed line, bound to the two nodes it connects.
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ startItemId: "a", endItemId: "e" });
    expect(middleNodes).toHaveLength(3);
    expect(legend?.text).toContain("far");
    expect(legend.text.length).toBeLessThanOrEqual(120);
  });

  it("draws a cross-column edge without covering the subtitle", () => {
    const items = diagramToBoardItems({
      title: "Title",
      subtitle: "Long subtitle",
      nodes: ["a", "b", "c", "d"].map((id, index) => ({
        id, label: id, detail: `${id} detail`, column: index,
      })),
      edges: [{ from: "a", to: "d", label: "far" }],
      origin: { x: 40, y: 140 },
    }, "ai");
    const subtitle = items.find((item) => item.id === "diagram_subtitle");
    const frame = items.find((item) => item.id === "diagram_frame");
    const legend = items.find((item) => item.id === "diagram_legend");
    const lines = items.filter((item) => item.type === "line");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ startItemId: "a", endItemId: "d" });
    expect(lines[0].y).toBeGreaterThan(subtitle.y);
    expect(frame.y).toBeLessThan(subtitle.y);
    expect(legend?.text).toContain("far");
    expect(legend.text.length).toBeLessThanOrEqual(120);
  });

  it("architecture layout moves selected nodes without erasing labels", () => {
    let board = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "source", x: 0, y: 0, w: 180, h: 90, text: "Long source label", title: "Source", author: "ai" },
      { type: "rect", id: "core", x: 0, y: 0, w: 180, h: 90, text: "Core", author: "ai" },
      { type: "text", id: "untouched", x: 900, y: 900, w: 120, h: 30, text: "Do not move", author: "human" },
      { type: "line", id: "edge", x: 0, y: 0, w: 100, h: 0, text: "read", startItemId: "source", endItemId: "core", author: "ai" },
    ]);
    board = layoutBoardItems(board, { mode: "architecture", ids: ["source", "core"], origin: { x: 40, y: 120 } });
    expect(board.items.find((item) => item.id === "source")).toMatchObject({ title: "Source", text: "Long source label" });
    expect(board.items.find((item) => item.id === "untouched")).toMatchObject({ x: 900, y: 900 });
    expect(board.items.find((item) => item.id === "edge").text).toBe("read");
  });

  /*
   * A generated diagram carries a frame and a heading beside its cards. Both
   * are furniture: the frame is 800px wide and the heading 760px. Arranging
   * them as cards sized every grid cell to the frame, then moved the frame off
   * the objects it surrounds — its dashed edge cut through the diagram's own
   * title, which reads as a crooked heading. In `architecture` the frame even
   * became a layer-0 node, shifting real cards by 24px and collapsing a
   * connector to zero length, so the whole reflow was rejected with
   * `LINE_WITHOUT_DIRECTION`.
   */
  it("never arranges diagram furniture as content", () => {
    let board = createEmptyBoard();
    board = {
      ...board,
      items: diagramToBoardItems({
        title: "验证板",
        mode: "flow",
        nodes: [{ id: "a", label: "开始" }, { id: "b", label: "中间" }, { id: "c", label: "完成" }],
        edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }],
      }, "ai"),
    };
    const frame = board.items.find((item) => item.id === "diagram_frame");
    const heading = board.items.find((item) => item.id === "diagram_title");
    const headingBefore = { x: heading.x, y: heading.y, w: heading.w, h: heading.h };
    const margins = (snapshot) => {
      const content = snapshot.items.filter((item) => item.type !== "line" && item.id !== "diagram_frame");
      const active = snapshot.items.find((item) => item.id === "diagram_frame");
      return {
        left: Math.min(...content.map((item) => item.x)) - active.x,
        top: Math.min(...content.map((item) => item.y)) - active.y,
        right: active.x + active.w - Math.max(...content.map((item) => item.x + item.w)),
        bottom: active.y + active.h - Math.max(...content.map((item) => item.y + item.h)),
      };
    };
    const before = margins(board);
    for (const mode of ["grid", "row", "column", "timeline", "cluster", "architecture"]) {
      const arranged = layoutBoardItems(board, { mode, origin: { x: 40, y: 120 } }, "ai");
      const headingAfter = arranged.items.find((item) => item.id === "diagram_title");
      /*
       * The frame's size may change — `column` stacks three cards down one
       * axis, so the box has to grow — but it must keep hugging its content at
       * the same margins. Leaving it fixed is the hollow-rectangle bug the
       * card-shaped arrangement produced; treating it as content is what made
       * the dashed edge cut through the title.
       */
      expect({ mode, margins: margins(arranged) }).toEqual({ mode, margins: before });
      expect({ mode, heading: { x: headingAfter.x, y: headingAfter.y, w: headingAfter.w, h: headingAfter.h } })
        .toEqual({ mode, heading: headingBefore });
      // Every arrow still has a direction, so the arrangement keeps a valid board.
      for (const line of arranged.items.filter((item) => item.type === "line")) {
        expect(Math.abs(line.w) + Math.abs(line.h), `${mode}: ${line.id} lost its direction`).toBeGreaterThan(0);
      }
    }
    expect(frame.w).toBeGreaterThan(0);
  });

  it("rejects malformed extended objects", () => {
    let board = createEmptyBoard();
    expect(() => addBoardItem(board, { type: "stroke", x: 0, y: 0, points: [{ x: 0, y: 0 }] })).toThrow();
    expect(() => addBoardItem(board, { type: "image", x: 0, y: 0, src: "https://example.com/a.png" })).toThrow();
    expect(() => addBoardItem(board, { type: "line", x: 0, y: 0, w: 10, h: 0, shape: "loop" })).toThrow();
  });

  it("updates, removes, revalidates, and persists independently", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-board-store-"));
    try {
      const store = new BoardStore(outputDir);
      await store.init();
      const created = addBoardItem(store.get(), { type: "text", x: 10, y: 20, text: "draft" });
      await store.replace(created);
      const id = created.items[0].id;
      await store.replace(updateBoardItem(store.get(), id, { text: "final" }));
      const reload = new BoardStore(outputDir);
      await reload.init();
      expect(reload.get().items[0].text).toBe("final");
      const removed = removeBoardItem(reload.get(), id);
      expect(removed.items.some((item) => item.id === id)).toBe(false);
      expect(() => addBoardNote(removed, { author: "ai", body: "orphan", itemId: id })).toThrow();
    } finally {
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("records the author of the latest visual edit", () => {
    let board = addBoardItem(createEmptyBoard(), { type: "note", x: 0, y: 0, text: "AI note", author: "ai" });
    const id = board.items[0].id;
    board = updateBoardItem(board, id, { text: "person edited" });
    expect(board.items[0]).toMatchObject({ text: "person edited", author: "human" });
    board = updateBoardItem(board, id, { text: "AI revised" }, "ai");
    expect(board.items[0]).toMatchObject({ text: "AI revised", author: "ai" });
    expect(boardCopyText(board)).toContain("AI revised · ai");
  });

  it("reloads a newer board written by another process", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-board-sync-"));
    try {
      const writer = new BoardStore(outputDir);
      const reader = new BoardStore(outputDir);
      await writer.init();
      await reader.init();
      const written = await writer.mutate((current) => addBoardItem(current, {
        type: "note", x: 10, y: 20, text: "from another agent",
      }));
      const observed = await reader.snapshot();
      expect(observed.revision).toBe(written.revision);
      expect(observed.items.some((item) => item.text === "from another agent")).toBe(true);
    } finally {
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("starts new boards empty and rejects stale writes", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-board-cas-"));
    try {
      const store = new BoardStore(outputDir);
      await store.init();
      const initial = await store.snapshot();
      expect(initial.title).toContain("和 AI");
      expect(initial.items.length).toBe(0);
      expect(initial.notes.length).toBe(0);
      expect(initial.revision).toBe(1);

      const stale = addBoardItem(initial, { type: "note", x: 900, y: 0, text: "stale" });
      await store.mutate((current) => addBoardItem(current, { type: "note", x: 900, y: 120, text: "newer" }));
      await expect(store.replaceIfRevision(stale, initial.revision)).rejects.toBeInstanceOf(BoardRevisionConflictError);
      const current = await store.snapshot();
      expect(current.items.some((item) => item.text === "newer")).toBe(true);
      expect(current.items.some((item) => item.text === "stale")).toBe(false);
    } finally {
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("serializes simultaneous human-style writes", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-board-lock-"));
    try {
      const store = new BoardStore(outputDir);
      await store.init();
      await Promise.all(Array.from({ length: 6 }, (_, index) => store.mutate((current) =>
        addBoardItem(current, { type: "text", x: index * 20, y: 0, text: `item ${index}` }))));
      const current = await store.snapshot();
      expect(current.items.filter((item) => /^item \d$/.test(item.text))).toHaveLength(6);
      expect(current.revision).toBe(7);
    } finally {
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("serializes simultaneous writes from independent board stores", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-board-process-lock-"));
    try {
      const stores = Array.from({ length: 6 }, () => new BoardStore(outputDir));
      await Promise.all(stores.map((store) => store.init()));
      await Promise.all(stores.map((store, index) => store.mutate((current) =>
        addBoardItem(current, { type: "text", x: index * 20, y: 0, text: `process ${index}` }))));
      const current = await stores[0].snapshot();
      expect(current.items.filter((item) => /^process \d$/.test(item.text))).toHaveLength(6);
      expect(current.revision).toBe(7);
    } finally {
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("recovers from a stale board lock without losing state", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-board-stale-lock-"));
    try {
      const store = new BoardStore(outputDir);
      await store.init();
      const initial = await store.snapshot();
      const lockFile = path.join(outputDir, ".doodle", "board.json.lock");
      await fs.writeFile(lockFile, `${process.pid}\n`, "utf8");
      await fs.utimes(lockFile, new Date(0), new Date(0));
      const current = await store.mutate((board) =>
        addBoardItem(board, { type: "text", x: 10, y: 20, text: "after stale lock" }));
      expect(current.revision).toBe(initial.revision + 1);
      expect(current.items.some((item) => item.text === "after stale lock")).toBe(true);
      expect(await fs.access(lockFile).then(() => true, () => false)).toBe(false);
    } finally {
      await fs.rm(outputDir, { recursive: true, force: true });
    }
  });

  it("rejects out-of-range input instead of silently clamping it", () => {
    // Clamping moved x=999999 to x=100000 and shrank a 99999-wide box to 2000,
    // then reported success, so the caller's coordinates never matched what
    // landed on the board.
    const base = createEmptyBoard();

    expect(() => addBoardItems(base, [
      { type: "rect", x: 999999, y: 0, w: 200, h: 100, text: "far" },
    ])).toThrow(/must be within/);

    expect(() => addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 99999, h: 100, text: "wide" },
    ])).toThrow(/must not exceed/);

    expect(() => addBoardItems(base, [
      { type: "text", x: 10, y: 10, w: 100, h: 24, text: "x".repeat(2000) },
    ])).toThrow(/text must not exceed/);

    expect(() => addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 100, h: 100, text: "a", color: "red" },
    ])).toThrow(/color must be a six-digit hex/);

    expect(() => addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 100, h: 100, text: "a", author: "me" },
    ])).toThrow(/author must be human or ai/);
  });

  it("rejects an explicit size below the floor instead of silently raising it", () => {
    // `Math.max(MIN_SHAPE_SIZE, w)` turned an explicit `w: 12` into 16 and
    // reported success, so the caller's request and the board disagreed. Only
    // an omitted size still earns a default.
    const base = createEmptyBoard();

    expect(() => addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 12, h: 100, text: "narrow" },
    ])).toThrow(/w must be at least 16/);

    expect(() => addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 100, h: 12, text: "short" },
    ])).toThrow(/h must be at least 16/);

    const filled = addBoardItems(base, [{ type: "rect", x: 10, y: 10, text: "defaults" }]);
    expect(filled.items[0].w).toBeGreaterThanOrEqual(16);
  });

  it("rejects an overlong title and group id instead of truncating them", () => {
    // `slice(0, MAX_TITLE)` dropped the tail of a 121-character heading and
    // still reported success, so the caller believed the whole title landed.
    // A bound is a bound whether it is geometry or text.
    const base = createEmptyBoard();

    expect(() => addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 160, h: 90, text: "ok", title: "t".repeat(121) },
    ])).toThrow(/title is 121 characters/);

    expect(() => addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 160, h: 90, text: "ok", groupId: "g".repeat(81) },
    ])).toThrow(/groupId is 81 characters/);

    // At the limit still lands, and keeps every character.
    const exact = addBoardItems(base, [
      { type: "rect", x: 10, y: 10, w: 160, h: 90, text: "ok", title: "t".repeat(120) },
    ]);
    expect(exact.items[0].title).toHaveLength(120);
  });

  it("still fills defaults for omitted fields", () => {
    // Only missing values get defaults; explicit nonsense must fail.
    const board = addBoardItems(createEmptyBoard(), [
      { type: "rect", x: 10, y: 10, text: "defaults" },
    ]);
    expect(board.items[0]).toMatchObject({ w: 180, h: 120, author: "human" });
  });
});

describe("read-only project scan", () => {
  it("returns bounded relative paths and evidence without writing files", async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-scan-"));
    try {
      await fs.mkdir(path.join(workspace, "src"));
      await fs.writeFile(path.join(workspace, "README.md"), "# Demo\n", "utf8");
      await fs.writeFile(path.join(workspace, "src", "main.ts"), "export function main() {}\n", "utf8");
      await fs.writeFile(path.join(workspace, ".env"), "SECRET=never-export\n", "utf8");
      await fs.writeFile(path.join(workspace, "src", "config.ts"), "export const apiKey = 'sk-live-abcdef123456';\n", "utf8");
      const snapshot = await scanProject(workspace, { maxDepth: 2, maxFiles: 20 });
      expect(snapshot).toMatchObject({ version: 1, readOnly: true, writes: "none" });
      expect(snapshot.files.map((file) => file.path)).toContain("README.md");
      expect(snapshot.files.map((file) => file.path)).toContain("src/main.ts");
      expect(snapshot.files.map((file) => file.path)).not.toContain(".env");
      expect(snapshot.evidence.some((item) => item.path === "src/main.ts" && item.kind === "definition")).toBe(true);
      expect(JSON.stringify(snapshot)).not.toContain("never-export");
      expect(JSON.stringify(snapshot)).not.toContain("sk-live-abcdef123456");
      expect(snapshot.evidence.some((item) => item.excerpt.includes("apiKey"))).toBe(false);
    } finally {
      await fs.rm(workspace, { recursive: true, force: true });
    }
  });
});
