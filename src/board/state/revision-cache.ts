/**
 * Bounded ring-buffer cache of recent board revisions with optional disk journal.
 *
 * Incremental `get_board(since_revision)` reads and conflict rebasing need the
 * earlier board snapshot. Previously this lived only in process memory with a
 * limit of 8 revisions, so 9 rapid drags or an MCP process restart wiped all
 * `HANDOFF` attribution. Raising the ring buffer to 32 revisions and optionally
 * journaling to `.doodle/revisions.json` preserves history across restarts and
 * sibling HTTP/MCP processes while keeping in-memory usage pure and fast.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { stableItemFingerprint } from "../model/fingerprint.js";
import type { BoardAuthor, BoardItem, SimpleBoard } from "../types.js";

const DEFAULT_LIMIT = 32;
const INLINE_IMAGE_CAP = 2048;

interface JournalEntry {
  revision: number;
  writer?: BoardAuthor;
  board: SimpleBoard;
}

interface JournalDocument {
  version: 1;
  entries: JournalEntry[];
}

/** Replace oversized data:image payloads in older disk-journal snapshots with a compact digest token. */
function compactForJournal(board: SimpleBoard, keepFullImages: boolean): SimpleBoard {
  if (keepFullImages && board.items.every((item) => !item.scene)) return board;
  return {
    ...board,
    items: board.items.map((item): BoardItem => {
      const { scene: _scene, ...rest } = item;
      if (!keepFullImages && rest.src && rest.src.length > INLINE_IMAGE_CAP) {
        const digest = createHash("sha256").update(rest.src).digest("hex").slice(0, 16);
        return { ...rest, src: `data:image/png;base64,${Buffer.from(digest).toString("base64")}` };
      }
      return rest;
    }),
  };
}

export class BoardRevisionCache {
  private readonly entries = new Map<number, SimpleBoard>();
  private readonly authors = new Map<number, BoardAuthor>();
  private lastLoadedMtimeMs = 0;

  constructor(
    private readonly limit = DEFAULT_LIMIT,
    private readonly journalFile?: string,
  ) {
    if (this.journalFile) this.reloadFromDisk();
  }

  remember(board: SimpleBoard, writer?: BoardAuthor): void {
    this.entries.set(board.revision, board);
    if (writer) this.authors.set(board.revision, writer);
    this.trim();
    this.flushToDisk();
  }

  markWriter(revision: number, writer: BoardAuthor): void {
    if (this.entries.has(revision)) {
      this.authors.set(revision, writer);
      this.flushToDisk();
    }
  }

  get(revision: number): SimpleBoard | undefined {
    const hit = this.entries.get(revision);
    if (hit) return hit;
    if (this.journalFile) {
      this.reloadFromDisk();
      return this.entries.get(revision);
    }
    return undefined;
  }

  /**
   * Objects a person added or edited after `baseRevision`.
   *
   * Undo puts an AI object back and restores its text without taking the
   * author, so the object still says `ai`. The writer of the revision is
   * what makes that the person's change. AI revisions are skipped.
   */
  personTouchedIds(baseRevision: number, current: SimpleBoard): ReadonlySet<string> {
    if (this.journalFile) this.reloadFromDisk();
    const ids = new Set<string>();
    for (let revision = baseRevision + 1; revision <= current.revision; revision += 1) {
      if (this.authors.get(revision) === "ai") continue;
      const after = revision === current.revision ? current : this.entries.get(revision);
      const before = this.entries.get(revision - 1);
      if (!after || !before || before.id !== after.id) continue;
      const previous = new Map(before.items.map((item) => [item.id, stableItemFingerprint(item)]));
      for (const item of after.items) {
        if (previous.get(item.id) !== stableItemFingerprint(item)) ids.add(item.id);
      }
    }
    return ids;
  }

  /** True when every recorded revision strictly after `base` up to `current` was written by AI. */
  isPureAiRange(baseRevision: number, currentRevision: number): boolean {
    if (currentRevision <= baseRevision) return false;
    if (this.journalFile) this.reloadFromDisk();
    for (let rev = baseRevision + 1; rev <= currentRevision; rev += 1) {
      if (this.authors.get(rev) !== "ai") return false;
    }
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.authors.clear();
    if (this.journalFile) {
      try {
        fs.rmSync(this.journalFile, { force: true });
      } catch {
        // Ignore missing or locked cleanup errors.
      }
    }
  }

  private trim(): void {
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
      this.authors.delete(oldest.value);
    }
  }

  private reloadFromDisk(): void {
    if (!this.journalFile) return;
    try {
      const stat = fs.statSync(this.journalFile);
      if (stat.mtimeMs <= this.lastLoadedMtimeMs && this.entries.size > 0) return;
      const parsed = JSON.parse(fs.readFileSync(this.journalFile, "utf8")) as Partial<JournalDocument>;
      if (parsed.version !== 1 || !Array.isArray(parsed.entries)) return;
      for (const entry of parsed.entries) {
        if (!entry || typeof entry.revision !== "number" || !entry.board) continue;
        if (!this.entries.has(entry.revision)) this.entries.set(entry.revision, entry.board);
        if (entry.writer && !this.authors.has(entry.revision)) this.authors.set(entry.revision, entry.writer);
      }
      this.trim();
      this.lastLoadedMtimeMs = stat.mtimeMs;
    } catch {
      // Missing or mid-write journal is non-fatal; in-memory entries remain usable.
    }
  }

  private flushToDisk(): void {
    if (!this.journalFile) return;
    try {
      const dir = path.dirname(this.journalFile);
      fs.mkdirSync(dir, { recursive: true });
      const ordered = [...this.entries.entries()].sort((a, b) => a[0] - b[0]).slice(-this.limit);
      const doc: JournalDocument = {
        version: 1,
        entries: ordered.map(([revision, board], idx) => ({
          revision,
          ...(this.authors.has(revision) ? { writer: this.authors.get(revision) } : {}),
          board: compactForJournal(board, idx >= ordered.length - 4),
        })),
      };
      const tmp = `${this.journalFile}.${process.pid}-${randomUUID()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(doc), "utf8");
      fs.renameSync(tmp, this.journalFile);
      this.lastLoadedMtimeMs = fs.statSync(this.journalFile).mtimeMs;
    } catch {
      // Disk journal is best-effort acceleration; never fail a board mutation on journal I/O.
    }
  }
}
