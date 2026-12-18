import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "@doodle/contracts";
import { buildHandoff } from "./handoff.js";

const entry = (revision: number, actor: "human" | "ai", commands: HistoryEntry["commands"]): HistoryEntry => ({
  type: "commands",
  actor,
  revision,
  timestamp: 1,
  commands,
  count: commands.length,
});

describe("buildHandoff", () => {
  it("collects the ids a human touched since a revision", () => {
    const handoff = buildHandoff(
      [
        entry(1, "ai", [{ type: "item.add", actor: "ai", item: { id: "a", type: "note", x: 0, y: 0, w: 10, h: 10, text: "", color: "#fff" } }]),
        entry(2, "human", [
          { type: "item.update", actor: "human", id: "a", patch: { x: 5 } },
          { type: "item.remove", actor: "human", ids: ["b"] },
        ]),
      ],
      1,
    );
    expect(handoff.changes).toBe(1);
    expect(handoff.touched.sort()).toEqual(["a", "b"]);
  });

  it("reports no changes when the human did nothing", () => {
    const handoff = buildHandoff([entry(1, "ai", [])], 0);
    expect(handoff.changes).toBe(0);
    expect(handoff.touched).toEqual([]);
  });
});