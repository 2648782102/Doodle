import { describe, expect, it } from "vitest";
import { LAYOUT_PROFILES, profileFor } from "./profiles.js";

describe("layout profiles", () => {
  it("uses the grid only when there is nothing to route", () => {
    expect(profileFor({ nodes: [{ id: "a", label: "A" }], layout: "flow" }).engine).toBe("grid");
    expect(
      profileFor({ nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], layout: "flow", edges: [{ from: "a", to: "b", relation: "调用" }] }).engine,
    ).toBe("layered");
  });

  it("keeps conservative defaults when no layout is given", () => {
    expect(profileFor({ nodes: [{ id: "a", label: "A" }] }).lanesByDefault).toBe(false);
  });

  it("describes every family as data", () => {
    expect(LAYOUT_PROFILES.tiers.columns).toBe("single");
    expect(LAYOUT_PROFILES.usecase.actorFirst).toBe(true);
    expect(Object.keys(LAYOUT_PROFILES).sort()).toEqual(["architecture", "compare", "flow", "tiers", "timeline", "usecase"]);
  });
});