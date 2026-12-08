import { describe, expect, it } from "vitest";
import { diagramToBoardItems, parseBoard, resolveDiagramLayout } from "../dist/board/types.js";
import { expandRecipe } from "../dist/board/diagram/recipe.js";

function diagram(overrides = {}) {
  return {
    nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    edges: [],
    ...overrides,
  };
}

describe("diagram layout modes", () => {
  it("defaults to top-down flow for a plain graph", () => {
    const layout = resolveDiagramLayout(diagram({ edges: [{ from: "a", to: "b" }] }));

    expect(layout.positions.get("a").x).toBeLessThan(layout.positions.get("b").x);
    expect(layout.positions.get("a").y).toBe(layout.positions.get("b").y);
  });

  it("lays a timeline out along one horizontal axis", () => {
    const layout = resolveDiagramLayout(diagram({
      mode: "timeline",
      nodes: [
        { id: "a", label: "需求", column: 0 },
        { id: "b", label: "设计", column: 1 },
        { id: "c", label: "上线", column: 2 },
      ],
    }));

    const y = new Set([...layout.positions.values()].map((point) => point.y));
    expect(y.size).toBe(1);
    expect(layout.positions.get("a").x).toBeLessThan(layout.positions.get("b").x);
    expect(layout.positions.get("b").x).toBeLessThan(layout.positions.get("c").x);
  });

  it("lays a compare view out as two columns", () => {
    const layout = resolveDiagramLayout(diagram({
      mode: "compare",
      nodes: [
        { id: "a1", label: "现状 1", column: 0 },
        { id: "a2", label: "现状 2", column: 0 },
        { id: "b1", label: "方案 1", column: 1 },
        { id: "b2", label: "方案 2", column: 1 },
      ],
    }));

    const left = [layout.positions.get("a1"), layout.positions.get("a2")];
    const right = [layout.positions.get("b1"), layout.positions.get("b2")];
    expect(new Set(left.map((point) => point.x)).size).toBe(1);
    expect(new Set(right.map((point) => point.x)).size).toBe(1);
    expect(left[0].x).toBeLessThan(right[0].x);
  });

  it("lays a matrix out on a strict grid", () => {
    const layout = resolveDiagramLayout(diagram({
      mode: "matrix",
      nodes: [
        { id: "a", label: "r0c0", row: 0, column: 0 },
        { id: "b", label: "r0c1", row: 0, column: 1 },
        { id: "c", label: "r1c0", row: 1, column: 0 },
        { id: "d", label: "r1c1", row: 1, column: 1 },
      ],
    }));

    expect(layout.positions.get("a").y).toBe(layout.positions.get("b").y);
    expect(layout.positions.get("a").x).toBe(layout.positions.get("c").x);
    expect(layout.positions.get("c").y).toBeGreaterThan(layout.positions.get("a").y);
    expect(layout.positions.get("d").x).toBeGreaterThan(layout.positions.get("c").x);
  });

  it("gives explicit positions strict precedence over a mode", () => {
    const layout = resolveDiagramLayout(diagram({
      mode: "timeline",
      nodes: [{ id: "a", label: "A", row: 3, column: 2 }, { id: "b", label: "B" }],
    }));

    expect(layout.positions.get("a").x).toBeGreaterThan(layout.positions.get("b").x);
  });

  it("keeps nodes that form a cycle layoutable in every mode", () => {
    for (const mode of ["flow", "timeline", "compare", "matrix"]) {
      const layout = resolveDiagramLayout(diagram({
        mode,
        nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }],
        edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }],
      }));
      expect(layout.positions.size).toBe(3);
      for (const point of layout.positions.values()) {
        expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
      }
    }
  });

  it("stacks a timeline series vertically when several nodes share a column", () => {
    const layout = resolveDiagramLayout(diagram({
      mode: "timeline",
      nodes: [
        { id: "a", label: "T1", column: 0 },
        { id: "a2", label: "T1 备注", column: 0 },
        { id: "b", label: "T2", column: 1 },
      ],
    }));

    expect(layout.positions.get("a").x).toBe(layout.positions.get("a2").x);
    expect(layout.positions.get("a2").y).toBeGreaterThan(layout.positions.get("a").y);
  });

  it("snakes a long flow instead of emitting one unreadable strip", () => {
    const nodes = Array.from({ length: 16 }, (_, index) => ({ id: `n${index}`, label: `Step ${index + 1}` }));
    const edges = Array.from({ length: 15 }, (_, index) => ({ from: `n${index}`, to: `n${index + 1}` }));
    const layout = resolveDiagramLayout(diagram({ mode: "flow", nodes, edges }));
    const xs = [...layout.positions.values()].map((point) => point.x);
    const ys = [...layout.positions.values()].map((point) => point.y);

    // Six columns of 190px + 70px gap, not sixteen.
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(6 * 260);
    expect(new Set(ys).size).toBeGreaterThan(1);
  });

  it("keeps a snaked flow from drifting further down each wrapped row", () => {
    /*
     * The failure this guards is subtle: a snake that adds the pass index to a
     * running row count puts each wrapped row lower than the last, so a long
     * chain walks down the page and leaves the frame. Every band must sit at
     * the same y, and the whole diagram must stay inside the frame.
     */
    const nodes = Array.from({ length: 24 }, (_, index) => ({ id: `n${index}`, label: `Step ${index + 1}` }));
    const edges = Array.from({ length: 23 }, (_, index) => ({ from: `n${index}`, to: `n${index + 1}` }));
    const items = diagramToBoardItems(diagram({ mode: "flow", nodes, edges }));
    const cards = items.filter((item) => item.variant === "card");
    const rows = [...new Set(cards.map((card) => card.y))].sort((a, b) => a - b);

    expect(rows.length).toBeGreaterThan(2);
    // Equal spacing: no row sits lower than its neighbour by more than one
    // card height plus the gap, and the first gap equals the rest.
    const gaps = rows.slice(1).map((y, index) => y - rows[index]);
    expect(new Set(gaps).size, `row gaps drifted: ${gaps.join(", ")}`).toBe(1);
  });

  it("draws every edge, including skip and vertical links", () => {
    const items = diagramToBoardItems({
      mode: "flow",
      nodes: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
        { id: "c", label: "C" },
        { id: "d", label: "D" },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "a", to: "d" },
        { from: "b", to: "c" },
      ],
    });
    const lines = items.filter((item) => item.type === "line");

    expect(lines).toHaveLength(3);
    expect(lines.map((line) => [line.startItemId, line.endItemId])).toEqual([
      ["a", "b"],
      ["a", "d"],
      ["b", "c"],
    ]);
  });

  it("keeps the declared nodes and edges when a recipe is also present", () => {
    /*
     * A model often names a recipe and then spells out the graph. The recipe
     * branches rebuilt both nodes and edges from `steps`, so the declared graph
     * was thrown away — and the reply still said success. 62 of 305 recorded
     * runs did this. Here `steps` would make a straight four-step chain; the
     * declared edges are a loop, and the loop must be what gets drawn.
     */
    const items = diagramToBoardItems(expandRecipe({
      recipe: "flow",
      steps: ["提交", "评审", "发布", "验证"],
      nodes: [
        { id: "a", label: "提交" },
        { id: "b", label: "评审" },
        { id: "c", label: "发布" },
        { id: "d", label: "验证" },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "b", to: "c" },
        { from: "c", to: "d" },
        { from: "d", to: "b" },
      ],
    }));
    const lines = items.filter((item) => item.type === "line");

    expect(lines).toHaveLength(4);
    expect(lines.map((line) => [line.startItemId, line.endItemId])).toContainEqual(["d", "b"]);
  });

  it("stacks sibling branches instead of drawing them on one point", () => {
    /*
     * Two arms of a decision share a derived column. They were both placed at
     * the column's first free row, so 上线 and 暂缓 landed on the same
     * coordinate and a correct branch diagram graded as overlapping.
     */
    const layout = resolveDiagramLayout(diagram({
      mode: "flow",
      nodes: [
        { id: "q", label: "是否上线" },
        { id: "y", label: "上线" },
        { id: "n", label: "暂缓" },
        { id: "r", label: "复盘" },
      ],
      edges: [
        { from: "q", to: "y" },
        { from: "q", to: "n" },
        { from: "y", to: "r" },
        { from: "n", to: "r" },
      ],
    }));
    const yes = layout.positions.get("y");
    const no = layout.positions.get("n");

    expect(yes.x).toBe(no.x);
    expect(yes.y).not.toBe(no.y);
  });

  it("reads a direction word as the mode it names", () => {
    /*
     * `mode` is a four-value enum, but agents write the words they use to
     * describe a picture: "horizontal", "left-right", "LR", "vertical". 42
     * recorded runs sent one, and a recipe was present in every case, so the
     * value was silently discarded. Rejecting it now would trade a silent
     * failure for a loud one on a field whose meaning is not in doubt.
     */
    const expanded = (mode) => expandRecipe({ mode, nodes: [{ id: "a", label: "A" }] }).mode;

    expect(expanded("horizontal")).toBe("flow");
    expect(expanded("left-right")).toBe("flow");
    expect(expanded("LR")).toBe("flow");
    expect(expanded("linear")).toBe("flow");
    expect(expanded("vertical")).toBe("timeline");
    expect(expanded("top-down")).toBe("timeline");
    // The real values still mean themselves.
    expect(expanded("flow")).toBe("flow");
    expect(expanded("matrix")).toBe("matrix");
    // An unknown word is left alone so the layout rejection still names it.
    expect(expanded("diagonal")).toBe("diagonal");
  });

  it("names a bad node colour at the field the caller wrote", () => {
    /*
     * `parseBoard` sees generated items, so `color: "blue"` was reported as
     * `items[1].color` — a path that does not exist in the request. The colour
     * is still rejected rather than guessed: "blue" has no single meaning.
     */
    expect(() => expandRecipe({ nodes: [{ id: "a", label: "A", color: "blue" }] }))
      .toThrowError();
    try {
      expandRecipe({ nodes: [{ id: "a", label: "A", color: "blue" }] });
      throw new Error("should have thrown");
    } catch (error) {
      // The path is the part the model repairs against, so it is what is checked.
      expect(error.path).toBe('diagram.nodes["a"].color');
      expect(error.code).toBe("INVALID_COLOR");
    }
    expect(expandRecipe({ nodes: [{ id: "a", label: "A", color: "#dbeafe" }] }).nodes).toHaveLength(1);
  });

  it("continues the sequence in one column when only rows are given", () => {
    // A timeline author states the axis once (`column: 0`) and then advances
    // `row`; nodes that carry only a row must stay on that axis instead of
    // being pushed into a second column at x = 300.
    const nodes = [
      { id: "a", label: "1", column: 0, row: 0 },
      { id: "b", label: "2", row: 1 },
      { id: "c", label: "3", row: 2 },
    ];
    const layout = resolveDiagramLayout(diagram({ mode: "timeline", nodes }));
    const xs = new Set([...layout.positions.values()].map((point) => point.x));
    const ys = [...layout.positions.values()].map((point) => point.y);

    expect(xs.size).toBe(1);
    expect(new Set(ys).size).toBe(3);
  });

  it("suffixes generated ids that already exist on the board", () => {
    // A second iteration commonly reuses `n1`; that used to fail the whole call
    // with `Duplicate board item ID`.
    const first = diagramToBoardItems({
      nodes: [{ id: "n1", label: "First" }],
      edges: [],
    });
    const second = diagramToBoardItems(
      { nodes: [{ id: "n1", label: "Second" }], edges: [] },
      "ai",
      first.map((item) => item.id),
    );
    const board = { version: 1, id: "b", title: "t", revision: 0, updatedAt: new Date().toISOString(), items: [...first, ...second], notes: [] };

    expect(second.some((item) => item.id === "n1_2")).toBe(true);
    expect(() => parseBoard(board)).not.toThrow();
  });

  it("keeps a wide matrix on one page so rows stay row-major", () => {
    /*
     * Thirteen columns used to split 7 + 6 and stack the slices: the first
     * band read 能力 0…6 then 能力 13…19, and only the next band returned to
     * 能力 7…12. A table's rows are its meaning, so the layout compacts short
     * cells onto one page instead of paginating by column.
     */
    const nodes = Array.from({ length: 26 }, (_, index) => ({
      id: `m${index}`,
      label: `能力 ${index}`,
      column: index % 13,
      row: Math.floor(index / 13),
    }));
    const items = diagramToBoardItems({ mode: "matrix", nodes, edges: [] }, "ai", []);
    const cards = items.filter((item) => item.role === "step");
    const at = (index) => cards.find((item) => item.id === `m${index}`);

    expect(new Set(cards.map((item) => item.w)).size).toBe(1);
    expect(at(0).y).toBe(at(12).y);
    expect(at(13).y).toBe(at(25).y);
    expect(at(0).y).toBeLessThan(at(13).y);
    expect(at(0).x).toBeLessThan(at(12).x);
    // Row-major: the second row restarts at the left margin, below the first.
    expect(at(13).x).toBe(at(0).x);
    expect(at(25).x).toBe(at(12).x);
  });

  it("keeps captions clear of the legend band", () => {
    /*
     * The legend is drawn below the deepest route. Captions placed before that
     * band existed could land at y=421 while the legend began at y=422 — free
     * space by two separate passes, a collision to the reader.
     */
    const items = diagramToBoardItems({
      title: "身份服务架构",
      nodes: [
        { id: "web", label: "Web 前端" }, { id: "bff", label: "BFF 网关" },
        { id: "auth", label: "认证服务" }, { id: "user", label: "用户服务" },
        { id: "db", label: "用户库", role: "evidence" }, { id: "cache", label: "会话缓存", role: "evidence" },
        { id: "dec", label: "是否命中缓存", role: "decision" },
      ],
      edges: [
        { from: "web", to: "bff" }, { from: "bff", to: "auth" }, { from: "bff", to: "user" },
        { from: "auth", to: "cache", label: "读写" }, { from: "user", to: "db", label: "SQL" },
        { from: "auth", to: "user", label: "查询" }, { from: "user", to: "dec" }, { from: "dec", to: "cache" },
      ],
    }, "ai", []);
    const legend = items.find((item) => item.id === "diagram_legend");
    const labelled = items.filter((item) => item.type === "line" && item.labelAt);

    expect(legend).toBeTruthy();
    expect(labelled).toHaveLength(3);
    for (const line of labelled) {
      const half = 13;
      expect(line.labelAt.y + half).toBeLessThan(legend.y);
    }
  });

  it("accepts a connector that appears before its endpoints", () => {
    // Models often emit the line first and the shapes after it.
    const board = {
      version: 1, id: "b", title: "t", revision: 0, updatedAt: new Date().toISOString(),
      notes: [],
      items: [
        { id: "l", type: "line", x: 10, y: 10, w: 80, h: 0, text: "", color: "#64748b", author: "ai", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), startItemId: "s", endItemId: "e" },
        { id: "s", type: "rect", x: 10, y: 10, w: 80, h: 40, text: "S", color: "#ffffff", author: "ai", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        { id: "e", type: "rect", x: 200, y: 10, w: 80, h: 40, text: "E", color: "#ffffff", author: "ai", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      ],
    };
    expect(() => parseBoard(board)).not.toThrow();
  });

  it("treats omitted edges as an empty list instead of crashing", () => {
    // `edges` is optional in the schema, so a node card or a plain sequence is
    // legitimate. It used to reach the generator as `undefined` and surface as
    // "Cannot read properties of undefined (reading 'length')", which named no
    // field and gave the caller no way to recover.
    expect(() => expandRecipe({ nodes: [{ id: "a", label: "A" }] })).not.toThrow();
    const items = diagramToBoardItems(expandRecipe({ nodes: [{ id: "a", label: "A" }] }), "ai", []);
    expect(items.some((item) => item.type === "rect" && item.role === "step")).toBe(true);
  });

  it("stacks a row-only timeline on one vertical axis", () => {
    // AGENTS.md tells an agent to advance a timeline with `row`. With no node
    // declaring a `column`, each row-only step used to take its own column, so
    // eight steps fanned out into a 2030-wide diagonal band instead of a
    // readable column.
    const nodes = Array.from({ length: 6 }, (_, index) => ({ id: `n${index}`, label: `step ${index}`, row: index }));
    const items = diagramToBoardItems(expandRecipe({ mode: "timeline", nodes, edges: [] }), "ai", []);
    const steps = items.filter((item) => item.role === "step");

    expect(steps).toHaveLength(6);
    expect(new Set(steps.map((item) => item.x)).size).toBe(1);
    expect(new Set(steps.map((item) => item.y)).size).toBe(6);
  });

  /*
   * The three failures that made a generated diagram look broken, pinned as
   * properties rather than pixel snapshots: content must stay inside its
   * frame, cards must never overlap, and a connector must never pass through a
   * card it does not connect.
   */
  function geometry(items) {
    const frame = items.find((item) => item.role === "frame");
    const nodes = items.filter((item) => item.type !== "line" && item.role !== "frame" && item.role !== "label");
    const lines = items.filter((item) => item.type === "line");
    const pathOf = (line) => line.route ?? [{ x: line.x, y: line.y }, { x: line.x + line.w, y: line.y + line.h }];
    const points = items.flatMap((item) => (item.type === "line" ? pathOf(item) : [
      { x: item.x, y: item.y },
      { x: item.x + item.w, y: item.y + item.h },
    ]));
    return { frame, nodes, lines, pathOf, points };
  }

  it("keeps every generated object inside the diagram frame", () => {
    const nodes = Array.from({ length: 22 }, (_, index) => ({ id: `t${index}`, label: `阶段 ${index}`, column: 0, row: index }));
    const items = diagramToBoardItems(expandRecipe({ mode: "timeline", nodes, edges: [] }), "ai", []);
    const { frame, points } = geometry(items);

    expect(frame.w).toBeLessThanOrEqual(2000);
    expect(frame.h).toBeLessThanOrEqual(1200);
    expect(Math.min(...points.map((point) => point.x))).toBeGreaterThanOrEqual(frame.x);
    expect(Math.min(...points.map((point) => point.y))).toBeGreaterThanOrEqual(frame.y);
    expect(Math.max(...points.map((point) => point.x))).toBeLessThanOrEqual(frame.x + frame.w);
    expect(Math.max(...points.map((point) => point.y))).toBeLessThanOrEqual(frame.y + frame.h);
  });

  it("never overlaps two cards, even when a rank or a row is long", () => {
    const cases = [
      {
        mode: "timeline",
        nodes: Array.from({ length: 22 }, (_, index) => ({ id: `t${index}`, label: `阶段 ${index}`, column: 0, row: index })),
        edges: [],
      },
      {
        mode: "matrix",
        nodes: Array.from({ length: 26 }, (_, index) => ({ id: `m${index}`, label: `单元 ${index}`, column: index % 13, row: Math.floor(index / 13) })),
        edges: [],
      },
      {
        mode: "flow",
        nodes: [{ id: "hub", label: "网关" }, ...Array.from({ length: 9 }, (_, index) => ({ id: `s${index}`, label: `服务 ${index}` }))],
        edges: Array.from({ length: 9 }, (_, index) => ({ from: "hub", to: `s${index}` })),
      },
    ];
    for (const input of cases) {
      const { nodes } = geometry(diagramToBoardItems(expandRecipe(input), "ai", []));
      for (let left = 0; left < nodes.length; left += 1) {
        for (let right = left + 1; right < nodes.length; right += 1) {
          const a = nodes[left];
          const b = nodes[right];
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          expect(overlap, `${input.mode}: ${a.id} overlaps ${b.id}`).toBe(false);
        }
      }
      expect(Math.min(...nodes.map((node) => node.w))).toBeGreaterThanOrEqual(80);
    }
  });

  it("routes each edge once and never through a card it does not connect", () => {
    const diagram = {
      title: "身份服务架构",
      nodes: [
        { id: "web", label: "Web 前端" }, { id: "bff", label: "BFF 网关" },
        { id: "auth", label: "认证服务" }, { id: "user", label: "用户服务" },
        { id: "db", label: "用户库", role: "evidence" }, { id: "cache", label: "会话缓存", role: "evidence" },
        { id: "dec", label: "是否命中缓存", role: "decision" },
      ],
      edges: [
        { from: "web", to: "bff" }, { from: "bff", to: "auth" }, { from: "bff", to: "user" },
        { from: "auth", to: "cache", label: "读写" }, { from: "user", to: "db", label: "SQL" },
        { from: "auth", to: "user", label: "查询" }, { from: "user", to: "dec" }, { from: "dec", to: "cache" },
      ],
    };
    const { nodes, lines, pathOf } = geometry(diagramToBoardItems(diagram, "ai", []));

    expect(lines).toHaveLength(diagram.edges.length);
    for (const line of lines) {
      const path = pathOf(line);
      for (let index = 1; index < path.length; index += 1) {
        const a = path[index - 1];
        const b = path[index];
        const left = Math.min(a.x, b.x);
        const right = Math.max(a.x, b.x);
        const top = Math.min(a.y, b.y);
        const bottom = Math.max(a.y, b.y);
        for (const node of nodes) {
          if (node.id === line.startItemId || node.id === line.endItemId) continue;
          const horizontal = a.y === b.y;
          const through = horizontal
            ? left < node.x + node.w && node.x < right && a.y > node.y && a.y < node.y + node.h
            : top < node.y + node.h && node.y < bottom && a.x > node.x && a.x < node.x + node.w;
          expect(through, `${line.id} crosses ${node.id}`).toBe(false);
        }
      }
    }
  });
});
