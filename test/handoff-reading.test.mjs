import { describe, expect, it } from "vitest";
import { describeHandoff } from "../dist/board/view/handoff.js";

function item(overrides = {}) {
  return {
    id: "a",
    type: "note",
    x: 0,
    y: 0,
    w: 160,
    h: 90,
    text: "开始",
    color: "#f6d365",
    author: "ai",
    createdAt: "2026-11-15T00:00:00.000Z",
    updatedAt: "2026-11-15T00:00:00.000Z",
    ...overrides,
  };
}

function board(revision, items) {
  return {
    version: 1,
    id: "b",
    title: "t",
    revision,
    updatedAt: "2026-11-15T00:00:00.000Z",
    items,
  };
}

describe("handoff reads what the change means", () => {
  it("reads a text change as a relabel", () => {
    const handoff = describeHandoff(
      board(2, [item({ text: "从需求开始", author: "human" })]),
      board(1, [item({ text: "开始" })]),
    );

    expect(handoff.readings).toHaveLength(1);
    expect(handoff.readings[0].kind).toBe("relabel");
    expect(handoff.readings[0].reading).toContain("开始");
    expect(handoff.readings[0].reading).toContain("从需求开始");
  });

  it("reads a position change as a move, with the direction", () => {
    const handoff = describeHandoff(
      board(2, [item({ x: 400, y: 300, author: "human" })]),
      board(1, [item({ x: 0, y: 0 })]),
    );

    expect(handoff.readings[0].kind).toBe("move");
    expect(handoff.readings[0].reading).toMatch(/右下|右|下/);
  });

  it("reads a size change as a resize", () => {
    const handoff = describeHandoff(
      board(2, [item({ w: 320, h: 90, author: "human" })]),
      board(1, [item()]),
    );

    expect(handoff.readings[0].kind).toBe("resize");
  });

  it("reads a colour change as a restyle", () => {
    const handoff = describeHandoff(
      board(2, [item({ color: "#b8e0d2", author: "human" })]),
      board(1, [item()]),
    );

    expect(handoff.readings[0].kind).toBe("restyle");
  });

  it("reads a new human note as an addition to discuss", () => {
    const handoff = describeHandoff(
      board(2, [item({ id: "n", author: "human", text: "这里要加缓存" })]),
      board(1, []),
    );

    expect(handoff.readings[0].kind).toBe("add-note");
    expect(handoff.readings[0].reading).toContain("这里要加缓存");
  });

  it("reads a deletion as a removal", () => {
    const handoff = describeHandoff(
      board(2, []),
      board(1, [item({ author: "human" })]),
    );

    expect(handoff.readings[0].kind).toBe("remove");
  });

  it("prefers the most meaningful change when several apply", () => {
    const handoff = describeHandoff(
      board(2, [item({ text: "新标签", x: 40, color: "#b8e0d2", author: "human" })]),
      board(1, [item()]),
    );

    expect(handoff.readings[0].kind).toBe("relabel");
  });

  it("reads a new arrow as the relationship it draws", () => {
    const handoff = describeHandoff(
      board(2, [
        item({ id: "a", text: "需求", author: "human" }),
        item({ id: "b", text: "评审", x: 240, author: "human" }),
        item({
          id: "edge", type: "line", x: 160, y: 40, w: 80, h: 0, text: "", author: "human",
          startItemId: "a", endItemId: "b",
        }),
      ]),
      board(1, [
        item({ id: "a", text: "需求", author: "human" }),
        item({ id: "b", text: "评审", x: 240, author: "human" }),
      ]),
    );

    expect(handoff.readings[0].kind).toBe("connect");
    expect(handoff.readings[0].reading).toContain("需求");
    expect(handoff.readings[0].reading).toContain("评审");
    expect(handoff.readings[0].suggestion).toContain("关系");
  });

  it("reads a rebound arrow as a connection even when its box also moved", () => {
    const handoff = describeHandoff(
      board(2, [
        item({ id: "a", text: "需求" }),
        item({ id: "b", text: "评审", x: 240 }),
        item({
          id: "edge", type: "line", x: 200, y: 80, w: 40, h: 10, text: "", author: "human",
          startItemId: "a", endItemId: "b",
        }),
      ]),
      board(1, [
        item({ id: "a", text: "需求" }),
        item({ id: "b", text: "评审", x: 240 }),
        item({
          id: "edge", type: "line", x: 20, y: 20, w: 40, h: 0, text: "", author: "ai",
          endItemId: "a",
        }),
      ]),
    );

    expect(handoff.readings[0].kind).toBe("connect");
    expect(handoff.readings[0].reading).toContain("改接");
    expect(handoff.readings[0].kind).not.toBe("move");
  });

  it("reads a freehand mark as ink, not as an unnamed object", () => {
    const handoff = describeHandoff(
      board(2, [item({
        id: "ink", type: "stroke", text: "", author: "human",
        points: [{ x: 0, y: 0 }, { x: 20, y: 8 }, { x: 40, y: 2 }],
      })]),
      board(1, []),
    );

    expect(handoff.readings[0].kind).toBe("ink");
    expect(handoff.readings[0].reading).toContain("手写");
    expect(handoff.readings[0].reading).not.toContain("stroke");
  });

  it("says nothing when the human changed nothing", () => {
    const handoff = describeHandoff(board(2, [item()]), board(1, [item()]));

    expect(handoff.readings).toEqual([]);
  });

  it("stays bounded on a large handoff", () => {
    const many = Array.from({ length: 40 }, (_, index) => item({ id: `n${index}`, author: "human", text: `改 ${index}` }));
    const handoff = describeHandoff(board(2, many), board(1, many.map((entry) => ({ ...entry, text: "旧" }))));

    expect(handoff.readings.length).toBeLessThanOrEqual(12);
    expect(JSON.stringify(handoff.readings).length).toBeLessThan(4000);
  });
});

describe("every human edit names the object it changed", () => {
  const silent = {
    groupId: { groupId: "g1" },
    role: { role: "step" },
    lineShape: { type: "line", shape: "curve" },
    typeChange: { type: "rect" },
    authorFlip: { author: "human" },
  };

  for (const [name, override] of Object.entries(silent)) {
    it(`names the object for a ${name} change`, () => {
      const handoff = describeHandoff(
        board(2, [item({ ...override, author: "human" })]),
        board(1, [item()]),
      );

      expect(handoff.humanEdits).toHaveLength(1);
      // The copied text tells the agent to answer "with these ids"; an edit
      // with no reading leaves the person with no id to answer.
      expect(handoff.readings).toHaveLength(1);
      expect(handoff.readings[0].id).toBe("a");
      expect(handoff.readings[0].reading).toContain("开始");
    });
  }
});

describe("the copied handoff text carries an id for every change", () => {
  it("names the id the agent is told to answer with", async () => {
    const { humanDeltaMessage } = await import("../dist/board/view/notify-message.js");
    const before = board(1, [item()]);
    const after = board(2, [item({ groupId: "g1", author: "human" })]);

    const message = humanDeltaMessage(after, before, []);

    expect(message.needsAttention).toBe(true);
    expect(message.text).toContain("- a ·");
    expect(message.text).toContain("请用这些 id 做 draw_board.updates 回应");
  });
});
