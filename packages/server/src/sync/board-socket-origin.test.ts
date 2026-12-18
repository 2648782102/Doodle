import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { BoardRepository } from "../repos/board-repo.js";
import { BoardService } from "../services/board-service.js";
import { setupBoardSocket } from "./board-socket.js";

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function start() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-origin-"));
  const service = new BoardService(new BoardRepository(dir));
  await service.ensure("b");
  const app = Fastify();
  const broadcaster = setupBoardSocket(app.server, service);
  await app.listen({ port: 0, host: "127.0.0.1" });
  closers.push(async () => {
    broadcaster.close();
    await app.close();
  });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return address.port;
}

describe("socket origin policy", () => {
  it("accepts local origins", async () => {
    const port = await start();
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?board=b`, { origin: "http://127.0.0.1:8787" });
    const message = await new Promise<string>((resolve, reject) => {
      socket.once("message", (data) => resolve(String(data)));
      socket.once("error", reject);
    });
    socket.close();
    expect(JSON.parse(message).state.id).toBe("b");
  });

  it("rejects foreign origins", async () => {
    const port = await start();
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?board=b`, { origin: "https://evil.example" });
    const failed = await new Promise<boolean>((resolve) => {
      socket.once("error", () => resolve(true));
      socket.once("open", () => resolve(false));
      socket.once("unexpected-response", () => resolve(true));
    });
    socket.close();
    expect(failed).toBe(true);
  });

  it("refuses boards that do not exist instead of resurrecting them", async () => {
    const port = await start();
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?board=ghost`);
    const message = await new Promise<string>((resolve, reject) => {
      socket.once("message", (data) => resolve(String(data)));
      socket.once("error", reject);
    });
    socket.close();
    expect(JSON.parse(message).ERROR_JSON.code).toBe("BOARD_NOT_FOUND");
  });
});
