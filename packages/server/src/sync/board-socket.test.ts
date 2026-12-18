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

describe("board socket", () => {
  it("sends the current snapshot on connect", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-socket-"));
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
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws?board=b`);

    const message = await new Promise<string>((resolve, reject) => {
      socket.once("message", (data) => resolve(String(data)));
      socket.once("error", reject);
    });
    socket.close();

    const payload = JSON.parse(message) as { revision: number; state: { id: string } };
    expect(payload.revision).toBe(0);
    expect(payload.state.id).toBe("b");
  });
});
