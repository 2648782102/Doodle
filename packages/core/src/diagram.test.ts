import { describe, expect, it } from "vitest";
import { createBoard, reduce } from "./reduce.js";

describe("diagram command", () => {
  it("creates semantic nodes and relations from a high-level diagram", () => {
    const state = reduce(createBoard("test"), {
      type: "diagram",
      actor: "ai",
      diagram: {
        nodes: [
          { id: "a", label: "用户", kind: "task" },
          { id: "b", label: "前端", kind: "idea" },
        ],
        edges: [{ from: "a", to: "b", relation: "调用" }],
        layout: "flow",
      },
    });

    const items = Object.values(state.items);
    expect(items.filter((item) => item.type === "rect")).toHaveLength(2);
    const edge = items.find((item) => item.type === "line");
    expect(edge?.relation).toBe("调用");
    expect(edge?.startItemId).toBe("a");
    expect(edge?.endItemId).toBe("b");
    expect(state.revision).toBe(1);
  });
});
