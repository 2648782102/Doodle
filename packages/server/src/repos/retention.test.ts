import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BoardItem, HistoryEntry } from "@doodle/contracts";
import { BoardRepository, HistoryIncompleteError } from "./board-repo.js";

function entry(revision: number): HistoryEntry {
  const item: BoardItem = { id: `i${revision}`, type: "rect", x: 0, y: 0, w: 10, h: 10, text: "", color: "#fff", author: "ai", createdAt: 1, updatedAt: 1 };
  return { type: "commands", actor: "ai", revision, timestamp: revision, commands: [], count: 0, items: { [item.id]: item } };
}

describe("event log retention", () => {
  it("keeps snapshots for a bounded window and refuses to replay beyond it", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-retention-"));
    const repo = new BoardRepository(dir);
    for (let revision = 1; revision <= 260; revision += 1) await repo.appendEvent("b", entry(revision));
    await repo.compactEvents("b");

    const lines = (await fs.readFile(path.join(dir, "b.events.jsonl"), "utf8")).split("\n").filter(Boolean);
    const withItems = lines.filter((line) => JSON.parse(line).items).length;
    expect(withItems).toBeLessThanOrEqual(200);
    expect(lines.length).toBe(260); // the command trail is never dropped

    await expect(repo.replay("b", 5)).rejects.toBeInstanceOf(HistoryIncompleteError);
    const recent = await repo.replay("b", 255);
    expect(Object.keys(recent.items)).toContain("i255");
  });
});
