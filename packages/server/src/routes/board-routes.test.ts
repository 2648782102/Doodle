import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { BoardRepository } from "../repos/board-repo.js";
import { BoardService } from "../services/board-service.js";
import { registerBoardRoutes } from "./board-routes.js";

const apps: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

async function makeApp(broadcasts?: Array<{ id: string; message: Record<string, unknown> }>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-routes-"));
  const service = new BoardService(new BoardRepository(dir));
  const app = Fastify();
  registerBoardRoutes(app, service, {
    broadcast: (id, message) => {
      broadcasts?.push({ id, message: message as Record<string, unknown> });
    },
  });
  await app.ready();
  apps.push(app);
  return app;
}

/** Same app, but the data dir is exposed so tests can inspect or break on-disk state. */
async function makeAppWithDir(broadcasts?: Array<{ id: string; message: Record<string, unknown> }>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-routes-"));
  const service = new BoardService(new BoardRepository(dir));
  const app = Fastify();
  registerBoardRoutes(app, service, {
    broadcast: (id, message) => {
      broadcasts?.push({ id, message: message as Record<string, unknown> });
    },
  });
  await app.ready();
  apps.push(app);
  return { app, dir };
}

const addCommand = {
  type: "item.add",
  actor: "human",
  item: { type: "rect", x: 0, y: 0, w: 100, h: 60, text: "a", color: "#fff" },
};

async function postCommands(app: FastifyInstance, expectedRevision: number, extra: Record<string, unknown> = {}) {
  return app.inject({
    method: "POST",
    url: "/api/boards/b/commands",
    payload: { commands: [addCommand], expected_revision: expectedRevision, ...extra },
  });
}

describe("board routes", () => {
  it("requires expected_revision", async () => {
    const app = await makeApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/boards/b/commands",
      payload: { commands: [addCommand] },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().ERROR_JSON.code).toBe("REVISION_REQUIRED");
  });

  it("applies writes with the expected revision and rejects stale ones", async () => {
    const app = await makeApp();
    const first = await app.inject({
      method: "POST",
      url: "/api/boards/b/commands",
      payload: { commands: [addCommand], expected_revision: 0 },
    });
    expect(first.statusCode).toBe(200);

    const stale = await app.inject({
      method: "POST",
      url: "/api/boards/b/commands",
      payload: { commands: [addCommand], expected_revision: 0 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().ERROR_JSON.code).toBe("REVISION_CONFLICT");
  });

  it("POST /api/boards creates a named board and GET /api/boards lists it", async () => {
    const app = await makeApp();
    const created = await app.inject({ method: "POST", url: "/api/boards", payload: { name: "  计划板  " } });
    expect(created.statusCode).toBe(200);
    const { id, name } = created.json();
    expect(name).toBe("计划板");
    expect(id).toMatch(/^board_/);

    const list = await app.inject({ method: "GET", url: "/api/boards" });
    expect(list.statusCode).toBe(200);
    const boards = list.json() as Array<{ id: string; name: string; revision: number; itemCount: number }>;
    expect(boards.some((board) => board.id === id && board.name === "计划板")).toBe(true);
  });

  it("POST /api/boards without a name falls back to the id", async () => {
    const app = await makeApp();
    const created = await app.inject({ method: "POST", url: "/api/boards" });
    expect(created.statusCode).toBe(200);
    const { id, name } = created.json();
    expect(name).toBe(id);
  });

  it("rejects invalid board names with INVALID_BOARD_NAME", async () => {
    const app = await makeApp();
    for (const name of ["", "   ", "x".repeat(61), 42]) {
      const response = await app.inject({ method: "POST", url: "/api/boards", payload: { name } });
      expect(response.statusCode).toBe(400);
      const error = response.json().ERROR_JSON;
      expect(error.code).toBe("INVALID_BOARD_NAME");
      expect(error.path).toBe("name");
      expect(error.expected).toBe("1-60 characters");
    }
  });

  it("PATCH renames a board and returns its meta", async () => {
    const app = await makeApp();
    const { id } = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "旧名" } })).json();
    const patched = await app.inject({ method: "PATCH", url: `/api/boards/${id}`, payload: { name: "新名" } });
    expect(patched.statusCode).toBe(200);
    const meta = patched.json();
    expect(meta.id).toBe(id);
    expect(meta.name).toBe("新名");
    expect(typeof meta.createdAt).toBe("number");
    expect(meta.revision).toBe(0);
    expect(meta.itemCount).toBe(0);
  });

  it("PATCH and DELETE return 404 BOARD_NOT_FOUND for missing boards", async () => {
    const app = await makeApp();
    const patched = await app.inject({ method: "PATCH", url: "/api/boards/missing", payload: { name: "x" } });
    expect(patched.statusCode).toBe(404);
    expect(patched.json().ERROR_JSON.code).toBe("BOARD_NOT_FOUND");

    const deleted = await app.inject({ method: "DELETE", url: "/api/boards/missing" });
    expect(deleted.statusCode).toBe(404);
    expect(deleted.json().ERROR_JSON.code).toBe("BOARD_NOT_FOUND");
  });

  it("DELETE removes a board from the list", async () => {
    const app = await makeApp();
    const { id } = (await app.inject({ method: "POST", url: "/api/boards", payload: { name: "临时" } })).json();
    const deleted = await app.inject({ method: "DELETE", url: `/api/boards/${id}` });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });

    const list = await app.inject({ method: "GET", url: "/api/boards" });
    expect((list.json() as Array<{ id: string }>).some((board) => board.id === id)).toBe(false);
  });

  it("GET /api/boards/:id/svg returns SVG", async () => {
    const app = await makeApp();
    await app.inject({
      method: "POST",
      url: "/api/boards/b/commands",
      payload: { commands: [addCommand], expected_revision: 0 },
    });
    const response = await app.inject({ method: "GET", url: "/api/boards/b/svg" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("image/svg+xml");
    expect(response.body).toContain("<svg");
    expect(response.body).toContain("#fffdf6");
  });

  it("broadcasts revision, state, touched and actor after commands", async () => {
    const broadcasts: Array<{ id: string; message: Record<string, unknown> }> = [];
    const app = await makeApp(broadcasts);
    const response = await app.inject({
      method: "POST",
      url: "/api/boards/b/commands",
      payload: { commands: [addCommand], expected_revision: 0 },
    });
    expect(response.statusCode).toBe(200);
    expect(broadcasts).toHaveLength(1);
    const { id, message } = broadcasts[0];
    expect(id).toBe("b");
    expect(message.revision).toBe(1);
    expect(message.actor).toBe("human");
    expect(Array.isArray(message.touched)).toBe(true);
    expect((message.touched as string[]).length).toBe(1);
    expect((message.state as { id: string }).id).toBe("b");
  });

  it("validates board ids on the new routes", async () => {
    const app = await makeApp();
    for (const [method, url] of [
      ["PATCH", "/api/boards/bad%20id"],
      ["DELETE", "/api/boards/bad%20id"],
      ["GET", "/api/boards/bad%20id/svg"],
    ] as const) {
      const response = await app.inject({ method, url, payload: { name: "x" } });
      expect(response.statusCode).toBe(400);
      expect(response.json().ERROR_JSON.code).toBe("INVALID_BOARD_ID");
    }
  });

  it("returns metrics on a normal apply", async () => {
    const app = await makeApp();
    const response = await postCommands(app, 0);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.revision).toBe(1);
    expect(body.metrics).toEqual({
      width: 100,
      height: 60,
      items: 1,
      nodes: 1,
      connectors: 0,
      frames: 0,
      crossings: 0,
      throughNodes: 0,
      overlaps: 0,
      detours: 0,
    });
  });

  it("dry_run on a missing board returns 404 and creates nothing", async () => {
    const broadcasts: Array<{ id: string; message: Record<string, unknown> }> = [];
    const { app, dir } = await makeAppWithDir(broadcasts);

    const response = await postCommands(app, 0, { dry_run: true });
    expect(response.statusCode).toBe(404);
    expect(response.json().ERROR_JSON.code).toBe("BOARD_NOT_FOUND");
    expect(broadcasts).toHaveLength(0);
    expect(await fs.readdir(dir)).toHaveLength(0);
  });

  it("dry_run previews without broadcasting, persisting or bumping the revision", async () => {
    const broadcasts: Array<{ id: string; message: Record<string, unknown> }> = [];
    const { app, dir } = await makeAppWithDir(broadcasts);
    await postCommands(app, 0); // create the board
    broadcasts.length = 0;
    const before = (await fs.readdir(dir)).sort();

    const response = await postCommands(app, 1, { dry_run: true });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.dryRun).toBe(true);
    expect(body.state.revision).toBe(1);
    expect(Object.keys(body.state.items)).toHaveLength(2);
    expect(body.touched).toHaveLength(1);
    expect(Array.isArray(body.diagnosis)).toBe(true);
    expect(body.metrics.items).toBe(2);
    expect(body.image.mimeType).toBe("image/png");
    expect(Buffer.from(body.image.base64, "base64").subarray(0, 4).toString("hex")).toBe("89504e47");

    expect(broadcasts).toHaveLength(0);
    expect((await fs.readdir(dir)).sort()).toEqual(before);
    const current = await app.inject({ method: "GET", url: "/api/boards/b" });
    expect(current.json().revision).toBe(1);
    expect(Object.keys(current.json().items)).toHaveLength(1);
  });

  it("dry_run returns 409 REVISION_CONFLICT for a stale expected revision", async () => {
    const app = await makeApp();
    await postCommands(app, 0);
    const stale = await postCommands(app, 0, { dry_run: true });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().ERROR_JSON.code).toBe("REVISION_CONFLICT");
  });

  it("revert restores an earlier revision and broadcasts the rollback", async () => {
    const broadcasts: Array<{ id: string; message: Record<string, unknown> }> = [];
    const app = await makeApp(broadcasts);
    await postCommands(app, 0);
    await postCommands(app, 1);
    expect((await app.inject({ method: "GET", url: "/api/boards/b" })).json().revision).toBe(2);

    const reverted = await app.inject({ method: "POST", url: "/api/boards/b/revert", payload: { revision: 0 } });
    expect(reverted.statusCode).toBe(200);
    const body = reverted.json();
    expect(body.revision).toBe(3);
    expect(Object.keys(body.items)).toHaveLength(0);
    expect(body.metrics.items).toBe(0);

    const last = broadcasts[broadcasts.length - 1];
    expect(last.id).toBe("b");
    expect(last.message.revision).toBe(3);
    expect(last.message.actor).toBe("ai");
    expect(last.message.touched).toEqual([]);
    expect((last.message.state as { revision: number }).revision).toBe(3);

    const current = await app.inject({ method: "GET", url: "/api/boards/b" });
    expect(current.json().revision).toBe(3);
    expect(Object.keys(current.json().items)).toHaveLength(0);
  });

  it("revert to revision 1 keeps the first item only", async () => {
    const app = await makeApp();
    await postCommands(app, 0);
    await postCommands(app, 1);

    const reverted = await app.inject({ method: "POST", url: "/api/boards/b/revert", payload: { revision: 1 } });
    expect(reverted.statusCode).toBe(200);
    expect(Object.keys(reverted.json().items)).toHaveLength(1);
    expect(reverted.json().metrics.items).toBe(1);
  });

  it("revert rejects invalid and out-of-range revisions with 400 INVALID_REVISION", async () => {
    const app = await makeApp();
    await postCommands(app, 0);

    for (const revision of [-1, 1, 5, 1.5, "0", null, undefined]) {
      const response = await app.inject({ method: "POST", url: "/api/boards/b/revert", payload: { revision } });
      expect(response.statusCode).toBe(400);
      const error = response.json().ERROR_JSON;
      expect(error.code).toBe("INVALID_REVISION");
      expect(error.path).toBe("revision");
      expect(error.expected).toBe("an integer between 0 and current-1");
      expect(error.fix).toBe("call board_get for the current revision");
    }
    expect((await app.inject({ method: "GET", url: "/api/boards/b" })).json().revision).toBe(1);
  });

  it("revert returns 404 BOARD_NOT_FOUND for a missing board", async () => {
    const app = await makeApp();
    const response = await app.inject({ method: "POST", url: "/api/boards/missing/revert", payload: { revision: 0 } });
    expect(response.statusCode).toBe(404);
    expect(response.json().ERROR_JSON.code).toBe("BOARD_NOT_FOUND");
  });

  it("revert returns 409 HISTORY_INCOMPLETE when the event log is missing", async () => {
    const { app, dir } = await makeAppWithDir();
    await postCommands(app, 0);
    await postCommands(app, 1);
    await fs.rm(path.join(dir, "b.events.jsonl"));

    const response = await app.inject({ method: "POST", url: "/api/boards/b/revert", payload: { revision: 0 } });
    expect(response.statusCode).toBe(409);
    const error = response.json().ERROR_JSON;
    expect(error.code).toBe("HISTORY_INCOMPLETE");
    expect(error.path).toBe("revision");
    expect(error.expected).toBe("a revision reachable from the complete event log");
    expect(error.fix).toBe("choose a later revision or redraw the diagram");
    // the board is untouched
    expect((await app.inject({ method: "GET", url: "/api/boards/b" })).json().revision).toBe(2);
  });
});
