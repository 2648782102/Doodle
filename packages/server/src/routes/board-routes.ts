import type { FastifyInstance } from "fastify";
import { parseCommands, parseExpectedRevision } from "@doodle/contracts";
import type { BoardCommand } from "@doodle/contracts";
import { BoardService } from "../services/board-service.js";
import { renderBoardPng } from "../render.js";
import { invalidBoardIdError, isValidBoardId } from "../board-id.js";

export interface Broadcaster {
  broadcast(id: string, state: { revision: number; state: unknown }): void;
}

export function registerBoardRoutes(app: FastifyInstance, service: BoardService, broadcaster: Broadcaster): void {
  app.get("/api/health", async () => ({ ok: true }));

  app.post("/api/boards", async () => {
    const id = `board_${Date.now().toString(36)}`;
    await service.ensure(id);
    return { id };
  });

  app.get("/api/boards/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    return service.getState(id);
  });

  app.get("/api/boards/:id/history", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    return service.getHistory(id);
  });

  app.get("/api/boards/:id/png", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    const state = await service.getState(id);
    return reply.type("image/png").send(renderBoardPng(state));
  });

  app.post("/api/boards/:id/commands", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    const body = request.body as { commands?: unknown; expected_revision?: unknown } | unknown;
    const rawCommands =
      body && typeof body === "object" && "commands" in body
        ? (body as { commands: unknown }).commands
        : body;
    const parsed = parseCommands(rawCommands);
    if (!parsed.success) return reply.code(400).send({ ERROR_JSON: parsed.error });

    const expected = parseExpectedRevision(
      body && typeof body === "object" && "expected_revision" in body
        ? (body as { expected_revision?: unknown }).expected_revision
        : undefined,
    );
    if (!expected.success) return reply.code(400).send({ ERROR_JSON: expected.error });
    if (expected.revision === undefined) {
      return reply.code(400).send({
        ERROR_JSON: {
          code: "REVISION_REQUIRED",
          path: "expected_revision",
          expected: "a revision from board_get",
          fix: "call board_get, then resend with expected_revision",
        },
      });
    }

    const result = await service.apply(id, parsed.commands as BoardCommand[], expected.revision);
    if (result.error) return reply.code(409).send({ ERROR_JSON: result.error });

    broadcaster.broadcast(id, { revision: result.state.revision, state: result.state });
    return {
      ...result.state,
      diagnosis: result.diagnosis,
      touched: result.touched,
    };
  });
}
