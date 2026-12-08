/**
 * Deterministic placement for semantic diagrams.
 *
 * A diagram is expressed as meaning (nodes and edges); this module turns that
 * into coordinates. It is pure and total: the same input always produces the
 * same layout, and it never touches the board.
 *
 * Placement is layered rather than gridded: ranks follow the graph (or the
 * author's explicit `column`), each rank is ordered to reduce crossings, and
 * the stacks are centred on each other. Tall and wide diagrams fold into
 * page-sized bands before they reach the frame ceiling, so content and border
 * always describe the same rectangle.
 */

import { MAX_SHAPE_HEIGHT, MAX_SHAPE_WIDTH } from "../model/limits.js";
import type {
  BoardPoint, DiagramLayout, DiagramMode, DiagramNodeInput, ExpandedDiagramInput,
} from "../model/types.js";
import { buildStructure } from "./layers.js";
import { validateDiagram as validate } from "./recipe.js";
import { placeRowAlignedGrid } from "./grid-placement.js";

export interface NodeBox {
  w: number;
  h: number;
}

const DEFAULT: NodeBox = { w: 200, h: 88 };

/**
 * Minimum width from the caption.
 *
 * A two-character label and a twenty-character label in the same 200px box
 * either look cramped or stranded. Roughly 15px per CJK glyph and 8px per
 * Latin character at the caption font size, clamped, keeps short labels from
 * floating in a wide box.
 */
function labelWidth(label: string): number {
  let units = 0;
  for (const character of label) units += /[\u3000-\u9fff\uff00-\uffef]/.test(character) ? 1 : 0.55;
  return Math.round(units * 15);
}

export function boxForNode(node: DiagramNodeInput, fallback: NodeBox = DEFAULT): NodeBox {
  const role = node.role ?? "step";
  const base: NodeBox = (() => {
    switch (role) {
      case "decision":
        // A diamond needs more room than a card for the same label: its label
        // is inscribed, so the same text needs ~1.6x the area.
        return { w: 230, h: 116 };
      case "evidence":
        return { w: 176, h: 74 };
      case "annotation":
      case "constraint":
      case "question":
        return { w: 210, h: 84 };
      case "frame":
      case "label":
        return { w: 220, h: 48 };
      default:
        return { ...fallback };
    }
  })();
  const needed = Math.max(
    base.w,
    Math.min(340, labelWidth(node.label) + 44),
    Math.min(360, labelWidth(node.detail ?? "") + 36),
  );
  const detailRows = node.detail ? Math.ceil(labelWidth(node.detail) / (needed - 36)) : 0;
  return { w: needed, h: base.h + Math.max(0, detailRows - 1) * 16 };
}

/** Room a caption under a card occupies in the row it belongs to. */
const DETAIL_HEIGHT = 34;
/** A frame is at most 2000x1200; keep its title, legend, and margins inside. */
const CONTENT_WIDTH = MAX_SHAPE_WIDTH - 120;
const CONTENT_HEIGHT = MAX_SHAPE_HEIGHT - 210;
const MIN_CELL_WIDTH = 80;
const MIN_CELL_HEIGHT = 48;

/**
 * Assign every node a rank and a position within that rank.
 *
 * A flow derives ranks from its edges unless the author states a column; the
 * other modes are explicit, because an author writing a timeline already knows
 * the order. A node carrying only `row` continues on the last stated column,
 * which is what a vertical timeline means.
 */
function assignRanks(diagram: ExpandedDiagramInput): { ranks: Map<string, number>; rows: string[][] } {
  if ((diagram.mode ?? "flow") === "flow") {
    const structure = buildStructure(diagram.nodes, diagram.edges, (node) => node.column);
    return { ranks: structure.ranks, rows: structure.rows };
  }
  const ranks = new Map<string, number>();
  const lastColumn = [...diagram.nodes].reverse().find((node) => node.column !== undefined)?.column;
  const sequenceColumn = lastColumn ?? (diagram.nodes.some((node) => node.row !== undefined) ? 0 : undefined);
  let fallback = 0;
  for (const node of diagram.nodes) {
    if (node.column !== undefined) ranks.set(node.id, node.column);
    else if (node.row !== undefined && sequenceColumn !== undefined) ranks.set(node.id, sequenceColumn);
    else ranks.set(node.id, fallback++);
  }
  const rows: string[][] = [];
  for (const node of diagram.nodes) {
    const rank = ranks.get(node.id)!;
    while (rows.length <= rank) rows.push([]);
    rows[rank].push(node.id);
  }
  return { ranks, rows };
}

interface Cell {
  ids: string[];
  w: number;
  h: number;
}

/**
 * Split a rank into page-height cells.
 *
 * One rank of twenty siblings is taller than a frame. Splitting it into
 * side-by-side cells keeps every card readable; shrinking the cards instead
 * produced 30px slivers that carried no text.
 */
function chunk(ids: string[], heightOf: (id: string) => number, widthOf: (id: string) => number, limit: number, gap: number): Cell[] {
  const cells: Cell[] = [];
  let current: Cell = { ids: [], w: 0, h: 0 };
  for (const id of ids) {
    const add = current.ids.length ? gap + heightOf(id) : heightOf(id);
    if (current.ids.length && current.h + add > limit) {
      cells.push(current);
      current = { ids: [], w: 0, h: 0 };
    }
    current.ids.push(id);
    current.w = Math.max(current.w, widthOf(id));
    current.h += current.ids.length === 1 ? heightOf(id) : gap + heightOf(id);
  }
  if (current.ids.length) cells.push(current);
  return cells;
}

export function resolveDiagramLayout(diagram: ExpandedDiagramInput): DiagramLayout {
  validate(diagram);
  const mode: DiagramMode = diagram.mode ?? "flow";
  const origin = diagram.origin ?? { x: 40, y: 120 };
  const baseWidth = Math.max(160, Math.min(260, diagram.nodeWidth ?? 190));
  const baseHeight = Math.max(72, Math.min(130, diagram.nodeHeight ?? 90));
  const columnGap = Math.max(36, Math.min(160, diagram.columnGap ?? 74));
  const rowGap = Math.max(24, Math.min(120, diagram.rowGap ?? 46));
  const sizes = new Map<string, NodeBox>();
  for (const node of diagram.nodes) sizes.set(node.id, boxForNode(node, { w: baseWidth, h: baseHeight }));
  const hasDetail = new Set(diagram.nodes.filter((node) => node.detail).map((node) => node.id));
  const heightOf = (id: string): number => (sizes.get(id)?.h ?? baseHeight) + (hasDetail.has(id) ? DETAIL_HEIGHT : 0);
  const widthOf = (id: string): number => sizes.get(id)?.w ?? baseWidth;

  const { ranks, rows } = assignRanks(diagram);
  const orderOf = new Map<string, number>();
  rows.forEach((row) => row.forEach((id, index) => orderOf.set(id, index)));
  const columns = [...new Set([...ranks.values()])].sort((left, right) => left - right);
  /*
   * `matrix` and a stated `row` mean "these share a baseline", so they keep one
   * cell per rank and let the row index place the card. A flow lets a tall rank
   * become several cells.
   */
  /*
   * Row alignment requires stated rows. A matrix with only columns is still a
   * column layout, and treating it as row-aligned left `positions` empty.
   */
  const alignRows = diagram.nodes.some((node) => node.row !== undefined);
  /*
   * A stated `row` only lays out nodes that state one. Anything else still
   * needs a place: it joins the cell path below, and without this split it was
   * never assigned a position at all (a single explicit node left the other
   * node missing from `positions`).
   */
  const hasUnplaced = diagram.nodes.some((node) => node.row === undefined);
  /*
   * A wide matrix reads row-major only if every column stays on one page.
   *
   * Splitting 13 columns into 7 + 6 preserved card size but broke the reading
   * order: the first band showed 能力 0…6 and 能力 13…19, and only the next
   * band returned to 能力 7…12. A table's rows are the meaning, so a matrix
   * with short cells compacts to one page instead of paginating by column.
   * Long labels keep the paginated path — shrinking a card below its glyphs
   * would trade one unreadable layout for another.
   */
  const compactMatrix = (() => {
    if (mode !== "matrix" || !alignRows || columns.length <= 6) return undefined;
    const gap = 24;
    const width = 120;
    if (columns.length * width + (columns.length - 1) * gap > CONTENT_WIDTH) return undefined;
    const nodeById = new Map(diagram.nodes.map((node) => [node.id, node]));
    const fits = diagram.nodes.every((node) => (
      labelWidth(node.label) + 24 <= width
      && labelWidth(node.detail ?? "") + 20 <= width
    ));
    if (!fits) return undefined;
    for (const node of diagram.nodes) {
      const box = sizes.get(node.id)!;
      sizes.set(node.id, { ...box, w: width });
    }
    return gap;
  })();
  /*
   * A compacted matrix's `baseWidth` must follow the cards.
   *
   * `columnWidth` falls back to `baseWidth`, which is 190 by default. Narrowing
   * every card to 120 without narrowing the fallback left each column 190 wide
   * and each card left-aligned inside it — the mixed gutter and the ragged
   * right edge in the screenshot. The gap alone was not enough.
   */
  const widthFloor = compactMatrix ? 120 : baseWidth;
  const flexible = mode === "flow" || mode === "timeline" || mode === "compare";
  const cellsByRank = new Map<number, Cell[]>();
  for (const rank of columns) {
    const ids = [...(rows[rank] ?? [])].sort((left, right) => (orderOf.get(left) ?? 0) - (orderOf.get(right) ?? 0));
      if (alignRows && ids.every((id) => explicitRowOf(diagram, id) !== undefined)) {
      cellsByRank.set(rank, [{
        ids,
        w: Math.max(...ids.map(widthOf), widthFloor),
        h: ids.reduce((sum, id, index) => sum + heightOf(id) + (index ? rowGap : 0), 0),
      }]);
    } else {
      cellsByRank.set(rank, chunk(ids, heightOf, widthOf, CONTENT_HEIGHT, rowGap));
    }
  }
  const cellWidth = (cell: Cell): number => Math.max(MIN_CELL_WIDTH, cell.w);
  const cellHeight = (cell: Cell): number => Math.max(MIN_CELL_HEIGHT, cell.h);

  const flat: Array<{ rank: number; cell: Cell }> = [];
  for (const rank of columns) for (const cell of cellsByRank.get(rank)!) flat.push({ rank, cell });
  /*
   * Choose how many cells fit one page-wide band. A matrix may use up to all
   * its columns; a flow wraps at six, which is the documented reading width.
   */
  const cap = mode === "flow" ? 6 : 12;
  let perRow = 1;
  if (flat.length > 1) {
    let used = 0;
    perRow = 0;
    for (const entry of flat) {
      const next = used + (perRow ? columnGap : 0) + cellWidth(entry.cell);
      if (next > CONTENT_WIDTH && perRow > 0) break;
      used = next;
      perRow += 1;
      if (perRow >= cap) break;
    }
    perRow = Math.max(1, perRow);
  }
  const bands: Array<Array<{ rank: number; cell: Cell }>> = [];
  for (let index = 0; index < flat.length; index += perRow) bands.push(flat.slice(index, index + perRow));

  /*
   * A stated row is an absolute slot, so the band height is the tallest card in
   * that row, not the sum of everything in a rank.
   */
  const rowValues = alignRows
    ? [...new Set(diagram.nodes.map((node) => node.row).filter((row): row is number => row !== undefined))].sort((a, b) => a - b)
    : [];
  const rowHeights = new Map<number, number>();
  for (const value of rowValues) {
    const ids = diagram.nodes.filter((node) => node.row === value).map((node) => node.id);
    rowHeights.set(value, Math.max(...ids.map(heightOf), baseHeight));
  }
  /*
   * A timeline with more stated rows than fit one page is folded into bands.
   * Keeping every stated row in one band stacked all 22 of them from `origin`
   * while the band height was computed from only the first row, so 21 cards
   * overlapped. Bands partition the stated rows; each band's height is the sum
   * of the rows it actually contains.
   */
  const pages: number[][] = [];
  if (alignRows && rowValues.length) {
    let page: number[] = [];
    let used = 0;
    for (const value of rowValues) {
      const next = (rowHeights.get(value) ?? baseHeight) + (page.length ? rowGap : 0);
      if (page.length && used + next > CONTENT_HEIGHT) {
        pages.push(page);
        page = [];
        used = 0;
      }
      page.push(value);
      used += next;
    }
    if (page.length) pages.push(page);
  } else {
    pages.push([]);
  }
  const rowOffsets = new Map<number, number>();
  let runningRow = 0;
  for (const value of rowValues) {
    rowOffsets.set(value, runningRow);
    runningRow += (rowHeights.get(value) ?? baseHeight) + rowGap;
  }

  const positions = new Map<string, BoardPoint>();
  if (alignRows && pages.length) {
    placeRowAlignedGrid({
      diagram,
      origin,
      columns,
      ranks,
      rows,
      positions,
      sizes,
      widthOf,
      heightOf,
      baseHeight,
      widthFloor,
      columnGap: compactMatrix ?? columnGap,
      rowGap,
      rowValues,
      rowHeights,
      pages,
    });
  }
  /*
   * A non-row diagram uses the rank cells: each band reads left to right, and
   * a snaked flow alternates direction so the eye returns to the first column.
   */
  let bandTop = origin.y;
  const unplacedBands = alignRows && hasUnplaced
    ? (() => {
      const loose = flat.filter((entry) => entry.cell.ids.some((id) => explicitRowOf(diagram, id) === undefined));
      const output: Array<Array<{ rank: number; cell: Cell }>> = [];
      for (let index = 0; index < loose.length; index += perRow) output.push(loose.slice(index, index + perRow));
      return output;
    })()
    : bands;
  if (!alignRows || hasUnplaced) {
    let looseTop = origin.y;
    if (alignRows) {
      /*
       * Loose cards go below the stated rows, never through them.
       */
      looseTop = Math.max(
        origin.y,
        ...[...positions.values()].map((point) => point.y + baseHeight + rowGap * 2),
      );
    }
    unplacedBands.forEach((band, bandIndex) => {
      const reverse = mode === "flow" && bandIndex % 2 === 1;
      const ordered = reverse ? [...band].reverse() : band;
      const height = Math.max(...ordered.map((entry) => cellHeight(entry.cell)), baseHeight);
      let x = origin.x;
      for (const entry of ordered) {
        const cell = entry.cell;
        const cellW = cellWidth(cell);
        const stackHeight = cell.ids.reduce((sum, id, index) => sum + heightOf(id) + (index ? rowGap : 0), 0);
        let y = (alignRows ? looseTop : bandTop) + Math.max(0, (height - stackHeight) / 2);
        for (const id of cell.ids) {
          if (alignRows && explicitRowOf(diagram, id) !== undefined) continue;
          const box = sizes.get(id)!;
          positions.set(id, { x: Math.round(x + (cellW - box.w) / 2), y: Math.round(y) });
          y += heightOf(id) + rowGap;
        }
        x += cellW + columnGap;
      }
      if (!alignRows) bandTop += height + rowGap * 2;
      else looseTop += height + rowGap * 2;
    });
  }
  /*
   * Fold any remaining overflow into the frame ceiling. This is a guard for a
   * pathological mix of the largest labels at 48 nodes; normal output has
   * already been chunked above, so no ordinary diagram is scaled.
   */
  const leftmost = Math.min(...[...positions.values()].map((point) => point.x));
  const rightmost = Math.max(...[...positions.entries()].map(([id, point]) => point.x + widthOf(id)));
  const bottommost = Math.max(...[...positions.entries()].map(([id, point]) => point.y + heightOf(id)));
  const spanX = rightmost - leftmost;
  const spanY = bottommost - origin.y;
  const scaleX = spanX > CONTENT_WIDTH ? CONTENT_WIDTH / spanX : 1;
  const scaleY = spanY > CONTENT_HEIGHT ? CONTENT_HEIGHT / spanY : 1;
  if (scaleX < 1 || scaleY < 1) {
    for (const [id, point] of positions) {
      positions.set(id, {
        x: Math.round(leftmost + (point.x - leftmost) * scaleX),
        y: Math.round(origin.y + (point.y - origin.y) * scaleY),
      });
      if (sizes) {
        const box = sizes.get(id)!;
        sizes.set(id, {
          w: Math.max(MIN_CELL_WIDTH, Math.round(box.w * scaleX)),
          h: Math.max(MIN_CELL_HEIGHT, Math.round(box.h * scaleY)),
        });
      }
    }
  }
  void flexible;
  const rowsByColumn = new Map<number, number>();
  for (const rank of columns) rowsByColumn.set(rank, rows[rank]?.length ?? 0);
  return {
    origin,
    width: widthFloor,
    height: baseHeight,
    columnGap: compactMatrix ?? columnGap,
    rowGap,
    positions,
    rows: rowsByColumn,
    sizes,
    layers: ranks,
  };
}

function explicitRowOf(diagram: ExpandedDiagramInput, id: string): number | undefined {
  return diagram.nodes.find((node) => node.id === id)?.row;
}

/**
 * Put a diagram that did not name an origin next to what is already drawn.
 *
 * The default origin is (40, 120). Appending a second diagram there stacks
 * every card on the first one. An explicit origin is left alone; `replace`
 * clears the board, so it has nothing to avoid.
 */
export function placeDiagramBeside<T extends { origin?: { x: number; y: number }; replace?: boolean }>(
  diagram: T,
  existing: Array<{ type?: string; x: number; y: number; w: number; h: number }>,
): T {
  if (diagram.origin || diagram.replace || existing.length === 0) return diagram;
  let right = -Infinity;
  let bottom = -Infinity;
  let top = Infinity;
  for (const item of existing) {
    const farX = item.type === "line" ? Math.max(item.x, item.x + item.w) : item.x + item.w;
    const farY = item.type === "line" ? Math.max(item.y, item.y + item.h) : item.y + item.h;
    const nearY = item.type === "line" ? Math.min(item.y, item.y + item.h) : item.y;
    right = Math.max(right, farX);
    bottom = Math.max(bottom, farY);
    top = Math.min(top, nearY);
  }
  const x = Math.round(right + 80);
  if (x <= 12_000) return { ...diagram, origin: { x, y: Math.round(Math.max(120, top)) } };
  return { ...diagram, origin: { x: 40, y: Math.round(bottom + 160) } };
}
