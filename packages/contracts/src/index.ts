import { z } from "zod";

export const ACTORS = ["human", "ai"] as const;
export const ITEM_TYPES = [
  "note",
  "rect",
  "ellipse",
  "line",
  "stroke",
  "text",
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
export const PORT_KINDS = ["default", "provided", "required", "dependency"] as const;
export const NODE_KINDS = ["idea", "decision", "task", "risk", "question"] as const;
export const DIAGRAM_LAYOUTS = ["flow", "timeline", "compare", "architecture"] as const;
export const RELATION_KINDS = ["依赖", "导致", "属于", "对比", "下一步", "数据流向", "调用", "关联"] as const;
export const VIEW_LEVELS = ["summary", "structure", "full"] as const;
export const SNAPSHOT_VERSION = 1;

export type Actor = (typeof ACTORS)[number];
export type ItemType = (typeof ITEM_TYPES)[number];
export type ConnectorSide = (typeof CONNECTOR_SIDES)[number];
export type EdgeRouteMode = (typeof EDGE_ROUTES)[number];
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
}

export interface DiagramEdgeInput {
  from: string;
  to: string;
  relation: string;
  fromPort?: string;
  toPort?: string;
  routeMode?: EdgeRouteMode;
}

export interface DiagramInput {
  nodes: DiagramNodeInput[];
  edges?: DiagramEdgeInput[];
  layout?: DiagramLayout;
  origin?: Point;
}

export type BoardCommand =
  | { type: "item.add"; actor: Actor; item: Omit<BoardItem, "id" | "createdAt" | "updatedAt" | "author"> & { id?: string } }
  | { type: "item.update"; actor: Actor; id: string; patch: Partial<Pick<BoardItem, "x" | "y" | "w" | "h" | "text" | "color" | "kind" | "relation" | "points" | "route" | "z" | "fontSize" | "locked">> }
  | { type: "item.remove"; actor: Actor; ids: string[] }
  | { type: "diagram"; actor: Actor; diagram: DiagramInput };

export interface RepairError {
  code: string;
  path: string;
  expected: string;
  fix: string;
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
}

export interface HistoryEntry {
  type: string;
  actor: Actor;
  revision: number;
  timestamp: number;
  commands: BoardCommand[];
  count: number;
}

const pointSchema = z.object({ x: z.number(), y: z.number() });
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
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  text: z.string().default(""),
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
});

const patchSchema = z
  .object({
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    text: z.string(),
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
      nodes: z.array(z.object({ id: z.string().optional(), label: z.string(), kind: z.enum(NODE_KINDS).optional(), shape: z.enum(NODE_SHAPE_TYPES).optional() })).min(1).max(30),
      edges: z.array(z.object({
        from: z.string(),
        to: z.string(),
        relation: z.enum(RELATION_KINDS),
        fromPort: z.string().optional(),
        toPort: z.string().optional(),
        routeMode: z.enum(EDGE_ROUTES).optional(),
      })).max(60).optional(),
      layout: z.enum(DIAGRAM_LAYOUTS).optional(),
      origin: pointSchema.optional(),
    }),
  }),
]);

export const commandsSchema = z.array(commandSchema).min(1).max(50);

export function parseCommands(value: unknown): { success: true; commands: BoardCommand[] } | { success: false; error: RepairError } {
  const result = commandsSchema.safeParse(value);
  if (result.success) {
    const commands = result.data as BoardCommand[];
    const error = validateCommandSemantics(commands);
    if (error) return { success: false, error };
    return { success: true, commands };
  }
  const issue = result.error.issues[0];
  const path = issue?.path?.map(String).join(".") ?? "commands";
  return {
    success: false,
    error: {
      code: issue?.code ?? "INVALID_COMMAND",
      path: `commands.${path}`,
      expected: issue?.message ?? "a valid command batch",
      fix: "fix the field at path and resend the batch",
    },
  };
}

function validateCommandSemantics(commands: BoardCommand[]): RepairError | null {
  const actors = new Set(commands.map((command) => command.actor));
  if (actors.size > 1) {
    return {
      code: "MIXED_ACTORS",
      path: "commands[].actor",
      expected: "all commands in one batch must share the same actor",
      fix: "split human and AI commands into separate batches",
    };
  }

  for (let index = 0; index < commands.length; index += 1) {
    const command = commands[index];
    if (command.type !== "diagram") continue;
    const { nodes, edges } = command.diagram;
    if (edges?.length && nodes.some((node) => !node.id)) {
      return {
        code: "DIAGRAM_NODE_ID_REQUIRED",
        path: `commands[${index}].diagram.nodes`,
        expected: "every node needs an id when edges are present",
        fix: "add a stable id to every node so edges can reference them",
      };
    }
    if (edges?.length) {
      const ids = new Set(nodes.map((node) => node.id));
      for (const edge of edges) {
        if (!ids.has(edge.from) || !ids.has(edge.to)) {
          return {
            code: "DIAGRAM_EDGE_UNKNOWN_NODE",
            path: `commands[${index}].diagram.edges`,
            expected: "edge endpoints must reference declared node ids",
            fix: "use ids from diagram.nodes in from/to",
          };
        }
      }
    }
  }
  return null;
}
