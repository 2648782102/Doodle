import { Resvg } from "@resvg/resvg-js";
import { labelAnchor, markerShape, splitAtHops, wrapLabel } from "@doodle/core";
import type { BoardItem, BoardState, NodeKind } from "@doodle/core";

const INK = "#26323d";
const PAPER = "#fffdf6";

const KIND_BADGES: Record<NodeKind, string> = {
  idea: "想法",
  decision: "决策",
  task: "任务",
  risk: "风险",
  question: "问题",
};

function escapeXml(value: string): string {
  return value
    // characters that are illegal in XML 1.0 would make the renderer fail
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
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

/** Paint order: z ascending; items without z fall back to createdAt and paint first. */
function paintOrder(items: BoardItem[]): BoardItem[] {
  return [...items].sort((a, b) => {
    if (a.z !== undefined && b.z !== undefined) return a.z - b.z || a.createdAt - b.createdAt;
    if (a.z === undefined && b.z === undefined) return a.createdAt - b.createdAt;
    return a.z === undefined ? -1 : 1;
  });
}

function textLines(lines: string[], x: number, firstBaseline: number, fontSize: number, anchor: "start" | "middle" = "start", fill = INK): string {
  if (!lines.length || (lines.length === 1 && lines[0] === "")) return "";
  const lineHeight = fontSize * 1.3;
  const spans = lines
    .map((line, index) => `<tspan x="${x}" y="${firstBaseline + index * lineHeight}">${escapeXml(line)}</tspan>`)
    .join("");
  return `<text font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="${fontSize}" fill="${fill}" text-anchor="${anchor}">${spans}</text>`;
}

function kindBadge(item: BoardItem): string {
  const label = item.role || (item.kind ? KIND_BADGES[item.kind] : "");
  if (!label) return "";
  const width = label.length * 11 + 12;
  return `<g>
    <rect x="${item.x + 6}" y="${item.y + 5}" width="${width}" height="16" rx="8" fill="${PAPER}" stroke="#d8d2c4" />
    <text x="${item.x + 6 + width / 2}" y="${item.y + 17}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="10" font-weight="700" fill="#8b8574" text-anchor="middle">${label}</text>
  </g>`;
}

function renderItem(item: BoardItem): string {
  if (item.type === "line") {
    const points = item.route?.length
      ? item.route
      : [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
    const label = item.labelHidden ? "" : item.text || item.relation || "";
    const labelWidth = Math.max(36, label.length * 14 + 12);
    const labelPoint = item.labelAt ?? labelAnchor(points);
    const mx = labelPoint.x;
    const my = labelPoint.y;
    const marker = item.marker ?? (item.arrow === false ? "none" : "arrow");
    return `
      ${splitAtHops(points, item.hops)
        .map(
          (run, index, runs) =>
            `<polyline points="${run.map((point) => `${point.x},${point.y}`).join(" ")}" fill="none" stroke="${item.color}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"${item.style === "dashed" ? ' stroke-dasharray="8 6"' : ""}${marker !== "arrow" || index < runs.length - 1 ? "" : ' marker-end="url(#png-arrow)"'} />`,
        )
        .join("\n      ")}
      ${marker === "generalization" || marker === "composition" || marker === "aggregation"
        ? `<polygon points="${markerShape(points, marker).map((point) => `${point.x},${point.y}`).join(" ")}" fill="${marker === "composition" ? item.color : PAPER}" stroke="${item.color}" stroke-width="2" />`
        : ""}
      ${label ? `<g>
        <rect x="${mx - labelWidth / 2}" y="${my - 22}" width="${labelWidth}" height="20" rx="8" fill="${PAPER}" stroke="#d8d2c4" />
        <text x="${mx}" y="${my - 8}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="12" font-weight="700" fill="#475569" text-anchor="middle">${escapeXml(label)}</text>
      </g>` : ""}`;
  }
  if (item.type === "stroke") {
    const points = (item.points ?? []).map((point) => `${point.x},${point.y}`).join(" ");
    return `<polyline points="${points}" fill="none" stroke="${item.color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />`;
  }
  if (item.type === "text") {
    const fontSize = item.fontSize ?? 18;
    const lines = wrapLabel(item.text, item.w - 8, fontSize, 6);
    return textLines(lines, item.x, item.y + fontSize, fontSize);
  }
  if (item.type === "frame") {
    return `<g>
      <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="12" fill="rgba(38,50,61,0.035)" stroke="${item.color}" stroke-width="1.5" stroke-dasharray="7 5" />
      <text x="${item.x + 14}" y="${item.y + 26}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="14" font-weight="700" fill="#475569">${escapeXml(item.text)}</text>
    </g>`;
  }
  if (item.type === "decision") {
    const fontSize = item.fontSize ?? 16;
    const cx = item.x + item.w / 2;
    const cy = item.y + item.h / 2;
    const lines = wrapLabel(item.text, item.w * 0.6, fontSize, 6);
    const firstBaseline = cy - ((lines.length - 1) * fontSize * 1.3) / 2 + fontSize * 0.35;
    return `<g>
      <polygon points="${cx},${item.y} ${item.x + item.w},${cy} ${cx},${item.y + item.h} ${item.x},${cy}" fill="${item.color}" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round" />
      ${textLines(lines, cx, firstBaseline, fontSize, "middle")}
      ${kindBadge(item)}
    </g>`;
  }
  if (item.type === "note") {
    const fontSize = item.fontSize ?? 16;
    const fold = Math.min(18, item.w / 4, item.h / 4);
    const lines = wrapLabel(item.text, item.w - 24, fontSize, 6);
    const firstBaseline = item.y + (item.role || item.kind ? 38 : 14) + fontSize;
    return `<g>
      <rect x="${item.x + 3}" y="${item.y + 4}" width="${item.w}" height="${item.h}" rx="10" fill="${INK}" opacity="0.08" />
      <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="10" fill="${item.color}" stroke="#d8d2c4" stroke-width="1.5" />
      <polygon points="${item.x + item.w - fold},${item.y + item.h} ${item.x + item.w},${item.y + item.h - fold} ${item.x + item.w - fold},${item.y + item.h - fold}" fill="${INK}" opacity="0.15" />
      ${textLines(lines, item.x + 12, firstBaseline, fontSize)}
      ${kindBadge(item)}
    </g>`;
  }
  if (item.type === "ellipse") {
    const fontSize = item.fontSize ?? 16;
    const cx = item.x + item.w / 2;
    const cy = item.y + item.h / 2;
    const lines = item.text ? wrapLabel(item.text, item.w * 0.7, fontSize, 6) : [];
    const firstBaseline = cy - ((lines.length - 1) * fontSize * 1.3) / 2 + fontSize * 0.35;
    return `<g>
      <ellipse cx="${cx}" cy="${cy}" rx="${item.w / 2}" ry="${item.h / 2}" fill="${item.color}" stroke="${INK}" stroke-width="2" />
      ${textLines(lines, cx, firstBaseline, fontSize, "middle")}
      ${kindBadge(item)}
    </g>`;
  }
  if (item.type === "usecase") {
    const fontSize = item.fontSize ?? 16;
    const cx = item.x + item.w / 2;
    const cy = item.y + item.h / 2;
    return `<g><ellipse cx="${cx}" cy="${cy}" rx="${item.w / 2}" ry="${item.h / 2}" fill="${item.color}" stroke="${INK}" stroke-width="3" /><text x="${cx}" y="${cy + fontSize * 0.35}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="${fontSize}" fill="${INK}" text-anchor="middle">${escapeXml(item.text)}</text>${kindBadge(item)}</g>`;
  }
  if (item.type === "actor") {
    const cx = item.x + item.w / 2;
    return `<g>
      <circle cx="${cx}" cy="${item.y + 22}" r="13" fill="${item.color}" stroke="${INK}" stroke-width="3" />
      <line x1="${cx}" y1="${item.y + 35}" x2="${cx}" y2="${item.y + item.h - 25}" stroke="${INK}" stroke-width="3" />
      <line x1="${cx - 24}" y1="${item.y + 50}" x2="${cx + 24}" y2="${item.y + 50}" stroke="${INK}" stroke-width="3" />
      <line x1="${cx}" y1="${item.y + item.h - 25}" x2="${cx - 20}" y2="${item.y + item.h}" stroke="${INK}" stroke-width="3" />
      <line x1="${cx}" y1="${item.y + item.h - 25}" x2="${cx + 20}" y2="${item.y + item.h}" stroke="${INK}" stroke-width="3" />
      <text x="${cx}" y="${item.y + item.h + 18}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="${item.fontSize ?? 14}" fill="${INK}" text-anchor="middle">${escapeXml(item.text)}</text>
      ${kindBadge(item)}
    </g>`;
  }
  if (item.type === "class" || item.type === "interface" || item.type === "component" || item.type === "package") {
    const fontSize = item.fontSize ?? 16;
    const suffix = item.type === "interface" ? "«interface» " : "";
    const raw = item.text.split(/\r?\n/);
    const title = raw[0] ?? "";
    const body = raw.slice(1).flatMap((line) => wrapLabel(line, item.w - 24, fontSize * 0.9, 2));
    return `<g>
      <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="10" fill="${item.color}" stroke="${INK}" stroke-width="3" />
      ${item.type === "class" || item.type === "interface" ? `<line x1="${item.x}" y1="${item.y + 36}" x2="${item.x + item.w}" y2="${item.y + 36}" stroke="${INK}" stroke-width="2" />` : ""}
      <text x="${item.x + 12}" y="${item.y + 28}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="${fontSize}" fill="${INK}">${escapeXml(suffix + title)}</text>
      ${textLines(body, item.x + 12, item.y + 36 + fontSize, fontSize * 0.9)}
      ${kindBadge(item)}
    </g>`;
  }
  // rect and any remaining node shapes
  const fontSize = item.fontSize ?? 16;
  const lines = wrapLabel(item.text, item.w - 24, fontSize, 6);
  const firstBaseline = item.y + (item.role || item.kind ? 38 : 14) + fontSize;
  return `
    <g>
      <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="8" fill="${item.color}" stroke="#1f2937" />
      ${textLines(lines, item.x + 12, firstBaseline, fontSize)}
      ${kindBadge(item)}
    </g>`;
}

export function boardToSvg(state: BoardState): string {
  const items = paintOrder(Object.values(state.items));
  if (items.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><rect width="800" height="400" fill="${PAPER}"/><text x="40" y="60" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="24" fill="#6b7280">空画板</text></svg>`;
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

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${outWidth}" height="${outHeight}" viewBox="${safeMinX} ${safeMinY} ${safeWidth} ${safeHeight}">
    <defs>
      <marker id="png-arrow" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto">
        <path d="M0,0 L0,9 L8,4.5 z" fill="#475569" />
      </marker>
    </defs>
      <rect x="${safeMinX}" y="${safeMinY}" width="${safeWidth}" height="${safeHeight}" fill="${PAPER}" />
    ${items.map(renderItem).join("\n")}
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
