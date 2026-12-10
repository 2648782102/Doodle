/**
 * 2D spatial hit-testing for freehand strokes (`type: "stroke"`).
 *
 * A person draws freehand ink on a shared board to point at, strike/highlight,
 * or circle existing objects. Without geometric attribution an agent only sees
 * `freehandCount: 1` and hundreds of local point coordinates. This module
 * resolves each stroke into deterministic target object IDs in pure Ring 0 math.
 */

import type { BoardItem, BoardPoint } from "./types.js";

export type StrokeGestureKind = "circle" | "cross" | "point" | "nearby" | "free";

export interface StrokeSpatialAnalysis {
  id: string;
  gesture: StrokeGestureKind;
  bounds: { x: number; y: number; w: number; h: number };
  enclosedIds: string[];
  crossedIds: string[];
  pointedId: string | null;
  nearbyIds: string[];
  /** Union of matched target IDs in salience order. */
  targetIds: string[];
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  cx: number;
  cy: number;
  area: number;
}

function itemBox(item: BoardItem): Box {
  const left = item.type === "line" ? Math.min(item.x, item.x + item.w) : item.x;
  const right = item.type === "line" ? Math.max(item.x, item.x + item.w) : item.x + item.w;
  const top = item.type === "line" ? Math.min(item.y, item.y + item.h) : item.y;
  const bottom = item.type === "line" ? Math.max(item.y, item.y + item.h) : item.y + item.h;
  return {
    left,
    top,
    right,
    bottom,
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
    area: Math.max(1, (right - left) * (bottom - top)),
  };
}

function worldPoints(stroke: BoardItem): BoardPoint[] {
  const raw = stroke.points ?? [];
  if (raw.length < 2) {
    return [
      { x: stroke.x, y: stroke.y },
      { x: stroke.x + stroke.w, y: stroke.y + stroke.h },
    ];
  }
  return raw.map((point) => ({ x: stroke.x + point.x, y: stroke.y + point.y }));
}

function polylineLength(points: readonly BoardPoint[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  }
  return total;
}

function pointInPolygon(point: BoardPoint, polygon: readonly BoardPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect = ((yi > point.y) !== (yj > point.y))
      && (point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function overlapArea(a: Box, b: Box): number {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return width * height;
}

function pointInBox(p: BoardPoint, box: Box, pad = 0): boolean {
  return p.x >= box.left - pad && p.x <= box.right + pad
    && p.y >= box.top - pad && p.y <= box.bottom + pad;
}

/** Liang-Barsky segment vs axis-aligned bounding box intersection. */
function segmentIntersectsBox(a: BoardPoint, b: BoardPoint, box: Box, pad = 4): boolean {
  if (pointInBox(a, box, pad) || pointInBox(b, box, pad)) return true;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, a.x - (box.left - pad)],
    [dx, (box.right + pad) - a.x],
    [-dy, a.y - (box.top - pad)],
    [dy, (box.bottom + pad) - a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t0 <= t1;
}

function boxDistance(a: Box, b: Box): number {
  const dx = Math.max(0, a.left - b.right, b.left - a.right);
  const dy = Math.max(0, a.top - b.bottom, b.top - a.bottom);
  return Math.hypot(dx, dy);
}

function pointToBoxDistance(p: BoardPoint, box: Box): number {
  const dx = Math.max(0, box.left - p.x, p.x - box.right);
  const dy = Math.max(0, box.top - p.y, p.y - box.bottom);
  return Math.hypot(dx, dy);
}

function isCandidateTarget(item: BoardItem, strokeId: string): boolean {
  if (item.id === strokeId || item.type === "stroke") return false;
  if (item.role === "frame" || item.variant === "frame") return false;
  return true;
}

export function analyzeStrokeTargets(stroke: BoardItem, items: readonly BoardItem[]): StrokeSpatialAnalysis {
  const pts = worldPoints(stroke);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const sBox: Box = {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
    cx: (Math.min(...xs) + Math.max(...xs)) / 2,
    cy: (Math.min(...ys) + Math.max(...ys)) / 2,
    area: Math.max(1, (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))),
  };
  const bounds = {
    x: Math.round(sBox.left),
    y: Math.round(sBox.top),
    w: Math.round(sBox.right - sBox.left),
    h: Math.round(sBox.bottom - sBox.top),
  };

  const candidates = items.filter((item) => isCandidateTarget(item, stroke.id));
  if (!candidates.length) {
    return { id: stroke.id, gesture: "free", bounds, enclosedIds: [], crossedIds: [], pointedId: null, nearbyIds: [], targetIds: [] };
  }

  const length = polylineLength(pts);
  const gap = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
  const isClosedLoop = pts.length >= 4
    && length >= 48
    && bounds.w >= 20
    && bounds.h >= 20
    && gap <= Math.max(56, length * 0.36);

  const enclosedIds: string[] = [];
  const crossedIds: string[] = [];

  for (const item of candidates) {
    const box = itemBox(item);
    if (isClosedLoop && item.type !== "line") {
      const centerInside = pointInPolygon({ x: box.cx, y: box.cy }, pts);
      const coveredRatio = overlapArea(sBox, box) / box.area;
      if (centerInside || coveredRatio >= 0.55) {
        enclosedIds.push(item.id);
        continue;
      }
    }
    let hit = false;
    for (let i = 1; i < pts.length; i += 1) {
      if (segmentIntersectsBox(pts[i - 1], pts[i], box, 4)) {
        hit = true;
        break;
      }
    }
    if (hit) crossedIds.push(item.id);
  }

  let pointedId: string | null = null;
  if (!isClosedLoop && enclosedIds.length === 0 && crossedIds.length === 0 && pts.length >= 2) {
    const tip = pts[pts.length - 1];
    let anchorIndex = pts.length - 2;
    let backDist = 0;
    while (anchorIndex > 0 && backDist < Math.max(16, length * 0.25)) {
      backDist += Math.hypot(pts[anchorIndex + 1].x - pts[anchorIndex].x, pts[anchorIndex + 1].y - pts[anchorIndex].y);
      anchorIndex -= 1;
    }
    const anchor = pts[anchorIndex];
    const vx = tip.x - anchor.x;
    const vy = tip.y - anchor.y;
    const vLen = Math.hypot(vx, vy);
    if (vLen >= 8) {
      let bestScore = Infinity;
      for (const item of candidates) {
        if (item.type === "line") continue;
        const box = itemBox(item);
        const dist = pointToBoxDistance(tip, box);
        if (dist > 88) continue;
        const toX = box.cx - tip.x;
        const toY = box.cy - tip.y;
        const toLen = Math.hypot(toX, toY);
        const cos = toLen < 1e-6 ? 1 : (vx * toX + vy * toY) / (vLen * toLen);
        if (cos >= 0.45 && dist < bestScore) {
          bestScore = dist;
          pointedId = item.id;
        }
      }
    }
  }

  const nearbyIds: string[] = [];
  if (enclosedIds.length === 0 && crossedIds.length === 0 && !pointedId) {
    const ranked = candidates
      .filter((item) => item.type !== "line")
      .map((item) => ({ id: item.id, dist: boxDistance(sBox, itemBox(item)) }))
      .filter((entry) => entry.dist <= 72)
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);
    for (const entry of ranked) nearbyIds.push(entry.id);
  }

  const gesture: StrokeGestureKind = enclosedIds.length > 0 ? "circle"
    : crossedIds.length > 0 ? "cross"
      : pointedId ? "point"
        : nearbyIds.length > 0 ? "nearby"
          : "free";

  const targetIds = [...new Set([
    ...enclosedIds,
    ...crossedIds,
    ...(pointedId ? [pointedId] : []),
    ...nearbyIds,
  ])];

  return {
    id: stroke.id,
    gesture,
    bounds,
    enclosedIds,
    crossedIds,
    pointedId,
    nearbyIds,
    targetIds,
  };
}
