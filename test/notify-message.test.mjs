import { describe, expect, it } from "vitest";
import { forgetPersonUndo, humanDeltaMessage, notePersonUndo, pickNotifyBaseline, selectedBoardIds, selectionAuthorLabel, selectionAuthorship } from "../dist/board/view/notify-message.js";

function board(revision, items) {
  return { id: "b", title: "t", revision, updatedAt: "2026-12-07T00:00:00.000Z", items };
}

function item(overrides) {
  return {
    id: "a",
    type: "note",
    x: 0,
    y: 0,
    w: 160,
    h: 90,
    text: "需求",
    color: "#f6d365",
    author: "ai",
    ...overrides,
  };
}

describe("human delta message", () => {
  it("names the relation and the ink, and stays shorter than a board dump", () => {
    const before = board(1, [
      item({ id: "need", text: "需求" }),
      item({ id: "review", text: "评审", x: 240 }),
    ]);
    const after = board(2, [
      ...before.items,
      item({ id: "sticky", text: "先问缓存", author: "human", y: 200 }),
      item({
        id: "edge", type: "line", text: "", author: "human", x: 160, y: 40, w: 80, h: 0,
        startItemId: "need", endItemId: "review",
      }),
      item({
        id: "ink", type: "stroke", text: "", author: "human", y: 320,
        points: [{ x: 0, y: 0 }, { x: 30, y: 8 }, { x: 60, y: 0 }],
      }),
    ]);

    const message = humanDeltaMessage(after, before);

    expect(message.needsAttention).toBe(true);
    expect(message.text).toContain("sticky · ");
    expect(message.text).toContain("edge · ");
    expect(message.text).toContain("ink · ");
    expect(message.text).toContain("先问缓存");
    expect(message.text).toContain("从「需求」连了一条箭头到「评审」");
    expect(message.text).toContain("手写");
    expect(message.text).toContain("draw_board.updates");
    expect(message.text).not.toContain("新增了「line」");
    expect(message.text).not.toContain("\"items\"");
    expect(message.text.length).toBeLessThan(1800);
  });

  it("keeps an older anchor across a reload and drops one from another board", () => {
    const opened = { id: "b", revision: 2 };
    const afterDrawing = { id: "b", revision: 5 };
    expect(pickNotifyBaseline(opened, afterDrawing)).toEqual({ baseline: opened, persist: false });
    expect(pickNotifyBaseline(null, afterDrawing)).toEqual({ baseline: afterDrawing, persist: true });
    expect(pickNotifyBaseline({ id: "other", revision: 1 }, afterDrawing)).toEqual({ baseline: afterDrawing, persist: true });
    expect(pickNotifyBaseline({ id: "b", revision: 9 }, afterDrawing)).toEqual({ baseline: afterDrawing, persist: true });
    expect(pickNotifyBaseline(afterDrawing, afterDrawing)).toEqual({ baseline: afterDrawing, persist: false });
  });

  it("includes an undo that restores AI text or puts an AI object back", () => {
    const edited = board(2, [item({ text: "原句", author: "ai" })]);
    const beforeEdit = board(1, [item({ text: "改过", author: "ai" })]);
    expect(humanDeltaMessage(edited, beforeEdit).needsAttention).toBe(false);
    notePersonUndo({ updates: [{ id: "a" }] });
    const restoredText = humanDeltaMessage(edited, beforeEdit);
    expect(restoredText.needsAttention).toBe(true);
    expect(restoredText.text).toContain("原句");
    expect(restoredText.summary).toContain("人改动了");
    forgetPersonUndo(["a"]);
    expect(humanDeltaMessage(edited, beforeEdit).needsAttention).toBe(false);

    const putBack = board(2, [item({ id: "gone", text: "会删", author: "ai" })]);
    notePersonUndo({ items: [{ id: "gone" }] });
    const restoredObject = humanDeltaMessage(putBack, board(1, []));
    expect(restoredObject.text).toContain("把「会删」放回去了");
    forgetPersonUndo(["gone"]);
    expect(humanDeltaMessage(putBack, board(1, [])).needsAttention).toBe(false);
  });

  it("says there is nothing to send when the person has not drawn", () => {
    const same = board(3, [item()]);
    const message = humanDeltaMessage(same, same);
    expect(message.needsAttention).toBe(false);
    expect(message.text).toContain("没有新的人为改动");
    expect(message.summary).toContain("没有新的人为改动");
    expect(message.text).not.toContain("\"items\"");
  });

  it("names a selection when nothing changed, and keeps a real delta when both exist", () => {
    const same = board(3, [
      item({ id: "need", text: "需求" }),
      item({ id: "review", text: "评审", x: 240 }),
    ]);
    const pointed = humanDeltaMessage(same, same, ["need_text", "missing"]);
    expect(pointed.needsAttention).toBe(true);
    expect(pointed.summary).toContain("当前选中 1 个对象");
    expect(pointed.summary).toContain("需求");
    expect(pointed.text).toContain("need · ");
    expect(pointed.text).not.toContain("review · ");
    expect(pointed.text).not.toContain("\"items\"");
    expect(pointed.text.length).toBeLessThan(1800);

    const moved = board(4, [
      item({ id: "need", text: "需求", x: 40, author: "human" }),
      item({ id: "review", text: "评审", x: 240 }),
    ]);
    const delta = humanDeltaMessage(moved, same, ["review"]);
    expect(delta.summary).toContain("人改动了");
    expect(delta.text).toContain("need · ");
    expect(delta.text).not.toContain("当前选中");
  });

  it("names who drew the selection", () => {
    const items = [
      { id: "need", author: "human" },
      { id: "review", author: "ai" },
    ];
    expect(selectionAuthorship(items, [])).toBeNull();
    expect(selectionAuthorship(items, ["missing"])).toBeNull();
    expect(selectionAuthorLabel(selectionAuthorship(items, selectedBoardIds({ need_text: true })))).toBe("人画的");
    expect(selectionAuthorLabel(selectionAuthorship(items, ["review"]))).toBe("AI 画的");
    expect(selectionAuthorLabel(selectionAuthorship(items, ["need", "review"]))).toBe("人和 AI");
  });

  it("maps a selected label back to its card", () => {
    expect(selectedBoardIds({ need_text: true, review: true, gone: false })).toEqual(["need", "review"]);
  });
});
