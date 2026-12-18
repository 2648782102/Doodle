import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { BoardRepository } from "./repos/board-repo.js";
import { BoardService } from "./services/board-service.js";
import { registerBoardRoutes } from "./routes/board-routes.js";
import { setupBoardSocket } from "./sync/board-socket.js";

const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 8787);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = process.env.DOODLE_CLIENT_DIST ?? path.resolve(HERE, "../../client/dist");
const DATA_DIR = process.env.DOODLE_DATA_DIR ?? path.resolve(HERE, "../../data");

export async function startServer() {
  const app = Fastify({ logger: false });
  const repo = new BoardRepository(DATA_DIR);
  const service = new BoardService(repo);
  const broadcaster = setupBoardSocket(app.server, service);

  registerBoardRoutes(app, service, broadcaster);

  await app.register(fastifyStatic, { root: CLIENT_DIST, prefix: "/" });
  await app.listen({ port: PORT, host: HOST });
  console.log(`Doodle server listening on http://${HOST}:${PORT}`);

  return {
    app,
    close: async () => {
      broadcaster.close();
      await app.close();
    },
  };
}
