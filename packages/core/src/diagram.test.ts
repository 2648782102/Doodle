import { describe, expect, it } from "vitest";
import { createBoard, reduce } from "./reduce.js";
import { diagramToItems } from "./diagram.js";
import { polylineHitsRect } from "./geometry.js";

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
    expect(items.filter((item) => item.type === "rect" && (item.id === "a" || item.id === "b"))).toHaveLength(2);
    const edge = items.find((item) => item.type === "line");
    expect(edge?.relation).toBe("调用");
    expect(edge?.startItemId).toBe("a");
    expect(edge?.endItemId).toBe("b");
    expect(state.revision).toBe(1);
  });

  it("emits frames, title, legend, styles and obstacle-free routes", () => {
    const items = diagramToItems(
      {
        title: "测试架构",
        description: "范围：运行时",
        direction: "LR",
        groups: [
          { id: "client", title: "客户端" },
          { id: "server", title: "服务端" },
        ],
        nodes: [
          { id: "ui", label: "UI 层", group: "client", role: "module" },
          { id: "api", label: "backend 端口", group: "client", role: "port" },
          { id: "svr", label: "GameSvr 场景权威", group: "server", role: "service" },
          { id: "eco", label: "Economy 资产", group: "server", role: "store" },
        ],
        edges: [
          { from: "ui", to: "api", relation: "调用" },
          { from: "api", to: "svr", relation: "调用" },
          { from: "svr", to: "eco", relation: "调用" },
          { from: "svr", to: "ui", relation: "数据流向", style: "dashed" },
        ],
      },
      "ai",
      1,
    );
    expect(items.filter((item) => item.type === "frame").length).toBeGreaterThanOrEqual(2);
    expect(items.some((item) => item.type === "text" && item.text === "测试架构")).toBe(true);
    expect(items.some((item) => item.type === "text" && item.text.includes("实线"))).toBe(true);
    expect(items.some((item) => item.type === "text" && item.text.includes("虚线"))).toBe(true);
    const dashed = items.find((item) => item.type === "line" && item.style === "dashed");
    expect(dashed?.labelAt).toBeDefined();
    expect(dashed?.color).toBe("#4c8dff");
    const nodes = items.filter((item) => item.type === "rect");
    for (const edge of items.filter((item) => item.type === "line" && item.startItemId)) {
      for (const node of nodes) {
        if (node.id === edge.startItemId || node.id === edge.endItemId) continue;
        expect(polylineHitsRect(edge.route!, node)).toBe(false);
      }
    }
    expect(items.find((item) => item.id === "ui")?.role).toBe("module");
  });
});
