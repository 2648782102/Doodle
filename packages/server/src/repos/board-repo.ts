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

  async load(id: string): Promise<{ snapshot: BoardSnapshot | null; history: HistoryEntry[] }> {
    let snapshot: BoardSnapshot | null = null;
    let history: HistoryEntry[] = [];

    try {
      const raw = JSON.parse(await fs.readFile(this.snapshotPath(id), "utf8")) as
        | BoardSnapshot
        | { state: BoardSnapshot; history?: unknown };
      if ("state" in raw && raw.state) {
        snapshot = raw.state;
        history = Array.isArray(raw.history) ? (raw.history as HistoryEntry[]) : [];
      } else {
        snapshot = raw as BoardSnapshot;
      }
    } catch {
      snapshot = null;
    }

    try {
      const text = await fs.readFile(this.eventsPath(id), "utf8");
      history = text
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as HistoryEntry)
        .filter((entry) => (snapshot ? entry.revision <= snapshot.revision : true));
    } catch {
      // no event log yet
    }

    return { snapshot, history };
  }

  async saveSnapshot(id: string, snapshot: BoardSnapshot): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    const target = this.snapshotPath(id);
    const temp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(snapshot, null, 2), "utf8");
    await fs.rename(temp, target);
  }

  async appendEvent(id: string, entry: HistoryEntry): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.appendFile(this.eventsPath(id), `${JSON.stringify(entry)}\n`, "utf8");
  }
}
