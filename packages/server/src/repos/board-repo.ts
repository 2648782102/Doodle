import fs from "node:fs/promises";
import path from "node:path";
import { SNAPSHOT_VERSION, type BoardMeta, type BoardSnapshotFile, type BoardState, type HistoryEntry } from "@doodle/contracts";

/** On-disk snapshot: contracts' BoardSnapshotFile plus an optional meta block (schemaVersion stays 1). */
export interface StoredSnapshotFile extends BoardSnapshotFile {
  meta?: BoardMeta;
}

const HISTORY_LIMIT = 500;

export class BoardRepository {
  constructor(private readonly dataDir: string) {}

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
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    const file: StoredSnapshotFile = { schemaVersion: SNAPSHOT_VERSION, state: snapshot, meta };
    await fs.writeFile(temp, JSON.stringify(file, null, 2), "utf8");
    await fs.rename(temp, target);
  }

  async appendEvent(id: string, entry: HistoryEntry): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.appendFile(this.eventsPath(id), `${JSON.stringify(entry)}\n`, "utf8");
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