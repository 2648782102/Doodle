import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "@doodle/contracts";
import { buildHandoff } from "./handoff.js";

describe("buildHandoff", () => {
  it("handles legacy history entries without commands", () => {
    const legacy = {
      type: "item.update",
      actor: "human",
      revision: 2,
      timestamp: 1,
      id: "a",
    } as unknown as HistoryEntry;

    const handoff = buildHandoff([legacy], 1);
    expect(handoff.changes).toBe(1);
    expect(handoff.touched).toContain("a");
  });
});
