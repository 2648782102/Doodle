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

  it("ensure supports named creation and persists the name", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));
    const state = await service.ensure("named", " Sprint board ");
    expect(state.name).toBe(" Sprint board ");

    const reloaded = new BoardService(new BoardRepository(dir));
    expect((await reloaded.getState("named")).name).toBe(" Sprint board ");
    const metas = await reloaded.list();
    expect(metas.find((meta) => meta.id === "named")?.name).toBe(" Sprint board ");
  });

  it("list merges memory and disk boards sorted by updatedAt desc", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));
    await service.ensure("disk_only", "磁盘板");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await service.apply("mem_only", [add("a")]);

    const metas = await service.list();
    expect(metas.map((meta) => meta.id)).toEqual(["mem_only", "disk_only"]);
    for (let index = 1; index < metas.length; index += 1) {
      expect(metas[index - 1].updatedAt).toBeGreaterThanOrEqual(metas[index].updatedAt);
    }
  });

  it("rename updates state.name and meta and persists to disk", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));
    await service.apply("b", [add("a")]);
    const meta = await service.rename("b", "新名字");

    expect(meta.name).toBe("新名字");
    expect(meta.revision).toBe(1);
    expect((await service.getState("b")).name).toBe("新名字");

    const reloaded = new BoardService(new BoardRepository(dir));
    expect((await reloaded.getState("b")).name).toBe("新名字");
  });

  it("remove deletes memory record and disk files", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    const service = new BoardService(new BoardRepository(dir));
    await service.apply("b", [add("a")]);
    expect(await service.exists("b")).toBe(true);

    expect(await service.remove("b")).toBe(true);
    expect(await service.exists("b")).toBe(false);
    expect(await service.list()).toHaveLength(0);
    expect(await service.remove("b")).toBe(false);
  });

  it("keeps at most 500 history entries in memory", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-service-"));
    class MemoryRepo extends BoardRepository {
      override async saveSnapshot(): Promise<void> {}
      override async appendEvent(): Promise<void> {}
    }
    const service = new BoardService(new MemoryRepo(dir));
    for (let index = 0; index < 505; index += 1) {
      await service.apply("b", [add(`item_${index}`)]);
    }
    const history = await service.getHistory("b");
    expect(history).toHaveLength(500);
    expect(history[0].revision).toBe(6);
    expect(history[499].revision).toBe(505);
  });
});
