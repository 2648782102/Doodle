/**
 * The canvas write path. A gesture is debounced, then written against the board
 * that exists when it lands. Pure of DOM and timers: the caller injects both.
 */

import type { BoardSnapshot } from "./types.js";
import type { SyncEvent } from "./sync-state.js";
import { stableStringify } from "../../../board/model/fingerprint.js";

/** The parts of an Excalidraw element this module reads. */
export type SceneElement = { id: string; containerId?: string | null };

export interface CanvasWriteTransport {
  syncBoard(next: unknown[], base: BoardSnapshot): Promise<BoardSnapshot>;
}

interface SceneFrame {
  elements: SceneElement[];
  files: Record<string, unknown>;
  /** The board the caller's scene was projected from, not the newest board. */
  base: BoardSnapshot;
}

export interface CanvasSyncDeps {
  transport: CanvasWriteTransport;
  /** The newest board this client knows about; the write target. */
  getSnapshot(): BoardSnapshot | null;
  /** The board the live scene was painted from; the rebase reference. */
  getSceneBase(): BoardSnapshot | null;
  project(base: BoardSnapshot, elements: SceneElement[], files: Record<string, unknown>): BoardSnapshot;
  applySaved(snapshot: BoardSnapshot, info: { rebased: boolean; dropped: number }): void;
  report(event: SyncEvent): void;
  onError(error: unknown, retry: () => Promise<CanvasSyncOutcome>): void;
  /**
   * Keep an edit that could not be written, so a reload or a reconnect can
   * still recover it.
   *
   * Optional because not every host has local storage, and because a test does
   * not need it. When absent, a failed write is exactly as recoverable as it
   * was before: the in-memory retry frame, and nothing more.
   */
  persistUnsent?(edit: { base: BoardSnapshot; mine: BoardSnapshot }): void;
  /** Drop the stored copy once the edit has definitely landed. */
  clearUnsent?(boardId: string): void;
  debounceMs?: number;
  setTimer?(run: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

export type CanvasSyncOutcome = "idle" | "unchanged" | "saved" | "failed";

export interface CanvasSync {
  /** Record the scene the person just finished editing. */
  schedule(elements: SceneElement[], files: Record<string, unknown>): void;
  /** Write now, cancelling the pending timer. */
  flush(): Promise<CanvasSyncOutcome>;
  /** True while a debounced write is still waiting. */
  hasPending(): boolean;
  /** Drop the pending write, e.g. when the board is about to be replaced. */
  cancel(): void;
}

const DEFAULT_DEBOUNCE_MS = 450;

/** Scene ids a snapshot can be addressed by, including legacy id-equals-id boards. */
function sceneIdsOf(snapshot: BoardSnapshot): Set<string> {
  const ids = new Set<string>();
  for (const raw of snapshot.items) {
    const item = raw as { id?: unknown; scene?: { element?: { id?: unknown } } };
    if (typeof item.id === "string") ids.add(item.id);
    const sceneId = item.scene?.element?.id;
    if (typeof sceneId === "string") ids.add(sceneId);
  }
  return ids;
}

/**
 * Keep the person's new elements, drop the ones a concurrent write deleted.
 *
 * Without this, re-basing a stale scene against a newer board re-projects the
 * agent's deletion as an addition: the object the person removed from their
 * board came back on the next save. Anything the person created themselves is
 * never in `scheduledBase`, so it always survives.
 */
export function rebaseScene(
  elements: SceneElement[],
  scheduledBase: BoardSnapshot,
  latest: BoardSnapshot,
): { elements: SceneElement[]; dropped: number } {
  const known = sceneIdsOf(scheduledBase);
  const alive = sceneIdsOf(latest);
  const kept = elements.filter((element) => !(known.has(element.id) && !alive.has(element.id)));
  return { elements: kept, dropped: elements.length - kept.length };
}

function sameItems(left: unknown[], right: unknown[]): boolean {
  /*
   * Key order is not a change.
   *
   * `project` rebuilds every item, so its key order differs from the board
   * that came back through JSON even when every value matches. Comparing the
   * raw strings reported that as an edit, which is what made a pan — a gesture
   * that touches no board object — schedule a whole-board write. Values are
   * what the caller means.
   */
  return stableStringify(left) === stableStringify(right);
}

export function createCanvasSync(deps: CanvasSyncDeps): CanvasSync {
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const setTimer = deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as never));
  let timer: unknown = null;
  let pendingFrame: SceneFrame | null = null;
  /** The frame whose write was rejected, kept so a retry needs no new gesture. */
  let retryFrame: SceneFrame | null = null;

  const cancelTimer = () => {
    if (timer === null) return;
    clearTimer(timer);
    timer = null;
  };

  const attempt = async (frame: SceneFrame, latest: BoardSnapshot): Promise<CanvasSyncOutcome> => {
    const rebased = frame.base.revision !== latest.revision;
    const { elements, dropped } = rebaseScene(frame.elements, frame.base, latest);
    const projected = deps.project(latest, elements, frame.files);
    if (sameItems(projected.items, latest.items)) {
      retryFrame = null;
      deps.report("saved");
      return "unchanged";
    }
    deps.report("saving");
    try {
      const updated = await deps.transport.syncBoard(projected.items, latest);
      retryFrame = null;
      deps.clearUnsent?.(latest.id);
      deps.applySaved(updated, { rebased, dropped });
      deps.report("saved");
      return "saved";
    } catch (error) {
      // Keep the rebased frame and both boards, so a later merge can retry.
      retryFrame = { elements, files: frame.files, base: latest };
      deps.persistUnsent?.({ base: latest, mine: projected });
      deps.onError(error, () => retry());
      return "failed";
    }
  };

  const flush = async (): Promise<CanvasSyncOutcome> => {
    cancelTimer();
    const frame = pendingFrame;
    pendingFrame = null;
    if (!frame) return "idle";
    const latest = deps.getSnapshot();
    if (!latest) return "idle";
    return attempt(frame, latest);
  };

  /** Re-send a rejected change against the newest board, on the person's word. */
  const retry = async (): Promise<CanvasSyncOutcome> => {
    const frame = retryFrame;
    if (!frame) return "idle";
    const latest = deps.getSnapshot();
    if (!latest) return "idle";
    return attempt(frame, latest);
  };

  return {
    schedule(elements, files) {
      const base = deps.getSceneBase() ?? deps.getSnapshot();
      if (!base) return;
      pendingFrame = { elements, files, base };
      deps.report("local-edit");
      cancelTimer();
      timer = setTimer(() => {
        timer = null;
        void flush();
      }, debounceMs);
    },
    flush,
    hasPending: () => pendingFrame !== null,
    cancel() {
      cancelTimer();
      pendingFrame = null;
    },
  };
}

/**
 * Repairs a live scene before it is saved.
 *
 * An arrow released on a label binds to the text, so dragging the card leaves
 * the tail behind. The eraser deletes whatever it touches; only ink should go.
 */

export interface RepairElement {
  id: string;
  type?: string;
  isDeleted?: boolean;
  containerId?: string | null;
  startBinding?: { elementId?: string } | null;
  endBinding?: { elementId?: string } | null;
  boundElements?: Array<{ id?: string; type?: string }> | null;
}

function retarget(
  binding: RepairElement["startBinding"],
  byId: Map<string, RepairElement>,
): RepairElement["startBinding"] {
  if (!binding?.elementId) return binding;
  const target = byId.get(binding.elementId);
  if (target?.type === "text" && target.containerId && !target.isDeleted) {
    return { ...binding, elementId: target.containerId };
  }
  return binding;
}

/** Rebind arrows onto their cards, and undo eraser hits that are not ink. */
export function applyCanvasRepair<T extends RepairElement>(
  elements: readonly T[],
  tool: string | undefined,
  baseline: readonly T[] | null,
): { elements: T[] | null; baseline: readonly T[] | null } {
  const rebound = rebindArrowsToContainers(elements);
  const attached = attachLooseEnds((rebound ?? elements) as unknown as SceneNode[]);
  const prepared = (attached ?? rebound) as T[] | null;
  const current = (prepared ?? elements) as unknown as SceneNode[];
  const followed = tool === "eraser" ? null : followArrowEnds(baseline as unknown as SceneNode[] | null, current);
  const moved = (followed ?? prepared) as T[] | null;
  const scene = (moved ?? elements) as T[];
  const erased = tool === "eraser" ? keepNonStrokes(baseline ?? scene, scene) : null;
  return {
    elements: erased ?? moved ?? null,
    baseline: tool === "eraser" ? baseline : (erased ?? moved ?? elements),
  };
}

/** Point arrow bindings at the card, not at the label drawn inside it. */
export function rebindArrowsToContainers<T extends RepairElement>(elements: readonly T[]): T[] | null {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const moves: Array<{ from: string; to: string; arrowId: string }> = [];
  let changed = false;
  const rebound = elements.map((element) => {
    if (element.type !== "arrow" && element.type !== "line") return element;
    const start = retarget(element.startBinding, byId);
    const end = retarget(element.endBinding, byId);
    if (start === element.startBinding && end === element.endBinding) return element;
    changed = true;
    if (element.startBinding?.elementId && start?.elementId && start.elementId !== element.startBinding.elementId) {
      moves.push({ from: element.startBinding.elementId, to: start.elementId, arrowId: element.id });
    }
    if (element.endBinding?.elementId && end?.elementId && end.elementId !== element.endBinding.elementId) {
      moves.push({ from: element.endBinding.elementId, to: end.elementId, arrowId: element.id });
    }
    return { ...element, startBinding: start, endBinding: end };
  });
  if (!changed) return null;
  if (!moves.length) return rebound;
  return rebound.map((element) => {
    const lost = moves.filter((move) => move.from === element.id);
    const gained = moves.filter((move) => move.to === element.id);
    if (!lost.length && !gained.length) return element;
    const bound = (element.boundElements ?? []).filter((entry) => !lost.some((move) => move.arrowId === entry.id));
    for (const move of gained) {
      if (!bound.some((entry) => entry.id === move.arrowId)) bound.push({ id: move.arrowId, type: "arrow" });
    }
    return { ...element, boundElements: bound };
  });
}

/** The eraser may delete only freehand ink. Other objects come back from the baseline. */
export function keepNonStrokes<T extends RepairElement>(before: readonly T[], after: readonly T[]): T[] | null {
  const beforeById = new Map(before.map((element) => [element.id, element]));
  let changed = false;
  const seen = new Set<string>();
  const merged = after.map((element) => {
    seen.add(element.id);
    if (element.type === "freedraw") return element;
    const prior = beforeById.get(element.id);
    if (prior && element.isDeleted && !prior.isDeleted) {
      changed = true;
      return prior;
    }
    return element;
  });
  for (const element of before) {
    if (seen.has(element.id) || element.type === "freedraw" || element.isDeleted) continue;
    changed = true;
    merged.push(element);
  }
  return changed ? merged : null;
}

/** A scene element the arrow repair can measure. */
type SceneNode = RepairElement & {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  points?: Array<[number, number] | { x?: number; y?: number }>;
};

const BIND_GAP = 16;

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function pair(point: [number, number] | { x?: number; y?: number } | undefined): [number, number] {
  if (!point) return [0, 0];
  return Array.isArray(point) ? [num(point[0]), num(point[1])] : [num(point.x), num(point.y)];
}

function isShape(element: SceneNode): boolean {
  return element.type === "rectangle" || element.type === "ellipse" || element.type === "diamond";
}

function arrowEnds(element: SceneNode): { start: { x: number; y: number }; end: { x: number; y: number } } {
  const points = element.points ?? [];
  const last = pair(points[points.length - 1]);
  const x = num(element.x);
  const y = num(element.y);
  return { start: { x, y }, end: { x: x + last[0], y: y + last[1] } };
}

function nearestShape(elements: readonly SceneNode[], point: { x: number; y: number }, skip: string): string | undefined {
  let best: { id: string; distance: number; area: number } | undefined;
  for (const element of elements) {
    if (element.id === skip || element.isDeleted || !isShape(element)) continue;
    const box = { x: num(element.x), y: num(element.y), w: num(element.width), h: num(element.height) };
    const dx = point.x < box.x ? box.x - point.x : point.x > box.x + box.w ? point.x - (box.x + box.w) : 0;
    const dy = point.y < box.y ? box.y - point.y : point.y > box.y + box.h ? point.y - (box.y + box.h) : 0;
    const distance = Math.hypot(dx, dy);
    if (distance > BIND_GAP) continue;
    const area = Math.abs(box.w * box.h);
    if (!best || distance < best.distance - 0.5 || (Math.abs(distance - best.distance) <= 0.5 && area < best.area)) {
      best = { id: element.id, distance, area };
    }
  }
  return best?.id;
}

function withBindingList<T extends SceneNode>(elements: readonly T[]): T[] | null {
  const extras = new Map<string, string[]>();
  for (const element of elements) {
    if ((element.type !== "arrow" && element.type !== "line") || element.isDeleted) continue;
    for (const id of [element.startBinding?.elementId, element.endBinding?.elementId]) {
      if (!id) continue;
      const list = extras.get(id) ?? [];
      list.push(element.id);
      extras.set(id, list);
    }
  }
  if (!extras.size) return null;
  let changed = false;
  const next = elements.map((element) => {
    const ids = extras.get(element.id);
    if (!ids) return element;
    const bound = [...(element.boundElements ?? [])];
    for (const id of ids) {
      if (!bound.some((entry) => entry.id === id)) {
        bound.push({ id, type: "arrow" });
        changed = true;
      }
    }
    return changed ? { ...element, boundElements: bound } : element;
  });
  return changed ? next : null;
}

/** Bind an arrow tip that merely lands on a card, and list the arrow on that card. */
function attachLooseEnds<T extends SceneNode>(elements: readonly T[]): T[] | null {
  let changed = false;
  const bound = elements.map((element) => {
    if ((element.type !== "arrow" && element.type !== "line") || element.isDeleted) return element;
    const ends = arrowEnds(element);
    let start = element.startBinding;
    let end = element.endBinding;
    if (!start?.elementId) {
      const id = nearestShape(elements, ends.start, element.id);
      if (id) { start = { elementId: id }; changed = true; }
    }
    if (!end?.elementId) {
      const id = nearestShape(elements, ends.end, element.id);
      if (id) { end = { elementId: id }; changed = true; }
    }
    return start === element.startBinding && end === element.endBinding ? element : { ...element, startBinding: start, endBinding: end };
  });
  const listed = withBindingList(changed ? bound : elements);
  if (!listed && !changed) return null;
  return (listed ?? bound) as T[];
}

function shiftStart<T extends SceneNode>(arrow: T, dx: number, dy: number): T {
  const points = (arrow.points ?? [[0, 0], [num(arrow.width), num(arrow.height)]]).map((point, index) => {
    const [x, y] = pair(point);
    return (index === 0 ? [x, y] : [x - dx, y - dy]) as [number, number];
  });
  return { ...arrow, x: num(arrow.x) + dx, y: num(arrow.y) + dy, points, ...span(points) };
}

function shiftEnd<T extends SceneNode>(arrow: T, dx: number, dy: number): T {
  const raw = arrow.points ?? [[0, 0], [num(arrow.width), num(arrow.height)]];
  const points = raw.map((point, index) => {
    const [x, y] = pair(point);
    return (index === raw.length - 1 ? [x + dx, y + dy] : [x, y]) as [number, number];
  });
  return { ...arrow, points, ...span(points) };
}

function span(points: Array<[number, number]>): { width: number; height: number } {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** Shift an arrow end that stayed put while its card moved. */
function followArrowEnds<T extends SceneNode>(before: readonly T[] | null, after: readonly T[]): T[] | null {
  if (!before) return null;
  const prior = new Map(before.map((element) => [element.id, element]));
  const now = new Map(after.map((element) => [element.id, element]));
  let changed = false;
  const next = after.map((element) => {
    if ((element.type !== "arrow" && element.type !== "line") || element.isDeleted) return element;
    const old = prior.get(element.id);
    if (!old) return element;
    const startId = element.startBinding?.elementId;
    const endId = element.endBinding?.elementId;
    const residual = (id: string | undefined, from: { x: number; y: number }, to: { x: number; y: number }) => {
      if (!id) return { x: 0, y: 0 };
      const was = prior.get(id);
      const moved = now.get(id);
      if (!was || !moved) return { x: 0, y: 0 };
      const dx = num(moved.x) - num(was.x);
      const dy = num(moved.y) - num(was.y);
      return { x: dx - (to.x - from.x), y: dy - (to.y - from.y) };
    };
    const oldEnds = arrowEnds(old);
    const newEnds = arrowEnds(element);
    const start = residual(startId, oldEnds.start, newEnds.start);
    const end = residual(endId, oldEnds.end, newEnds.end);
    if (Math.hypot(start.x, start.y) < 0.5 && Math.hypot(end.x, end.y) < 0.5) return element;
    changed = true;
    const shifted = Math.hypot(start.x, start.y) >= 0.5 ? shiftStart(element, start.x, start.y) : element;
    return Math.hypot(end.x, end.y) >= 0.5 ? shiftEnd(shifted, end.x, end.y) : shifted;
  });
  return changed ? next : null;
}
