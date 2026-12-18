import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { BoardItem, BoardState } from "@doodle/contracts";
import { buildScene, sceneToSvg } from "@doodle/core";
import type { SceneOp } from "@doodle/core";
import { SceneLayer } from "./canvas.js";

const item = (overrides: Partial<BoardItem> & { id: string }): BoardItem => ({
  type: "rect",
  x: 0,
  y: 0,
  w: 200,
  h: 100,
  text: "",
  color: "#fde68a",
  author: "ai",
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const state = (items: BoardItem[]): BoardState => ({
  id: "b",
  revision: 1,
  items: Object.fromEntries(items.map((entry) => [entry.id, entry])),
  updatedAt: 1,
});

/** Same shape of board as the core consistency test: every primitive, every style. */
const board: BoardItem[] = [
  item({ id: "frame", type: "frame", x: 40, y: 40, w: 900, h: 620, text: "支付子系统", color: "#6f7c88", z: 1 }),
  item({ id: "cls", type: "class", x: 80, y: 100, w: 220, h: 120, text: "Order\n+ total(): number", color: "#bfdbfe", z: 2 }),
  item({ id: "iface", type: "interface", x: 340, y: 100, w: 220, h: 120, text: "Payable\n+ pay(): void", color: "#ddd6fe", z: 2 }),
  item({ id: "comp", type: "component", x: 600, y: 100, w: 220, h: 120, text: "Gateway", color: "#bbf7d0", role: "gate", z: 2 }),
  item({ id: "pkg", type: "package", x: 80, y: 260, w: 220, h: 120, text: "billing", color: "#fed7aa", z: 2 }),
  item({ id: "actor", type: "actor", x: 340, y: 260, w: 120, h: 160, text: "住户", color: "#dbeafe", z: 2 }),
  item({ id: "usecase", type: "usecase", x: 500, y: 280, w: 220, h: 80, text: "下单", color: "#dbeafe", z: 2 }),
  item({ id: "decision", type: "decision", x: 760, y: 260, w: 180, h: 120, text: "库存够吗", kind: "decision", color: "#bbf7d0", z: 2 }),
  item({ id: "note", type: "note", x: 80, y: 420, w: 220, h: 140, kind: "idea", color: "#fde68a", z: 2, text: "这是一段足够长的中文说明文字，用来触发自动换行" }),
  item({ id: "rect", type: "rect", x: 340, y: 460, w: 200, h: 96, text: "网关", kind: "task", role: "gate", color: "#bfdbfe", z: 2 }),
  item({ id: "ellipse", type: "ellipse", x: 580, y: 460, w: 180, h: 120, text: "椭圆", color: "#fbcfe8", z: 2 }),
  item({ id: "text", type: "text", x: 80, y: 600, w: 320, h: 44, text: "标题文字", color: "#26323d", fontSize: 28, z: 3 }),
  item({ id: "stroke", type: "stroke", x: 0, y: 0, w: 1, h: 1, color: "#26323d", points: [{ x: 420, y: 600 }, { x: 460, y: 640 }], z: 3 }),
  item({
    id: "dashed", type: "line", x: 100, y: 0, w: 0, h: 200, color: "#4c8dff", relation: "数据流向", style: "dashed",
    route: [{ x: 100, y: 0 }, { x: 100, y: 200 }], hops: [{ x: 100, y: 100 }], z: 4,
  }),
  item({
    id: "inherit", type: "line", x: 300, y: 0, w: 200, h: 0, color: "#64748b", relation: "属于",
    route: [{ x: 300, y: 0 }, { x: 500, y: 0 }], marker: "generalization", z: 4,
  }),
  item({
    id: "owns", type: "line", x: 300, y: 40, w: 200, h: 0, color: "#64748b", relation: "属于",
    route: [{ x: 300, y: 40 }, { x: 500, y: 40 }], marker: "composition", z: 4,
  }),
  item({
    id: "plain", type: "line", x: 300, y: 120, w: 200, h: 0, color: "#64748b", relation: "关联", arrow: false, labelHidden: true,
    route: [{ x: 300, y: 120 }, { x: 500, y: 120 }], z: 4,
  }),
];

interface Element {
  tag: string;
  attrs: Record<string, string>;
  text: string;
}

function decode(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Flatten markup into (tag, sorted attributes, text) triples — order and quoting independent. */
function parse(markup: string): Element[] {
  const out: Element[] = [];
  const pattern = /<(rect|ellipse|polygon|polyline|line|text|tspan)\b([^>]*?)(\/?)>(?:([^<]*)<\/[a-z]+>)?/g;
  for (const match of markup.matchAll(pattern)) {
    const attrs: Record<string, string> = {};
    for (const attr of match[2].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) attrs[attr[1]] = decode(attr[2]);
    out.push({ tag: match[1], attrs, text: decode(match[4] ?? "") });
  }
  return out;
}

const ops: SceneOp[] = buildScene(state(board));

describe("client scene layer", () => {
  it("renders the same elements as the server SVG mapper", () => {
    const client = parse(renderToStaticMarkup(<SceneLayer ops={ops} />));
    const server = parse(sceneToSvg(ops));
    // one element per op, plus one <tspan> per wrapped line
    const tspans = ops.reduce((sum, op) => sum + (op.kind === "textLines" ? op.lines.length : 0), 0);
    expect(client).toHaveLength(ops.length + tspans);
    expect(client).toEqual(server);
  });

  it("keeps hop gaps, dashes, markers and chips in the client markup", () => {
    const markup = renderToStaticMarkup(<SceneLayer ops={ops} />);
    // the hopped connector is two runs, not one
    expect([...markup.matchAll(/<polyline/g)].length).toBe(
      ops.filter((op) => op.kind === "polyline").length,
    );
    expect(markup).toContain('stroke-dasharray="8 6"');
    expect(markup).toContain('stroke-dasharray="7 5"');
    // arrowhead + UML markers are polygons, never <marker>
    expect(markup).not.toContain("marker-end");
    expect([...markup.matchAll(/<polygon/g)].length).toBe(ops.filter((op) => op.kind === "polygon").length);
    expect(markup).toContain("数据流向");
    expect(markup).toContain("gate");
  });
});
