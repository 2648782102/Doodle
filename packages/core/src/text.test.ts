import { describe, expect, it } from "vitest";
import { labelBox, measureText, wrapLabel } from "./text.js";

describe("text measurement and wrapping", () => {
  it("measures CJK as full width and latin as ~0.6em", () => {
    expect(measureText("中文", 16)).toBe(32);
    expect(measureText("ab", 16)).toBeCloseTo(19.2);
  });

  it("never splits latin words mid-token", () => {
    const lines = wrapLabel("backend factory", 100, 16);
    expect(lines).toEqual(["backend", "factory"]);
  });

  it("wraps CJK per character", () => {
    expect(wrapLabel("服务器权威状态", 48, 16)).toEqual(["服务器", "权威状", "态"]);
  });

  it("hard-splits a single over-wide token", () => {
    expect(wrapLabel("abcdefghij", 40, 16, 3)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("sizes node boxes to their label within clamps", () => {
    const small = labelBox("hi", { minW: 150, maxW: 260 });
    expect(small.w).toBe(150);
    const long = labelBox("a very long subsystem label that keeps going and going", { minW: 150, maxW: 260 });
    expect(long.w).toBeLessThanOrEqual(260);
    expect(long.lines.length).toBeGreaterThan(1);
    expect(long.h).toBeGreaterThanOrEqual(76);
  });
});