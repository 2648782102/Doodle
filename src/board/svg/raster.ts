/**
 * Zero-dependency Board v1 → PNG rasterizer & multimodal image content helper.
 *
 * Multimodal LLMs see pixels far better than raw JSON coordinates when a board
 * contains freehand strokes, overlapping annotations, or pasted screenshots.
 * Using Node's built-in `node:zlib`, this module renders a deterministic RGBA
 * PNG overview (with `#id` pixel tags on objects so visual attention maps back
 * to BoardItem IDs) and extracts pasted raster images as MCP `ImageContent`.
 */

import { deflateSync } from "node:zlib";
import { inkOn } from "../canvas/theme.js";
import type { BoardItem, SimpleBoard } from "../model/types.js";

export interface RasterRenderOptions {
  padding?: number;
  maxSize?: number;
}

export interface RasterPngResult {
  width: number;
  height: number;
  bytes: Buffer;
  base64: string;
}

export interface MultimodalImageBlock {
  type: "image";
  data: string;
  mimeType: string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const body = Buffer.concat([tag, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

type Rgba = [number, number, number, number];

function parseHex(color: string | undefined, alpha = 1): Rgba {
  if (!color || color === "transparent") return [0, 0, 0, 0];
  if (/^#[0-9a-fA-F]{6}$/.test(color)) {
    return [
      Number.parseInt(color.slice(1, 3), 16),
      Number.parseInt(color.slice(3, 5), 16),
      Number.parseInt(color.slice(5, 7), 16),
      Math.round(Math.max(0, Math.min(1, alpha)) * 255),
    ];
  }
  return [30, 30, 30, Math.round(alpha * 255)];
}

/** Tiny 5x7 bitmap glyphs for `#`, `-`, `_`, `0-9`, `a-z` to stamp readable `#id` tags. */
const GLYPHS: Record<string, readonly number[]> = {
  "#": [10, 31, 10, 10, 31, 10, 0], "-": [0, 0, 0, 31, 0, 0, 0], "_": [0, 0, 0, 0, 0, 0, 31],
  "0": [14, 17, 19, 21, 25, 17, 14], "1": [4, 12, 4, 4, 4, 4, 14], "2": [14, 17, 1, 6, 8, 16, 31],
  "3": [31, 2, 4, 6, 1, 17, 14], "4": [2, 6, 10, 18, 31, 2, 2], "5": [31, 16, 30, 1, 1, 17, 14],
  "6": [6, 8, 16, 30, 17, 17, 14], "7": [31, 1, 2, 4, 8, 8, 8], "8": [14, 17, 17, 14, 17, 17, 14],
  "9": [14, 17, 17, 15, 1, 2, 12], "a": [0, 14, 1, 15, 17, 15, 0], "b": [16, 16, 30, 17, 17, 30, 0],
  "c": [0, 14, 17, 16, 17, 14, 0], "d": [1, 1, 15, 17, 17, 15, 0], "e": [0, 14, 17, 31, 16, 14, 0],
  "f": [6, 8, 30, 8, 8, 8, 0], "g": [0, 15, 17, 15, 1, 14, 0], "h": [16, 16, 30, 17, 17, 17, 0],
  "i": [4, 0, 12, 4, 4, 14, 0], "j": [2, 0, 6, 2, 18, 12, 0], "k": [16, 18, 20, 24, 20, 18, 0],
  "l": [12, 4, 4, 4, 4, 14, 0], "m": [0, 26, 21, 21, 17, 17, 0], "n": [0, 30, 17, 17, 17, 17, 0],
  "o": [0, 14, 17, 17, 17, 14, 0], "p": [0, 30, 17, 30, 16, 16, 0], "q": [0, 15, 17, 15, 1, 1, 0],
  "r": [0, 22, 25, 16, 16, 16, 0], "s": [0, 15, 16, 14, 1, 30, 0], "t": [8, 30, 8, 8, 9, 6, 0],
  "u": [0, 17, 17, 17, 17, 15, 0], "v": [0, 17, 17, 17, 10, 4, 0], "w": [0, 17, 17, 21, 21, 10, 0],
  "x": [0, 17, 10, 4, 10, 17, 0], "y": [0, 17, 17, 15, 1, 14, 0], "z": [0, 31, 2, 4, 8, 31, 0],
};

class PixelSurface {
  readonly data: Uint8Array;
  constructor(readonly width: number, readonly height: number, bg: Rgba) {
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      this.data[i * 4] = bg[0];
      this.data[i * 4 + 1] = bg[1];
      this.data[i * 4 + 2] = bg[2];
      this.data[i * 4 + 3] = bg[3];
    }
  }

  blend(x: number, y: number, color: Rgba): void {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height || color[3] === 0) return;
    const idx = (py * this.width + px) * 4;
    const a = color[3] / 255;
    const inv = 1 - a;
    this.data[idx] = Math.round(color[0] * a + this.data[idx] * inv);
    this.data[idx + 1] = Math.round(color[1] * a + this.data[idx + 1] * inv);
    this.data[idx + 2] = Math.round(color[2] * a + this.data[idx + 2] * inv);
    this.data[idx + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, fill: Rgba, border: Rgba, bw = 2, dashed = false): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width - 1, Math.round(x + w));
    const y1 = Math.min(this.height - 1, Math.round(y + h));
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const onEdge = px - x0 < bw || x1 - px < bw || py - y0 < bw || y1 - py < bw;
        if (onEdge) {
          if (!dashed || ((px + py) >> 3) % 2 === 0) this.blend(px, py, border);
        } else if (fill[3] > 0) {
          this.blend(px, py, fill);
        }
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, fill: Rgba, border: Rgba, bw = 2): void {
    const rxi = Math.max(2, rx);
    const ryi = Math.max(2, ry);
    const x0 = Math.max(0, Math.floor(cx - rxi - bw));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + rxi + bw));
    const y0 = Math.max(0, Math.floor(cy - ryi - bw));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + ryi + bw));
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const outer = ((px - cx) / rxi) ** 2 + ((py - cy) / ryi) ** 2;
        if (outer > 1) continue;
        const inner = ((px - cx) / Math.max(1, rxi - bw)) ** 2 + ((py - cy) / Math.max(1, ryi - bw)) ** 2;
        this.blend(px, py, inner > 1 ? border : fill);
      }
    }
  }

  drawSegment(x0: number, y0: number, x1: number, y1: number, color: Rgba, thickness = 2): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    const r = Math.max(0, Math.floor(thickness / 2));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t;
      for (let dy = -r; dy <= r; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          if (dx * dx + dy * dy <= r * r + 1) this.blend(cx + dx, cy + dy, color);
        }
      }
    }
  }

  drawTag(x: number, y: number, tag: string, fg: Rgba, bg?: Rgba): void {
    const clean = tag.toLowerCase().replace(/[^#\-_0-9a-z]/g, "").slice(0, 14);
    if (!clean) return;
    if (bg) this.fillRect(x - 2, y - 2, clean.length * 6 + 3, 11, bg, bg, 0);
    let cursor = Math.round(x);
    for (const ch of clean) {
      const rows = GLYPHS[ch];
      if (rows) {
        for (let row = 0; row < 7; row += 1) {
          const bits = rows[row];
          for (let col = 0; col < 5; col += 1) {
            if ((bits >> (4 - col)) & 1) this.blend(cursor + col, y + row, fg);
          }
        }
      }
      cursor += 6;
    }
  }
}

function boundsOf(items: readonly BoardItem[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    /*
     * A routed line leaves its endpoint box: the detour around a card is the
     * reason the waypoints exist. Measuring only x/y/w/h cropped that elbow out
     * of the PNG the agent is shown.
     */
    const route = item.type === "line" ? item.route ?? [] : [];
    const left = route.length ? Math.min(...route.map((point) => point.x)) : item.type === "line" ? Math.min(item.x, item.x + item.w) : item.x;
    const top = route.length ? Math.min(...route.map((point) => point.y)) : item.type === "line" ? Math.min(item.y, item.y + item.h) : item.y;
    const right = route.length ? Math.max(...route.map((point) => point.x)) : item.type === "line" ? Math.max(item.x, item.x + item.w) : item.x + item.w;
    const bottom = route.length ? Math.max(...route.map((point) => point.y)) : item.type === "line" ? Math.max(item.y, item.y + item.h) : item.y + item.h;
    minX = Math.min(minX, left);
    minY = Math.min(minY, top);
    maxX = Math.max(maxX, right);
    maxY = Math.max(maxY, bottom);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 320, h: 200 };
  return { x: minX, y: minY, w: Math.max(64, maxX - minX), h: Math.max(64, maxY - minY) };
}

export function boardToPng(board: SimpleBoard, options: RasterRenderOptions = {}): RasterPngResult {
  const padding = options.padding ?? 28;
  const maxSize = Math.max(160, Math.min(1600, options.maxSize ?? 900));
  const bounds = boundsOf(board.items);
  const rawW = bounds.w + padding * 2;
  const rawH = bounds.h + padding * 2;
  const scale = Math.min(1, maxSize / Math.max(rawW, rawH));
  const width = Math.max(64, Math.round(rawW * scale));
  const height = Math.max(64, Math.round(rawH * scale));
  const sx = (x: number) => (x - bounds.x + padding) * scale;
  const sy = (y: number) => (y - bounds.y + padding) * scale;

  const surface = new PixelSurface(width, height, [248, 249, 245, 255]);
  const order = (item: BoardItem): number =>
    (item.role === "frame" || item.variant === "frame" || item.role === "column") ? -1 : (item.z ?? 0);

  for (const item of [...board.items].sort((a, b) => order(a) - order(b))) {
    const opacity = item.style?.opacity ?? 1;
    const isFrame = item.role === "frame" || item.variant === "frame";
    const borderHex = item.emphasis === "focus" ? "#2f6b5c" : (item.style?.borderColor ?? (isFrame ? "#94a3b8" : "#334155"));
    const border = parseHex(borderHex, opacity);
    const fill = parseHex(item.color, item.style?.fillOpacity ?? opacity);
    const bw = Math.max(1, Math.round((item.emphasis === "focus" ? 3 : (item.style?.borderWidth ?? 2)) * scale));
    const x = sx(item.x);
    const y = sy(item.y);
    const w = Math.max(4, item.w * scale);
    const h = Math.max(4, item.h * scale);

    if (item.type === "rect" || item.type === "note" || item.type === "image") {
      surface.fillRect(x, y, w, h, item.type === "image" ? [226, 232, 240, 230] : fill, border, bw, isFrame || item.type === "image");
      const fg = parseHex(inkOn(item.color === "transparent" ? "#ffffff" : item.color, "light"), 1);
      surface.drawTag(x + 4, y + 4, `#${item.id}`, fg);
    } else if (item.type === "ellipse") {
      surface.fillEllipse(x + w / 2, y + h / 2, w / 2, h / 2, fill, border, bw);
      const fg = parseHex(inkOn(item.color === "transparent" ? "#ffffff" : item.color, "light"), 1);
      surface.drawTag(x + Math.max(4, w * 0.2), y + Math.max(4, h / 2 - 3), `#${item.id}`, fg);
    } else if (item.type === "text") {
      surface.drawTag(x + 2, y + 2, `#${item.id}`, parseHex(item.style?.textColor ?? "#24302c", 1));
    } else if (item.type === "line") {
      const x2 = sx(item.x + item.w);
      const y2 = sy(item.y + item.h);
      const ink = parseHex(item.style?.borderColor ?? (item.color === "transparent" ? "#475569" : item.color), opacity);
      const sw = Math.max(1, Math.round((item.style?.strokeWidth ?? 2) * scale));
      const route = item.route ?? [];
      if (route.length >= 2) {
        // Stored waypoints are the authority: the path the layout engine chose.
        for (let index = 1; index < route.length; index += 1) {
          surface.drawSegment(sx(route[index - 1].x), sy(route[index - 1].y), sx(route[index].x), sy(route[index].y), ink, sw);
        }
      } else if (item.shape === "orthogonal") {
        surface.drawSegment(x, y, x2, y, ink, sw);
        surface.drawSegment(x2, y, x2, y2, ink, sw);
      } else {
        surface.drawSegment(x, y, x2, y2, ink, sw);
      }
      const angle = item.shape === "orthogonal" && Math.abs(y2 - y) > 2
        ? Math.atan2(y2 - y, 0)
        : Math.atan2(y2 - y, x2 - x);
      const head = Math.max(5, Math.round(9 * scale));
      surface.drawSegment(x2, y2, x2 - head * Math.cos(angle - 0.45), y2 - head * Math.sin(angle - 0.45), ink, sw);
      surface.drawSegment(x2, y2, x2 - head * Math.cos(angle + 0.45), y2 - head * Math.sin(angle + 0.45), ink, sw);
    } else if (item.type === "stroke" && (item.points?.length ?? 0) >= 2) {
      const ink = parseHex(item.style?.borderColor ?? item.color, opacity);
      const sw = Math.max(2, Math.round((item.style?.strokeWidth ?? 3) * scale));
      const pts = item.points!;
      for (let i = 1; i < pts.length; i += 1) {
        surface.drawSegment(sx(item.x + pts[i - 1].x), sy(item.y + pts[i - 1].y), sx(item.x + pts[i].x), sy(item.y + pts[i].y), ink, sw);
      }
      surface.drawTag(x + 2, Math.max(2, y - 10), `#${item.id}`, ink, [255, 255, 255, 220]);
    }
  }

  const bytes = encodeRgbaPng(width, height, surface.data);
  return { width, height, bytes, base64: bytes.toString("base64") };
}

const MULTIMODAL_MIMES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"]);

/** Extract up to `limit` pasted raster images from the board as native MCP ImageContent blocks. */
export function extractBoardImageContents(board: SimpleBoard, limit = 4): MultimodalImageBlock[] {
  const blocks: MultimodalImageBlock[] = [];
  for (const item of board.items) {
    if (blocks.length >= limit) break;
    if (item.type !== "image" || typeof item.src !== "string") continue;
    const match = item.src.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) continue;
    const rawMime = match[1].toLowerCase();
    if (!MULTIMODAL_MIMES.has(rawMime)) continue;
    const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    blocks.push({ type: "image", data: match[2], mimeType });
  }
  return blocks;
}
