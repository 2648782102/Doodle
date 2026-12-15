import { describe, expect, it } from "vitest";
import type { BoardItem } from "@doodle/contracts";
import { humanHandoff, inverseCommands } from "./board-history.js";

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
});
