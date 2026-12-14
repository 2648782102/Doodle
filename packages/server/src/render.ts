import { Resvg } from "@resvg/resvg-js";
import type { BoardItem, BoardState } from "@doodle/core";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function boundsOf(item: BoardItem) {
  if (item.type === "stroke" && item.points?.length) {
    const xs = item.points.map((point) => point.x);
    const ys = item.points.map((point) => point.y);
    return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
  }
  if (item.type === "line") {
    return {
      x1: Math.min(item.x, item.x + item.w),
      y1: Math.min(item.y, item.y + item.h),
      x2: Math.max(item.x, item.x + item.w),
      y2: Math.max(item.y, item.y + item.h),
    };
  }
  return { x1: item.x, y1: item.y, x2: item.x + item.w, y2: item.y + item.h };
}

function renderItem(item: BoardItem): string {
  if (item.type === "line") {
    return `<line x1="${item.x}" y1="${item.y}" x2="${item.x + item.w}" y2="${item.y + item.h}" stroke="${item.color}" stroke-width="4" stroke-linecap="round" />`;
  }
  if (item.type === "stroke") {
    const points = (item.points ?? []).map((point) => `${point.x},${point.y}`).join(" ");
    return `<polyline points="${points}" fill="none" stroke="${item.color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />`;
  }
  if (item.type === "ellipse") {
    const cx = item.x + item.w / 2;
    const cy = item.y + item.h / 2;
    return `<ellipse cx="${cx}" cy="${cy}" rx="${item.w / 2}" ry="${item.h / 2}" fill="${item.color}" stroke="#1f2937" />`;
  }
  return `
    <g>
      <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="8" fill="${item.color}" stroke="#1f2937" />
      <text x="${item.x + 10}" y="${item.y + 24}" font-family="sans-serif" font-size="16" fill="#111827">${escapeXml(item.text)}</text>
    </g>`;
}

export function boardToSvg(state: BoardState): string {
  const items = Object.values(state.items);
  if (items.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><rect width="800" height="400" fill="#ffffff"/><text x="40" y="60" font-family="sans-serif" font-size="24" fill="#6b7280">空画板</text></svg>`;
  }

  const bounds = items.map(boundsOf);
  const minX = Math.min(...bounds.map((b) => b.x1)) - 40;
  const minY = Math.min(...bounds.map((b) => b.y1)) - 40;
  const maxX = Math.max(...bounds.map((b) => b.x2)) + 40;
  const maxY = Math.max(...bounds.map((b) => b.y2)) + 40;
  const width = maxX - minX;
  const height = maxY - minY;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}">
    <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#ffffff" />
    ${items.map(renderItem).join("\n")}
  </svg>`;
}

export function renderBoardPng(state: BoardState): Buffer {
  const svg = boardToSvg(state);
  return new Resvg(svg).render().asPng();
}
