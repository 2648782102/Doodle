/**
 * Unified write pipeline shared by both the MCP tool surface and the local HTTP
 * surface.
 *
 * Historically `registerDrawBoardTool` and `BoardHttpServer.commit` maintained
 * two separate copies of "snapshot → conflict-check/merge → guard empty write →
 * persist → remember revision → mark writer". Every guard or conflict fix had
 * to be landed twice and regularly drifted. This module is the single
 * authority for committing a board change.
 */

import {
  BoardRevisionConflictError,
  BoardValidationError,
  EmptyWriteRefusedError,
  ObjectConflictError,
} from "../errors.js";

import type { BoardRevisionCache } from "../state/revision-cache.js";
import { isSuspiciousEmptyWrite, type BoardStore } from "../state/store.js";
import type { BoardAuthor, SimpleBoard } from "../types.js";
import { changedIds } from "../model/diff.js";

export interface CommitBoardWriteOptions {
  store: BoardStore;
  revisions?: BoardRevisionCache;
  author: BoardAuthor;
  expectedRevision?: number;
  /** Refuse accidental empty-board overwrites (default false; true for HTTP). */
  guardEmptyWrite?: boolean;
  /** Explicit deletions may empty the board even when `guardEmptyWrite` is true. */
  allowEmpty?: boolean;
  /** Whole-board replacements cannot be merged against a stale base. */
  wholeBoard?: boolean;
  /** Request shape inspected by `reportConflicts` when rebasing a stale write. */
  conflictScope?: unknown;
  /**
   * When a pinned revision is absent from the in-process cache, MCP returns a
   * repairable `REVISION_NOT_CACHED` validation error while HTTP returns 409.
   */
  uncachedMode?: "validation-error" | "conflict-error";
  /** Pure transform producing the candidate board from the latest committed state. */
  change: (current: SimpleBoard) => SimpleBoard;
}

export interface CommitBoardWriteResult {
  before: SimpleBoard;
  board: SimpleBoard;
  mergedFrom?: number;
}

export async function commitBoardWrite(options: CommitBoardWriteOptions): Promise<CommitBoardWriteResult> {
  const {
    store,
    revisions,
    author,
    expectedRevision,
    guardEmptyWrite = false,
    allowEmpty = false,
    wholeBoard = false,
    conflictScope,
    uncachedMode = "conflict-error",
    change,
  } = options;

  const candidateFor = (current: SimpleBoard): SimpleBoard => {
    const candidate = change(current);
    if (guardEmptyWrite && !allowEmpty && isSuspiciousEmptyWrite(current, candidate)) {
      throw new EmptyWriteRefusedError();
    }
    return candidate;
  };

  let before: SimpleBoard;
  let board: SimpleBoard;
  let mergedFrom: number | undefined;

  if (expectedRevision === undefined) {
    before = await store.snapshot();
    board = await store.mutate((current) => {
      before = current;
      return candidateFor(current);
    });
  } else {
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      throw new BoardValidationError(
        "If-Match-Revision is not a non-negative integer",
        "INVALID_REVISION",
        "If-Match-Revision",
        "a non-negative integer",
        `Send the revision from the last board read, or omit If-Match-Revision. A word or a blank header is not a revision.`,
      );
    }
    /*
     * Perform snapshot, conflict check, rebase, and persist inside a single
     * mutex acquisition so another writer cannot slip in between snapshot and
     * replaceIfRevision (eliminating the TOCTOU window).
     */
    const locked = await store.runLockedWrite((current) => {
      if (current.revision === expectedRevision) {
        return { next: candidateFor(current), expectedRevision };
      }
      if (wholeBoard) {
        throw new BoardRevisionConflictError(expectedRevision, current.revision);
      }
      const base = revisions?.get(expectedRevision);
      if (!base || base.id !== current.id) {
        if (uncachedMode === "validation-error") {
          throw new BoardValidationError(
            `Revision ${expectedRevision} is not this session's; the board is now at ${current.revision}`,
            "REVISION_NOT_CACHED",
            "expected_revision",
            `expected_revision: ${current.revision}`,
            `Call get_board to read the current board and re-send your change with the new revision. A revision is only known to the process that wrote it.`,
          );
        }
        throw new BoardRevisionConflictError(expectedRevision, current.revision);
      }
      const { conflicts } = reportConflicts(base, current, conflictScope);
      if (conflicts.length > 0) {
        throw new ObjectConflictError(expectedRevision, current.revision, conflicts);
      }
      mergedFrom = expectedRevision;
      return { next: candidateFor(current), expectedRevision: current.revision };
    });
    before = locked.before;
    board = locked.board;
  }

  revisions?.remember(board);
  revisions?.markWriter(board.revision, author);
  return { before, board, ...(mergedFrom === undefined ? {} : { mergedFrom }) };
}

/**
 * Object-level conflict resolution for board writes.
 *
 * The board revision is board-wide, so a person nudging one object and an agent
 * drawing somewhere else used to reject each other even though nothing
 * overlapped. These helpers answer the only question that matters: does this
 * request touch anything that moved since the revision its author saw?
 */
// (imports are at the top of this module)

/**
 * Ids a request targets.
 *
 * Added items carry no id (the server mints one), so they cannot collide with
 * anything; only updates and removals name objects that already exist.
 */
export function touchedIdsOf(body: unknown, base?: SimpleBoard): Set<string> {
  const ids = new Set<string>();
  const record = body as {
    id?: unknown;
    updates?: Array<{ id?: unknown }>;
    remove_ids?: unknown;
    layout?: { ids?: unknown };
  } | undefined;
  if (typeof record?.id === "string") ids.add(record.id);
  for (const update of record?.updates ?? []) {
    if (typeof update?.id === "string") ids.add(update.id);
  }
  if (Array.isArray(record?.remove_ids)) {
    for (const id of record.remove_ids) if (typeof id === "string") ids.add(id);
  }
  if (record?.layout && typeof record.layout === "object") {
    if (Array.isArray(record.layout.ids) && record.layout.ids.length > 0) {
      for (const id of record.layout.ids) if (typeof id === "string") ids.add(id);
    } else if (base) {
      for (const item of base.items) {
        if (item.type !== "line" && item.type !== "stroke") ids.add(item.id);
      }
    }
  }
  return ids;
}

export interface ConflictReport {
  touched: Set<string>;
  /** Ids this request touches that also changed after the base revision. */
  conflicts: string[];
}

export function reportConflicts(base: SimpleBoard, current: SimpleBoard, body: unknown): ConflictReport {
  const touched = touchedIdsOf(body, base);
  const record = body as { layout?: { ids?: unknown } } | undefined;
  const wholeBoardLayout = Boolean(record?.layout && (!Array.isArray(record.layout.ids) || record.layout.ids.length === 0));
  if (wholeBoardLayout) {
    for (const item of current.items) {
      if (item.type !== "line" && item.type !== "stroke") touched.add(item.id);
    }
  }
  if (touched.size === 0) return { touched, conflicts: [] };
  const changed = changedIds(base.items, current.items);
  return { touched, conflicts: [...touched].filter((id) => changed.has(id)) };
}

/** The 409 body. Naming the objects is the whole point: a retry needs to know what to re-apply. */
export function conflictPayload(baseRevision: number, currentRevision: number, conflicts: string[]): Record<string, unknown> {
  const named = conflicts.slice(0, 10);
  return {
    error: `Revision ${baseRevision} is behind ${currentRevision}, and this change touches objects that moved meanwhile: ${named.join(", ")}`,
    code: "REVISION_CONFLICT_OBJECTS",
    conflicts: named,
    expectedRevision: currentRevision,
    fix: "Re-read the board, re-apply your change to those specific objects, and send it again. Objects you did not touch need not be re-sent.",
  };
}
