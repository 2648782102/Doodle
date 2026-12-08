/**
 * Client transport for the local HTTP canvas.
 *
 * The page reads and writes `/api/board` and listens on `/ws`. It does not
 * talk to an embedded host bridge. `ERROR_JSON` extraction stays here so a
 * rejected write still names the field and the fix.
 */

import { pickNotifyBaseline } from "../../../board/view/notify-message.js";
import { diffBoardItems, isEmptyDiff } from "../../../board/model/diff.js";
import { showConnectedNotice, showConnectionNotice } from "./banner.js";
import { bindNotifyButton } from "./notify-button.js";
import type { BoardCache, NotifyBaselineStore } from "./board-cache.js";
import { RECONNECT_COPY, connectBoardUpdates } from "./reconnect.js";
import type { BoardSnapshot } from "./types.js";

/**
 * A rejected write, with the machine-readable reason kept.
 *
 * The banner only needs a sentence, but conflict recovery needs `code` and the
 * object ids: "3 个对象与别处的改动冲突" is actionable, "this change was not
 * saved" is not. Collapsing everything into `Error(message)` threw that away.
 */
export class BoardWriteError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly conflicts?: string[],
  ) {
    super(message);
    this.name = "BoardWriteError";
  }
}

interface ToolErrorPayload {
  message: string;
  code?: string;
  conflicts?: string[];
}

/** Extract the `ERROR_JSON` payload from a rejected MCP tool call. */
export function toolErrorPayload(result: { content?: Array<{ type: string; text?: string }> }): ToolErrorPayload {
  const text = (result.content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
  const match = text.match(/ERROR_JSON:\n(\{[\s\S]*\})/);
  if (match) {
    try {
      const payload = JSON.parse(match[1]) as {
        message?: string;
        fix?: string;
        code?: string;
        conflicts?: unknown;
      };
      const message = payload.message?.trim();
      if (message) {
        const fix = payload.fix?.trim();
        return {
          message: fix ? `${message} — ${fix}` : message,
          ...(typeof payload.code === "string" ? { code: payload.code } : {}),
          ...(Array.isArray(payload.conflicts)
            ? { conflicts: payload.conflicts.filter((id): id is string => typeof id === "string") }
            : {}),
        };
      }
    } catch {
      // Fall through to the raw text below.
    }
  }
  const first = text.split("\n").find((line) => line.trim().length > 0)?.trim();
  return { message: first && !first.startsWith("MCP error") ? first : "Board update failed" };
}

/**
 * Extract the human-readable `message` and `fix` from a rejected MCP tool call.
 */
export function toolErrorMessage(result: { content?: Array<{ type: string; text?: string }> }): string {
  return toolErrorPayload(result).message;
}

export interface BoardTransport {
  /** Always false. The page is the local HTTP canvas, never an embedded host app. */
  readonly embedded: false;
  /** Which path this canvas is on. Always the local page. */
  readonly channel: "standalone";
  loadBoard(): Promise<BoardSnapshot>;
  /**
   * The last board this browser saw, before any network call.
   *
   * A boot asks for this first so the canvas paints something immediately and
   * still paints *something* when the session that hosted it is gone. The
   * caller decides whether the remote copy is newer.
   */
  restoreBoard(): Promise<BoardSnapshot | null>;
  syncBoard(next: unknown[], base: BoardSnapshot): Promise<BoardSnapshot>;
  /**
   * Apply a request body the client built itself, against a named revision.
   *
   * Used only by offline recovery: the merge in `three-way-merge.ts` already
   * decided which objects to add, update, and remove, so this must not run
   * `diffBoardItems` again — that would re-diff against a revision the request
   * was not built from.
   */
  applyMergedChange(
    change: { items: Array<Record<string, unknown>>; updates: Array<{ id: string; patch: Record<string, unknown> }>; remove_ids: string[]; restoreAuthor?: boolean },
    expectedRevision: number,
  ): Promise<BoardSnapshot>;
  libraryRequest(action: Record<string, unknown>, expectedRevision: number): Promise<Record<string, unknown>>;
  /**
   * Kept so callers can ask. The local page has no host context to publish
   * into, so this always resolves false.
   */
  publishContext(snapshot: BoardSnapshot, force?: boolean): Promise<boolean>;
  /**
   * `onNotified` fires only after the host accepted the message.
   *
   * The button used to be silent on success: a person pressed "通知 Agent" and
   * the only evidence was that nothing went wrong. The sync chip has had an
   * `awaiting-agent` phase and a `notified` event for a while — nothing ever
   * sent it, so the phase was unreachable.
   */
  initNotifyButton(
    getActiveSnapshot: () => BoardSnapshot | null,
    onNotified?: () => void,
    prepare?: () => Promise<void>,
    selectedIds?: () => readonly string[],
  ): void;
  startLiveUpdates(options: {
    isBusy: () => boolean;
    onSnapshot: (snapshot: BoardSnapshot, aiTouchedIds?: readonly string[]) => void;
    onOfflineChange?: (offline: boolean) => void;
    /** Reconnect attempts are exhausted; the canvas can no longer save. */
    onDetached?: () => void;
  }): Promise<void>;
}

function writeError(payload: { error?: unknown; message?: unknown; code?: unknown; conflicts?: unknown }, fallback: string): BoardWriteError {
  const message = typeof payload.error === "string" ? payload.error
    : typeof payload.message === "string" ? payload.message
      : fallback;
  const conflicts = Array.isArray(payload.conflicts)
    ? payload.conflicts.filter((id): id is string => typeof id === "string")
    : undefined;
  return new BoardWriteError(message, typeof payload.code === "string" ? payload.code : undefined, conflicts);
}

export function createBoardTransport(options: {
  panelToken: string;
  /** Local copy of the board. Absent in tests that do not exercise persistence. */
  cache?: BoardCache;
  /** Survives a reload so the notify button still diffs against the last anchor. */
  notifyBaselines?: NotifyBaselineStore;
}): BoardTransport {
  const headers = { "Content-Type": "application/json", "X-AI-Draw-Token": options.panelToken };
  /**
   * The board this browser first anchored.
   *
   * Copying the delta is not delivery, so the anchor stays put and a later
   * copy still describes everything since the page first saw the board.
   * It is read back after a reload.
   */
  let notifyBaseline: BoardSnapshot | null = null;
  const settleBaseline = async (loaded: BoardSnapshot): Promise<void> => {
    if (notifyBaseline?.id === loaded.id) return;
    const stored = await options.notifyBaselines?.read(loaded.id).catch(() => null) ?? null;
    const choice = pickNotifyBaseline(stored, loaded);
    notifyBaseline = choice.baseline;
    if (choice.persist) await options.notifyBaselines?.write(choice.baseline).catch(() => {});
  };

  /**
   * Remember every snapshot that came back from the board.
   *
   * Called on read and on write, because either one proves what the board
   * currently is. A cache write must never fail a caller: the copy is an
   * optimisation for the next load, and losing it is not losing the board.
   */
  const remember = (snapshot: BoardSnapshot): void => {
    void options.cache?.write(snapshot).catch(() => {});
  };

  const loadBoard = async (): Promise<BoardSnapshot> => {
    const response = await fetch("/api/board");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as BoardSnapshot;
    remember(data);
    await settleBaseline(data);
    return data;
  };

  const syncBoard = async (next: unknown[], base: BoardSnapshot): Promise<BoardSnapshot> => {
    const diff = diffBoardItems(base.items as never[], next as never[]);
    if (isEmptyDiff(diff)) return base;
    return sendRequest(
      { items: diff.added, updates: diff.updated, remove_ids: diff.removed },
      base.revision,
    );
  };

  /**
   * Send a pre-built request through whichever channel is available.
   *
   * `syncBoard` and `applyMergedChange` differ only in what they send; the
   * three-branch channel choice, the error extraction, and the cache write were
   * duplicated between them, and the second copy is the one that drifts.
   */
  const sendRequest = async (
    change: { items?: unknown[]; updates?: Array<{ id: string; patch: unknown }>; remove_ids?: string[]; restoreAuthor?: boolean },
    expectedRevision: number,
  ): Promise<BoardSnapshot> => {
    const response = await fetch("/api/board/batch", {
      method: "POST",
      headers: { ...headers, "If-Match-Revision": String(expectedRevision) },
      body: JSON.stringify({ confirmedBy: "human", ...change }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw writeError(result, `HTTP ${response.status}`);
    const updated = result.board as BoardSnapshot;
    remember(updated);
    return updated;
  };
  const applyMergedChange = (
    change: { items: Array<Record<string, unknown>>; updates: Array<{ id: string; patch: Record<string, unknown> }>; remove_ids: string[]; restoreAuthor?: boolean },
    expectedRevision: number,
  ): Promise<BoardSnapshot> => sendRequest(change, expectedRevision);

  const libraryRequest = async (action: Record<string, unknown>, _expectedRevision: number) => {
    const response = await fetch("/api/board/library", {
      method: "POST",
      headers,
      body: JSON.stringify({ confirmedBy: "human", action }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw writeError(result, `HTTP ${response.status}`);
    return result as Record<string, unknown>;
  };

  const publishContext = async (_snapshot: BoardSnapshot, _force = false): Promise<boolean> => false;

  const initNotifyButton = (
    getActiveSnapshot: () => BoardSnapshot | null,
    onNotified?: () => void,
    prepare?: () => Promise<void>,
    selectedIds?: () => readonly string[],
  ): void => {
    const button = document.querySelector<HTMLButtonElement>("#doodleNotifyAgent");
    if (!button) return;
    const bound = bindNotifyButton({
      button,
      canSend: () => false,
      capabilitiesPending: () => false,
      current: getActiveSnapshot,
      load: loadBoard,
      prepare,
      baseline: () => notifyBaseline,
      selectedIds,
      advanceBaseline: (snapshot) => {
        notifyBaseline = snapshot;
        void options.notifyBaselines?.write(snapshot).catch(() => {});
      },
      publish: async () => {},
      send: async () => {
        throw new Error("这个页面不能直接发给 Agent");
      },
      onSent: () => { onNotified?.(); },
    });
    bound.refresh();
  };

  /**
   * Reconnect with backoff, and stop claiming a reconnect is coming.
   *
   * The loop used to re-arm every 750 ms forever. When the MCP session that
   * owns the page dies, nothing is coming back: the page sat in a permanent
   * "正在重连" that was true once and false forever after. Backoff makes a
   * transient host restart recover in under a second, and the attempt cap turns
   * an unrecoverable disconnect into a stated fact the person can act on
   * ("进程已结束，画板仍是上次的内容") instead of a spinner that never resolves.
   *
   * The board file is untouched either way; this only governs how hard the page
   * tries to reattach to a live server.
   */
  const connectStandaloneUpdates = (
    onSnapshot: (snapshot: BoardSnapshot, aiTouchedIds?: readonly string[]) => void,
    onOfflineChange?: (offline: boolean) => void,
    onDetached?: () => void,
  ): void => {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    connectBoardUpdates({
      url: `${protocol}://${location.host}/ws`,
      onChanged: (type, detail) => {
        if (type) void loadBoard().then((board) => onSnapshot(board, detail?.aiTouchedIds)).catch(() => {});
      },
      onOfflineChange: (offline) => onOfflineChange?.(offline),
      onDetached: () => onDetached?.(),
      onRetrying: (attempt) => showConnectionNotice(RECONNECT_COPY.retrying(attempt)),
      onHeartbeat: () => showConnectionNotice(RECONNECT_COPY.heartbeat),
      onReattached: () => { void loadBoard().then(onSnapshot).catch(() => {}); },
      onConnected: () => showConnectedNotice(),
    });
  };

  const startLiveUpdates = async ({ onSnapshot, onOfflineChange, onDetached }: {
    isBusy: () => boolean;
    onSnapshot: (snapshot: BoardSnapshot, aiTouchedIds?: readonly string[]) => void;
    onOfflineChange?: (offline: boolean) => void;
    onDetached?: () => void;
  }): Promise<void> => {
    connectStandaloneUpdates(onSnapshot, onOfflineChange, onDetached);
  };

  return {
    embedded: false,
    channel: "standalone",
    loadBoard,
    async restoreBoard() {
      if (!options.cache) return null;
      return options.cache.readActive().catch(() => null);
    },
    syncBoard,
    applyMergedChange,
    libraryRequest,
    publishContext,
    initNotifyButton,
    startLiveUpdates,
  };
}
