import { describe, expect, it } from "vitest";
import { applyCommandsToItems } from "./reduce.js";
import type { BoardCommand } from "./types.js";

const add = (id: string, extra: Record<string, unknown> = {}): BoardCommand => ({
  type: "item.add",
  actor: "ai",
  item: { id, type: "note", x: 0, y: 0, w: 80, h: 40, text: id, color: "#fff", ...extra } as never,
});

describe("applyCommandsToItems", () => {
  it("adds, updates and removes", () => {
    let items = applyCommandsToItems({}, [add("a")]).items;
    items = applyCommandsToItems(items, [{ type: "item.update", actor: "human", id: "a", patch: { text: "changed" } }]).items;
    expect(items.a.text).toBe("changed");
    expect(items.a.author).toBe("human");
    items = applyCommandsToItems(items, [{ type: "item.remove", actor: "human", ids: ["a"] }]).items;
    expect(Object.keys(items)).toHaveLength(0);
  });

  it("assigns increasing z and respects explicit z", () => {
    const { items } = applyCommandsToItems({}, [add("a"), add("b"), add("c", { z: 10 }), add("d")]);
    expect(items.a.z).toBe(1);
    expect(items.b.z).toBe(2);
    expect(items.c.z).toBe(10);
    expect(items.d.z).toBe(11);
  });

  it("places diagram items above existing ones", () => {
    const { items } = applyCommandsToItems({}, [
      add("a", { z: 5 }),
      { type: "diagram", actor: "ai", diagram: { nodes: [{ id: "n1", label: "一" }, { id: "n2", label: "二" }] } },
    ]);
    expect(items.n1.z).toBe(6);
    expect(items.n2.z).toBe(7);
  });

  it("updates z, fontSize and locked", () => {
    const { items } = applyCommandsToItems({}, [
      add("a"),
      { type: "item.update", actor: "human", id: "a", patch: { z: 42, fontSize: 24, locked: true } },
    ]);
    expect(items.a.z).toBe(42);
    expect(items.a.fontSize).toBe(24);
    expect(items.a.locked).toBe(true);
  });

  it("makes connectors follow their endpoints unless a route is pinned", () => {
    const { items } = applyCommandsToItems({}, [
      add("a"),
      add("b"),
      { type: "item.add", actor: "ai", item: { id: "free", type: "line", x: 0, y: 0, w: 0, h: 0, text: "", color: "#64748b", startItemId: "a", endItemId: "b" } },
      { type: "item.add", actor: "ai", item: { id: "pinned", type: "line", x: 0, y: 0, w: 0, h: 0, text: "", color: "#64748b", startItemId: "a", endItemId: "b", route: [{ x: 0, y: 0 }, { x: 10, y: 0 }] } },
    ]);
    expect(items.free.autoRoute).toBe(true);
    expect(items.pinned.autoRoute).toBeUndefined();
  });

  it("resets hops and recomputes the label anchor when a route is patched", () => {
    const seeded = applyCommandsToItems({}, [
      add("a"),
      add("b"),
      { type: "item.add", actor: "ai", item: { id: "l", type: "line", x: 0, y: 0, w: 0, h: 0, text: "", color: "#64748b", startItemId: "a", endItemId: "b", route: [{ x: 0, y: 0 }, { x: 100, y: 0 }], hops: [{ x: 50, y: 0 }] } },
    ]).items;
    const patched = applyCommandsToItems(seeded, [
      { type: "item.update", actor: "ai", id: "l", patch: { route: [{ x: 0, y: 0 }, { x: 0, y: 80 }] } },
    ]).items;
    expect(patched.l.hops).toBeUndefined();
    expect(patched.l.labelAt).toEqual({ x: 0, y: 40 });
    expect(patched.l.w).toBe(0);
    expect(patched.l.h).toBe(80);
  });
});