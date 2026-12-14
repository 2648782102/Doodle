import fs from "node:fs/promises";
import path from "node:path";
import type { BoardState, HistoryEntry } from "@doodle/contracts";

export interface BoardSnapshot extends BoardState {}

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

  async load(id: string): Promise<{ snapshot: BoardSnapshot | null; history: HistoryEntry[] }> {
    let snapshot: BoardSnapshot | null = null;
    let history: HistoryEntry[] = [];
    let corrupt = false;

    try {
      const target = this.snapshotPath(id);
      const raw = JSON.parse(await fs.readFile(target, "utf8")) as
        | BoardSnapshot
        | { state: BoardSnapshot; history?: unknown };
      if ("state" in raw && raw.state) {
        snapshot = raw.state;
        history = Array.isArray(raw.history) ? (raw.history as HistoryEntry[]) : [];
      } else {
        snapshot = raw as BoardSnapshot;
      }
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

  async saveSnapshot(id: string, snapshot: BoardSnapshot): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const target = this.snapshotPath(id);
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(snapshot, null, 2), "utf8");
    await fs.rename(temp, target);
  }

  async appendEvent(id: string, entry: HistoryEntry): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.appendFile(this.eventsPath(id), `${JSON.stringify(entry)}\n`, "utf8");
  }
}
