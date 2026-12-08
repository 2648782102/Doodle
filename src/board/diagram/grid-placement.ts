/**
 * Placement for diagrams with explicit rows: matrices, timelines, and any
 * graph whose author stated a baseline.
 *
 * `layout.ts` owns ranks, sizing, and the band-based flow; this module owns the
 * one thing that differs when `row` is present — a page is a vertical slice of
 * rows, pages and column slices fold in reading order, and every card keeps its
 * stated baseline. Keeping the two apart is what stops `layout.ts` from growing
 * back into a single placement monolith.
 */

import type { BoardPoint, DiagramNodeInput } from "../model/types.js";
import type { NodeBox } from "./layout.js";

/** A frame is at most 2000x1200; keep its title, legend, and margins inside. */
const CONTENT_WIDTH = 2000 - 120;

export interface GridPlacement {
  diagram: { nodes: DiagramNodeInput[] };
  origin: BoardPoint;
  columns: number[];
  ranks: Map<string, number>;
  rows: string[][];
  positions: Map<string, BoardPoint>;
  sizes: Map<string, NodeBox>;
  widthOf: (id: string) => number;
  heightOf: (id: string) => number;
  baseHeight: number;
  widthFloor: number;
  columnGap: number;
  rowGap: number;
  rowValues: number[];
  rowHeights: Map<number, number>;
  pages: number[][];
}

/**
 * Row-aligned grids are placed by *reading order*: page 0's columns, then
 * page 1's columns.
 *
 * A page is a vertical slice of stated rows; a column slice is a horizontal
 * slice of stated columns. When there is more than one column slice the grid
 * is too wide, so slices stack downward and each page starts after the
 * previous page's slices. When there is only one column slice, the page split
 * is vertical overflow and the pages sit side by side, which is what keeps a
 * 22-step timeline readable instead of one 3k-tall strip.
 */
export function placeRowAlignedGrid({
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
  columnGap,
  rowGap,
  rowValues,
  rowHeights,
  pages,
}: GridPlacement): void {
  const columnWidth = (rank: number): number => Math.max(...(rows[rank] ?? []).map(widthOf), widthFloor);
  const columnPages: number[][] = [];
  let columnPage: number[] = [];
  let columnUsed = 0;
  for (const rank of columns) {
    const next = columnWidth(rank) + (columnPage.length ? columnGap : 0);
    if (columnPage.length && columnUsed + next > CONTENT_WIDTH) {
      columnPages.push(columnPage);
      columnPage = [];
      columnUsed = 0;
    }
    columnPage.push(rank);
    columnUsed += next;
  }
  if (columnPage.length) columnPages.push(columnPage);
  const wide = columnPages.length > 1;
  let cursorX = origin.x;
  let cursorY = origin.y;
  for (const page of pages) {
    let pageWidth = 0;
    for (const columnSlice of columnPages) {
      const offsets = new Map<number, number>();
      let used = 0;
      for (const value of page) {
        offsets.set(value, used);
        used += (rowHeights.get(value) ?? baseHeight) + rowGap;
      }
      const tileHeight = page.reduce((sum, value) => sum + (rowHeights.get(value) ?? baseHeight), 0)
        + Math.max(0, page.length - 1) * rowGap;
      /*
       * A wide grid's slices stack (`tileX` stays at the cursor); a narrow one's
       * pages sit side by side (`pageWidth` advances the cursor after each
       * page). Mixing the two is what put the second matrix block to the right
       * of the first and then scaled the whole diagram to fit.
       */
      const tileX = wide ? cursorX : cursorX + pageWidth;
      let x = tileX;
      for (const rank of columnSlice) {
        for (const value of page) {
          const ids = diagram.nodes
            .filter((node) => node.row === value && ranks.get(node.id) === rank)
            .map((node) => node.id);
          for (const id of ids) {
            const box = sizes.get(id)!;
            positions.set(id, {
              x: Math.round(x + Math.max(0, (columnWidth(rank) - box.w) / 2)),
              y: Math.round(cursorY + (offsets.get(value) ?? 0)),
            });
          }
        }
        x += columnWidth(rank) + columnGap;
      }
      const sliceWidth = columnSlice.reduce((sum, rank) => sum + columnWidth(rank), 0)
        + Math.max(0, columnSlice.length - 1) * columnGap;
      if (wide) {
        cursorY += tileHeight + rowGap * 2;
      } else {
        pageWidth = Math.max(pageWidth, sliceWidth + columnGap * 2);
      }
    }
    if (wide) {
      cursorX = origin.x;
    } else {
      cursorX += pageWidth;
    }
  }
  void rowValues;
}
