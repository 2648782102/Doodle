/**
 * Board v1 data model: the shapes that are persisted and exchanged.
 *
 * Types only. Runtime validation lives in `model/validate.ts`, construction in
 * `model/board.ts`, and diagram geometry in `diagram/layout.ts`.
 */

export type BoardAuthor = "human" | "ai";
export type BoardItemType = "note" | "text" | "rect" | "ellipse" | "line" | "stroke" | "image";
export type BoardLineShape = "straight" | "curve" | "orthogonal";
export type BoardEmphasis = "normal" | "focus";
export type BoardVariant = "plain" | "card" | "frame" | "pill" | "diamond" | "callout" | "heading";
export type BoardRole = "normal" | "label" | "frame" | "column" | "step" | "decision" | "annotation" | "question" | "constraint" | "evidence";
export type BoardTextAlign = "left" | "center" | "right";
export type BoardLayoutMode = "grid" | "row" | "column" | "timeline" | "cluster" | "architecture";

export interface BoardSceneMeta {
  element?: Record<string, unknown>;
  boundText?: Record<string, unknown>;
  fileId?: string;
  fileMime?: string;
  fileCreated?: number;
}

export interface BoardItemStyle {
  borderColor?: string;
  borderWidth?: number;
  textColor?: string;
  fontSize?: number;
  fontWeight?: "normal" | "bold";
  textAlign?: BoardTextAlign;
  strokeWidth?: number;
  opacity?: number;
  radius?: number;
  fillOpacity?: number;
}

export interface BoardPoint {
  x: number;
  y: number;
}

export interface BoardItem {
  id: string;
  type: BoardItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
  author: BoardAuthor;
  createdAt: string;
  updatedAt: string;
  title?: string;
  shape?: BoardLineShape;
  /**
   * Absolute waypoints for a connector, in order, including both endpoints.
   *
   * A single `(x, y, w, h)` pair can express a straight arrow or let the canvas
   * invent an elbow, but it cannot say "go down 40px, along this free gutter,
   * then in". Without that, a routed diagram had to rely on a diagonal and the
   * path cut through unrelated cards. Optional and only meaningful on `line`;
   * absent means the old two-point behaviour, so existing boards stay valid.
   */
  route?: BoardPoint[];
  /**
   * Where a connector's caption sits, when the route's midpoint is occupied.
   *
   * Excalidraw paints a bound label at the midpoint of the whole path, and the
   * midpoint of a detour is frequently a card. Storing the free spot lets the
   * same caption render in a clear gutter in every surface; absent means "the
   * midpoint", which keeps old boards byte-identical.
   */
  labelAt?: BoardPoint;
  points?: BoardPoint[];
  src?: string;
  mime?: string;
  groupId?: string;
  emphasis?: BoardEmphasis;
  variant?: BoardVariant;
  role?: BoardRole;
  z?: number;
  style?: BoardItemStyle;
  startItemId?: string;
  endItemId?: string;
  scene?: BoardSceneMeta;
}

export interface BoardNote {
  id: string;
  author: BoardAuthor;
  body: string;
  itemId?: string;
  createdAt: string;
}

export interface SimpleBoard {
  version: 1;
  id: string;
  title: string;
  revision: number;
  updatedAt: string;
  items: BoardItem[];
  notes: BoardNote[];
}

export interface BoardItemInput {
  id?: string;
  type: BoardItemType;
  x: number;
  y: number;
  w?: number;
  h?: number;
  text?: string;
  color?: string;
  author?: BoardAuthor;
  title?: string;
  shape?: BoardLineShape;
  route?: BoardPoint[];
  labelAt?: BoardPoint;
  points?: BoardPoint[];
  src?: string;
  mime?: string;
  groupId?: string;
  emphasis?: BoardEmphasis;
  variant?: BoardVariant;
  role?: BoardRole;
  z?: number;
  style?: BoardItemStyle;
  startItemId?: string;
  endItemId?: string;
  scene?: BoardSceneMeta;
}

export interface BoardItemPatch {
  id: string;
  patch: Partial<BoardItemInput>;
}

export interface BoardLayoutInput {
  ids?: string[];
  origin?: BoardPoint;
  columns?: number;
  gap?: number;
  mode?: BoardLayoutMode;
}

export interface DiagramNodeInput {
  id: string;
  label: string;
  detail?: string;
  type?: "rect" | "ellipse";
  color?: string;
  role?: BoardRole;
  emphasis?: BoardEmphasis;
  column?: number;
  row?: number;
}

export interface DiagramEdgeInput {
  from: string;
  to: string;
  label?: string;
}

export interface DiagramInput {
  title?: string;
  subtitle?: string;
  replace?: boolean;
  recipe?: "flow" | "review" | "decision" | "timeline" | "architecture";
  steps?: string[];
  options?: string[];
  mode?: DiagramMode;
  nodes?: DiagramNodeInput[];
  edges?: DiagramEdgeInput[];
  origin?: BoardPoint;
  columnGap?: number;
  rowGap?: number;
  nodeWidth?: number;
  nodeHeight?: number;
}

/** Input after `diagram/recipe.ts` has expanded the high-level intent. */
export interface ExpandedDiagramInput extends DiagramInput {
  nodes: DiagramNodeInput[];
  edges: DiagramEdgeInput[];
}

/**
 * Semantic arrangements for `draw_board.diagram`.
 *
 * `flow` is a left-to-right dependency graph. The others exist because real
 * explanations are not all graphs: `timeline` orders stages, `compare` puts two
 * sides next to each other, and `matrix` is a strict grid. Each mode only
 * changes coordinates, so the agent keeps expressing meaning, not geometry.
 */
export type DiagramMode = "flow" | "timeline" | "compare" | "matrix";

/**
 * Semantic arrangements for `draw_board.diagram`.
 *
 * `flow` is a left-to-right dependency graph. The others exist because real
 * explanations are not all graphs: `timeline` orders stages, `compare` puts two
 * sides next to each other, and `matrix` is a strict grid. Each mode only
 * changes coordinates, so the agent keeps expressing meaning, not geometry.
 */

export interface DiagramLayout {
  origin: BoardPoint;
  width: number;
  height: number;
  columnGap: number;
  rowGap: number;
  positions: Map<string, BoardPoint>;
  rows: Map<number, number>;
  /**
   * Per-node box, so a layout can give a decision diamond, an evidence chip, or
   * a long architecture card its own size instead of forcing one uniform grid
   * cell on everything.
   */
  sizes?: Map<string, { w: number; h: number }>;
  /** Derived layer per node. 0 is the entry layer. */
  layers?: Map<string, number>;
}
