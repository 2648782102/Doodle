import { describe, expect, it } from "vitest";
import { parseCommands } from "./index.js";

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RELATIONS = ["依赖", "导致", "属于", "对比", "下一步", "数据流向", "调用", "关联", "乱写"];
const SHAPES = ["note", "rect", "ellipse", "class", "actor", "usecase", "decision", "bogus"];
const KINDS = ["idea", "decision", "task", "risk", "question", "nope"];

function randomBatch(seed: number): unknown {
  const rand = rng(seed);
  const roll = rand();
  if (roll < 0.5) {
    const nodeCount = 1 + Math.floor(rand() * 4);
    const nodes = Array.from({ length: nodeCount }, (_, index) => ({
      ...(rand() < 0.8 ? { id: `n${index}` } : {}),
      label: rand() < 0.1 ? "" : `节点 ${index}`,
      ...(rand() < 0.3 ? { shape: SHAPES[Math.floor(rand() * SHAPES.length)] } : {}),
      ...(rand() < 0.2 ? { kind: KINDS[Math.floor(rand() * KINDS.length)] } : {}),
      ...(rand() < 0.2 ? { group: rand() < 0.5 ? "g0" : "ghost" } : {}),
    }));
    const edges = Array.from({ length: Math.floor(rand() * 4) }, () => ({
      from: `n${Math.floor(rand() * nodeCount)}`,
      to: `n${Math.floor(rand() * nodeCount)}`,
      relation: RELATIONS[Math.floor(rand() * RELATIONS.length)],
    }));
    return [
      {
        type: "diagram",
        actor: "ai",
        diagram: {
          layout: ["tiers", "architecture", "flow", "bogus"][Math.floor(rand() * 4)],
          nodes,
          ...(edges.length ? { edges } : {}),
          ...(rand() < 0.3 ? { groups: [{ id: "g0", title: "G" }] } : {}),
          ...(rand() < 0.1 ? { nodeOrder: ["n0", "ghost"] } : {}),
        },
      },
    ];
  }
  const commands: unknown[] = [];
  const count = 1 + Math.floor(rand() * 3);
  for (let index = 0; index < count; index += 1) {
    const kind = rand();
    if (kind < 0.4) {
      commands.push({
        type: "item.add",
        actor: rand() < 0.9 ? "ai" : "human",
        item: {
          id: `i${index}`,
          type: rand() < 0.8 ? "rect" : "bogus",
          x: rand() < 0.1 ? 1e9 : rand() * 500,
          y: rand() * 500,
          w: rand() < 0.1 ? -5 : 100,
          h: 60,
          text: rand() < 0.1 ? "bad\u0000text" : "ok",
          color: "#fff",
          ...(rand() < 0.2 ? { relation: RELATIONS[Math.floor(rand() * RELATIONS.length)] } : {}),
          ...(rand() < 0.2 ? { startItemId: "i0", endItemId: rand() < 0.5 ? "i0" : "i1" } : {}),
        },
      });
    } else if (kind < 0.7) {
      commands.push({ type: "item.update", actor: "ai", id: `i${index}`, patch: { x: rand() * 100, ...(rand() < 0.2 ? { relation: "乱写" } : {}) } });
    } else {
      commands.push({ type: "item.remove", actor: "ai", ids: [`i${index}`] });
    }
  }
  return commands;
}

describe("contract fuzzing", () => {
  it("never throws and always answers with a repairable shape", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const batch = randomBatch(seed);
      const result = parseCommands(batch);
      if (result.success) {
        expect(Array.isArray(result.commands)).toBe(true);
        expect(Array.isArray(result.ignoredFields)).toBe(true);
        for (const command of result.commands) expect(typeof command.type).toBe("string");
      } else {
        expect(typeof result.error.code).toBe("string");
        expect(typeof result.error.path).toBe("string");
        expect(typeof result.error.expected).toBe("string");
        expect(typeof result.error.fix).toBe("string");
        if (result.error.issues) expect(result.error.issues.length).toBeLessThanOrEqual(5);
      }
    }
  });

  it("reports every semantic problem it can see in one round trip", () => {
    const result = parseCommands([
      {
        type: "diagram",
        actor: "ai",
        diagram: {
          nodes: [
            { id: "a", label: "A" },
            { id: "a", label: "B" },
            { id: "c", label: "C", group: "ghost" },
          ],
          edges: [
            { from: "a", to: "a", relation: "调用" },
            { from: "a", to: "zzz", relation: "调用" },
          ],
        },
      },
    ]);
    expect(result.success).toBe(false);
    if (result.success) return;
    const codes = (result.error.issues ?? []).map((issue) => issue.code);
    expect(codes).toContain("DIAGRAM_DUPLICATE_NODE_ID");
    expect(codes).toContain("DIAGRAM_UNKNOWN_GROUP");
    expect(codes).toContain("DIAGRAM_SELF_LOOP");
    expect(codes).toContain("DIAGRAM_EDGE_UNKNOWN_NODE");
  });

  it("caps item text length", () => {
    const result = parseCommands([
      { type: "item.add", actor: "ai", item: { id: "x", type: "note", x: 0, y: 0, w: 100, h: 60, text: "a".repeat(4001), color: "#fff" } },
    ]);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.expected).toContain("4000");
  });
});
