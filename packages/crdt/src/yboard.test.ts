import { describe, expect, it } from "vitest";
import { YBoard } from "./yboard.js";

describe("YBoard", () => {
  it("replicates content to another board through updates", () => {
    const a = new YBoard("test");
    const b = new YBoard("test");
    const unsub = a.onUpdate((update) => b.applyUpdate(update));

    a.setItems({
      a: {
        id: "a",
        type: "note",
        x: 1,
        y: 2,
        w: 80,
        h: 40,
        text: "hello",
        color: "#fff",
        author: "human",
        createdAt: 1,
        updatedAt: 1,
      },
    });

    expect(b.getItems().a?.text).toBe("hello");
    unsub();
  });
});
