import { describe, expect, it, vi } from "vitest";
import type { BoardCommand } from "@doodle/contracts";
import {
  DoodleApiError,
  boardGet,
  boardGuide,
  boardRevert,
  errorPayload,
  submitCommands,
  type DoodleApi,
} from "./tools.js";

function fakeApi(overrides: Partial<DoodleApi> = {}) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const state = { id: "b", revision: 7, items: { a: { id: "a" }, b: { id: "b" } }, updatedAt: 1 };
  const api: DoodleApi = {
    get: async (path: string) => {
      calls.push({ method: "get", path });
      if (path.endsWith("/history")) return [] as never;
      return state as never;
    },
    post: async (path: string, body: unknown) => {
      calls.push({ method: "post", path, body });
      return { revision: 8, diagnosis: [], metrics: { crossings: 0 } } as never;
    },
    patch: async (path: string, body: unknown) => {
      calls.push({ method: "patch", path, body });
      return { id: "b", name: "x" } as never;
    },
    ...overrides,
  };
  return { api, calls, state };
}

const diagramCommand: BoardCommand = {
  type: "diagram",
  actor: "ai",
  diagram: { nodes: [{ id: "a", label: "A" }] },
};

describe("mcp tool helpers", () => {
  it("fetches the current revision when expected_revision is omitted", async () => {
    const { api, calls } = fakeApi();
    const out = await submitCommands(api, "board1", { commands: [diagramCommand] });
    expect(calls[0]).toMatchObject({ method: "get", path: "/api/boards/board1" });
    expect(calls[1]).toMatchObject({ method: "post", path: "/api/boards/board1/commands" });
    expect((calls[1].body as { expected_revision: number }).expected_revision).toBe(7);
    expect(out.payload.CHANGE_JSON).toMatchObject({ revision: 8, applied: 1 });
    expect(out.payload.METRICS_JSON).toMatchObject({ crossings: 0 });
  });

  it("prepends a clear command when replace is set", async () => {
    const { api, calls } = fakeApi();
    await submitCommands(api, "b", { commands: [diagramCommand], replace: true, expected_revision: 7 });
    const body = calls[1].body as { commands: BoardCommand[] };
    expect(body.commands[0]).toMatchObject({ type: "item.remove", ids: ["a", "b"] });
    expect(body.commands[1].type).toBe("diagram");
  });

  it("returns a preview with the image when dry_run is set", async () => {
    const { api, calls } = fakeApi({
      post: async (path: string, body: unknown) => {
        calls.push({ method: "post", path, body });
        return {
          dryRun: true,
          touched: ["a"],
          diagnosis: [{ code: "LINE_CROSSING" }],
          metrics: { crossings: 1 },
          image: { base64: "AAA", mimeType: "image/png" },
        } as never;
      },
    });
    const out = await submitCommands(api, "b", { commands: [diagramCommand], dry_run: true });
    expect((calls[1].body as { dry_run?: boolean }).dry_run).toBe(true);
    expect(out.payload.PREVIEW_JSON).toMatchObject({ metrics: { crossings: 1 } });
    expect(out.image?.mimeType).toBe("image/png");
  });

  it("routes every call to the board parameter", async () => {
    const { api, calls } = fakeApi();
    await submitCommands(api, "other-board", { commands: [diagramCommand], expected_revision: 1 });
    await boardRevert(api, "other-board", 3);
    expect(calls.every((call) => call.path.includes("other-board"))).toBe(true);
    expect(calls.at(-1)).toMatchObject({ method: "post", path: "/api/boards/other-board/revert" });
  });

  it("maps API errors to ERROR_JSON payloads", async () => {
    const failing: DoodleApi = {
      get: async () => {
        throw new DoodleApiError({ ERROR_JSON: { code: "BOARD_NOT_FOUND", path: "boardId", expected: "an existing board id", fix: "call board_list" } });
      },
      post: async () => {
        throw new Error("boom");
      },
      patch: async () => {
        throw new Error("boom");
      },
    };
    await expect(submitCommands(failing, "b", { commands: [diagramCommand] })).rejects.toBeInstanceOf(DoodleApiError);
    expect(errorPayload(new DoodleApiError({ ERROR_JSON: { code: "X" } }))).toMatchObject({ code: "X" });
    expect(errorPayload(new Error("boom")).code).toBe("UNKNOWN_ERROR");
  });

  it("exposes a guide with conventions, limits and runnable examples", () => {
    const guide = boardGuide().payload.GUIDE as {
      conventions: string[];
      limits: Record<string, number>;
      examples: Record<string, { type: string; diagram: { layout: string } }>;
    };
    expect(guide.conventions.length).toBeGreaterThan(4);
    expect(guide.limits.nodes).toBe(30);
    expect(guide.examples.architectureOverview.diagram.layout).toBe("tiers");
    expect(guide.examples.useCase.diagram.layout).toBe("usecase");
    expect((boardGuide().payload.GUIDE as { itemFields?: Record<string, string> }).itemFields?.["item.update.patch"]).toContain("labelHidden");
  });

  it("attaches the rendered PNG after a successful write when include_image is set", async () => {
    const { api, calls } = fakeApi({ baseUrl: "http://example.test" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const out = await submitCommands(api, "b", { commands: [diagramCommand], expected_revision: 1, include_image: true });
    expect(fetchSpy).toHaveBeenCalledWith("http://example.test/api/boards/b/png");
    expect(out.image?.mimeType).toBe("image/png");
    expect(calls.at(-1)?.method).toBe("post");
    fetchSpy.mockRestore();
  });

  it("fetches the PNG from the configured base url", async () => {
    const { api } = fakeApi();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
    );
    const out = await boardGet(api, "http://example.test", "b", { view: "summary", include_image: true });
    expect(fetchSpy).toHaveBeenCalledWith("http://example.test/api/boards/b/png");
    expect(out.image?.base64).toBe(Buffer.from([1, 2, 3]).toString("base64"));
    fetchSpy.mockRestore();
  });
});
