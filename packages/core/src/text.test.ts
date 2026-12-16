import { describe, expect, it } from "vitest";
import { labelBox, measureText, wrapLabel } from "./text.js";
import { markerShape } from "./geometry.js";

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

  it("honours explicit line breaks", () => {
    expect(wrapLabel("第一行\n第二行", 400, 16)).toEqual(["第一行", "第二行"]);
    expect(wrapLabel("类名\n+ id: string\n+ save(): void", 400, 16)).toEqual(["类名", "+ id: string", "+ save(): void"]);
  });
});

describe("line markers", () => {
  it("puts triangles at the end and diamonds at the start", () => {
    const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const triangle = markerShape(line, "generalization");
    expect(triangle).toHaveLength(3);
    expect(triangle[0]).toEqual({ x: 100, y: 0 });
    const diamond = markerShape(line, "composition");
    expect(diamond).toHaveLength(4);
    expect(diamond[0]).toEqual({ x: 0, y: 0 });
  });
});
