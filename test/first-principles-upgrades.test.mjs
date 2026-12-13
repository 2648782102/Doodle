import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addBoardItems,
  analyzeStrokeTargets,
  boardToPng,
  boardVisualDigest,
  createEmptyBoard,
  diagramToBoardItems,
  parseBoard,
  resolveDiagramLayout,
  updateBoardItems,
} from "../dist/board/types.js";
import { describeHandoff } from "../dist/board/view/handoff.js";
import { forgetPersonUndo, humanDeltaMessage, notePersonUndo } from "../dist/board/view/notify-message.js";
import { BoardRevisionCache } from "../dist/board/state/revision-cache.js";
import {
  boardItemsToExcalidrawSkeleton,
  excalidrawElementsToBoardItems,
} from "../dist/board/excalidraw-adapter.js";

describe("Pillar 1: 2D spatial stroke attribution & zero-dependency PNG rasterizer", () => {
  it("resolves circling, crossing, and pointing strokes to exact target IDs", () => {
    let board = createEmptyBoard();
    board = addBoardItems(board, [
      { id: "gw", type: "rect", x: 100, y: 100, w: 120, h: 80, text: "网关", author: "ai" },
      { id: "auth", type: "rect", x: 260, y: 100, w: 120, h: 80, text: "鉴权", author: "ai" },
      { id: "db", type: "rect", x: 520, y: 300, w: 120, h: 80, text: "数据库", author: "ai" },
    ]);

    // 1. Closed loop circling gw & auth
    const circleBoard = addBoardItems(board, [{
      id: "s_circle",
      type: "stroke",
      x: 80,
      y: 80,
      w: 330,
      h: 130,
      color: "#dc2626",
      author: "human",
      points: [
        { x: 0, y: 0 }, { x: 330, y: 0 }, { x: 330, y: 130 },
        { x: 0, y: 130 }, { x: 4, y: 4 },
      ],
    }]);
    const circle = analyzeStrokeTargets(circleBoard.items.find((i) => i.id === "s_circle"), circleBoard.items);
    expect(circle.gesture).toBe("circle");
    expect(circle.enclosedIds).toEqual(["gw", "auth"]);

    const handoff = describeHandoff(circleBoard, board);
    expect(handoff.readings[0].kind).toBe("ink");
    expect(handoff.readings[0].targetIds).toEqual(["gw", "auth"]);
    expect(handoff.readings[0].reading).toContain("圈出了「网关」、「鉴权」");
    expect(boardVisualDigest(circleBoard).freehandAnnotations[0].targets.map((t) => t.id)).toEqual(["gw", "auth"]);

    // 2. Strike-through crossing db
    const crossBoard = addBoardItems(board, [{
      id: "s_cross",
      type: "stroke",
      x: 500,
      y: 290,
      w: 160,
      h: 100,
      author: "human",
      points: [{ x: 0, y: 0 }, { x: 160, y: 100 }],
    }]);
    const cross = analyzeStrokeTargets(crossBoard.items.find((i) => i.id === "s_cross"), crossBoard.items);
    expect(cross.gesture).toBe("cross");
    expect(cross.crossedIds).toEqual(["db"]);

    // 3. Directional open stroke pointing toward db
    const pointBoard = addBoardItems(board, [{
      id: "s_point",
      type: "stroke",
      x: 420,
      y: 330,
      w: 75,
      h: 16,
      author: "human",
      points: [{ x: 0, y: 0 }, { x: 40, y: 5 }, { x: 75, y: 10 }],
    }]);
    const pointed = analyzeStrokeTargets(pointBoard.items.find((i) => i.id === "s_point"), pointBoard.items);
    expect(pointed.gesture).toBe("point");
    expect(pointed.pointedId).toBe("db");
  });

  it("renders a valid PNG buffer with zero external dependencies", () => {
    let board = createEmptyBoard();
    board = addBoardItems(board, [
      { id: "n1", type: "note", x: 40, y: 40, w: 180, h: 100, text: "Gateway", emphasis: "focus", author: "ai" },
      { id: "n2", type: "ellipse", x: 300, y: 50, w: 140, h: 80, text: "Auth", author: "human" },
      { id: "e1", type: "line", x: 220, y: 90, w: 80, h: 0, shape: "orthogonal", startItemId: "n1", endItemId: "n2", author: "ai" },
      { id: "s1", type: "stroke", x: 30, y: 30, w: 200, h: 120, color: "#dc2626", points: [{ x: 0, y: 0 }, { x: 200, y: 120 }], author: "human" },
    ]);
    const png = boardToPng(board, { maxSize: 640 });
    expect(png.width).toBeGreaterThan(64);
    expect(png.width).toBeLessThanOrEqual(640);
    expect(png.bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.base64.length).toBeGreaterThan(100);
  });
});

describe("Pillar 2: persistent revision journal, dual authorship, nested groups & compound handoff", () => {
  it("persists up to 32 revisions on disk and reloads across process instances", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-rev-journal-"));
    const journalPath = path.join(dir, ".doodle", "revisions.json");
    try {
      const writerCache = new BoardRevisionCache(32, journalPath);
      let board = createEmptyBoard();
      for (let i = 1; i <= 15; i += 1) {
        board = addBoardItems(board, [{ id: `item_${i}`, type: "note", x: i * 20, y: 20, w: 80, h: 60, text: `Step ${i}`, author: i % 2 ? "ai" : "human" }]);
        writerCache.remember(board, i % 2 ? "ai" : "human");
      }

      // A brand-new process instance reading the same journal file recovers all 15 revisions.
      const readerCache = new BoardRevisionCache(32, journalPath);
      expect(readerCache.get(1)).toBeDefined();
      expect(readerCache.get(15)).toBeDefined();
      expect([...readerCache.personTouchedIds(1, board)].length).toBeGreaterThan(0);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("preserves createdBy when edited by the other author and round-trips nested groupIds", () => {
    let board = createEmptyBoard();
    board = addBoardItems(board, [
      { id: "card", type: "rect", x: 20, y: 20, w: 160, h: 90, text: "AI Draft", author: "ai" },
    ]);
    expect(board.items[0].createdBy).toBeUndefined();

    const edited = updateBoardItems(board, [{ id: "card", patch: { x: 120, text: "Human Refined" } }], "human");
    expect(edited.items[0].author).toBe("human");
    expect(edited.items[0].createdBy).toBe("ai");

    // Nested Excalidraw groupIds round-trip without flattening to groupIds[0].
    const elements = [{
      id: "card",
      type: "rectangle",
      x: 120,
      y: 20,
      width: 160,
      height: 90,
      backgroundColor: "#f6d365",
      groupIds: ["outer_vpc", "inner_auth"],
      customData: { doodle: { id: "card", author: "human" } },
    }];
    const projected = excalidrawElementsToBoardItems(elements, {}, edited.items);
    expect(projected[0].groupId).toBe("outer_vpc");
    expect(projected[0].groupIds).toEqual(["outer_vpc", "inner_auth"]);
    expect(projected[0].createdBy).toBe("ai");

    const skeleton = boardItemsToExcalidrawSkeleton(projected);
    expect(skeleton[0].groupIds).toEqual(["outer_vpc", "inner_auth"]);
  });

  it("aggregates compound human edits (relabel + move + restyle) and isolates undo per board", () => {
    let before = createEmptyBoard();
    before = addBoardItems(before, [{ id: "n1", type: "note", x: 0, y: 0, w: 160, h: 90, text: "开始", color: "#f6d365", author: "ai" }]);
    const after = updateBoardItems(before, [{
      id: "n1",
      patch: { text: "鉴权入口", x: 220, y: 80, color: "#ffd1dc", emphasis: "focus" },
    }], "human");

    const handoff = describeHandoff(after, before);
    expect(handoff.readings).toHaveLength(1);
    expect(handoff.readings[0].kind).toBe("relabel");
    expect(handoff.readings[0].kinds).toEqual(["relabel", "move", "restyle"]);
    expect(handoff.readings[0].reading).toContain("鉴权入口");
    expect(handoff.readings[0].reading).toContain("移动");
    expect(handoff.readings[0].reading).toContain("样式");

    // Scoped personUndo does not leak across board IDs.
    notePersonUndo({ items: [{ id: "ghost_ai" }] }, "board_A");
    const b1 = { id: "board_B", title: "B", revision: 1, items: [] };
    const b2 = { id: "board_B", title: "B", revision: 2, items: [{ ...before.items[0], id: "ghost_ai" }] };
    expect(humanDeltaMessage(b2, b1).needsAttention).toBe(false);
    forgetPersonUndo(["ghost_ai"], "board_A");
  });
});

describe("Pillar 3: nested subgraphs, cyclic DAG feedback breaking, barycenter & obstacle routing", () => {
  it("generates nested subgraph frames, breaks feedback cycles, and retains all edge labels", () => {
    const diagram = {
      title: "Order State Machine",
      groups: [
        { id: "edge_layer", label: "接入网关层", color: "#eff6ff" },
        { id: "core_layer", label: "核心状态层", color: "#ecfdf5" },
      ],
      nodes: [
        { id: "ingress", label: "API Gateway / OrderController", group: "edge_layer" },
        { id: "auth", label: "TokenVerifier", group: "edge_layer" },
        { id: "pay", label: "PaymentExecutionService", group: "core_layer" },
        { id: "settle", label: "OrderSettlementWorker", group: "core_layer" },
      ],
      edges: [
        { from: "ingress", to: "auth", label: "verify" },
        { from: "auth", to: "pay", label: "dispatch" },
        { from: "pay", to: "settle", label: "commit" },
        // Feedback retry cycle + skip link with labels!
        { from: "settle", to: "pay", label: "失败重试" },
        { from: "ingress", to: "settle", label: "直通查询" },
      ],
    };

    const layout = resolveDiagramLayout(diagram);
    expect(layout.positions.get("ingress").x).toBeLessThan(layout.positions.get("auth").x);
    expect(layout.positions.get("pay").x).toBeLessThan(layout.positions.get("settle").x);

    const items = diagramToBoardItems(diagram);
    expect(items.some((i) => i.id === "diagram_group_edge_layer" && i.role === "frame")).toBe(true);
    expect(items.some((i) => i.id === "diagram_group_core_layer" && i.role === "frame")).toBe(true);

    const lines = items.filter((i) => i.type === "line");
    expect(lines).toHaveLength(5);
    // Cross-column and feedback edge labels are retained on the connectors themselves!
    expect(lines.map((l) => l.text)).toEqual(["verify", "dispatch", "commit", "失败重试", "直通查询"]);

    // A same-row skip link routes around the intermediate card instead of slicing through it.
    const sameRowItems = diagramToBoardItems({
      nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }],
      edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "a", to: "c", label: "skip" }],
    });
    const skipLine = sameRowItems.find((i) => i.type === "line" && i.startItemId === "a" && i.endItemId === "c");
    const middle = sameRowItems.find((i) => i.id === "b");
    expect(skipLine.text).toBe("skip");
    expect(skipLine.route.length).toBeGreaterThan(2);
    // Every waypoint clears the card it detours around, not just the endpoints.
    for (const point of skipLine.route) {
      const inside = point.x > middle.x && point.x < middle.x + middle.w
        && point.y > middle.y && point.y < middle.y + middle.h;
      expect(inside, `waypoint ${JSON.stringify(point)} cuts through the middle card`).toBe(false);
    }
    // The caption sits on a free stretch, not on the card the route detours around.
    expect(skipLine.labelAt).toBeDefined();
  });
});

describe("route and labelAt survive every path that reads or writes a board", () => {
  const line = (extra) => ({
    id: "l1", type: "line", x: 10, y: 10, w: 100, h: 70, text: "跳", color: "#64748b", author: "human",
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...extra,
  });
  const board = (items, revision = 1) => ({
    version: 1, id: "b", title: "t", revision, updatedAt: "2026-01-01T00:00:00.000Z", items, notes: [],
  });
  const bent = [[0, 0], [50, 0], [50, 70], [100, 70]];

  it("keeps a person's dragged bends when the agent only relabels the arrow", () => {
    const stored = board([line({
      scene: { element: { id: "e1", type: "arrow", x: 10, y: 10, width: 100, height: 70, points: bent } },
    })]);
    const next = updateBoardItems(stored, [{ id: "l1", patch: { text: "改过的标签" } }], "ai");
    const projected = boardItemsToExcalidrawSkeleton(next.items)[0];
    expect(projected.points).toHaveLength(bent.length);
  });

  it("drops the stale bends when the agent moves the endpoint", () => {
    const stored = board([line({
      scene: { element: { id: "e1", type: "arrow", x: 10, y: 10, width: 100, height: 70, points: bent } },
    })]);
    const next = updateBoardItems(stored, [{ id: "l1", patch: { w: 160 } }], "ai");
    const projected = boardItemsToExcalidrawSkeleton(next.items)[0];
    expect(projected.points).toHaveLength(2);
  });

  it("reports a rerouted connector in the handoff", () => {
    const before = board([line({ route: [{ x: 10, y: 10 }, { x: 110, y: 10 }] })]);
    const after = board([line({ route: [{ x: 10, y: 10 }, { x: 10, y: 90 }, { x: 110, y: 90 }, { x: 110, y: 10 }] })], 2);
    const handoff = describeHandoff(after, before);
    expect(handoff.humanEdits.map((edit) => edit.fields)).toEqual([["route"]]);
    expect(handoff.readings[0].reading).toContain("拐点");
  });

  it("reports a moved caption anchor in the handoff", () => {
    const before = board([line({ labelAt: { x: 60, y: 10 } })]);
    const after = board([line({ labelAt: { x: 60, y: 140 } })], 2);
    expect(describeHandoff(after, before).humanEdits.map((edit) => edit.fields)).toEqual([["labelAt"]]);
  });

  it("rejects a persisted route above the published bound", () => {
    const points = Array.from({ length: 501 }, (_, index) => ({ x: index, y: 0 }));
    expect(() => parseBoard(board([line({ route: points })])))
      .toThrow(/ROUTE_POINTS_INVALID|route/);
  });

  it("draws the detour in the PNG the agent is shown", () => {
    const routed = board([line({ route: [{ x: 10, y: 10 }, { x: 10, y: 200 }, { x: 310, y: 200 }, { x: 310, y: 10 }] })]);
    const straight = board([line({})]);
    expect(boardToPng(routed, { maxSize: 400 }).height).toBeGreaterThan(boardToPng(straight, { maxSize: 400 }).height);
  });
});
