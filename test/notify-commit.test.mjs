import { describe, expect, it } from "vitest";
import { commitSceneBeforeNotify, readBoardForNotify } from "../dist/infra/templates/client/notify-button.js";

describe("notify reads the board after the open edit is committed", () => {
  it("does not read until prepare has finished", async () => {
    const order = [];
    const board = { id: "b", revision: 2, items: [{ id: "sticky", text: "先问缓存" }] };
    const read = await readBoardForNotify(
      async () => { order.push("prepare"); },
      async () => { order.push("read"); return board; },
    );
    expect(order).toEqual(["prepare", "read"]);
    expect(read.items[0].text).toBe("先问缓存");
  });

  it("blurs the editor, then writes the live scene, then flushes", async () => {
    const order = [];
    let scene = [];
    await commitSceneBeforeNotify({
      blurEditing: () => {
        order.push("blur");
        scene = [{ id: "sticky", text: "先问缓存" }];
      },
      afterBlur: async () => { order.push("frame"); },
      sceneElements: () => scene,
      schedule: (elements) => { order.push(`schedule:${elements.length}`); },
      flush: async () => { order.push("flush"); return "saved"; },
    });
    expect(order).toEqual(["blur", "frame", "schedule:1", "flush"]);
  });

  it("still flushes a debounced drag when the scene has no elements to reschedule", async () => {
    const order = [];
    await commitSceneBeforeNotify({
      blurEditing: () => { order.push("blur"); },
      afterBlur: async () => {},
      sceneElements: () => [],
      schedule: () => { order.push("schedule"); },
      flush: async () => { order.push("flush"); return "saved"; },
    });
    expect(order).toEqual(["blur", "flush"]);
  });
});
