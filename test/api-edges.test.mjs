import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BoardHttpServer } from "../dist/board/http/server.js";
import { BoardLibrary } from "../dist/board/library.js";
import { BoardRevisionCache } from "../dist/board/state/revision-cache.js";
import { BoardStore } from "../dist/board/state/store.js";
import { boardToSvg } from "../dist/board/svg/render.js";
import {
  addBoardItems,
  createEmptyBoard,
  diagramToBoardItems,
  placeDiagramBeside,
  updateBoardItem,
} from "../dist/board/types.js";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-api-edges-"));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const outputDir = path.join(tempDir, "output");
const store = new BoardStore(outputDir);
await store.init();
const preview = new BoardHttpServer(store, {
  previewHost: "127.0.0.1",
  previewPort: port,
  outputDir,
  workspaceRoot: tempDir,
  cwd: tempDir,
}, new BoardRevisionCache());
await preview.start();
const token = preview.panelToken;

afterAll(async () => {
  await preview.stop().catch(() => {});
  await fs.rm(tempDir, { recursive: true, force: true });
});

async function call(pathname, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-AI-Draw-Token": token,
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: response.status, json };
}

describe("HTTP edge cases from the live stress test", () => {
  it("reads another saved board without replacing the active one", async () => {
    const created = await call("/api/board/library", {
      method: "POST",
      body: { confirmedBy: "human", action: { type: "create", name: "另一张", switchTo: false } },
    });
    expect(created.status).toBe(200);
    const otherId = created.json.index.boards.find((entry) => entry.name === "另一张").id;
    const before = await call("/api/board");
    const read = await call("/api/board/library", {
      method: "POST",
      body: { confirmedBy: "human", action: { type: "get", id: otherId } },
    });
    expect(read.status).toBe(200);
    expect(read.json.exportBoard.id).toBe(otherId);
    expect(read.json.board.id).toBe(before.json.id);
    expect(read.json.board.revision).toBe(before.json.revision);
    const exported = await call("/api/board/library", {
      method: "POST",
      body: { confirmedBy: "human", action: { type: "export", id: otherId } },
    });
    expect(exported.status).toBe(200);
    expect(exported.json.exportBoard.id).toBe(otherId);
    expect((await call("/api/board")).json.revision).toBe(before.json.revision);
  });

  it("rejects a non-numeric If-Match-Revision", async () => {
    const rejected = await call("/api/board/items", {
      method: "POST",
      headers: { "If-Match-Revision": "abc" },
      body: { confirmedBy: "human", item: { type: "note", x: 10, y: 10, w: 80, h: 40, text: "x" } },
    });
    expect(rejected.status).toBe(400);
    expect(rejected.json.error).not.toMatch(/NaN/);
    expect(rejected.json.code).toBe("INVALID_REVISION");
  });

  it("refuses to turn a card into an arrow", async () => {
    const added = await call("/api/board/items", {
      method: "POST",
      body: { confirmedBy: "human", item: { id: "card", type: "rect", x: 40, y: 40, w: 120, h: 80, text: "卡" } },
    });
    expect(added.status).toBe(200);
    const patched = await call("/api/board/items/card", {
      method: "PATCH",
      body: { confirmedBy: "human", patch: { type: "line" } },
    });
    expect(patched.status).toBe(400);
    expect(patched.json.code).toBe("TYPE_CHANGE_FORBIDDEN");
    const board = await call("/api/board");
    expect(board.json.items.find((item) => item.id === "card").type).toBe("rect");
  });

  it("moves a bound arrow with its card and drops the arrow when the card is deleted", async () => {
    const drawn = await call("/api/board/diagram", {
      method: "POST",
      body: {
        confirmedBy: "human",
        diagram: { replace: true, nodes: [{ id: "p", label: "P" }, { id: "q", label: "Q" }], edges: [{ from: "p", to: "q" }] },
      },
    });
    expect(drawn.status).toBe(200);
    const before = drawn.json.board.items.find((item) => item.type === "line");
    const moved = await call("/api/board/items/p", {
      method: "PATCH",
      body: { confirmedBy: "human", patch: { x: 40, y: 900 } },
    });
    expect(moved.status).toBe(200);
    const arrow = moved.json.board.items.find((item) => item.id === before.id);
    expect(arrow.y).not.toBe(before.y);
    const deleted = await call("/api/board/items/p", {
      method: "DELETE",
      body: { confirmedBy: "human" },
    });
    expect(deleted.status).toBe(200);
    expect(deleted.json.board.items.some((item) => item.id === before.id)).toBe(false);
  });

  it("places an appended diagram beside existing objects and names truncated labels", async () => {
    await call("/api/board/diagram", {
      method: "POST",
      body: { confirmedBy: "human", diagram: { replace: true, nodes: [{ id: "a", label: "A" }], edges: [] } },
    });
    const appended = await call("/api/board/diagram", {
      method: "POST",
      body: {
        confirmedBy: "human",
        diagram: {
          nodes: [{ id: "b", label: "这是一段超过四十八个字符的超长说明文字，用来验证扩容后的节点标题上限仍会诚实报告截断信息而不静默丢字" }],
          edges: [],
        },
      },
    });
    expect(appended.status).toBe(200);
    const first = appended.json.board.items.find((item) => item.id === "a");
    const second = appended.json.board.items.find((item) => item.id === "b");
    expect(second.x).toBeGreaterThan(first.x + first.w);
    expect(appended.json.truncated).toEqual([{ id: "b", field: "label", limit: 48 }]);
  });

  it("paints light ink on a dark card in the SVG preview", () => {
    const board = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "dark", x: 0, y: 0, w: 180, h: 80, text: "深", color: "#1e1e1e", author: "human" },
    ]);
    const svg = boardToSvg(board);
    expect(svg).not.toContain('fill="#1e1e1e">深');
    expect(svg).toContain('fill="#e8eeea"');
  });

  it("moves a bound arrow when the card moves through the model", () => {
    let board = addBoardItems(createEmptyBoard(), [
      { type: "rect", id: "p", x: 40, y: 120, w: 190, h: 90, text: "P", author: "human" },
      { type: "rect", id: "q", x: 300, y: 120, w: 190, h: 90, text: "Q", author: "human" },
      {
        type: "line", id: "e", x: 230, y: 165, w: 70, h: 0, startItemId: "p", endItemId: "q", author: "human",
        scene: { element: { id: "e", x: 230, y: 165, width: 70, height: 0, points: [[0, 0], [70, 0]] } },
      },
    ]);
    board = updateBoardItem(board, "p", { y: 900 });
    const arrow = board.items.find((item) => item.id === "e");
    expect(arrow.y).toBeGreaterThan(400);
    expect(arrow.scene?.element?.points?.[1]).toEqual([arrow.w, arrow.h]);
  });

  it("does not overlap when placeDiagramBeside is given existing cards", () => {
    const first = diagramToBoardItems({ nodes: [{ id: "a", label: "A" }], edges: [] });
    const placed = placeDiagramBeside({ nodes: [{ id: "b", label: "B" }], edges: [] }, first);
    const second = diagramToBoardItems(placed);
    expect(second.find((item) => item.id === "b").x).toBeGreaterThan(first.find((item) => item.id === "a").x);
  });
});
