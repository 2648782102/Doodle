import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { BoardRepository } from "../repos/board-repo.js";
import { BoardService } from "../services/board-service.js";
import { registerBoardRoutes } from "./board-routes.js";

const apps: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

async function makeApp() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-routes-"));
  const service = new BoardService(new BoardRepository(dir));
  const app = Fastify();
  registerBoardRoutes(app, service, { broadcast: () => undefined });
  await app.ready();
  apps.push(app);
  return app;
}

const addCommand = {
  type: "item.add",
  actor: "human",
  item: { type: "rect", x: 0, y: 0, w: 100, h: 60, text: "a", color: "#fff" },
};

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
});
