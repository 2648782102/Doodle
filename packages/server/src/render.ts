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
    const points = item.route?.length
      ? item.route
      : [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
    const label = item.relation ?? "";
    const labelWidth = Math.max(36, label.length * 14 + 12);
    const labelPoint = points[Math.floor(Math.max(0, points.length - 2) / 2)] ?? points[0];
    const mx = labelPoint.x;
    const my = labelPoint.y;
    return `
      <polyline points="${points.map((point) => `${point.x},${point.y}`).join(" ")}" fill="none" stroke="${item.color}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#png-arrow)" />
      ${label ? `<g>
        <rect x="${mx - labelWidth / 2}" y="${my - 22}" width="${labelWidth}" height="20" rx="8" fill="#fffdf6" stroke="#d8d2c4" />
        <text x="${mx}" y="${my - 8}" font-family="sans-serif" font-size="12" font-weight="700" fill="#475569" text-anchor="middle">${escapeXml(label)}</text>
      </g>` : ""}`;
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
  if (item.type === "usecase") {
    const cx = item.x + item.w / 2;
    const cy = item.y + item.h / 2;
    return `<g><ellipse cx="${cx}" cy="${cy}" rx="${item.w / 2}" ry="${item.h / 2}" fill="${item.color}" stroke="#26323d" stroke-width="3" /><text x="${cx}" y="${cy + 5}" font-family="sans-serif" font-size="16" fill="#26323d" text-anchor="middle">${escapeXml(item.text)}</text></g>`;
  }
  if (item.type === "actor") {
    const cx = item.x + item.w / 2;
    return `<g>
      <circle cx="${cx}" cy="${item.y + 22}" r="13" fill="${item.color}" stroke="#26323d" stroke-width="3" />
      <line x1="${cx}" y1="${item.y + 35}" x2="${cx}" y2="${item.y + item.h - 25}" stroke="#26323d" stroke-width="3" />
      <line x1="${cx - 24}" y1="${item.y + 50}" x2="${cx + 24}" y2="${item.y + 50}" stroke="#26323d" stroke-width="3" />
      <line x1="${cx}" y1="${item.y + item.h - 25}" x2="${cx - 20}" y2="${item.y + item.h}" stroke="#26323d" stroke-width="3" />
      <line x1="${cx}" y1="${item.y + item.h - 25}" x2="${cx + 20}" y2="${item.y + item.h}" stroke="#26323d" stroke-width="3" />
      <text x="${cx}" y="${item.y + item.h + 18}" font-family="sans-serif" font-size="14" fill="#26323d" text-anchor="middle">${escapeXml(item.text)}</text>
    </g>`;
  }
  if (item.type === "class" || item.type === "interface" || item.type === "component" || item.type === "package") {
    const suffix = item.type === "interface" ? "«interface» " : "";
    return `<g>
      <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="10" fill="${item.color}" stroke="#26323d" stroke-width="3" />
      ${item.type === "class" || item.type === "interface" ? `<line x1="${item.x}" y1="${item.y + 36}" x2="${item.x + item.w}" y2="${item.y + 36}" stroke="#26323d" stroke-width="2" />` : ""}
      <text x="${item.x + 12}" y="${item.y + 28}" font-family="sans-serif" font-size="16" fill="#26323d">${escapeXml(suffix + item.text)}</text>
    </g>`;
  }
  return `
    <g>
      <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="8" fill="${item.color}" stroke="#1f2937" />
      <text x="${item.x + 12}" y="${item.y + 30}" font-family="sans-serif" font-size="17" fill="#26323d">${escapeXml(item.text)}</text>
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
    <defs>
      <marker id="png-arrow" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto">
        <path d="M0,0 L0,9 L8,4.5 z" fill="#475569" />
      </marker>
    </defs>
    <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#fffdf6" />
    ${items.map(renderItem).join("\n")}
  </svg>`;
}

export function renderBoardPng(state: BoardState): Buffer {
  const svg = boardToSvg(state);
  return new Resvg(svg).render().asPng();
}
