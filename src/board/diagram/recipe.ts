/**
 * High-level diagram recipes.
 *
 * Turns a short intent (`flow`, `review`, `decision`, `timeline`,
 * `architecture`) plus human-readable steps into the same semantic node/edge
 * shape `diagram` already accepts. This keeps the geometry engine unchanged:
 * recipes are sugar for authoring, not a second rendering path.
 */

import type { DiagramInput, DiagramMode, ExpandedDiagramInput } from "../model/types.js";
import { BoardValidationError } from "../errors.js";
import { DIAGRAM_MODES } from "../model/limits.js";

export type DiagramRecipe = NonNullable<DiagramInput["recipe"]>;

function idFor(index: number): string {
  return `step_${index + 1}`;
}

/**
 * Read the direction words a model writes as the mode they mean.
 *
 * `mode` is a four-value enum, but agents reach for the vocabulary they use
 * when describing a picture: "horizontal", "left-right", "vertical", "linear".
 * Recorded runs sent 42 such values across 305 runs, and every one of them was
 * silently discarded because a recipe was present. Rejecting them once the
 * recipe no longer hides them would trade one silent failure for a loud one, on
 * a field the caller clearly meant something unambiguous by.
 *
 * Only directions with one reading are mapped. `flow` and `timeline` already
 * default to a horizontal axis and a vertical one respectively, so the alias is
 * the same picture the author asked for — never a reinterpretation of content.
 */
const MODE_ALIASES: Record<string, DiagramMode> = {
  horizontal: "flow",
  "left-right": "flow",
  "left to right": "flow",
  lr: "flow",
  linear: "flow",
  sequence: "flow",
  vertical: "timeline",
  vertical_top_down: "timeline",
  "top-down": "timeline",
};

function normalizeMode(mode: string | undefined): DiagramMode | undefined {
  if (!mode) return undefined;
  const key = mode.trim().toLowerCase().replace(/[_\s]+/g, "-");
  const direct = MODE_ALIASES[key] ?? MODE_ALIASES[key.replace(/-/g, " ")];
  return direct ?? (mode as DiagramMode);
}

/**
 * Reject a bad node colour at the field the caller actually wrote.
 *
 * The colour rule lives in `parseBoard`, which sees the generated *items*, so
 * `color: "blue"` on a diagram node was reported as `items[1].color` — a path
 * that does not exist in the request the model sent. The model then has to
 * guess that node 1 was the culprit. Checking here keeps the message, the code,
 * and the repair identical while pointing at `diagram.nodes[].color`.
 *
 * This still rejects rather than guesses: "blue" has no single meaning in a
 * palette, and silently picking one would persist a colour nobody asked for.
 */
function assertNodeColors(nodes: readonly { id: string; color?: string }[]): void {
  for (const node of nodes) {
    if (node.color === undefined) continue;
    if (/^#[0-9a-f]{6}$/i.test(node.color) || node.color === "transparent") continue;
    throw new BoardValidationError(
      `Node ${JSON.stringify(node.id)} has color ${JSON.stringify(node.color)}; expected a six-digit hex value`,
      "INVALID_COLOR",
      `diagram.nodes[${JSON.stringify(node.id)}].color`,
      "#rrggbb or transparent",
      `Use a six-digit hex value such as #f6d365, or transparent for no fill.`,
    );
  }
}

export function expandRecipe(diagram: DiagramInput): ExpandedDiagramInput {
  if (!diagram.recipe) {
    if (!diagram.nodes || diagram.nodes.length === 0) {
      throw new BoardValidationError(
        "diagram has no nodes and no recipe",
        "DIAGRAM_EMPTY",
        "diagram.nodes",
        "at least one node, or recipe + steps",
        `Send nodes: [{ id: "a", label: "Start" }, ...] with optional edges, or use the shortcut recipe: "flow" with steps: ["Start", "Next", ...].`,
      );
    }
    // `edges` is optional in the schema: a node card or a short label sequence
    // is a legitimate diagram. Leaving it undefined reached `generate.ts` as
    // `diagram.edges.some(...)` and surfaced as a bare
    // "Cannot read properties of undefined (reading 'length')", which told the
    // agent nothing about the fix. Normalise the field here so every downstream
    // reader can rely on an array.
    assertNodeColors(diagram.nodes ?? []);
    return {
      ...diagram,
      mode: normalizeMode(diagram.mode),
      edges: diagram.edges ?? [],
    } as ExpandedDiagramInput;
  }
  const RECIPES = ["flow", "review", "decision", "timeline", "architecture"] as const;
  if (!RECIPES.includes(diagram.recipe as typeof RECIPES[number])) {
    throw new BoardValidationError(
      `diagram recipe ${JSON.stringify(diagram.recipe)} is not one of ${RECIPES.join(", ")}`,
      "INVALID_RECIPE",
      "diagram.recipe",
      RECIPES.join(", "),
      `Use "flow" for a sequence, "decision" for options, or "timeline" for an ordered axis.`,
    );
  }
  /*
   * An explicit `nodes` array wins over `steps`.
   *
   * A model routinely sends both: it names a recipe and then spells out the
   * graph it actually wants. The branches below rebuild nodes and edges from
   * `steps` alone, so every such call discarded the declared nodes *and* edges
   * and still replied success. 62 of 305 recorded runs did this, and it is why
   * a branch diagram came back as a straight line with the rollback edge
   * missing — the model had declared all four edges correctly.
   *
   * Silently dropping part of a request is the worst thing a write tool can do,
   * because the caller cannot notice. `nodes` is the field that cannot be
   * ignored: a caller who wants only the recipe omits it.
   */
  if (diagram.nodes?.length) {
    assertNodeColors(diagram.nodes);
    return {
      ...diagram,
      mode: normalizeMode(diagram.mode),
      edges: diagram.edges ?? [],
    } as ExpandedDiagramInput;
  }
  const steps = (diagram.steps ?? []).map((step) => step.trim()).filter(Boolean);
  if (!steps.length) {
    throw new BoardValidationError(
      `recipe "${diagram.recipe}" has no usable steps`,
      "RECIPE_STEPS_REQUIRED",
      "diagram.steps",
      "at least one non-empty string",
      `Send steps: ["收集需求", "实现", "验证"]. Blank and whitespace-only entries are ignored, so an array of them counts as empty.`,
    );
  }
  if (diagram.recipe === "review") {
    const labels = [steps[0], "收集反馈", "修订并完成", ...steps.slice(1)];
    return expandRecipe({ ...diagram, recipe: "flow", steps: labels });
  }
  if (diagram.recipe === "decision") {
    const options = (diagram.options ?? []).map((option) => option.trim()).filter(Boolean);
    const outcome = steps[steps.length - 1];
    const preceding = steps.slice(0, -1);
    const nodes = [
      ...preceding.map((label, index) => ({ id: idFor(index), label, role: "step" as const })),
      ...options.map((label, index) => ({ id: `option_${index + 1}`, label, role: "decision" as const, column: preceding.length })),
      { id: "outcome", label: outcome, role: "step" as const, column: preceding.length + 1, emphasis: "focus" as const },
    ];
    const edges = [
      ...preceding.slice(1).map((_, index) => ({ from: idFor(index), to: idFor(index + 1) })),
      ...(preceding.length && options.length ? [{ from: idFor(preceding.length - 1), to: "option_1" }] : []),
      ...options.map((_, index) => ({ from: `option_${index + 1}`, to: "outcome" })),
    ];
    return { ...diagram, mode: normalizeMode(diagram.mode) ?? "flow", nodes, edges };
  }
  const mode: DiagramMode = diagram.recipe === "timeline" ? "timeline"
    : diagram.recipe === "architecture" ? "flow"
      : "flow";
  const nodes = steps.map((label, index) => ({
    id: idFor(index),
    label,
    ...(mode === "timeline" ? { column: 0, row: index } : {}),
  }));
  const edges = steps.slice(1).map((_, index) => ({ from: idFor(index), to: idFor(index + 1) }));
  return { ...diagram, mode, nodes, edges };
}

export function validateDiagram(diagram: ExpandedDiagramInput): void {
  if (diagram.nodes.length > 48 || diagram.edges.length > 96) {
    throw new BoardValidationError(
      `Diagram has ${diagram.nodes.length} nodes and ${diagram.edges.length} edges; the limit is 48 and 96`,
      "DIAGRAM_TOO_LARGE",
      "diagram.nodes",
      "at most 48 nodes and 96 edges per diagram",
      `Split into two diagrams drawn side by side, or summarize sub-steps with a single node's detail text.`,
    );
  }
  const mode = diagram.mode ?? "flow";
  if (!DIAGRAM_MODES.includes(mode)) {
    throw new BoardValidationError(
      `Diagram mode ${JSON.stringify(mode)} is not one of flow, timeline, compare, matrix`,
      "INVALID_DIAGRAM_MODE",
      "diagram.mode",
      DIAGRAM_MODES.join(", "),
      `Use "flow" for a dependency graph, "timeline" for an ordered sequence, "compare" for two sides, or "matrix" for a grid.`,
    );
  }
  const nodeIds = new Set<string>();
  const reserved = new Set(["diagram_title", "diagram_subtitle", "diagram_legend", "diagram_frame"]);
  for (const node of diagram.nodes) {
    const id = node.id?.trim();
    if (!id || nodeIds.has(id) || reserved.has(id) || id.endsWith("_detail") || /^diagram_edge_\d+$/.test(id)) {
      throw new BoardValidationError(
        `Diagram node id ${JSON.stringify(node.id)} is empty, repeated, or reserved by the generator`,
        "INVALID_NODE_ID",
        "diagram.nodes[].id",
        "a unique short id that is not diagram_title, diagram_subtitle, diagram_legend, or diagram_frame",
        `Give every node its own id such as "auth" or "n1"; the generator already reserves diagram_* and *_detail.`,
      );
    }
    if (node.column !== undefined && (!Number.isInteger(node.column) || node.column < 0 || node.column > 12)) {
      throw new BoardValidationError(
        `Diagram node ${JSON.stringify(id)} has column ${String(node.column)}; the range is 0-12`,
        "DIAGRAM_COLUMN_OUT_OF_RANGE",
        "diagram.nodes[].column",
        "an integer between 0 and 12",
        `Use column for side-by-side groups only. For a longer sequence advance row instead, or omit both to let a flow snake.`,
      );
    }
    if (node.row !== undefined && (!Number.isInteger(node.row) || node.row < 0 || node.row > 47)) {
      throw new BoardValidationError(
        `Diagram node ${JSON.stringify(id)} has row ${String(node.row)}; the range is 0-47`,
        "DIAGRAM_ROW_OUT_OF_RANGE",
        "diagram.nodes[].row",
        "an integer between 0 and 47",
        `A diagram holds at most 48 nodes, so row 0-47 covers the longest sequence. Split a longer one into two diagrams.`,
      );
    }
    nodeIds.add(id);
  }
  const generated = new Set<string>(["diagram_frame"]);
  for (const node of diagram.nodes) {
    for (const suffix of ["", "_detail"]) {
      const id = `${node.id}${suffix}`;
      if (generated.has(id)) throw new Error("Diagram generates duplicate object IDs");
      generated.add(id);
    }
  }
  diagram.edges.forEach((_edge, index) => {
    const id = `diagram_edge_${index + 1}`;
    if (generated.has(id)) throw new Error("Diagram generates duplicate object IDs");
    generated.add(id);
  });
  const origin = diagram.origin ?? { x: 40, y: 120 };
  if (Math.abs(origin.x) > 20_000 || Math.abs(origin.y) > 20_000) {
    throw new BoardValidationError(
      "Diagram origin is out of range",
      "DIAGRAM_ORIGIN_OUT_OF_RANGE",
      "diagram.origin",
      "x and y between -20000 and 20000",
      `Omit origin to place the diagram at (40, 120), or move it near the existing content.`,
    );
  }
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  for (const edge of diagram.edges) {
    if (nodes.has(edge.from) && nodes.has(edge.to)) continue;
    const missing = !nodes.has(edge.from) ? edge.from : edge.to;
    throw new BoardValidationError(
      `Diagram edge references node ${JSON.stringify(missing)}, which is not declared`,
      "UNKNOWN_EDGE_NODE",
      "diagram.edges",
      "from and to must match a declared node id",
      `Declare the node first (nodes: [{ id: ${JSON.stringify(String(missing))}, label: "..." }]) or correct the edge endpoint.`,
    );
  }
}

