import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BoardCommand } from "@doodle/contracts";
import { BoardRepository } from "../repos/board-repo.js";
import { BoardService } from "./board-service.js";

const add = (id: string): BoardCommand => ({
  type: "item.add",
  actor: "ai",
  item: { id, type: "note", x: 0, y: 0, w: 100, h: 60, text: id, color: "#fff" },
});

describe("BoardService", () => {
  it("does not bump revision for no-op commands", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));
    const first = await service.apply("b", [add("a")]);
    const noop = await service.apply("b", [{ type: "item.remove", actor: "ai", ids: ["missing"] }]);

    expect(first.state.revision).toBe(1);
    expect(noop.state.revision).toBe(1);
    expect(noop.touched).toHaveLength(0);
  });

  it("serializes concurrent writes and assigns unique revisions", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));

    const [first, second] = await Promise.all([
      service.apply("b", [add("a")]),
      service.apply("b", [add("b")]),
    ]);

    expect(new Set([first.state.revision, second.state.revision]).size).toBe(2);
    const final = await service.getState("b");
    expect(final.revision).toBe(2);
    expect(Object.keys(final.items)).toHaveLength(2);
  });

  it("persists an event log for applied writes", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));
    await service.apply("b", [add("a")]);

    const events = await fs.readFile(path.join(dir, "b.events.jsonl"), "utf8");
    expect(events.trim().split("\n")).toHaveLength(1);
  });

  it("rejects a stale expected revision without changing the board", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));
    await service.apply("b", [add("a")]);

    const stale = await service.apply("b", [add("b")], 0);
    expect(stale.error?.code).toBe("REVISION_CONFLICT");
    expect(Object.keys((await service.getState("b")).items)).toHaveLength(1);
  });
});
