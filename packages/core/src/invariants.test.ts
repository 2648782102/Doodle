import { describe, expect, it } from "vitest";
import { diagramToItems } from "./diagram.js";
import { measureBoard } from "./metrics.js";
import { applyCommandsToItems } from "./reduce.js";
import { createBoard } from "./reduce.js";
import type { BoardItem, BoardState, DiagramInput } from "./types.js";

/** Deterministic PRNG so a failing property is reproducible from its seed. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LABELS = ["A", "订单服务", "gateway", "很长的中文标签用于测试换行行为", "e\u0301moji \u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "line1\nline2", ""];

function randomDiagram(seed: number, layout: "tiers" | "architecture"): DiagramInput {
  const rand = rng(seed);
  const nodeCount = 4 + Math.floor(rand() * 6);
  const groupCount = 2 + Math.floor(rand() * 2);
  const groups = Array.from({ length: groupCount }, (_, index) => ({ id: `g${index}`, title: `组 ${index}` }));
  const nodes = Array.from({ length: nodeCount }, (_, index) => ({
    id: `n${index}`,
    label: LABELS[Math.floor(rand() * LABELS.length)],
    group: groups[Math.floor(rand() * groupCount)].id,
    ...(rand() < 0.3 ? { role: "service" } : {}),
  }));
  const edges: DiagramInput["edges"] = [];
  for (let from = 0; from < nodeCount; from += 1) {
    for (let to = from + 1; to < nodeCount; to += 1) {
      if (rand() < 0.35) edges!.push({ from: `n${from}`, to: `n${to}`, relation: "调用" });
    }
  }
  return { layout, detail: "full", groups, nodes, edges };
}

function stateOf(items: BoardItem[]): BoardState {
  return { id: "t", name: "t", revision: 1, updatedAt: 1, items: Object.fromEntries(items.map((item) => [item.id, item])) };
}

describe("engine invariants", () => {
  it("lane separation never adds crossings or through-node edges", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      for (const layout of ["tiers", "architecture"] as const) {
        const input = randomDiagram(seed, layout);
        const trunk = measureBoard(stateOf(diagramToItems({ ...input, lanes: false }, "ai", 1)));
        const lanes = measureBoard(stateOf(diagramToItems({ ...input, lanes: true }, "ai", 1)));
        expect(lanes.crossings, `seed ${seed} ${layout}`).toBeLessThanOrEqual(trunk.crossings);
        expect(lanes.throughNodes, `seed ${seed} ${layout}`).toBeLessThanOrEqual(trunk.throughNodes);
      }
    }
  });

  it("is reproducible: the same input always yields the same geometry metrics", () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const input = randomDiagram(seed, "tiers");
      const first = measureBoard(stateOf(diagramToItems(input, "ai", 1)));
      const second = measureBoard(stateOf(diagramToItems(input, "ai", 1)));
      expect(second).toEqual(first);
    }
  });

  it("keeps label anchors and hop marks on their routes", () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const items = diagramToItems(randomDiagram(seed, "architecture"), "ai", 1);
      for (const item of items) {
        if (item.type !== "line" || !item.route?.length) continue;
        const xs = item.route.map((point) => point.x);
        const ys = item.route.map((point) => point.y);
        if (item.labelAt) {
          expect(item.labelAt.x).toBeGreaterThanOrEqual(Math.min(...xs) - 1);
          expect(item.labelAt.x).toBeLessThanOrEqual(Math.max(...xs) + 1);
          expect(item.labelAt.y).toBeGreaterThanOrEqual(Math.min(...ys) - 1);
          expect(item.labelAt.y).toBeLessThanOrEqual(Math.max(...ys) + 1);
        }
        for (const hop of item.hops ?? []) {
          const onRoute = item.route.some((point, index) => {
            if (index === 0) return false;
            const a = item.route![index - 1];
            const b = point;
            const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            const t = ((hop.x - a.x) * (b.x - a.x) + (hop.y - a.y) * (b.y - a.y)) / (length * length);
            if (t < 0 || t > 1) return false;
            return Math.hypot(a.x + t * (b.x - a.x) - hop.x, a.y + t * (b.y - a.y) - hop.y) <= 1;
          });
          expect(onRoute, `hop off route on ${item.id}`).toBe(true);
        }
      }
    }
  });

  it("never throws on fuzzed diagrams and keeps every number finite", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const input = randomDiagram(seed, seed % 2 === 0 ? "tiers" : "architecture");
      const items = diagramToItems(input, "ai", 1);
      for (const item of items) {
        for (const value of [item.x, item.y, item.w, item.h]) expect(Number.isFinite(value)).toBe(true);
        for (const point of item.route ?? []) {
          expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
        }
      }
    }
  });

  it("keeps item bookkeeping consistent under random command sequences", () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const rand = rng(seed);
      let state = createBoard("t");
      const live = new Set<string>();
      for (let step = 0; step < 8; step += 1) {
        const roll = rand();
        if (roll < 0.5 || live.size === 0) {
          const id = `i${step}`;
          const result = applyCommandsToItems(state.items, [
            { type: "item.add", actor: "ai", item: { id, type: "rect", x: 0, y: 0, w: 100, h: 60, text: "x", color: "#fff" } },
          ]);
          state = { ...state, items: result.items };
          live.add(id);
        } else if (roll < 0.8) {
          const id = [...live][Math.floor(rand() * live.size)];
          const result = applyCommandsToItems(state.items, [{ type: "item.update", actor: "ai", id, patch: { x: rand() * 500 } }]);
          state = { ...state, items: result.items };
        } else {
          const id = [...live][Math.floor(rand() * live.size)];
          const result = applyCommandsToItems(state.items, [{ type: "item.remove", actor: "ai", ids: [id] }]);
          state = { ...state, items: result.items };
          live.delete(id);
        }
        expect(Object.keys(state.items).sort()).toEqual([...live].sort());
      }
    }
  });
});