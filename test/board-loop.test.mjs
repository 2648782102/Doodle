/**
 * The human↔AI loop, without a model.
 *
 * CI cannot call a paid API on every pull request. This suite is the stand-in:
 * the AI draws through `draw_board`, a person is the Excalidraw projection
 * (a sticky note, an arrow aimed at a label, a freehand stroke), `get_board`
 * must describe those as relations, and a second `draw_board` answers on the
 * same board. The optional live model check is `npm run eval:board-loop`.
 */

import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { boardItemsFromExcalidrawBoard } from "../dist/board/excalidraw-adapter.js";
import { humanDeltaMessage } from "../dist/board/view/notify-message.js";

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-loop-"));

afterAll(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function textOf(result) {
  return result.content.map((part) => part.text ?? "").join("\n");
}

describe("human ↔ AI board loop", () => {
  it("reads a note, a bound arrow, and ink, then lets the AI answer on the same board", async () => {
    const port = await freePort();
    const transport = new StdioClientTransport({
      command: "node",
      args: ["dist/index.js"],
      env: {
        ...process.env,
        PREVIEW_PORT: String(port),
        LOG_LEVEL: "error",
        OUTPUT_DIR: tempDir,
        DOODLE_WORKSPACE_ROOT: process.cwd(),
      },
    });
    const client = new Client({ name: "doodle-loop", version: "1.0.0" });
    await client.connect(transport);
    try {
      const drawn = await client.callTool({
        name: "draw_board",
        arguments: {
          author: "ai",
          items: [
            { type: "rect", x: 40, y: 80, w: 160, h: 90, text: "需求" },
            { type: "rect", x: 360, y: 80, w: 160, h: 90, text: "评审" },
          ],
        },
      });
      const aiBoard = drawn.structuredContent;
      const need = aiBoard.items.find((item) => item.text === "需求");
      const review = aiBoard.items.find((item) => item.text === "评审");
      expect(need?.id).toBeTruthy();
      expect(review?.id).toBeTruthy();

      const panel = textOf(await client.callTool({
        name: "get_board",
        arguments: { include_guide: false },
      })).match(/PANEL_URL: (http:\/\/127\.0\.0\.1:\d+\/)/)?.[1];
      expect(panel).toBeTruthy();
      const html = await fetch(panel).then((response) => response.text());
      const token = html.match(/const PANEL_TOKEN = "([^"]+)"/)?.[1];
      expect(token).toBeTruthy();
      const live = await fetch(`${panel}api/board`).then((response) => response.json());

      const card = (item) => ({
        id: item.id,
        type: "rectangle",
        x: item.x,
        y: item.y,
        width: item.w,
        height: item.h,
        backgroundColor: item.color,
      });
      const label = (item) => ({
        id: `${item.id}_text`,
        type: "text",
        containerId: item.id,
        x: item.x + 8,
        y: item.y + 20,
        width: item.w - 16,
        height: 40,
        text: item.text,
      });
      const scene = [
        card(need),
        label(need),
        card(review),
        label(review),
        {
          id: "sticky",
          type: "rectangle",
          x: 40,
          y: 240,
          width: 210,
          height: 120,
          backgroundColor: "#f6d365",
          customData: { doodle: { boardType: "note", author: "human", color: "#f6d365" } },
        },
        {
          id: "sticky_text",
          type: "text",
          containerId: "sticky",
          x: 50,
          y: 280,
          width: 180,
          height: 40,
          text: "先问缓存",
        },
        {
          id: "link",
          type: "arrow",
          x: 200,
          y: 125,
          width: 160,
          height: 0,
          points: [[0, 0], [160, 0]],
          startBinding: { elementId: `${need.id}_text` },
          endBinding: { elementId: `${review.id}_text` },
        },
        {
          id: "ink",
          type: "freedraw",
          x: 40,
          y: 400,
          width: 80,
          height: 16,
          strokeColor: "#1e1e1e",
          points: [[0, 0], [40, 12], [80, 0]],
        },
      ];
      const projected = boardItemsFromExcalidrawBoard(live, scene);
      const saved = await fetch(`${panel}api/board/batch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AI-Draw-Token": token,
          "If-Match-Revision": String(live.revision),
        },
        body: JSON.stringify({
          confirmedBy: "human",
          items: projected.items.filter((item) => !live.items.some((existing) => existing.id === item.id)),
          updates: [],
          remove_ids: [],
        }),
      });
      const savedBody = await saved.json();
      expect(saved.status, JSON.stringify(savedBody)).toBe(200);

      const delta = await client.callTool({
        name: "get_board",
        arguments: { since_revision: aiBoard.revision, include_guide: false },
      });
      const handoff = textOf(delta);
      expect(handoff).toContain("HANDOFF_READINGS:");
      expect(handoff).toContain("先问缓存");
      expect(handoff).toContain("需求");
      expect(handoff).toContain("评审");
      expect(handoff).toMatch(/箭头/);
      expect(handoff).toContain("手写");
      expect(handoff).not.toContain("新增了「line」");
      expect(handoff).not.toContain("新增了「stroke」");

      const notice = humanDeltaMessage(savedBody.board, aiBoard);
      expect(notice.needsAttention).toBe(true);
      expect(notice.text).toContain("sticky · ");
      expect(notice.text).toContain("先问缓存");
      expect(notice.text).toContain("需求");
      expect(notice.text).toContain("评审");
      expect(notice.text).toMatch(/箭头/);
      expect(notice.text).toContain("手写");
      expect(notice.text.length).toBeLessThan(1800);
      expect(notice.text).not.toContain("\"scene\"");

      const reply = await client.callTool({
        name: "draw_board",
        arguments: {
          author: "ai",
          items: [{ type: "note", x: 400, y: 240, w: 200, h: 100, text: "缓存放在评审前" }],
        },
      });
      const after = reply.structuredContent.items;
      expect(after.some((item) => item.type === "note" && item.text === "先问缓存")).toBe(true);
      expect(after.some((item) => item.type === "line" && item.startItemId === need.id && item.endItemId === review.id)).toBe(true);
      expect(after.some((item) => item.type === "stroke")).toBe(true);
      expect(after.some((item) => item.text === "缓存放在评审前" && item.author === "ai")).toBe(true);
    } finally {
      await client.close();
    }
  }, 30_000);
});
