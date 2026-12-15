import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BoardRepository } from "./board-repo.js";
import type { BoardState } from "@doodle/contracts";

const state = (revision = 1): BoardState => ({
  id: "b",
  revision,
  items: {},
  updatedAt: 1,
});

describe("BoardRepository", () => {
  it("quarantines a corrupt snapshot and starts empty", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    await fs.writeFile(path.join(dir, "b.json"), "{not json", "utf8");
    const repo = new BoardRepository(dir);

    const { snapshot } = await repo.load("b");
    expect(snapshot).toBeNull();
    const files = await fs.readdir(dir);
    expect(files.some((file) => file.startsWith("b.json.corrupt-"))).toBe(true);
  });

  it("loads a versioned snapshot", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    const repo = new BoardRepository(dir);
    await repo.saveSnapshot("b", state(3));

    const { snapshot } = await repo.load("b");
    expect(snapshot?.revision).toBe(3);
  });

  it("loads a legacy snapshot without schemaVersion", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    await fs.writeFile(path.join(dir, "b.json"), JSON.stringify(state(2)), "utf8");
    const repo = new BoardRepository(dir);

    const { snapshot } = await repo.load("b");
    expect(snapshot?.revision).toBe(2);
  });

  it("persists meta and keeps createdAt stable across saves", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    const repo = new BoardRepository(dir);
    await repo.saveSnapshot("b", { ...state(1), name: "我的画板" });
    const first = await repo.load("b");
    expect(first.meta?.name).toBe("我的画板");
    expect(first.meta?.revision).toBe(1);
    expect(first.meta?.itemCount).toBe(0);
    expect(typeof first.meta?.createdAt).toBe("number");

    await repo.saveSnapshot("b", { ...state(2), name: "我的画板" });
    const second = await repo.load("b");
    expect(second.meta?.createdAt).toBe(first.meta?.createdAt);
    expect(second.meta?.revision).toBe(2);

    const raw = JSON.parse(await fs.readFile(path.join(dir, "b.json"), "utf8"));
    expect(raw.schemaVersion).toBe(1);
    expect(raw.meta.name).toBe("我的画板");
  });

  it("derives meta for legacy files without a meta block", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    await fs.writeFile(path.join(dir, "b.json"), JSON.stringify({ schemaVersion: 1, state: state(2) }), "utf8");
    const repo = new BoardRepository(dir);

    const { snapshot, meta } = await repo.load("b");
    expect(snapshot?.revision).toBe(2);
    expect(meta?.id).toBe("b");
    expect(meta?.name).toBe("b");
    expect(meta?.revision).toBe(2);
    expect(meta?.createdAt).toBeGreaterThan(0);
  });

  it("lists boards from disk, skipping corrupt, tmp and event files", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    const repo = new BoardRepository(dir);
    await repo.saveSnapshot("a", { ...state(1), name: "A" });
    await repo.saveSnapshot("b", state(2));
    await fs.writeFile(path.join(dir, "broken.json"), "{not json", "utf8");
    await fs.writeFile(path.join(dir, "pending.json.123.tmp"), "{}", "utf8");
    await repo.appendEvent("a", { type: "commands", actor: "ai", revision: 1, timestamp: 1, commands: [], count: 0 });

    const metas = await repo.list();
    expect(metas.map((meta) => meta.id).sort()).toEqual(["a", "b"]);
    expect(metas.find((meta) => meta.id === "a")?.name).toBe("A");
    // list must not quarantine the corrupt file
    expect((await fs.readdir(dir)).includes("broken.json")).toBe(true);
  });

  it("remove deletes snapshot and events, and is silent when missing", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    const repo = new BoardRepository(dir);
    await repo.saveSnapshot("b", state(1));
    await repo.appendEvent("b", { type: "commands", actor: "ai", revision: 1, timestamp: 1, commands: [], count: 0 });

    expect(await repo.remove("b")).toBe(true);
    const files = await fs.readdir(dir);
    expect(files).not.toContain("b.json");
    expect(files).not.toContain("b.events.jsonl");
    expect(await repo.remove("missing")).toBe(false);
  });

  it("caps loaded history at the latest 500 entries", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-repo-"));
    const repo = new BoardRepository(dir);
    await repo.saveSnapshot("b", state(600));
    const lines = Array.from({ length: 600 }, (_, index) =>
      JSON.stringify({ type: "commands", actor: "ai", revision: index + 1, timestamp: index + 1, commands: [], count: 0 }),
    );
    await fs.writeFile(path.join(dir, "b.events.jsonl"), `${lines.join("\n")}\n`, "utf8");

    const { history } = await repo.load("b");
    expect(history).toHaveLength(500);
    expect(history[0].revision).toBe(101);
    expect(history[499].revision).toBe(600);
  });
});
