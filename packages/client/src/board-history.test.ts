import { describe, expect, it } from "vitest";
import type { BoardItem } from "@doodle/contracts";
import { duplicateItems, humanHandoff, inverseCommands } from "./board-history.js";

const item = (id: string, x = 0): BoardItem => ({
  id,
  type: "note",
  x,
  y: 0,
  w: 100,
  h: 60,
  text: id,
  color: "#fff",
  author: "human",
  createdAt: 1,
  updatedAt: 1,
});

describe("board history helpers", () => {
  it("computes inverse commands", () => {
    const before = { a: item("a") };
    const after = { a: { ...item("a"), x: 20 } };
    const inverse = inverseCommands(before, after);
    expect(inverse[0]).toMatchObject({ type: "item.update", id: "a", patch: { x: 0 } });
  });

  it("summarizes human handoff", () => {
    const changes = humanHandoff([{
      actor: "human",
      revision: 2,
      commands: [{ type: "item.update", actor: "human", id: "a", patch: { text: "改了" } }],
    }]);
    expect(changes[0]).toMatchObject({ id: "a", action: "修改" });
  });

  it("describes move updates in human language", () => {
    const changes = humanHandoff([{
      actor: "human",
      revision: 3,
      commands: [{ type: "item.update", actor: "human", id: "a", patch: { x: 40, y: 60 } }],
    }]);
    expect(changes[0].text).toBe("移动了位置");
  });

  it("duplicates items with fresh ids and remaps connector endpoints", () => {
    const a = item("a");
    const b = item("b", 200);
    const line: BoardItem = {
      id: "l", type: "line", x: 100, y: 30, w: 100, h: 0, text: "关联", color: "#000",
      author: "human", createdAt: 1, updatedAt: 1, startItemId: "a", endItemId: "b",
    };
    const clones = duplicateItems([a, b, line]);
    expect(clones).toHaveLength(3);
    const ids = new Set(clones.map((clone) => clone.id));
    expect(ids.has("a")).toBe(false);
    const clonedLine = clones.find((clone) => clone.type === "line")!;
    expect(ids.has(clonedLine.startItemId!)).toBe(true);
    expect(ids.has(clonedLine.endItemId!)).toBe(true);
    expect(clones[0].x).toBe(24);
  });

  it("keeps endpoint references when only one end is duplicated", () => {
    const a = item("a");
    const line: BoardItem = {
      id: "l", type: "line", x: 100, y: 30, w: 100, h: 0, text: "关联", color: "#000",
      author: "human", createdAt: 1, updatedAt: 1, startItemId: "a", endItemId: "outside",
    };
    const clones = duplicateItems([a, line]);
    const clonedLine = clones.find((clone) => clone.type === "line")!;
    expect(clonedLine.endItemId).toBe("outside");
    expect(clonedLine.startItemId).not.toBe("a");
  });
});
