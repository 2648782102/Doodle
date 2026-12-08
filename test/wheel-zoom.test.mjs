import { describe, expect, it } from "vitest";
import { localizeUpstreamText, nextWheelZoom } from "../dist/infra/templates/client/theme.js";

/** The curve Excalidraw applies on top of the linear step. It is not an inverse. */
function excalidrawWheel(zoom, deltaY) {
  const sign = Math.sign(deltaY);
  const absDelta = Math.abs(deltaY);
  const delta = absDelta > 10 ? 10 * sign : deltaY;
  return zoom - delta / 100 + Math.log10(Math.max(1, zoom)) * -sign * Math.min(1, absDelta / 20);
}

describe("ctrl+wheel zoom", () => {
  it("returns to the start after the same number of steps each way", () => {
    let zoom = 1;
    for (let step = 0; step < 5; step += 1) zoom = nextWheelZoom(zoom, -120);
    expect(zoom).toBeGreaterThan(1);
    for (let step = 0; step < 5; step += 1) zoom = nextWheelZoom(zoom, 120);
    expect(zoom).toBe(1);

    let upstream = 1;
    for (let step = 0; step < 5; step += 1) upstream = excalidrawWheel(upstream, -120);
    for (let step = 0; step < 5; step += 1) upstream = excalidrawWheel(upstream, 120);
    expect(upstream).toBeLessThan(1);
  });

  it("keeps a small trackpad delta small", () => {
    expect(nextWheelZoom(1, -2)).toBe(1.02);
    expect(nextWheelZoom(1.02, 2)).toBe(1);
  });
});

describe("upstream property labels", () => {
  it("names the arrow type control in Chinese", () => {
    expect(localizeUpstreamText("Arrow type")).toBe("箭头类型");
    expect(localizeUpstreamText("Sharp arrow")).toBe("直线箭头");
    expect(localizeUpstreamText("Curved arrow")).toBe("曲线箭头");
    expect(localizeUpstreamText("Elbow arrow")).toBe("折线箭头");
    expect(localizeUpstreamText("More options")).toBe("更多选项");
    expect(localizeUpstreamText("Find on canvas")).toBe("在画布上查找");
    expect(localizeUpstreamText("Find text on canvas...")).toBe("在画布上查找文字…");
    expect(localizeUpstreamText("Crop image")).toBe("裁剪图片");
    expect(localizeUpstreamText("Finish image cropping")).toBe("完成裁剪");
    expect(localizeUpstreamText("2 results")).toBe("2 个结果");
    expect(localizeUpstreamText("Crow's foot (many) — X")).toBe("鸦爪（多） — X");
    expect(localizeUpstreamText("描边")).toBe("描边");
  });
});
