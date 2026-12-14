import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { WebSocketServer, type WebSocket } from "ws";
import { YBoard } from "@doodle/crdt";
import type { BoardCommand, BoardState } from "@doodle/core";
import { renderBoardPng } from "./render.js";

const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 8787);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(HERE, "../../client/dist");
const DATA_DIR = process.env.DOODLE_DATA_DIR ?? path.resolve(HERE, "../../data");

const boards = new Map<string, YBoard>();
const histories = new Map<string, HistoryEntry[]>();
const socketBoards = new WeakMap<WebSocket, string>();

type HistoryEntry = Record<string, unknown> & { type: string; revision?: number };

function safeId(raw: string | null | undefined): string {
  const id = (raw ?? "default").replace(/[^a-zA-Z0-9_-]/g, "_");
  return id || "default";
}

function boardFile(id: string): string {
  return path.join(DATA_DIR, `${safeId(id)}.json`);
}

async function getBoard(id: string): Promise<YBoard> {
  const safe = safeId(id);
  const existing = boards.get(safe);
  if (existing) return existing;

  const board = new YBoard(safe);
  try {
    const raw = JSON.parse(await fs.readFile(boardFile(safe), "utf8")) as {
      state?: BoardState;
      history?: BoardCommand[];
    };
    if (raw.state) board.loadState(raw.state);
    histories.set(safe, Array.isArray(raw.history) ? (raw.history as HistoryEntry[]) : []);
  } catch {
    histories.set(safe, []);
  }
  boards.set(safe, board);
  return board;
}

async function persist(id: string): Promise<void> {
  const board = boards.get(id);
  if (!board) return;
  await fs.mkdir(DATA_DIR, { recursive: true });
  const payload = { state: board.getState(), history: histories.get(id) ?? [] };
  await fs.writeFile(boardFile(id), JSON.stringify(payload, null, 2), "utf8");
}

export async function startServer() {
  const app = Fastify({ logger: false });

  app.get("/api/health", async () => ({ ok: true }));

  app.post("/api/boards", async () => {
    const id = `board_${Date.now().toString(36)}`;
    await getBoard(id);
    await persist(id);
    return { id };
  });

  app.get("/api/boards/:id", async (request) => {
    const { id } = request.params as { id: string };
    const board = await getBoard(id);
    return board.getState();
  });

  app.get("/api/boards/:id/history", async (request) => {
    const { id } = request.params as { id: string };
    await getBoard(id);
    return histories.get(safeId(id)) ?? [];
  });

  app.get("/api/boards/:id/png", async (request, reply) => {
    const { id } = request.params as { id: string };
    const board = await getBoard(id);
    const png = renderBoardPng(board.getState());
    return reply.type("image/png").send(png);
  });

  app.post("/api/boards/:id/commands", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as BoardCommand | BoardCommand[] | { commands: BoardCommand[] };
    const commands: BoardCommand[] = Array.isArray(body)
      ? body
      : body && typeof body === "object" && "commands" in body
        ? (body as { commands: BoardCommand[] }).commands
        : [body as BoardCommand];
    if (!commands.length) {
      return reply.code(400).send({ error: "at least one command is required" });
    }
    for (const command of commands) {
      if (!command || typeof command !== "object" || !["item.add", "item.update", "item.remove"].includes(command.type)) {
        return reply.code(400).send({ error: "unknown command type" });
      }
    }

    const safe = safeId(id);
    const board = await getBoard(safe);
    let state = board.getState();
    const history = histories.get(safe) ?? [];
    for (const command of commands) {
      state = board.applyCommand(command);
      history.push({ ...command, revision: state.revision } as HistoryEntry);
    }
    histories.set(safe, history);
    await persist(safe);
    broadcast(safe, board.encodeState());
    return state;
  });

  const wss = new WebSocketServer({ server: app.server, path: "/ws" });

  wss.on("connection", (socket, request) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    const id = safeId(url.searchParams.get("board"));
    boards.get(id)?.encodeState();
    const board = boards.get(id);
    if (!board) {
      socket.close();
      return;
    }
    socketBoards.set(socket, id);
    socket.send(Buffer.from(board.encodeState()));

    socket.on("message", (data) => {
      const current = boards.get(id);
      if (!current) return;
      current.applyUpdate(new Uint8Array(data as ArrayBuffer));
      broadcast(id, current.encodeState());
    });
  });

  function broadcast(id: string, update: Uint8Array): void {
    const payload = Buffer.from(update);
    for (const client of wss.clients) {
      if (client.readyState !== 1) continue;
      if (socketBoards.get(client) !== id) continue;
      client.send(payload);
    }
  }

  await app.register(fastifyStatic, { root: CLIENT_DIST, prefix: "/" });

  await app.listen({ port: PORT, host: HOST });
  console.log(`Doodle v2 server listening on http://${HOST}:${PORT}`);

  return {
    app,
    close: async () => {
      wss.close();
      await app.close();
    },
  };
}
