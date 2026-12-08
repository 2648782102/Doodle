import { describe, expect, it } from "vitest";
import { commitSceneBeforeNotify, copiedDeltaNotice, readBoardForNotify } from "../dist/infra/templates/client/notify-button.js";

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

  it("puts the one-line delta on the page without pretending it was delivered", () => {
    const notice = copiedDeltaNotice("人改动了 1 处：新增 1 · 修改 0 · 删除 0。");
    expect(notice).toContain("这个页面连不到当前对话");
    expect(notice).toContain("人改动了 1 处");
    expect(notice).not.toContain("已发送");
    expect(notice).not.toContain("\"items\"");
    const failed = copiedDeltaNotice("当前选中 1 个对象：需求。", false);
    expect(failed).toContain("剪贴板也没有写成");
    expect(failed).toContain("需求");
    expect(failed).not.toContain("改动已复制");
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

describe("the copy path only reports what came after the last copy", () => {
  function fakeButton() {
    const handlers = [];
    return {
      hidden: false,
      disabled: false,
      textContent: "",
      title: "",
      dataset: {},
      addEventListener(type, handler) { if (type === "click") handlers.push(handler); },
      click: async () => { for (const handler of handlers.splice(0)) await handler(); },
    };
  }

  function stubDom() {
    const banner = {
      id: "doodleSyncBanner",
      dataset: {},
      textContent: "",
      setAttribute() {},
      removeAttribute() {},
      classList: { add() {}, remove() {} },
    };
    globalThis.document = {
      querySelector: () => banner,
      createElement: () => banner,
      body: { append() {} },
    };
    globalThis.window = { setTimeout: () => 0, clearTimeout: () => {} };
  }

  function snapshot(revision, ids) {
    return {
      id: "b",
      title: "t",
      revision,
      updatedAt: "2026-12-07T00:00:00.000Z",
      items: ids.map((id) => ({
        id, type: "note", x: 0, y: 0, w: 160, h: 90, text: id,
        color: "#f6d365", author: "human",
      })),
    };
  }

  it("advances the anchor after a copy, so the next copy is only the new change", async () => {
    const { bindNotifyButton } = await import("../dist/infra/templates/client/notify-button.js");
    const copied = [];
    stubDom();
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: async (text) => { copied.push(text); } } },
    });

    let anchor = snapshot(0, []);
    const button = fakeButton();

    // The person draws one note, copies, draws another, copies again.
    for (const ids of [["n1"], ["n1", "n2"]]) {
      const current = snapshot(ids.length, ids);
      bindNotifyButton({
        button,
        canSend: () => false,
        capabilitiesPending: () => false,
        current: () => current,
        load: async () => current,
        baseline: () => anchor,
        advanceBaseline: (next) => { anchor = next; },
        publish: async () => {},
        send: async () => { throw new Error("not used"); },
        onSent: () => {},
      });
      await button.click();
    }

    expect(copied).toHaveLength(2);
    expect(copied[0]).toContain("n1");
    expect(copied[1]).toContain("n2");
    // The second copy must not restate n1, which the agent already answered.
    expect(copied[1]).not.toContain("n1");
  });

  it("keeps the anchor when the clipboard write failed, so nothing is lost", async () => {
    const { bindNotifyButton } = await import("../dist/infra/templates/client/notify-button.js");
    stubDom();
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: async () => { throw new Error("denied"); } } },
    });

    let anchor = snapshot(0, []);
    let advanced = false;
    const button = fakeButton();
    const current = snapshot(1, ["n1"]);
    bindNotifyButton({
      button,
      canSend: () => false,
      capabilitiesPending: () => false,
      current: () => current,
      load: async () => current,
      baseline: () => anchor,
      advanceBaseline: () => { advanced = true; },
      publish: async () => {},
      send: async () => { throw new Error("not used"); },
      onSent: () => {},
    });
    await button.click();

    expect(advanced).toBe(false);
    expect(button.textContent).toBe("摘要已显示");
  });
});
