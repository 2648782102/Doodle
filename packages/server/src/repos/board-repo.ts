import fs from "node:fs/promises";
import path from "node:path";
import { applyCommandsToItems } from "@doodle/core";
import {
  SNAPSHOT_VERSION,
  type BoardItems,
  type BoardMeta,
  type BoardSnapshotFile,
  type BoardState,
  type HistoryEntry,
} from "@doodle/contracts";

/** On-disk snapshot: contracts' BoardSnapshotFile plus an optional meta block (schemaVersion stays 1). */
export interface StoredSnapshotFile extends BoardSnapshotFile {
  meta?: BoardMeta;
}

/** Thrown when the event log cannot rebuild the requested revision. */
export class HistoryIncompleteError extends Error {
  readonly code = "HISTORY_INCOMPLETE";

  constructor(message: string) {
    super(message);
    this.name = "HistoryIncompleteError";
  }
}

const HISTORY_LIMIT = 500;
/** How many revisions keep a full snapshot in the event log (revert works inside this window). */
const SNAPSHOT_WINDOW = 200;

export interface ReplayResult {
  items: BoardItems;
  revision: number;
}

export class BoardRepository {
  constructor(private readonly dataDir: string) {}

  private readonly appends = new Map<string, number>();

  private snapshotPath(id: string): string {
    return path.join(this.dataDir, `${id}.json`);
  }

  private eventsPath(id: string): string {
    return path.join(this.dataDir, `${id}.events.jsonl`);
  }

  private async quarantine(target: string): Promise<void> {
    try {
      await fs.rename(target, `${target}.corrupt-${Date.now()}`);
    } catch {
      // Nothing to quarantine.
    }
  }

  async load(id: string): Promise<{ snapshot: BoardState | null; history: HistoryEntry[]; meta: BoardMeta | null }> {
    let snapshot: BoardState | null = null;
    let history: HistoryEntry[] = [];
    let meta: BoardMeta | null = null;
    let corrupt = false;

    try {
      const target = this.snapshotPath(id);
      const raw = JSON.parse(await fs.readFile(target, "utf8")) as unknown;
      const parsed = this.parseSnapshot(raw);
      snapshot = parsed.snapshot;
      history = parsed.history;
      if (snapshot) {
        const storedMeta = this.normalizeMeta((raw as Record<string, unknown>)?.meta, id);
        meta = await this.deriveMeta(id, snapshot, storedMeta, target);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        corrupt = true;
        await this.quarantine(this.snapshotPath(id));
        console.error(`Doodle snapshot ${id} is corrupt and was quarantined`);
      }
      snapshot = null;
    }

    if (corrupt) return { snapshot: null, history: [], meta: null };

    try {
      const text = await fs.readFile(this.eventsPath(id), "utf8");
      history = text
        .split("\n")
        .filter(Boolean)
        .flatMap((line) => {
          try {
            return [JSON.parse(line) as HistoryEntry];
          } catch {
            return [];
          }
        })
        .filter((entry) => (snapshot ? entry.revision <= snapshot.revision : true));
    } catch {
      // no event log yet
    }

    return { snapshot, history: history.slice(-HISTORY_LIMIT), meta };
  }

  async saveSnapshot(id: string, snapshot: BoardState, prior?: BoardMeta): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const target = this.snapshotPath(id);
    const existing = prior ?? (await this.readStoredMeta(id));
    const meta: BoardMeta = {
      id,
      name: snapshot.name ?? existing?.name ?? id,
      createdAt: existing?.createdAt ?? (await this.fileCreatedAt(target)) ?? Date.now(),
      updatedAt: snapshot.updatedAt,
      revision: snapshot.revision,
      itemCount: Object.keys(snapshot.items).length,
    };
    const temp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    const file: StoredSnapshotFile = { schemaVersion: SNAPSHOT_VERSION, state: snapshot, meta };
    await fs.writeFile(temp, JSON.stringify(file, null, 2), "utf8");
    // Windows can refuse a rename while another handle is open: retry, then clean up
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await fs.rename(temp, target);
        return;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
      }
    }
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw new Error(`could not save board ${id} (${(lastError as NodeJS.ErrnoException)?.code ?? "unknown"})`);
  }

  async appendEvent(id: string, entry: HistoryEntry): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.appendFile(this.eventsPath(id), `${JSON.stringify(entry)}\n`, "utf8");
    const appends = (this.appends.get(id) ?? 0) + 1;
    this.appends.set(id, appends);
    // snapshots are what make revert exact, but they are large: keep a bounded window
    if (appends % 100 === 0) await this.compactEvents(id);
  }

  /** Keep full snapshots only for the newest entries; older ones keep their command trail. */
  async compactEvents(id: string, keep = SNAPSHOT_WINDOW): Promise<void> {
    let text: string;
    try {
      text = await fs.readFile(this.eventsPath(id), "utf8");
    } catch {
      return;
    }
    const parsed = text
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => {
        try {
          return JSON.parse(line) as HistoryEntry;
        } catch {
          return null;
        }
      });
    const withItems = parsed.filter((entry): entry is HistoryEntry => Boolean(entry?.items));
    const drop = new Set(withItems.slice(0, Math.max(0, withItems.length - keep)));
    const lines = parsed
      .map((entry) => {
        if (!entry) return null;
        if (entry.items && drop.has(entry)) {
          const { items: _items, ...rest } = entry;
          return rest;
        }
        return entry;
      })
      .filter(Boolean)
      .map((entry) => JSON.stringify(entry));
    const temp = `${this.eventsPath(id)}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temp, `${lines.join("\n")}\n`, "utf8");
    await fs.rename(temp, this.eventsPath(id));
  }

  /**
   * Rebuild the board items as they were at `targetRevision` by replaying the complete
   * event log from an empty board. The log is read in full (never truncated to HISTORY_LIMIT).
   * Throws HistoryIncompleteError when the log is missing, does not start at revision 1,
   * or does not reach `targetRevision`.
   */
  async replay(id: string, targetRevision: number): Promise<ReplayResult> {
    let text: string;
    try {
      text = await fs.readFile(this.eventsPath(id), "utf8");
    } catch {
      throw new HistoryIncompleteError(`event log for board ${id} is missing`);
    }

    const entries: Array<{ entry: HistoryEntry; index: number }> = [];
    for (const [index, line] of text.split("\n").entries()) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as HistoryEntry;
        if (parsed && typeof parsed.revision === "number") entries.push({ entry: parsed, index });
      } catch {
        // Unparsable lines are skipped; a hole that hides revision 1 is caught below.
      }
    }
    if (!entries.length) throw new HistoryIncompleteError(`event log for board ${id} is empty`);

    entries.sort((a, b) => a.entry.revision - b.entry.revision || a.index - b.index);
    if (entries[0].entry.revision > 1) {
      throw new HistoryIncompleteError(
        `event log for board ${id} starts at revision ${entries[0].entry.revision}, history is incomplete`,
      );
    }
    const maxRevision = entries[entries.length - 1].entry.revision;
    if (targetRevision > maxRevision) {
      throw new HistoryIncompleteError(
        `event log for board ${id} only reaches revision ${maxRevision}, cannot replay revision ${targetRevision}`,
      );
    }

    // revision 0 is always the empty board
    if (targetRevision === 0) return { items: {}, revision: 0 };

    // Start from the newest snapshot at or before the target; entries after it are replayed.
    // Logs written before snapshots existed have none at all and are replayed from empty.
    const anySnapshot = entries.some(({ entry }) => Boolean(entry.items));
    let start = -1;
    for (let index = 0; index < entries.length; index += 1) {
      const { entry } = entries[index];
      if (entry.revision > targetRevision) break;
      if (entry.items && typeof entry.items === "object") start = index;
    }
    if (start === -1 && anySnapshot) {
      throw new HistoryIncompleteError(`revision ${targetRevision} of board ${id} is outside the retained snapshot window`);
    }

    let items: BoardItems = start >= 0 ? (entries[start].entry.items as BoardItems) : {};
    for (let index = start >= 0 ? start + 1 : 0; index < entries.length; index += 1) {
      const { entry } = entries[index];
      if (entry.revision > targetRevision) break;
      // snapshots (including revert entries) replace the state outright
      if (entry.items && typeof entry.items === "object") {
        items = entry.items;
        continue;
      }
      const commands = Array.isArray(entry.commands) ? entry.commands : [];
      // without a snapshot, anything that mints ids or replaces the board cannot be replayed faithfully
      const unreplayable =
        entry.type === "revert" ||
        commands.some((command) => command.type === "diagram" || (command.type === "item.add" && !command.item.id));
      if (unreplayable) {
        throw new HistoryIncompleteError(`revision ${entry.revision} of board ${id} is outside the retained snapshot window`);
      }
      if (!commands.length) continue;
      items = applyCommandsToItems(items, commands, typeof entry.timestamp === "number" ? entry.timestamp : Date.now()).items;
    }
    return { items, revision: targetRevision };
  }

  /** Lightweight scan of snapshot files; corrupt entries are skipped, never quarantined. */
  async list(): Promise<BoardMeta[]> {
    let files: string[];
    try {
      files = await fs.readdir(this.dataDir);
    } catch {
      return [];
    }
    const metas: BoardMeta[] = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      if (file.includes(".corrupt") || file.endsWith(".tmp") || file.endsWith(".events.jsonl")) continue;
      const id = file.slice(0, -".json".length);
      try {
        const target = path.join(this.dataDir, file);
        const raw = JSON.parse(await fs.readFile(target, "utf8")) as unknown;
        const { snapshot } = this.parseSnapshot(raw);
        if (!snapshot) continue;
        const storedMeta = this.normalizeMeta((raw as Record<string, unknown>)?.meta, id);
        metas.push(await this.deriveMeta(id, snapshot, storedMeta, target));
      } catch {
        // Skip unreadable or corrupt snapshots.
      }
    }
    return metas;
  }

  async has(id: string): Promise<boolean> {
    try {
      await fs.access(this.snapshotPath(id));
      return true;
    } catch {
      return false;
    }
  }

  /** Delete snapshot and event log; missing files are ignored. Returns true if anything was removed. */
  async remove(id: string): Promise<boolean> {
    let removed = false;
    for (const target of [this.snapshotPath(id), this.eventsPath(id)]) {
      try {
        await fs.unlink(target);
        removed = true;
      } catch {
        // Missing file is fine.
      }
    }
    return removed;
  }

  private async readStoredMeta(id: string): Promise<BoardMeta | null> {
    try {
      const raw = JSON.parse(await fs.readFile(this.snapshotPath(id), "utf8")) as Record<string, unknown>;
      return this.normalizeMeta(raw?.meta, id);
    } catch {
      return null;
    }
  }

  private async fileCreatedAt(target: string): Promise<number | null> {
    try {
      const stats = await fs.stat(target);
      return stats.birthtimeMs > 0 ? stats.birthtimeMs : null;
    } catch {
      return null;
    }
  }

  private async deriveMeta(id: string, snapshot: BoardState, stored: BoardMeta | null, target: string): Promise<BoardMeta> {
    if (stored) {
      return {
        ...stored,
        id,
        name: snapshot.name ?? stored.name,
        updatedAt: snapshot.updatedAt,
        revision: snapshot.revision,
        itemCount: Object.keys(snapshot.items).length,
      };
    }
    return {
      id,
      name: snapshot.name ?? id,
      createdAt: (await this.fileCreatedAt(target)) ?? Date.now(),
      updatedAt: snapshot.updatedAt,
      revision: snapshot.revision,
      itemCount: Object.keys(snapshot.items).length,
    };
  }

  private normalizeMeta(value: unknown, id: string): BoardMeta | null {
    if (!value || typeof value !== "object") return null;
    const meta = value as Record<string, unknown>;
    if (typeof meta.createdAt !== "number") return null;
    return {
      id,
      name: typeof meta.name === "string" && meta.name.length > 0 ? meta.name : id,
      createdAt: meta.createdAt,
      updatedAt: typeof meta.updatedAt === "number" ? meta.updatedAt : 0,
      revision: typeof meta.revision === "number" ? meta.revision : 0,
      itemCount: typeof meta.itemCount === "number" ? meta.itemCount : 0,
    };
  }

  private parseSnapshot(raw: unknown): { snapshot: BoardState | null; history: HistoryEntry[] } {
    if (!raw || typeof raw !== "object") return { snapshot: null, history: [] };
    const record = raw as Record<string, unknown>;
    const wrapped = "state" in record ? record.state : raw;
    const history = Array.isArray(record.history) ? record.history as HistoryEntry[] : [];
    return {
      snapshot: this.normalizeState(wrapped),
      history,
    };
  }

  private normalizeState(value: unknown): BoardState | null {
    if (!value || typeof value !== "object") return null;
    const state = value as Record<string, unknown>;
    if (
      typeof state.id !== "string" ||
      typeof state.revision !== "number" ||
      !state.items ||
      typeof state.items !== "object" ||
      typeof state.updatedAt !== "number"
    ) {
      return null;
    }
    return state as unknown as BoardState;
  }
}
