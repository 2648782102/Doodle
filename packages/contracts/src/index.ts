import { z } from "zod";

export const ACTORS = ["human", "ai"] as const;
export const ITEM_TYPES = [
  "note",
  "rect",
  "ellipse",
  "line",
  "stroke",
  "text",
  "frame",
  "class",
  "interface",
  "actor",
  "usecase",
  "component",
  "package",
  "decision",
] as const;
export const CONNECTOR_SIDES = ["top", "right", "bottom", "left"] as const;
export const NODE_SHAPE_TYPES = [
  "note",
  "rect",
  "ellipse",
  "class",
  "interface",
  "actor",
  "usecase",
  "component",
  "package",
  "decision",
] as const;
export const EDGE_ROUTES = ["straight", "orthogonal"] as const;
export const EDGE_STYLES = ["solid", "dashed"] as const;
export const EDGE_MARKERS = ["none", "arrow", "generalization", "composition", "aggregation"] as const;
export type EdgeMarkerKind = (typeof EDGE_MARKERS)[number];
export const DIAGRAM_DIRECTIONS = ["LR", "TB"] as const;
export const PORT_KINDS = ["default", "provided", "required", "dependency"] as const;
export const NODE_KINDS = ["idea", "decision", "task", "risk", "question"] as const;
export const DIAGRAM_LAYOUTS = ["flow", "timeline", "compare", "architecture", "tiers", "usecase"] as const;
export const RELATION_KINDS = ["依赖", "导致", "属于", "对比", "下一步", "数据流向", "调用", "关联"] as const;
export const VIEW_LEVELS = ["summary", "structure", "full"] as const;
export const SNAPSHOT_VERSION = 1;

export const CONTRACT_VERSION = "3.2.0";

/** Hard limits enforced by the schemas; surfaced so callers never have to guess. */
export const DIAGRAM_LIMITS = {
  nodes: 30,
  edges: 60,
  groups: 12,
  commandsPerBatch: 50,
  labelMaxLength: 40,
  groupTitleMaxLength: 40,
  titleMaxLength: 80,
  descriptionMaxLength: 200,
  boardNameMaxLength: 60,
  coordLimit: 1_000_000,
  sizeLimit: 100_000,
  itemTextMaxLength: 4000,
  itemsPerBoard: 5000,
} as const;

export type Actor = (typeof ACTORS)[number];
export type ItemType = (typeof ITEM_TYPES)[number];
export type ConnectorSide = (typeof CONNECTOR_SIDES)[number];
export type EdgeRouteMode = (typeof EDGE_ROUTES)[number];
export type EdgeStyle = (typeof EDGE_STYLES)[number];
export type DiagramDirection = (typeof DIAGRAM_DIRECTIONS)[number];
export type PortKind = (typeof PORT_KINDS)[number];
export type NodeShapeType = (typeof NODE_SHAPE_TYPES)[number];
export type NodeKind = (typeof NODE_KINDS)[number];
export type DiagramLayout = (typeof DIAGRAM_LAYOUTS)[number];
export type RelationKind = (typeof RELATION_KINDS)[number];
export type ViewLevel = (typeof VIEW_LEVELS)[number];

export interface Point {
  x: number;
  y: number;
}

export interface NodePort {
  id: string;
  side: ConnectorSide;
  offset: number;
  label?: string;
  role?: "in" | "out" | "both";
  kind?: PortKind;
}

export interface BoardItem {
  id: string;
  type: ItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
  author: Actor;
  createdAt: number;
  updatedAt: number;
  points?: Point[];
  kind?: NodeKind;
  relation?: string;
  startItemId?: string;
  endItemId?: string;
  startSide?: ConnectorSide;
  endSide?: ConnectorSide;
  ports?: NodePort[];
  fromPortId?: string;
  toPortId?: string;
  route?: Point[];
  routeMode?: EdgeRouteMode;
  /** solid = call/dependency, dashed = data flow. */
  style?: EdgeStyle;
  /** false = plain line without arrowhead (UML association) */
  arrow?: boolean;
  /** Architectural role badge, e.g. service / module / store / gate. */
  role?: string;
  /** Explicit label anchor for connectors; renderers fall back to route midpoint. */
  labelAt?: Point;
  /** true = draw no label chip (UML associations) */
  labelHidden?: boolean;
  /** crossing points where this line hops over another (renderers leave a small gap) */
  hops?: Point[];
  /** line-end marker (generalization = hollow triangle at the end, composition/aggregation = diamond at the start) */
  marker?: EdgeMarkerKind;
  /** container membership: frames carrying the same groupId contain this item */
  groupId?: string;
  /** engine-generated connector: re-routed automatically when an endpoint node moves */
  autoRoute?: boolean;
  /** Paint order; higher paints later. Assigned by the reducer when omitted. */
  z?: number;
  fontSize?: number;
  locked?: boolean;
}

export type BoardItems = Record<string, BoardItem>;

export interface BoardState {
  id: string;
  name?: string;
  revision: number;
  items: BoardItems;
  updatedAt: number;
}

export interface BoardMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  itemCount: number;
}

export interface BoardSnapshotFile {
  schemaVersion: number;
  state: BoardState;
  meta?: BoardMeta;
}

export interface DiagramNodeInput {
  id?: string;
  label: string;
  kind?: NodeKind;
  shape?: NodeShapeType;
  group?: string;
  role?: string;
}

export interface DiagramEdgeInput {
  from: string;
  to: string;
  relation: string;
  fromPort?: string;
  toPort?: string;
  style?: EdgeStyle;
  /** line-end marker; defaults to arrow unless arrow:false */
  marker?: EdgeMarkerKind;
  /** display label override (e.g. aggregated flow); relation stays the semantic kind */
  label?: string;
  arrow?: boolean;
}

export interface DiagramGroup {
  id: string;
  title: string;
}

export interface DiagramInput {
  nodes: DiagramNodeInput[];
  edges?: DiagramEdgeInput[];
  layout?: DiagramLayout;
  origin?: Point;
  title?: string;
  description?: string;
  direction?: DiagramDirection;
  groups?: DiagramGroup[];
  /** overview = one aggregated flow per group pair, no intra-group edges (clean tiers); full = every edge */
  detail?: "full" | "overview";
  /** explicit group column order (architecture layout) / band order (tiers); omitted = auto */
  groupOrder?: string[];
  /** left-to-right order of node ids inside their group/band; the layout keeps it (no barycenter reshuffle) */
  nodeOrder?: string[];
  /** false = no legend block (default true) */
  legend?: boolean;
  /** true = give every inter-layer edge its own lane in the gap (overlaps -> 0, crossings minimized by x order) */
  lanes?: boolean;
  /** true = stretch every group container to the same full width (swimlane bands / matrix rows) */
  equalFrames?: boolean;
  /** true = tiers rows share one column grid (same cell width), so columns line up across bands */
  alignColumns?: boolean;
}

export type BoardCommand =
  | { type: "item.add"; actor: Actor; item: Omit<BoardItem, "id" | "createdAt" | "updatedAt" | "author"> & { id?: string } }
  | { type: "item.update"; actor: Actor; id: string; patch: Partial<Pick<BoardItem, "x" | "y" | "w" | "h" | "text" | "color" | "kind" | "relation" | "points" | "route" | "z" | "fontSize" | "locked" | "style" | "role" | "labelAt" | "arrow" | "labelHidden" | "hops" | "autoRoute" | "marker" | "groupId">> }
  | { type: "item.remove"; actor: Actor; ids: string[] }
  | { type: "diagram"; actor: Actor; diagram: DiagramInput };

export interface RepairError {
  code: string;
  path: string;
  expected: string;
  fix: string;
  /** what the server actually received at `path` (truncated) — distinguishes a wrong value from an encoding problem */
  received?: string;
  /** additional validation problems (up to 5) so one round trip can fix them all */
  issues?: Array<{ path: string; expected: string; code?: string; fix?: string; received?: string }>;
  /** true when more problems exist than the issues list shows */
  truncated?: boolean;
  totalIssues?: number;
}

export type ExpectedRevisionResult =
  | { success: true; revision: number | undefined }
  | { success: false; error: RepairError };

export function parseExpectedRevision(value: unknown): ExpectedRevisionResult {
  if (value === undefined) return { success: true, revision: undefined };
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return { success: true, revision: value };
  }
  return {
    success: false,
    error: {
      code: "INVALID_REVISION",
      path: "expected_revision",
      expected: "a non-negative integer",
      fix: "use the revision from board_get, or omit expected_revision",
    },
  };
}

export interface BoardWarning {
  code: string;
  message: string;
  fix?: string;
  itemIds?: string[];
  /** connectors referenced by their diagram endpoints so callers can map back to their input */
  edgeRefs?: Array<{ id: string; from?: string; to?: string }>;
  /** crossing pairs with the point where they intersect */
  crossings?: Array<{ a: { id: string; from?: string; to?: string }; b: { id: string; from?: string; to?: string }; x: number; y: number }>;
}

export interface HistoryEntry {
  type: string;
  actor: Actor;
  revision: number;
  timestamp: number;
  commands: BoardCommand[];
  count: number;
  /** revert entries carry the resulting snapshot so replay stays correct after rollbacks */
  revertedTo?: number;
  items?: BoardItems;
}

// Bounds that keep the renderer safe: absurd coordinates used to crash PNG export.
const COORD_LIMIT = 1_000_000;
const SIZE_LIMIT = 100_000;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const coordSchema = () => z.number().finite().min(-COORD_LIMIT).max(COORD_LIMIT);
const sizeSchema = () => z.number().finite().min(0).max(SIZE_LIMIT);
const safeText = <T extends z.ZodType<string>>(schema: T) =>
  schema.refine((value) => !CONTROL_CHARS.test(value), { message: "text must not contain control characters (e.g. NUL)" });

const pointSchema = z.object({ x: coordSchema(), y: coordSchema() });
const portSchema = z.object({
  id: z.string(),
  side: z.enum(CONNECTOR_SIDES),
  offset: z.number(),
  label: z.string().optional(),
  role: z.enum(["in", "out", "both"]).optional(),
  kind: z.enum(PORT_KINDS).optional(),
});

const itemInputSchema = z.object({
  type: z.enum(ITEM_TYPES),
  x: coordSchema(),
  y: coordSchema(),
  w: sizeSchema(),
  h: sizeSchema(),
  text: safeText(z.string().max(DIAGRAM_LIMITS.itemTextMaxLength)).default(""),
  color: z.string().default("#fde68a"),
  points: z.array(pointSchema).optional(),
  kind: z.enum(NODE_KINDS).optional(),
  relation: z.string().optional(),
  startItemId: z.string().optional(),
  endItemId: z.string().optional(),
  startSide: z.enum(CONNECTOR_SIDES).optional(),
  endSide: z.enum(CONNECTOR_SIDES).optional(),
  ports: z.array(portSchema).optional(),
  fromPortId: z.string().optional(),
  toPortId: z.string().optional(),
  route: z.array(pointSchema).optional(),
  routeMode: z.enum(EDGE_ROUTES).optional(),
  z: z.number().optional(),
  fontSize: z.number().min(8).max(120).optional(),
  locked: z.boolean().optional(),
  style: z.enum(EDGE_STYLES).optional(),
  arrow: z.boolean().optional(),
  role: z.string().max(24).optional(),
  labelAt: pointSchema.optional(),
  labelHidden: z.boolean().optional(),
  hops: z.array(pointSchema).optional(),
  marker: z.enum(EDGE_MARKERS).optional(),
  groupId: z.string().max(64).optional().describe("container id; a frame with the same groupId contains this item"),
  autoRoute: z.boolean().optional(),
});

const patchSchema = z
  .object({
    x: coordSchema(),
    y: coordSchema(),
    w: sizeSchema(),
    h: sizeSchema(),
    text: safeText(z.string().max(DIAGRAM_LIMITS.itemTextMaxLength)),
        color: z.string(),
        kind: z.enum(NODE_KINDS),
        relation: z.string(),
        startSide: z.enum(CONNECTOR_SIDES),
        endSide: z.enum(CONNECTOR_SIDES),
        fromPortId: z.string(),
        toPortId: z.string(),
        route: z.array(pointSchema),
        routeMode: z.enum(EDGE_ROUTES),
        points: z.array(pointSchema),
        z: z.number(),
        fontSize: z.number().min(8).max(120),
        locked: z.boolean(),
        style: z.enum(EDGE_STYLES),
        arrow: z.boolean(),
        role: z.string().max(24),
        labelAt: pointSchema,
        labelHidden: z.boolean(),
        hops: z.array(pointSchema),
        marker: z.enum(EDGE_MARKERS),
        groupId: z.string().max(64),
        autoRoute: z.boolean(),
  })
  .partial();

export const commandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("item.add"), actor: z.enum(ACTORS).default("ai"), item: itemInputSchema.extend({ id: z.string().optional() }) }),
  z.object({ type: z.literal("item.update"), actor: z.enum(ACTORS).default("ai"), id: z.string(), patch: patchSchema }),
  z.object({ type: z.literal("item.remove"), actor: z.enum(ACTORS).default("ai"), ids: z.array(z.string()).min(1) }),
  z.object({
    type: z.literal("diagram"),
    actor: z.enum(ACTORS).default("ai"),
    diagram: z.object({
      nodes: z.array(z.object({
        id: z.string().optional(),
        label: safeText(z.string()),
        kind: z.enum(NODE_KINDS).optional().describe("semantic color/tag: idea | decision | task | risk | question (shown in legend)"),
        shape: z.enum(NODE_SHAPE_TYPES).optional().describe("note | rect | ellipse | class | interface | actor | usecase | component | package | decision; default rect"),
        group: z.string().optional().describe("subsystem/container id; declare it in diagram.groups"),
        role: z.string().max(24).optional().describe("role badge; suggested vocabulary: service | module | store | gate | client | port | adapter | kernel | pipeline | tooling | source | cdn | legacy | actor | use case"),
      })).min(1).max(30).describe("1-30 nodes; every node needs an id when edges are present"),
      edges: z.array(z.object({
        from: z.string(),
        to: z.string(),
        relation: z.enum(RELATION_KINDS).describe("semantic relation: 依赖 | 导致 | 属于 | 对比 | 下一步 | 数据流向 | 调用 | 关联"),
        fromPort: z.string().optional(),
        toPort: z.string().optional(),
        style: z.enum(EDGE_STYLES).optional().describe("solid = call/dependency (default), dashed = data flow; arrow points along the flow for dashed"),
        marker: z.enum(EDGE_MARKERS).optional().describe("line-end marker: arrow (default) | none | generalization (hollow triangle, UML inheritance) | composition (filled diamond at the start) | aggregation (hollow diamond at the start)"),
        label: safeText(z.string().max(40)).optional(),
        arrow: z.boolean().optional().describe("false = plain association line without arrowhead (UML)"),
      })).max(60).optional().describe("up to 60 edges; endpoints must reference node ids and must not be self loops"),
      layout: z.enum(DIAGRAM_LAYOUTS).optional().describe("architecture = subsystem columns + layered routing (component detail) | tiers = horizontal layers in groups declaration order (overview) | usecase = actors left + boundary right | flow/timeline/compare = simple grids"),
      origin: pointSchema.optional(),
      title: safeText(z.string().max(80)).optional().describe("diagram title rendered as a title block"),
      description: safeText(z.string().max(200)).optional().describe("scope note rendered under the title"),
      direction: z.enum(DIAGRAM_DIRECTIONS).optional().describe("LR = dependency flow left-to-right (default for architecture), TB = top-to-bottom"),
      groups: z.array(z.object({ id: z.string(), title: safeText(z.string().max(40)) })).max(12).optional().describe("up to 12 subsystem containers; nodes reference group id; for tiers the declaration order is the top-to-bottom layer order"),
      detail: z.enum(["full", "overview"]).optional().describe("overview: aggregate to one labeled flow per group pair and drop intra-group edges — use for architecture overviews; full: draw every edge"),
      groupOrder: z.array(z.string()).max(12).optional().describe("explicit left-to-right group order (e.g. actors before system boundary for use case diagrams)"),
      nodeOrder: z.array(z.string()).max(30).optional().describe("left-to-right order of node ids inside their group/band; the layout keeps this order instead of reshuffling"),
      legend: z.boolean().optional().describe("false = omit the legend block"),
      lanes: z.boolean().optional().describe("true = one lane per inter-layer edge in each gap: removes shared-trunk overlaps (crossings may appear where spans interleave)"),
      equalFrames: z.boolean().optional().describe("true = all group containers get the same full width (swimlane bands, matrix rows)"),
      alignColumns: z.boolean().optional().describe("true = tiers rows share one column grid so columns line up across bands (matrices, trees, swimlanes)"),
    }),
  }),
]);

export const commandsSchema = z.array(commandSchema).min(1).max(50);

/** Item-level commands only (for the dedicated edit tool). */
export const itemCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("item.add"), actor: z.enum(ACTORS).default("ai"), item: itemInputSchema.extend({ id: z.string().optional() }) }),
  z.object({ type: z.literal("item.update"), actor: z.enum(ACTORS).default("ai"), id: z.string(), patch: patchSchema }),
  z.object({ type: z.literal("item.remove"), actor: z.enum(ACTORS).default("ai"), ids: z.array(z.string()).min(1) }),
]);
export const itemCommandsSchema = z.array(itemCommandSchema).min(1).max(50).describe("1-50 item commands (add / update / remove)");

/** Diagram command only (for the dedicated diagram tool). */
export const diagramCommandSchema = commandSchema.options[3]!;
/** The diagram payload itself (input of the dedicated diagram tool). */
export const diagramInputSchema = commandSchema.options[3]!.shape.diagram;

/** Machine-readable contract: vocabularies, limits and JSON Schema generated from the same zod source. */
export function schemaBundle(): {
  version: string;
  limits: typeof DIAGRAM_LIMITS;
  vocabularies: Record<string, readonly string[]>;
  schemas: Record<string, unknown>;
} {
  const toJson = (schema: z.ZodType): unknown => {
    try {
      return z.toJSONSchema(schema, { io: "input" });
    } catch (error) {
      return { note: "schema could not be serialized", detail: String(error).slice(0, 200) };
    }
  };
  return {
    version: CONTRACT_VERSION,
    limits: DIAGRAM_LIMITS,
    vocabularies: {
      actors: ACTORS,
      itemTypes: ITEM_TYPES,
      nodeShapes: NODE_SHAPE_TYPES,
      nodeKinds: NODE_KINDS,
      relations: RELATION_KINDS,
      edgeStyles: EDGE_STYLES,
      edgeMarkers: EDGE_MARKERS,
      layouts: DIAGRAM_LAYOUTS,
      directions: DIAGRAM_DIRECTIONS,
      connectorSides: CONNECTOR_SIDES,
      viewLevels: VIEW_LEVELS,
    },
    schemas: {
      diagram: toJson(diagramInputSchema),
      itemCommands: toJson(itemCommandsSchema),
      commands: toJson(commandsSchema),
    },
  };
}

/** Keys the schema silently dropped, so callers can warn instead of hiding typos. */
function droppedKeys(raw: unknown, parsed: unknown, path: string, out: string[]): void {
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    raw.forEach((entry, index) => droppedKeys(entry, parsed[index], `${path}[${index}]`, out));
    return;
  }
  if (raw && parsed && typeof raw === "object" && typeof parsed === "object") {
    const rawObject = raw as Record<string, unknown>;
    const parsedObject = parsed as Record<string, unknown>;
    for (const key of Object.keys(rawObject)) {
      if (!(key in parsedObject)) out.push(`${path}.${key}`);
      else droppedKeys(rawObject[key], parsedObject[key], `${path}.${key}`, out);
    }
  }
}

export function parseCommands(
  value: unknown,
): { success: true; commands: BoardCommand[]; ignoredFields: string[] } | { success: false; error: RepairError } {
  const result = commandsSchema.safeParse(value);
  if (result.success) {
    const commands = result.data as BoardCommand[];
    const error = validateCommandSemantics(commands);
    if (error) return { success: false, error };
    const ignoredFields: string[] = [];
    droppedKeys(value, result.data, "commands", ignoredFields);
    return { success: true, commands, ignoredFields };
  }
  const issue = result.error.issues[0];
  const path = issue?.path?.map(String).join(".") ?? "commands";
  let received: string | undefined;
  try {
    let cursor: unknown = value;
    for (const key of issue?.path ?? []) {
      if (cursor === null || typeof cursor !== "object") {
        cursor = undefined;
        break;
      }
      cursor = (cursor as Record<string, unknown>)[String(key)];
    }
    if (cursor !== undefined) received = JSON.stringify(cursor)?.slice(0, 400);
  } catch {
    received = undefined;
  }
  const issues = result.error.issues.slice(0, 5).map((entry) => ({
    path: `commands.${entry.path?.map(String).join(".") ?? ""}`,
    expected: entry.message,
  }));
  // best effort: surface semantic problems too, so one round trip can fix both kinds
  let total = result.error.issues.length;
  try {
    const lenient = z.array(z.any()).safeParse(value);
    if (lenient.success) {
      const semantic = validateCommandSemantics(lenient.data as BoardCommand[]);
      if (semantic?.issues) {
        total += semantic.issues.length;
        for (const issue of semantic.issues.slice(0, Math.max(0, 5 - issues.length))) issues.push(issue);
      }
    }
  } catch {
    // malformed payloads simply skip the semantic pass
  }
  return {
    success: false,
    error: {
      code: issue?.code ?? "INVALID_COMMAND",
      path: `commands.${path}`,
      expected: issue?.message ?? "a valid command batch",
      fix: "fix the field at path and resend the batch",
      ...(received ? { received } : {}),
      issues,
      ...(total > issues.length ? { truncated: true, totalIssues: total } : {}),
    },
  };
}

interface SemanticProblem {
  code: string;
  path: string;
  expected: string;
  fix: string;
  received?: string;
}

const RELATIONS = RELATION_KINDS as readonly string[];

/** Collect every semantic problem so one round trip can fix them all. */
function validateCommandSemantics(commands: BoardCommand[]): RepairError | null {
  const problems: SemanticProblem[] = [];
  const actors = new Set(commands.map((command) => command.actor));
  if (actors.size > 1) {
    problems.push({
      code: "MIXED_ACTORS",
      path: "commands[].actor",
      expected: "all commands in one batch must share the same actor",
      fix: "split human and AI commands into separate batches",
      received: [...actors].join(","),
    });
  }

  commands.forEach((command, index) => {
    if (command.type === "diagram") {
      const { nodes, edges, groups, nodeOrder, groupOrder } = command.diagram;
      const seen = new Set<string>();
      for (const node of nodes) {
        if (!node.id) continue;
        if (seen.has(node.id)) {
          problems.push({
            code: "DIAGRAM_DUPLICATE_NODE_ID",
            path: `commands[${index}].diagram.nodes`,
            expected: `node id "${node.id}" appears once`,
            fix: "give every node a unique id",
            received: node.id,
          });
        }
        seen.add(node.id);
      }
      const declared = new Set<string>();
      for (const group of groups ?? []) {
        if (declared.has(group.id)) {
          problems.push({
            code: "DIAGRAM_DUPLICATE_GROUP_ID",
            path: `commands[${index}].diagram.groups`,
            expected: `group id "${group.id}" appears once`,
            fix: "give every group a unique id",
            received: group.id,
          });
        }
        declared.add(group.id);
      }
      for (const node of nodes) {
        if (node.group && !declared.has(node.group)) {
          problems.push({
            code: "DIAGRAM_UNKNOWN_GROUP",
            path: `commands[${index}].diagram.nodes`,
            expected: `node group "${node.group}" is declared in diagram.groups`,
            fix: "add {id, title} to diagram.groups, or remove the group field",
            received: node.group,
          });
        }
      }
      for (const id of nodeOrder ?? []) {
        if (!seen.has(id)) {
          problems.push({
            code: "DIAGRAM_UNKNOWN_ORDER_ID",
            path: `commands[${index}].diagram.nodeOrder`,
            expected: "ids of nodes declared in diagram.nodes",
            fix: "use node ids from diagram.nodes",
            received: id,
          });
        }
      }
      for (const id of groupOrder ?? []) {
        if (!declared.has(id)) {
          problems.push({
            code: "DIAGRAM_UNKNOWN_ORDER_ID",
            path: `commands[${index}].diagram.groupOrder`,
            expected: "ids of groups declared in diagram.groups",
            fix: "use group ids from diagram.groups",
            received: id,
          });
        }
      }
      if (edges?.length && nodes.some((node) => !node.id)) {
        problems.push({
          code: "DIAGRAM_NODE_ID_REQUIRED",
          path: `commands[${index}].diagram.nodes`,
          expected: "every node needs an id when edges are present",
          fix: "add a stable id to every node so edges can reference them",
        });
      }
      const ids = new Set(nodes.map((node) => node.id));
      for (const edge of edges ?? []) {
        if (edge.from === edge.to) {
          problems.push({
            code: "DIAGRAM_SELF_LOOP",
            path: `commands[${index}].diagram.edges`,
            expected: `edge endpoints differ (got "${edge.from}" -> "${edge.to}")`,
            fix: "remove the self edge or point it at another node",
            received: `${edge.from}->${edge.to}`,
          });
        }
        if (!ids.has(edge.from) || !ids.has(edge.to)) {
          problems.push({
            code: "DIAGRAM_EDGE_UNKNOWN_NODE",
            path: `commands[${index}].diagram.edges`,
            expected: "edge endpoints must reference declared node ids",
            fix: "use ids from diagram.nodes in from/to",
            received: JSON.stringify({ from: edge.from, to: edge.to }),
          });
        }
      }
    }
    if (command.type === "item.add" && command.item.type === "line") {
      const item = command.item as { startItemId?: string; endItemId?: string; relation?: string };
      if (item.startItemId && item.startItemId === item.endItemId) {
        problems.push({
          code: "ITEM_SELF_LOOP",
          path: `commands[${index}].item`,
          expected: "startItemId and endItemId differ",
          fix: "point the line at another item",
          received: item.startItemId,
        });
      }
      if (item.relation && !RELATIONS.includes(item.relation)) {
        problems.push({
          code: "INVALID_RELATION",
          path: `commands[${index}].item.relation`,
          expected: `one of ${RELATIONS.join(" | ")}`,
          fix: "use a relation from the list",
          received: item.relation,
        });
      }
    }
    if (command.type === "item.update") {
      const relation = (command.patch as { relation?: string }).relation;
      if (relation !== undefined && !RELATIONS.includes(relation)) {
        problems.push({
          code: "INVALID_RELATION",
          path: `commands[${index}].patch.relation`,
          expected: `one of ${RELATIONS.join(" | ")}`,
          fix: "use a relation from the list",
          received: relation,
        });
      }
    }
  });

  if (!problems.length) return null;
  const [first] = problems;
  return {
    ...first,
    issues: problems.slice(0, 5).map((problem) => ({
      path: problem.path,
      expected: problem.expected,
      code: problem.code,
      fix: problem.fix,
      ...(problem.received ? { received: problem.received } : {}),
    })),
    ...(problems.length > 5 ? { truncated: true, totalIssues: problems.length } : {}),
  };
}
