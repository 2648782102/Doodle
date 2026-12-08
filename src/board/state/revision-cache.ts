/**
 * Bounded in-memory cache of recent board revisions.
 *
 * A caller can ask to reread only what changed since a revision it already
 * saw. That needs the previous board, and the persisted store keeps only the
 * current one. The cache is per MCP server process, bounded, and never written
 * to disk: a miss simply falls back to a full read.
 */

import { stableItemFingerprint } from "../model/fingerprint.js";
import type { BoardAuthor, SimpleBoard } from "../types.js";

const DEFAULT_LIMIT = 8;

export class BoardRevisionCache {
  private readonly entries = new Map<number, SimpleBoard>();
  private readonly authors = new Map<number, BoardAuthor>();

  constructor(private readonly limit = DEFAULT_LIMIT) {}

  remember(board: SimpleBoard, writer?: BoardAuthor): void {
    this.entries.set(board.revision, board);
    if (writer) this.authors.set(board.revision, writer);
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
      this.authors.delete(oldest.value);
    }
  }

  markWriter(revision: number, writer: BoardAuthor): void {
    if (this.entries.has(revision)) this.authors.set(revision, writer);
  }

  get(revision: number): SimpleBoard | undefined {
    return this.entries.get(revision);
  }

  /**
   * Objects a person added or edited after `baseRevision`.
   *
   * Undo puts an AI object back and restores its text without taking the
   * author, so the object still says `ai`. The writer of the revision is
   * what makes that the person's change. AI revisions are skipped. A
   * revision this cache no longer holds is skipped too.
   */
  personTouchedIds(baseRevision: number, current: SimpleBoard): ReadonlySet<string> {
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
    for (let rev = baseRevision + 1; rev <= currentRevision; rev += 1) {
      if (this.authors.get(rev) !== "ai") return false;
    }
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.authors.clear();
  }
}
