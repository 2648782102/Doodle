import type { FastifyInstance } from "fastify";
import { parseCommands, parseExpectedRevision } from "@doodle/contracts";
import type { Actor, BoardCommand, RepairError } from "@doodle/contracts";
import { BoardService } from "../services/board-service.js";
import { boardToSvg, renderBoardPng } from "../render.js";
import { invalidBoardIdError, isValidBoardId } from "../board-id.js";

export interface Broadcaster {
  broadcast(id: string, message: { revision: number; state: unknown; touched?: string[]; actor?: Actor }): void;
}

function invalidBoardNameError(): RepairError {
  return {
    code: "INVALID_BOARD_NAME",
    path: "name",
    expected: "1-60 characters",
    fix: "send a non-empty name of at most 60 characters, e.g. {\"name\":\"Sprint 12\"}",
  };
}

function boardNotFoundError(): RepairError {
  return {
    code: "BOARD_NOT_FOUND",
    path: "boardId",
    expected: "an existing board id",
    fix: "call GET /api/boards to list boards, or create one with POST /api/boards",
  };
}

/** Returns the trimmed name, undefined when absent, or null when invalid. */
function parseBoardName(body: unknown): string | undefined | null {
  if (!body || typeof body !== "object" || !("name" in body)) return undefined;
  const value = (body as { name: unknown }).name;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 60) return null;
  return trimmed;
}

export function registerBoardRoutes(app: FastifyInstance, service: BoardService, broadcaster: Broadcaster): void {
  app.get("/api/health", async () => ({ ok: true }));

  app.get("/api/boards", async () => service.list());

  app.post("/api/boards", async (request, reply) => {
    const name = parseBoardName(request.body);
    if (name === null) return reply.code(400).send({ ERROR_JSON: invalidBoardNameError() });
    const id = `board_${Date.now().toString(36)}`;
    const state = await service.ensure(id, name);
    return { id, name: state.name ?? id };
  });

  app.patch("/api/boards/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    const name = parseBoardName(request.body);
    if (name === null || name === undefined) return reply.code(400).send({ ERROR_JSON: invalidBoardNameError() });
    if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });
    return service.rename(id, name);
  });

  app.delete("/api/boards/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });
    await service.remove(id);
    return { ok: true };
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

  app.get("/api/boards/:id/svg", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    const state = await service.getState(id);
    return reply.type("image/svg+xml").send(boardToSvg(state));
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

    const commands = parsed.commands as BoardCommand[];
    const result = await service.apply(id, commands, expected.revision);
    if (result.error) return reply.code(409).send({ ERROR_JSON: result.error });

    broadcaster.broadcast(id, {
      revision: result.state.revision,
      state: result.state,
      touched: result.touched,
      actor: commands[0]?.actor,
    });
    return {
      ...result.state,
      diagnosis: result.diagnosis,
      touched: result.touched,
    };
  });
}
