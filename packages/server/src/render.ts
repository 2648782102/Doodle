import { Resvg } from "@resvg/resvg-js";
import { buildScene, sceneToSvg } from "@doodle/core";
import type { BoardItem, BoardState } from "@doodle/core";

const PAPER = "#fffdf6";
const EMPTY_FONT =
  "Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif";

function boundsOf(item: BoardItem) {
  if (item.type === "stroke" && item.points?.length) {
    const xs = item.points.map((point) => point.x);
    const ys = item.points.map((point) => point.y);
    return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
  }
  if (item.type === "line") {
    const xs = item.route?.length ? item.route.map((point) => point.x) : [item.x, item.x + item.w];
    const ys = item.route?.length ? item.route.map((point) => point.y) : [item.y, item.y + item.h];
    return {
      x1: Math.min(...xs),
      y1: Math.min(...ys),
      x2: Math.max(...xs),
      y2: Math.max(...ys),
    };
  }
  return { x1: item.x, y1: item.y, x2: item.x + item.w, y2: item.y + item.h };
}

export function boardToSvg(state: BoardState): string {
  const items = Object.values(state.items);
  if (items.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><rect width="800" height="400" fill="${PAPER}"/><text x="40" y="60" font-family="${EMPTY_FONT}" font-size="24" fill="#6b7280">空画板</text></svg>`;
  }

  const bounds = items.map(boundsOf);
  const minX = Math.min(...bounds.map((b) => b.x1)) - 40;
  const minY = Math.min(...bounds.map((b) => b.y1)) - 40;
  const maxX = Math.max(...bounds.map((b) => b.x2)) + 40;
  const maxY = Math.max(...bounds.map((b) => b.y2)) + 40;
  const width = maxX - minX;
  const height = maxY - minY;
  // keep the raster canvas bounded: extreme coordinates must not crash the renderer
  const MAX_CANVAS = 8000;
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 800;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 400;
  const safeMinX = Number.isFinite(minX) ? minX : 0;
  const safeMinY = Number.isFinite(minY) ? minY : 0;
  const scale = Math.min(1, MAX_CANVAS / safeWidth, MAX_CANVAS / safeHeight);
  const outWidth = Math.max(1, Math.round(safeWidth * scale));
  const outHeight = Math.max(1, Math.round(safeHeight * scale));

  // every visual lives in the shared scene; this file only frames it
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${outWidth}" height="${outHeight}" viewBox="${safeMinX} ${safeMinY} ${safeWidth} ${safeHeight}">
    <rect x="${safeMinX}" y="${safeMinY}" width="${safeWidth}" height="${safeHeight}" fill="${PAPER}" />
    ${sceneToSvg(buildScene(state))}
  </svg>`;
}

export function renderBoardPng(state: BoardState): Buffer {
  const svg = boardToSvg(state);
  try {
    return new Resvg(svg).render().asPng();
  } catch (error) {
    throw new Error(`PNG render failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
