import type { FastifyInstance } from "fastify";
import { parseCommands, parseExpectedRevision } from "@doodle/contracts";
import type { Actor, BoardCommand, RepairError } from "@doodle/contracts";
import { judgeQuality, measureBoard } from "@doodle/core";
import { BoardService, historyIncompleteError, invalidRevisionError } from "../services/board-service.js";
import { HistoryIncompleteError } from "../repos/board-repo.js";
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

/** overview diagrams aggregate flows onto the first node of each group: say so out loud. */
function aggregatedView(commands: BoardCommand[]): boolean {
 return commands.some((command) => command.type === "diagram" && command.diagram.detail === "overview");
}

function withView<T extends { verdict: string; reasons: unknown[] }>(quality: T, aggregated: boolean): T {
  if (!aggregated) return quality;
  return {
    ...quality,
    verdict: quality.verdict === "ok" ? "improve" : quality.verdict,
    reasons: [
      ...quality.reasons,
      {
        code: "AGGREGATED_VIEW",
        severity: "improve",
        detail: "overview 聚合视图：组间流被合并，端点落在组内首个节点，不代表具体组件",
      },
    ],
  } as T;
}

/** Returns the trimmed name, undefined when absent, or null when invalid. */
function parseBoardName(body: unknown): string | undefined | null {
  if (!body || typeof body !== "object" || !("name" in body)) return undefined;
  const value = (body as { name: unknown }).name;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 60) return null;
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) return null;
  return trimmed;
}

export function registerBoardRoutes(app: FastifyInstance, service: BoardService, broadcaster: Broadcaster): void {
  app.get("/api/health", async () => ({ ok: true }));

  app.get("/api/boards", async () => service.list());

  app.post("/api/boards", async (request, reply) => {
    const name = parseBoardName(request.body);
    if (name === null) return reply.code(400).send({ ERROR_JSON: invalidBoardNameError() });
    // unique id: timestamp alone collides when several boards are created in the same millisecond
    let id = `board_${Date.now().toString(36)}`;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      id = `board_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      if (!(await service.exists(id))) break;
    }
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
    if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });
    return service.getState(id);
  });

  app.get("/api/boards/:id/history", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });
    return service.getHistory(id);
  });

  app.get("/api/boards/:id/png", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });
    const state = await service.getState(id);
    return reply.type("image/png").send(renderBoardPng(state));
  });

  app.get("/api/boards/:id/svg", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });
    const state = await service.getState(id);
    return reply.type("image/svg+xml").send(boardToSvg(state));
  });

  app.post("/api/boards/:id/commands", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    const body = request.body as { commands?: unknown; expected_revision?: unknown; dry_run?: unknown } | unknown;
    const rawCommands =
      body && typeof body === "object" && "commands" in body
        ? (body as { commands: unknown }).commands
        : body;
    const parsed = parseCommands(rawCommands);
    if (!parsed.success) return reply.code(400).send({ ERROR_JSON: parsed.error });

    // unknown top-level fields are rejected: a typo like "dryRun" must never write for real
    if (body && typeof body === "object" && "commands" in body) {
      const unknown = Object.keys(body as Record<string, unknown>).filter(
        (key) => !["commands", "expected_revision", "dry_run"].includes(key),
      );
      if (unknown.length) {
        return reply.code(400).send({
          ERROR_JSON: {
            code: "UNKNOWN_BODY_FIELD",
            path: unknown.join(", "),
            expected: "only commands, expected_revision and dry_run",
            fix: "remove or rename the field (note: dry_run is snake_case)",
            received: unknown.join(", "),
          },
        });
      }
    }

    const expected = parseExpectedRevision(
      body && typeof body === "object" && "expected_revision" in body
        ? (body as { expected_revision?: unknown }).expected_revision
        : undefined,
    );
    if (!expected.success) return reply.code(400).send({ ERROR_JSON: expected.error });

    const rawDryRun = body && typeof body === "object" && "dry_run" in body ? (body as { dry_run?: unknown }).dry_run : undefined;
    if (rawDryRun !== undefined && typeof rawDryRun !== "boolean") {
      return reply.code(400).send({
        ERROR_JSON: {
          code: "INVALID_DRY_RUN",
          path: "dry_run",
          expected: "true or false",
          fix: "send dry_run as a boolean, or omit it to write for real",
        },
      });
    }
    const dryRun = rawDryRun === true;

    const invalid = await service.validateBatch(id, parsed.commands as BoardCommand[]);
    if (invalid) return reply.code(400).send({ ERROR_JSON: invalid });

    if (dryRun) {
      // a preview must never create a board
      if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });
      // Read-only: no snapshot, no event log, no revision bump, no broadcast.
      const preview = await service.preview(id, parsed.commands as BoardCommand[], expected.revision);
      if (preview.error) return reply.code(409).send({ ERROR_JSON: preview.error });
      return {
        dryRun: true,
        state: preview.state,
        touched: preview.touched,
        diagnosis: preview.diagnosis,
        metrics: preview.metrics,
        quality: withView(judgeQuality(preview.metrics, preview.diagnosis), aggregatedView(parsed.commands as BoardCommand[])),
        ...(aggregatedView(parsed.commands as BoardCommand[]) ? { view: { aggregated: true } } : {}),
        ...(parsed.ignoredFields.length ? { ignoredFields: parsed.ignoredFields } : {}),
        image: { mimeType: "image/png", base64: renderBoardPng(preview.state).toString("base64") },
      };
    }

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
    const metrics = measureBoard(result.state);
    return {
      ...result.state,
      diagnosis: result.diagnosis,
      touched: result.touched,
      metrics,
      quality: withView(judgeQuality(metrics, result.diagnosis), aggregatedView(commands)),
      ...(aggregatedView(commands) ? { view: { aggregated: true } } : {}),
      ...(parsed.ignoredFields.length ? { ignoredFields: parsed.ignoredFields } : {}),
    };
  });

  app.post("/api/boards/:id/revert", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidBoardId(id)) return reply.code(400).send({ ERROR_JSON: invalidBoardIdError() });
    const body = request.body as { revision?: unknown } | unknown;
    const revision = body && typeof body === "object" && "revision" in body ? (body as { revision?: unknown }).revision : undefined;
    if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0) {
      return reply.code(400).send({ ERROR_JSON: invalidRevisionError() });
    }
    if (!(await service.exists(id))) return reply.code(404).send({ ERROR_JSON: boardNotFoundError() });

    const rawExpected = body && typeof body === "object" && "expected_revision" in body ? (body as { expected_revision?: unknown }).expected_revision : undefined;
    const expected = parseExpectedRevision(rawExpected);
    if (!expected.success) return reply.code(400).send({ ERROR_JSON: expected.error });
    let result: Awaited<ReturnType<BoardService["revert"]>>;
    try {
      result = await service.revert(id, revision, expected.revision);
    } catch (error) {
      if (error instanceof HistoryIncompleteError || (error as { code?: unknown })?.code === "HISTORY_INCOMPLETE") {
        return reply.code(409).send({ ERROR_JSON: historyIncompleteError() });
      }
      throw error;
    }
    if (!result.ok) return reply.code(400).send({ ERROR_JSON: result.error });

    broadcaster.broadcast(id, {
      revision: result.state.revision,
      state: result.state,
      touched: Object.keys(result.state.items),
      actor: "ai",
    });
    return { ...result.state, metrics: result.metrics };
  });
}
