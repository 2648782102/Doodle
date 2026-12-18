import { describe, expect, it } from "vitest";
import type { BoardItem, BoardState } from "./types.js";
import { buildScene, sceneOpToSvg, sceneToSvg } from "./scene.js";
import type { SceneOp } from "./scene.js";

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

/** One fixed board that exercises every primitive the renderers can emit. */
const kitchenSink: BoardItem[] = [
  item({ id: "frame", type: "frame", x: 40, y: 40, w: 900, h: 620, text: "支付子系统", color: "#6f7c88", z: 1 }),
  item({ id: "cls", type: "class", x: 80, y: 100, w: 220, h: 120, text: "Order\n+ total(): number\n+ submit(): void", color: "#bfdbfe", z: 2 }),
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
  item({ id: "stroke", type: "stroke", x: 0, y: 0, w: 1, h: 1, color: "#26323d", points: [{ x: 420, y: 600 }, { x: 460, y: 640 }, { x: 520, y: 610 }], z: 3 }),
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
    id: "has", type: "line", x: 300, y: 80, w: 200, h: 0, color: "#64748b", relation: "关联",
    route: [{ x: 300, y: 80 }, { x: 500, y: 80 }], marker: "aggregation", z: 4,
  }),
  item({
    id: "plain", type: "line", x: 300, y: 120, w: 200, h: 0, color: "#64748b", relation: "关联", arrow: false, labelHidden: true,
    route: [{ x: 300, y: 120 }, { x: 500, y: 120 }], z: 4,
  }),
];

const ops = buildScene(state(kitchenSink));
const of = (id: string) => ops.filter((op) => op.itemId === id);
const kinds = (list: SceneOp[]) => list.map((op) => op.kind);

describe("buildScene", () => {
  it("emits every primitive kind for the kitchen-sink board", () => {
    expect(new Set(kinds(ops))).toEqual(
      new Set(["rect", "ellipse", "polygon", "polyline", "line", "text", "textLines"]),
    );
  });

  it("keeps paint order: frames first, connectors last", () => {
    const first = ops[0];
    expect(first.itemId).toBe("frame");
    expect(ops.map((op) => op.itemId).lastIndexOf("plain")).toBe(ops.length - 1);
  });

  it("splits a hopped connector into several polyline runs with a gap", () => {
    const runs = of("dashed").filter((op) => op.kind === "polyline");
    expect(runs.length).toBe(2);
    const [a, b] = runs.map((op) => (op.kind === "polyline" ? op.points : []));
    // the hop at y=100 leaves a 12px gap (6px each side)
    expect(a[a.length - 1]).toEqual({ x: 100, y: 94 });
    expect(b[0]).toEqual({ x: 100, y: 106 });
  });

  it("marks dashed connectors and leaves solid ones without a dash", () => {
    const dashed = of("dashed").filter((op) => op.kind === "polyline");
    expect(dashed.every((op) => op.style.dash === "8 6")).toBe(true);
    const solid = of("inherit").filter((op) => op.kind === "polyline");
    expect(solid.every((op) => op.style.dash === undefined)).toBe(true);
  });

  it("emits arrowheads and UML markers as explicit polygons", () => {
    const arrow = of("dashed").find((op) => op.tag === "arrowhead");
    expect(arrow?.kind).toBe("polygon");
    if (arrow?.kind === "polygon") {
      // tip sits on the route end
      expect(arrow.points[0]).toEqual({ x: 100, y: 200 });
      expect(arrow.points).toHaveLength(3);
    }

    const generalization = of("inherit").find((op) => op.tag === "marker");
    expect(generalization?.kind).toBe("polygon");
    if (generalization?.kind === "polygon") {
      expect(generalization.points[0]).toEqual({ x: 500, y: 0 });
      expect(generalization.style.fill).toBe("#fffdf6");
    }

    const composition = of("owns").find((op) => op.tag === "marker");
    if (composition?.kind === "polygon") {
      // diamonds sit at the start
      expect(composition.points[0]).toEqual({ x: 300, y: 40 });
      expect(composition.points).toHaveLength(4);
      expect(composition.style.fill).toBe("#64748b");
    }

    const aggregation = of("has").find((op) => op.tag === "marker");
    if (aggregation?.kind === "polygon") {
      expect(aggregation.style.fill).toBe("#fffdf6");
    }

    // plain association: no marker at all
    expect(of("plain").some((op) => op.kind === "polygon")).toBe(false);
  });

  it("emits a label chip for labelled connectors and none for hidden labels", () => {
    const chip = of("inherit").filter((op) => op.tag === "chip");
    expect(kinds(chip)).toEqual(["rect", "text"]);
    const rect = chip[0];
    if (rect.kind === "rect") {
      // anchor = midpoint of the only segment (400, 0); width = 2 chars * 14 + 12
      expect(rect.x).toBe(400 - 20);
      expect(rect.y).toBe(-22);
      expect(rect.w).toBe(40);
      expect(rect.h).toBe(20);
    }
    expect(of("plain").some((op) => op.tag === "chip")).toBe(false);
  });

  it("emits kind and role badges as a pill plus its label", () => {
    const kindBadge = of("decision").filter((op) => op.tag === "badge");
    expect(kinds(kindBadge)).toEqual(["rect", "text"]);
    expect(kindBadge[1].kind === "text" && kindBadge[1].text).toBe("决策");

    const roleBadge = of("rect").filter((op) => op.tag === "badge");
    expect(roleBadge[1].kind === "text" && roleBadge[1].text).toBe("gate");
  });

  it("wraps long labels into multi-line text blocks", () => {
    const lines = of("note").find((op) => op.kind === "textLines");
    expect(lines?.kind).toBe("textLines");
    if (lines?.kind === "textLines") {
      expect(lines.lines.length).toBeGreaterThan(1);
      expect(lines.lineHeight).toBeCloseTo(16 * 1.3, 6);
      expect(lines.style.anchor).toBe("start");
    }

    const body = of("cls").find((op) => op.tag === "body");
    expect(body?.kind).toBe("textLines");
    if (body?.kind === "textLines") {
      expect(body.lines).toEqual(["+ total(): number", "+ submit(): void"]);
      expect(body.style.fontSize).toBeCloseTo(16 * 0.9, 6);
    }
  });

  it("draws the frame as a dashed container with a fixed title ink", () => {
    const [container, title] = of("frame");
    expect(container.kind).toBe("rect");
    expect(container.style.dash).toBe("7 5");
    expect(title.kind).toBe("text");
    if (title.kind === "text") {
      expect(title.text).toBe("支付子系统");
      expect(title.style).toMatchObject({ fontSize: 14, fontWeight: 700, fill: "#475569" });
    }
  });

  it("draws class/interface dividers, component ports and the package tab", () => {
    expect(of("cls").some((op) => op.tag === "divider" && op.kind === "line")).toBe(true);
    expect(of("iface").some((op) => op.tag === "divider")).toBe(true);
    expect(of("comp").filter((op) => op.tag === "port")).toHaveLength(2);
    const tab = of("pkg")[0];
    expect(tab.kind).toBe("polygon");
    if (tab.kind === "polygon") expect(tab.points).toHaveLength(6);
  });

  it("draws the actor as a head plus limbs", () => {
    const actor = of("actor");
    expect(actor[0].kind).toBe("ellipse");
    expect(actor.filter((op) => op.kind === "line")).toHaveLength(4);
  });
});

describe("sceneToSvg", () => {
  it("maps every op to exactly one element, in order", () => {
    const svg = sceneToSvg(ops);
    expect(svg).toBe(ops.map(sceneOpToSvg).join("\n"));

    const tags = [...svg.matchAll(/<(rect|ellipse|polygon|polyline|line|text|tspan)\b/g)].map((match) => match[1]);
    const expected = ops.flatMap((op) => (op.kind === "textLines" ? ["text", ...op.lines.map(() => "tspan")] : [op.kind]));
    expect(tags).toEqual(expected);
  });

  it("carries the geometry and style of each op into its element", () => {
    for (const op of ops) {
      const element = sceneOpToSvg(op);
      if (op.kind === "rect") {
        expect(element).toContain(`x="${op.x}"`);
        expect(element).toContain(`width="${op.w}"`);
      }
      if (op.kind === "polygon" || op.kind === "polyline") {
        expect(element).toContain(`points="${op.points.map((point) => `${point.x},${point.y}`).join(" ")}"`);
      }
      if (op.style.dash) expect(element).toContain(`stroke-dasharray="${op.style.dash}"`);
      if (op.style.opacity !== undefined) expect(element).toContain(`opacity="${op.style.opacity}"`);
    }
  });

  it("escapes markup in labels so the SVG stays well-formed", () => {
    const svg = sceneToSvg(buildScene(state([item({ id: "x", type: "note", text: "<script> & \"q\"", role: "a&b" })])));
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt; &amp; &quot;q&quot;");
    expect(svg).toContain("a&amp;b");
  });

  it("returns an empty string for an empty board", () => {
    expect(buildScene(state([]))).toEqual([]);
    expect(sceneToSvg([])).toBe("");
  });
});
