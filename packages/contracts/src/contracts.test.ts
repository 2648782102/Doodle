import { describe, expect, it } from "vitest";
import { parseCommands } from "./index.js";

const add = (actor: "human" | "ai") => ({
  type: "item.add" as const,
  actor,
  item: { type: "note" as const, x: 0, y: 0, w: 100, h: 60, text: "x", color: "#fff" },
});

describe("command contract", () => {
  it("rejects mixed actor batches", () => {
    const result = parseCommands([add("human"), add("ai")]);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe("MIXED_ACTORS");
  });

  it("requires node ids when a diagram has edges", () => {
    const result = parseCommands([
      {
        type: "diagram",
        actor: "ai",
        diagram: {
          nodes: [{ label: "A" }, { label: "B" }],
          edges: [{ from: "a", to: "b", relation: "调用" }],
        },
      },
    ]);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe("DIAGRAM_NODE_ID_REQUIRED");
  });

  it("accepts a valid diagram batch", () => {
    const result = parseCommands([
      {
        type: "diagram",
        actor: "ai",
        diagram: {
          nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
          edges: [{ from: "a", to: "b", relation: "调用" }],
        },
      },
    ]);
    expect(result.success).toBe(true);
  });

  it("accepts UML shape types", () => {
    const result = parseCommands([
      {
        type: "item.add",
        actor: "ai",
        item: { type: "class", x: 0, y: 0, w: 200, h: 96, text: "User", color: "#fff" },
      },
    ]);
    expect(result.success).toBe(true);
  });
});
