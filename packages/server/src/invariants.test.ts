import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BoardCommand, BoardItem, BoardState } from "@doodle/contracts";
import { BoardRepository } from "./repos/board-repo.js";
import { BoardService } from "./services/board-service.js";
import { boardToSvg } from "./render.js";

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function makeService() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "doodle-invariants-"));
  return new BoardService(new BoardRepository(dir));
}

function snapshot(items: BoardState["items"]): string {
  return JSON.stringify(Object.entries(items).sort(([a], [b]) => a.localeCompare(b)));
}

function randomBatch(seed: number, step: number, live: Set<string>): BoardCommand[] {
  const rand = rng(seed * 100 + step);
  if (step === 0 || rand() < 0.4) {
    return [
      {
        type: "diagram",
        actor: "ai",
        diagram: {
          layout: "tiers",
          groups: [{ id: "g", title: "G" }],
          nodes: [
            { id: `d${step}a`, label: "A", group: "g" },
            { id: `d${step}b`, label: "B", group: "g" },
          ],
          edges: [{ from: `d${step}a`, to: `d${step}b`, relation: "调用" }],
        },
      },
    ];
  }
  if (rand() < 0.5 || live.size === 0) {
    const id = `i${step}`;
    live.add(id);
    return [{ type: "item.add", actor: "ai", item: { id, type: "rect", x: rand() * 400, y: rand() * 400, w: 120, h: 60, text: `t${step}`, color: "#fff" } }];
  }
  const id = [...live][Math.floor(rand() * live.size)];
  if (rand() < 0.5) return [{ type: "item.update", actor: "ai", id, patch: { x: rand() * 400, text: `moved ${step}` } }];
  live.delete(id);
  return [{ type: "item.remove", actor: "ai", ids: [id] }];
}

describe("server invariants", () => {
  it("revert reproduces the exact state of any earlier revision", async () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const service = await makeService();
      const live = new Set<string>();
      const recorded: string[] = [snapshot({})];
      for (let step = 0; step < 5; step += 1) {
        const result = await service.apply("b", randomBatch(seed, step, live));
        expect(result.error).toBeUndefined();
        recorded.push(snapshot(result.state.items));
      }
      const current = (await service.getState("b")).revision;
      const rand = rng(seed);
      const target = Math.floor(rand() * current); // 0 .. current-1
      const reverted = await service.revert("b", target);
      expect(reverted.ok).toBe(true);
      if (!reverted.ok) continue;
      expect(snapshot(reverted.state.items)).toBe(recorded[target]);
    }
  });

  it("preview never changes revision, items or history", async () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const service = await makeService();
      const live = new Set<string>();
      await service.apply("b", randomBatch(seed, 0, live));
      const before = await service.getState("b");
      const historyBefore = (await service.getHistory("b")).length;
      const preview = await service.preview("b", randomBatch(seed, 1, live));
      expect(preview.error).toBeUndefined();
      const after = await service.getState("b");
      expect(after.revision).toBe(before.revision);
      expect(snapshot(after.items)).toBe(snapshot(before.items));
      expect((await service.getHistory("b")).length).toBe(historyBefore);
    }
  });

  it("containers only grow when their members move", async () => {
    for (let seed = 1; seed <= 8; seed += 1) {
      const service = await makeService();
      const rand = rng(seed);
      const applied = await service.apply("b", [
        {
          type: "diagram",
          actor: "ai",
          diagram: {
            layout: "tiers",
            groups: [{ id: "g", title: "G" }],
            nodes: [
              { id: "a", label: "A", group: "g" },
              { id: "b", label: "B", group: "g" },
            ],
            edges: [{ from: "a", to: "b", relation: "调用" }],
          },
        },
      ]);
      const framesBefore = Object.values(applied.state.items).filter((item) => item.type === "frame");
      const moved = await service.apply("b", [{ type: "item.update", actor: "ai", id: "a", patch: { x: applied.state.items.a.x - 200 - rand() * 200 } }]);
      for (const frame of framesBefore) {
        const after = moved.state.items[frame.id];
        expect(after.w).toBeGreaterThanOrEqual(frame.w - 0.001);
        expect(after.h).toBeGreaterThanOrEqual(frame.h - 0.001);
        if (!frame.groupId) continue;
        for (const member of Object.values(moved.state.items)) {
          if (member.groupId !== frame.groupId || member.type === "frame") continue;
          expect(member.x).toBeGreaterThanOrEqual(after.x - 0.001);
          expect(member.y).toBeGreaterThanOrEqual(after.y - 0.001);
          expect(member.x + member.w).toBeLessThanOrEqual(after.x + after.w + 0.001);
          expect(member.y + member.h).toBeLessThanOrEqual(after.y + after.h + 0.001);
        }
      }
    }
  });

  it("renders extreme but valid boards without throwing or leaking raw markup", () => {
    const items: BoardItem[] = [
      { id: "far", type: "rect", x: 1_000_000, y: 1_000_000, w: 100_000, h: 100_000, text: "x".repeat(5000), color: "#fff", author: "ai", createdAt: 1, updatedAt: 1 },
      { id: "emoji", type: "note", x: 0, y: 0, w: 200, h: 120, text: "👨‍👩‍👧 line1\nline2 <script>alert(1)</script> & \"quotes\"", color: "#fde68a", author: "ai", createdAt: 1, updatedAt: 1 },
      { id: "edge", type: "line", x: 0, y: 0, w: 100, h: 0, text: "", color: "#64748b", author: "ai", createdAt: 1, updatedAt: 1, startItemId: "emoji", endItemId: "far", route: [{ x: 0, y: 0 }, { x: 100, y: 0 }], marker: "composition" },
    ];
    const svg = boardToSvg({ id: "b", name: "b", revision: 1, updatedAt: 1, items: Object.fromEntries(items.map((item) => [item.id, item])) });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(/&(?!amp;|lt;|gt;|quot;|apos;|#)/.test(svg)).toBe(false);
    expect(svg).not.toContain("<script>");
  });
});
