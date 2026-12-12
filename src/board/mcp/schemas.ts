/**
 * Slim, enum-constrained input schemas for the three MCP tools.
 *
 * Uses Zod 4 `.meta({ enum })` so `listTools()` emits strict JSON Schema `enum`
 * constraints for constrained decoding, while runtime input validation still
 * reaches `model/` to return structured `ERROR_JSON` repair paths (and support
 * direction aliases on `diagram.mode`) instead of bare `-32602` prose.
 *
 * `updateInput.patch` reuses a description-free shape so `itemInput` prose is
 * never serialized twice into `draw_board`'s JSON Schema.
 */

import { z } from "zod";
import {
  DIAGRAM_MODES,
  EMPHASES,
  IMAGE_MIMES,
  ITEM_TYPES,
  LAYOUT_MODES,
  LINE_SHAPES,
  ROLES,
  TEXT_ALIGNS,
  VARIANTS,
} from "../model/limits.js";

export const LIBRARY_ACTION_TYPES = [
  "list", "get", "create", "save", "switch", "rename", "duplicate", "delete", "import", "export",
] as const;

export const DIAGRAM_RECIPES = ["flow", "review", "decision", "timeline", "architecture"] as const;

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });

const styleSchema = z.object({
  borderColor: z.string().optional(),
  borderWidth: z.number().finite().optional(),
  textColor: z.string().optional(),
  fontSize: z.number().finite().optional(),
  fontWeight: z.string().meta({ enum: ["normal", "bold"] }).optional(),
  textAlign: z.string().meta({ enum: TEXT_ALIGNS }).optional(),
  strokeWidth: z.number().finite().optional(),
  opacity: z.number().finite().optional(),
  radius: z.number().finite().optional(),
  fillOpacity: z.number().finite().optional(),
});

export const itemInput = z.object({
  id: z.string().optional(),
  author: z.string().optional(),
  createdBy: z.string().meta({ enum: ["human", "ai"] }).optional(),
  type: z.string().meta({ enum: ITEM_TYPES }),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite().optional().describe("Width, or signed delta X for line"),
  h: z.number().finite().optional().describe("Height, or signed delta Y for line"),
  text: z.string().optional(),
  color: z.string().optional().describe("#rrggbb or transparent"),
  title: z.string().optional(),
  shape: z.string().meta({ enum: LINE_SHAPES }).optional(),
  route: z.array(pointSchema).optional()
    .describe("Line waypoints in absolute canvas coordinates, starting at the tail and ending at the arrowhead; omit for a two-point arrow"),
  labelAt: pointSchema.optional()
    .describe("Where the line's caption sits; omit to use the middle of the connector"),
  points: z.array(pointSchema).optional(),
  src: z.string().optional(),
  mime: z.string().meta({ enum: IMAGE_MIMES }).optional(),
  groupId: z.string().optional(),
  groupIds: z.array(z.string()).optional(),
  emphasis: z.string().meta({ enum: EMPHASES }).optional(),
  variant: z.string().meta({ enum: VARIANTS }).optional(),
  role: z.string().meta({ enum: ROLES }).optional(),
  z: z.number().finite().optional(),
  style: styleSchema.optional(),
  startItemId: z.string().optional(),
  endItemId: z.string().optional(),
  scene: z.unknown().optional(),
});

export const updateInput = z.object({
  id: z.string(),
  patch: z.record(z.string(), z.unknown()).describe("Partial item fields (same keys as items[])"),
});

export const layoutInput = z.object({
  ids: z.array(z.string()).optional().describe("Target IDs; omit for all non-arrow items"),
  origin: pointSchema.optional(),
  columns: z.number().int().optional(),
  gap: z.number().int().optional(),
  mode: z.string().meta({ enum: LAYOUT_MODES }).optional()
    .describe("Arrangement mode: grid, row, column, timeline, cluster, or architecture"),
});

const SWITCH_TO = "Defaults to true and makes the new board active. Pass false to keep the person on the board they are looking at.";

export const libraryAction = z.object({
  type: z.string().meta({ enum: [...LIBRARY_ACTION_TYPES] }),
  id: z.string().optional(),
  name: z.string().optional(),
  switchTo: z.boolean().optional().describe(SWITCH_TO),
  board: z.unknown().optional(),
});

export const diagramInput = z.object({
  title: z.string().optional(),
  replace: z.boolean().optional().describe("Clear existing board first (default false appends beside)"),
  subtitle: z.string().optional(),
  recipe: z.string().meta({ enum: [...DIAGRAM_RECIPES] }).optional()
    .describe("Expand steps/options into nodes & edges"),
  steps: z.array(z.string()).optional(),
  options: z.array(z.string()).optional(),
  mode: z.string().meta({ enum: DIAGRAM_MODES }).optional()
    .describe("Semantic arrangement, default flow (snakes past 6 cols); timeline/compare/matrix use explicit column/row"),
  groups: z.array(z.object({
    id: z.string(),
    label: z.string(),
    color: z.string().optional(),
  })).optional().describe("Optional subgraph / swimlane containers referenced by nodes[].group"),
  nodes: z.array(z.object({
    id: z.string(),
    label: z.string().describe("<=48 chars; extra in detail"),
    detail: z.string().optional().describe("<=80 chars"),
    type: z.string().meta({ enum: ["rect", "ellipse"] }).optional(),
    color: z.string().optional(),
    role: z.string().meta({ enum: ROLES }).optional(),
    emphasis: z.string().meta({ enum: EMPHASES }).optional(),
    group: z.string().optional().describe("Subgraph id in groups"),
    column: z.number().int().optional(),
    row: z.number().int().optional(),
  })).optional(),
  edges: z.array(z.object({
    from: z.string(),
    to: z.string(),
    label: z.string().optional(),
  })).optional(),
  origin: pointSchema.optional(),
  columnGap: z.number().finite().optional(),
  rowGap: z.number().finite().optional(),
  nodeWidth: z.number().finite().optional(),
  nodeHeight: z.number().finite().optional(),
});
