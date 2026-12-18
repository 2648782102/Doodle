import type http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { BoardService } from "../services/board-service.js";
import { invalidBoardIdError, isValidBoardId } from "../board-id.js";

export interface BoardBroadcaster {
  broadcast(id: string, message: { revision: number; state: unknown; touched?: string[]; actor?: "human" | "ai" }): void;
  close(): void;
}

export function setupBoardSocket(server: http.Server, service: BoardService): BoardBroadcaster {
  // Only pages served from this machine may open the socket: otherwise any website the
  // user visits could read the board (cross-site WebSocket hijacking).
  const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    verifyClient: (info: { origin?: string }) => !info.origin || LOCAL_ORIGIN.test(info.origin),
  });
  const socketBoards = new WeakMap<WebSocket, string>();

  wss.on("connection", async (socket, request) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    const id = url.searchParams.get("board") ?? "default";
    if (!isValidBoardId(id)) {
      socket.send(JSON.stringify({ ERROR_JSON: invalidBoardIdError() }));
      socket.close();
      return;
    }
    socketBoards.set(socket, id);
    // a stale tab must not resurrect a board that no longer exists on disk
    if (!(await service.exists(id))) {
      socket.send(JSON.stringify({ ERROR_JSON: { code: "BOARD_NOT_FOUND", path: "board", expected: "an existing board id", fix: "call board_list and reconnect with a valid board" } }));
      socket.close();
      return;
    }
    const state = await service.getState(id);
    socket.send(JSON.stringify({ revision: state.revision, state }));
  });

  return {
    broadcast(id, state) {
      for (const client of wss.clients) {
        if (client.readyState !== 1) continue;
        if (socketBoards.get(client) !== id) continue;
        client.send(JSON.stringify(state));
      }
    },
    close() {
      wss.close();
    },
  };
}
