import { describe, expect, it } from "vitest";
import { YBoard } from "./yboard.js";

describe("YBoard", () => {
  it("replicates commands to another board through updates", () => {
    const a = new YBoard("test");
    const b = new YBoard("test");
    const unsub = a.onUpdate((update) => b.applyUpdate(update));

    a.applyCommand({
      type: "item.add",
      actor: "human",
      item: { id: "a", type: "note", x: 1, y: 2, w: 80, h: 40, text: "hello", color: "#fff" },
    });

    expect(b.getState().items.a?.text).toBe("hello");
    unsub();
  });
});
