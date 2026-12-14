/**
 * Bounded revision history with a short full-snapshot ring and a longer compact
 * change journal.
 *
 * Conflict rebasing needs a full board at a recent base revision, so the
 * full-snapshot ring stays at 32. `HANDOFF` only needs to know which objects a
 * person touched between two revisions; keeping full boards for hundreds of
 * revisions is too expensive. The change journal stores object-level before /
 * after pairs instead, so an old `since_revision` can still be reconstructed
 * without introducing a second authoritative board state.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { stableItemFingerprint } from "../model/fingerprint.js";
import type { BoardAuthor, BoardItem, SimpleBoard } from "../types.js";

const DEFAULT_LIMIT = 32;
const DEFAULT_HISTORY_FACTOR = 8;
const MIN_HISTORY = 128;
const INLINE_IMAGE_CAP = 2048;

interface ChangeRecord {
  id: string;
  before?: BoardItem;
  after?: BoardItem;
}

interface ChangeEntry {
  revision: number;
  writer?: BoardAuthor;
  changes: ChangeRecord[];
}

interface JournalEntry {
  revision: number;
  writer?: BoardAuthor;
  board: SimpleBoard;
}

interface JournalDocument {
  version: 2;
  entries: JournalEntry[];
  changes?: ChangeEntry[];
}

/** Keep journal records small: scene fidelity and large inline images are not needed for deltas. */
function compactItem(item: BoardItem): BoardItem {
  const { scene: _scene, ...rest } = item;
  if (rest.src && rest.src.length > INLINE_IMAGE_CAP) {
    const digest = createHash("sha256").update(rest.src).digest("hex").slice(0, 16);
    return { ...rest, src: `data:image/png;base64,${Buffer.from(digest).toString("base64")}` };
  }
  return rest;
}

function changesBetween(before: SimpleBoard | undefined, after: SimpleBoard): ChangeRecord[] {
  if (!before || before.id !== after.id || before.revision >= after.revision) return [];
  const beforeItems = new Map(before.items.map((item) => [item.id, item]));
  const afterItems = new Map(after.items.map((item) => [item.id, item]));
  const records: ChangeRecord[] = [];
  for (const [id, item] of afterItems) {
    const old = beforeItems.get(id);
    if (old && stableItemFingerprint(old) === stableItemFingerprint(item)) continue;
    records.push({
      id,
      ...(old ? { before: compactItem(old) } : {}),
      after: compactItem(item),
    });
  }
  for (const [id, old] of beforeItems) {
    if (!afterItems.has(id)) records.push({ id, before: compactItem(old) });
  }
  return records;
}

function undoChanges(board: SimpleBoard, entry: ChangeEntry, revision: number): SimpleBoard {
  const items = [...board.items];
  for (const change of entry.changes) {
    const index = items.findIndex((item) => item.id === change.id);
    if (change.before) {
      if (index >= 0) items[index] = change.before;
      else items.push(change.before);
    } else if (index >= 0) {
      items.splice(index, 1);
    }
  }
  return { ...board, items, revision };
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
  private readonly changes = new Map<number, ChangeEntry>();
  private current: SimpleBoard | undefined;
  private lastLoadedMtimeMs = 0;
  private readonly changeLimit: number;

  constructor(
    private readonly limit = DEFAULT_LIMIT,
    private readonly journalFile?: string,
    changeLimit?: number,
  ) {
    this.changeLimit = Math.max(changeLimit ?? limit * DEFAULT_HISTORY_FACTOR, MIN_HISTORY);
    if (this.journalFile) this.reloadFromDisk();
  }

  remember(board: SimpleBoard, writer?: BoardAuthor, before?: SimpleBoard): void {
    const previous = before ?? this.entries.get(board.revision - 1) ?? this.current;
    const records = changesBetween(previous, board);
    this.entries.set(board.revision, board);
    this.current = board;
    if (writer) this.authors.set(board.revision, writer);
    if (!this.changes.has(board.revision) || writer) {
      this.changes.set(board.revision, {
        revision: board.revision,
        ...(this.authors.has(board.revision) ? { writer: this.authors.get(board.revision) } : {}),
        changes: records,
      });
    }
    this.trim();
    this.flushToDisk();
  }

  markWriter(revision: number, writer: BoardAuthor): void {
    if (this.entries.has(revision)) {
      this.authors.set(revision, writer);
      const change = this.changes.get(revision);
      if (change) this.changes.set(revision, { ...change, writer });
      this.flushToDisk();
    }
  }

  get(revision: number): SimpleBoard | undefined {
    const hit = this.entries.get(revision);
    if (hit) return hit;
    if (this.journalFile) {
      this.reloadFromDisk();
    }
    return this.boardAt(revision);
  }

  /** Rebuild an older board from the compact change journal without keeping a full snapshot. */
  private boardAt(revision: number): SimpleBoard | undefined {
    const hit = this.entries.get(revision);
    if (hit) return hit;
    if (!this.current || revision >= this.current.revision) return undefined;
    if (revision < this.current.revision - this.changeLimit) return undefined;
    let board = this.current;
    for (let current = this.current.revision; current > revision; current -= 1) {
      const entry = this.changes.get(current);
      if (!entry) return undefined;
      board = undoChanges(board, entry, current - 1);
    }
    return board;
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
      const recorded = this.changes.get(revision);
      if (recorded) {
        if (recorded.writer !== "ai") {
          for (const change of recorded.changes) ids.add(change.id);
        }
        continue;
      }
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
      const writer = this.changes.get(rev)?.writer ?? this.authors.get(rev);
      if (writer !== "ai") return false;
    }
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.authors.clear();
    this.changes.clear();
    this.current = undefined;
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
    while (this.changes.size > this.changeLimit) {
      const oldest = this.changes.keys().next();
      if (oldest.done) break;
      this.changes.delete(oldest.value);
    }
  }

  private reloadFromDisk(): void {
    if (!this.journalFile) return;
    try {
      const stat = fs.statSync(this.journalFile);
      if (stat.mtimeMs <= this.lastLoadedMtimeMs && (this.entries.size > 0 || this.changes.size > 0)) return;
      const parsed = JSON.parse(fs.readFileSync(this.journalFile, "utf8")) as {
        version?: number;
        entries?: JournalEntry[];
        changes?: ChangeEntry[];
      };
      if ((parsed.version !== 1 && parsed.version !== 2) || !Array.isArray(parsed.entries)) return;
      for (const entry of parsed.entries) {
        if (!entry || typeof entry.revision !== "number" || !entry.board) continue;
        if (!this.entries.has(entry.revision)) this.entries.set(entry.revision, entry.board);
        if (entry.writer && !this.authors.has(entry.revision)) this.authors.set(entry.revision, entry.writer);
      }
      if (Array.isArray(parsed.changes)) {
        for (const entry of parsed.changes) {
          if (!entry || typeof entry.revision !== "number" || !Array.isArray(entry.changes)) continue;
          this.changes.set(entry.revision, entry);
        }
      }
      const revisions = [...this.entries.keys()].sort((a, b) => a - b);
      this.current = revisions.length ? this.entries.get(revisions[revisions.length - 1]) : undefined;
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
      const orderedEntries = [...this.entries.entries()].sort((a, b) => a[0] - b[0]).slice(-this.limit);
      const orderedChanges = [...this.changes.values()]
        .sort((a, b) => a.revision - b.revision)
        .slice(-this.changeLimit)
        .map((entry) => ({
          ...entry,
          changes: entry.changes.map((change) => ({
            ...change,
            ...(change.before ? { before: compactItem(change.before) } : {}),
            ...(change.after ? { after: compactItem(change.after) } : {}),
          })),
        }));
      const doc: JournalDocument = {
        version: 2,
        entries: orderedEntries.map(([revision, board], idx) => ({
          revision,
          ...(this.authors.has(revision) ? { writer: this.authors.get(revision) } : {}),
          board: compactForJournal(board, idx >= orderedEntries.length - 4),
        })),
        changes: orderedChanges,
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
