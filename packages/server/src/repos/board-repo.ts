import fs from "node:fs/promises";
import path from "node:path";
import { SNAPSHOT_VERSION, type BoardSnapshotFile, type BoardState, type HistoryEntry } from "@doodle/contracts";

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

  async load(id: string): Promise<{ snapshot: BoardState | null; history: HistoryEntry[] }> {
    let snapshot: BoardState | null = null;
    let history: HistoryEntry[] = [];
    let corrupt = false;

    try {
      const target = this.snapshotPath(id);
      const raw = JSON.parse(await fs.readFile(target, "utf8")) as unknown;
      const parsed = this.parseSnapshot(raw);
      snapshot = parsed.snapshot;
      history = parsed.history;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        corrupt = true;
        await this.quarantine(this.snapshotPath(id));
        console.error(`Doodle snapshot ${id} is corrupt and was quarantined`);
      }
      snapshot = null;
    }

    if (corrupt) return { snapshot: null, history: [] };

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

    return { snapshot, history };
  }

  async saveSnapshot(id: string, snapshot: BoardState): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const target = this.snapshotPath(id);
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    const file: BoardSnapshotFile = { schemaVersion: SNAPSHOT_VERSION, state: snapshot };
    await fs.writeFile(temp, JSON.stringify(file, null, 2), "utf8");
    await fs.rename(temp, target);
  }

  async appendEvent(id: string, entry: HistoryEntry): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.appendFile(this.eventsPath(id), `${JSON.stringify(entry)}\n`, "utf8");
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
