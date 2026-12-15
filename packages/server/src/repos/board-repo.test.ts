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
});
