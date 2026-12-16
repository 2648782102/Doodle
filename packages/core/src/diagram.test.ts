import { describe, expect, it } from "vitest";
import { createBoard, reduce } from "./reduce.js";
import { diagramToItems } from "./diagram.js";
import { polylineHitsRect, polylinesCross } from "./geometry.js";
import { measureBoard } from "./metrics.js";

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

  it("keeps a hub-heavy architecture graph near-zero crossings and no through-node edges", () => {
    const items = diagramToItems(
      {
        direction: "LR",
        groups: [
          { id: "client", title: "客户端" },
          { id: "local", title: "本地" },
          { id: "realm", title: "Realm" },
          { id: "assets", title: "资产" },
          { id: "ops", title: "发布" },
        ],
        nodes: [
          { id: "ui", label: "UI 层", group: "client" },
          { id: "backend", label: "backend 端口", group: "client" },
          { id: "realmapi", label: "realmApi", group: "client" },
          { id: "net", label: "net 协议", group: "client" },
          { id: "core", label: "core 模拟", group: "client" },
          { id: "physics", label: "physics", group: "client" },
          { id: "render", label: "render", group: "client" },
          { id: "perf", label: "perf", group: "client" },
          { id: "local", label: "local 单机", group: "local" },
          { id: "solo", label: "soloSave", group: "local" },
          { id: "colyseus", label: "Colyseus", group: "local" },
          { id: "lobby", label: "Lobby", group: "realm" },
          { id: "roommgr", label: "RoomMgr", group: "realm" },
          { id: "gamesvr", label: "GameSvr", group: "realm" },
          { id: "economy", label: "Economy", group: "realm" },
          { id: "gonet", label: "Go 网络", group: "realm" },
          { id: "blender", label: "Blender", group: "assets" },
          { id: "rustwasm", label: "RustWASM", group: "assets" },
          { id: "registry", label: "registry", group: "assets" },
          { id: "cdn", label: "CDN", group: "assets" },
          { id: "site", label: "site", group: "ops" },
          { id: "deploy", label: "deploy", group: "ops" },
          { id: "native", label: "native", group: "ops" },
          { id: "tools", label: "tools", group: "ops" },
          { id: "ci", label: "CI", group: "ops" },
        ],
        edges: [
          { from: "ui", to: "backend", relation: "调用" },
          { from: "ui", to: "render", relation: "调用" },
          { from: "backend", to: "net", relation: "调用" },
          { from: "backend", to: "local", relation: "调用" },
          { from: "backend", to: "realmapi", relation: "调用" },
          { from: "net", to: "core", relation: "调用" },
          { from: "net", to: "colyseus", relation: "调用" },
          { from: "core", to: "physics", relation: "调用" },
          { from: "core", to: "render", relation: "数据流向", style: "dashed" },
          { from: "core", to: "perf", relation: "数据流向", style: "dashed" },
          { from: "local", to: "core", relation: "调用" },
          { from: "local", to: "solo", relation: "数据流向", style: "dashed" },
          { from: "colyseus", to: "core", relation: "调用" },
          { from: "realmapi", to: "lobby", relation: "调用" },
          { from: "realmapi", to: "gamesvr", relation: "调用" },
          { from: "lobby", to: "roommgr", relation: "调用" },
          { from: "lobby", to: "economy", relation: "调用" },
          { from: "gamesvr", to: "economy", relation: "调用" },
          { from: "gamesvr", to: "core", relation: "调用" },
          { from: "gamesvr", to: "gonet", relation: "依赖" },
          { from: "gamesvr", to: "net", relation: "数据流向", style: "dashed" },
          { from: "blender", to: "registry", relation: "数据流向", style: "dashed" },
          { from: "rustwasm", to: "registry", relation: "数据流向", style: "dashed" },
          { from: "registry", to: "cdn", relation: "数据流向", style: "dashed" },
          { from: "cdn", to: "render", relation: "数据流向", style: "dashed" },
          { from: "deploy", to: "cdn", relation: "调用" },
          { from: "deploy", to: "site", relation: "关联" },
          { from: "ci", to: "deploy", relation: "关联" },
          { from: "native", to: "deploy", relation: "依赖" },
          { from: "tools", to: "backend", relation: "调用" },
        ],
      },
      "ai",
      1,
    );
    const lines = items.filter((item) => item.type === "line" && item.startItemId);
    const nodes = items.filter((item) => item.type === "rect" && !item.id.startsWith("legend"));
    let crossings = 0;
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const a = lines[i];
        const b = lines[j];
        if (a.startItemId === b.endItemId || a.endItemId === b.startItemId) continue;
        if (polylinesCross(a.route!, b.route!)) crossings += 1;
      }
    }
    expect(crossings).toBeLessThanOrEqual(1);
    for (const line of lines) {
      for (const node of nodes) {
        if (node.id === line.startItemId || node.id === line.endItemId) continue;
        expect(polylineHitsRect(line.route!, node)).toBe(false);
      }
    }
  });

  it("lays out a compact use case diagram with plain associations and a faithful legend", () => {
    const items = diagramToItems(
      {
        title: "用例",
        layout: "usecase",
        groups: [
          { id: "actors", title: "参与者" },
          { id: "system", title: "系统边界" },
        ],
        nodes: [
          { id: "user", label: "用户", shape: "actor", group: "actors", role: "actor" },
          { id: "admin", label: "管理员", shape: "actor", group: "actors", role: "actor" },
          { id: "a", label: "下单", shape: "usecase", group: "system", role: "use case" },
          { id: "b", label: "支付", shape: "usecase", group: "system", role: "use case" },
          { id: "c", label: "审计", shape: "usecase", group: "system", role: "use case" },
        ],
        edges: [
          { from: "user", to: "a", relation: "关联", arrow: false, label: "" },
          { from: "admin", to: "c", relation: "关联", arrow: false, label: "" },
          { from: "a", to: "b", relation: "依赖", style: "dashed", label: "«include»" },
        ],
      },
      "ai",
      1,
    );
    const user = items.find((item) => item.id === "user")!;
    const boundary = items.find((item) => item.type === "frame" && item.text === "系统边界")!;
    expect(user.x).toBeLessThan(boundary.x);
    for (const id of ["a", "b", "c"]) {
      const rect = items.find((item) => item.id === id)!;
      expect(rect.x).toBeGreaterThan(boundary.x);
      expect(rect.x + rect.w).toBeLessThan(boundary.x + boundary.w);
    }
    const association = items.find((item) => item.type === "line" && item.startItemId === "user")!;
    expect(association.arrow).toBe(false);
    expect(association.text).toBe("");
    const include = items.find((item) => item.type === "line" && item.startItemId === "a")!;
    expect(include.text).toBe("«include»");
    const legendText = items.filter((item) => item.type === "text").map((item) => item.text);
    expect(legendText.some((text) => text.includes("无箭头"))).toBe(true);
    expect(legendText.some((text) => text.includes("«include»"))).toBe(true);
  });

  it("keeps the declared node order inside a group", () => {
    const items = diagramToItems(
      {
        layout: "architecture",
        groups: [{ id: "g", title: "G" }],
        nodeOrder: ["c", "a", "b"],
        nodes: [
          { id: "a", label: "A", group: "g" },
          { id: "b", label: "B", group: "g" },
          { id: "c", label: "C", group: "g" },
        ],
      },
      "ai",
      1,
    );
    const x = (id: string) => items.find((item) => item.id === id)!.x;
    expect(x("c")).toBeLessThan(x("a"));
    expect(x("a")).toBeLessThan(x("b"));
  });

  it("fans out from one source without crossings", () => {
    const items = diagramToItems(
      {
        layout: "tiers",
        groups: [{ id: "a", title: "A" }, { id: "b", title: "B" }],
        nodes: [
          { id: "s", label: "S", group: "a" },
          { id: "t1", label: "T1", group: "b" },
          { id: "t2", label: "T2", group: "b" },
          { id: "t3", label: "T3", group: "b" },
        ],
        edges: [
          { from: "s", to: "t1", relation: "调用" },
          { from: "s", to: "t2", relation: "调用" },
          { from: "s", to: "t3", relation: "调用" },
        ],
      },
      "ai",
      1,
    );
    const metrics = measureBoard({
      id: "t",
      name: "t",
      revision: 1,
      updatedAt: 1,
      items: Object.fromEntries(items.map((item) => [item.id, item])),
    });
    expect(metrics.crossings).toBe(0);
    expect(metrics.overlaps).toBe(0);
  });
});
