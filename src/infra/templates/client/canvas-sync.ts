/**
 * The canvas' write path: debounce a human gesture, then write *what they did*
 * against whatever board exists when the write lands.
 *
 * Two shipped behaviours this replaces:
 *
 * `0.8.0` read `activeSnapshot` when the timer fired and, if a remote write had
 * arrived in the 450 ms window, `return`ed — silently. The person watched their
 * own drag disappear from a board that still looked saved. A write is not
 * invalid just because someone else landed first.
 *
 * The naive fix (write the stale projection anyway) resurrects objects the agent
 * deleted in the meantime, because the local scene still contains them. So a
 * rebase compares the scene's *provenance* board with the newest one and drops
 * exactly the elements that disappeared, keeping everything else the person did.
 *
 * Pure of DOM and timers: the caller injects both, so Node can drive it.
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
      /*
       * The write landed, so nothing is pending for this board any more.
       *
       * Cleared only on success: a failure keeps the stored copy, and that is
       * what makes the edit survive a reload rather than an in-memory frame.
       */
      deps.clearUnsent?.(latest.id);
      deps.applySaved(updated, { rebased, dropped });
      deps.report("saved");
      return "saved";
    } catch (error) {
      /*
       * Keep the *rebased* frame: retrying it drops anything deleted since, so
       * "keep mine" cannot bring a deleted object back to life.
       */
      retryFrame = { elements, files: frame.files, base: latest };
      /*
       * Also keep the edit itself, base and result together.
       *
       * The frame above only survives until the tab is closed. Storing both
       * boards is what lets a later three-way merge re-apply this edit onto a
       * board that changed while it was stuck — the case the old queue could
       * only drop.
       */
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
  const current = rebound ?? elements;
  const erased = tool === "eraser" ? keepNonStrokes(baseline ?? current, current) : null;
  return {
    elements: erased ?? rebound,
    baseline: tool === "eraser" ? baseline : (erased ?? rebound ?? elements),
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
