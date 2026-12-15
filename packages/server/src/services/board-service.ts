import { applyCommandsToItems, diagnoseBoard } from "@doodle/core";
import type { BoardCommand, BoardItems, BoardMeta, BoardState, BoardWarning, HistoryEntry, RepairError } from "@doodle/contracts";
import { BoardRepository } from "../repos/board-repo.js";

const HISTORY_LIMIT = 500;

interface BoardRecord {
  items: BoardItems;
  revision: number;
  updatedAt: number;
  history: HistoryEntry[];
  meta: BoardMeta;
}

export interface ApplyResult {
  state: BoardState;
  touched: string[];
  diagnosis: BoardWarning[];
  error?: RepairError;
}

export class BoardService {
  private readonly records = new Map<string, BoardRecord>();
  private readonly writeTails = new Map<string, Promise<void>>();

  constructor(private readonly repo: BoardRepository) {}

  async get(id: string): Promise<BoardRecord> {
    const existing = this.records.get(id);
    if (existing) return existing;

    const { snapshot, history, meta } = await this.repo.load(id);
    const updatedAt = snapshot?.updatedAt ?? Date.now();
    const revision = snapshot?.revision ?? 0;
    const items = snapshot?.items ?? {};

    const record: BoardRecord = {
      items,
      revision,
      updatedAt,
      history,
      meta: meta ?? {
        id,
        name: snapshot?.name ?? id,
        createdAt: Date.now(),
        updatedAt,
        revision,
        itemCount: Object.keys(items).length,
      },
    };
    this.records.set(id, record);
    return record;
  }

  async ensure(id: string, name?: string): Promise<BoardState> {
    const record = await this.get(id);
    if (name !== undefined) record.meta.name = name;
    const state = this.toState(id, record);
    await this.repo.saveSnapshot(id, state, record.meta);
    return state;
  }

  async getState(id: string): Promise<BoardState> {
    const record = await this.get(id);
    return this.toState(id, record);
  }

  async getHistory(id: string): Promise<HistoryEntry[]> {
    const record = await this.get(id);
    return record.history;
  }

  async exists(id: string): Promise<boolean> {
    if (this.records.has(id)) return true;
    return this.repo.has(id);
  }

  /** Merge in-memory records with on-disk snapshots, newest updatedAt first. */
  async list(): Promise<BoardMeta[]> {
    const merged = new Map<string, BoardMeta>();
    for (const meta of await this.repo.list()) merged.set(meta.id, meta);
    for (const [id, record] of this.records) merged.set(id, { ...record.meta, id });
    return [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async rename(id: string, name: string): Promise<BoardMeta> {
    return this.withWriteLock(id, async () => {
      const record = await this.get(id);
      const timestamp = Date.now();
      record.meta.name = name;
      record.meta.updatedAt = timestamp;
      record.updatedAt = timestamp;
      await this.repo.saveSnapshot(id, this.toState(id, record), record.meta);
      return { ...record.meta };
    });
  }

  /** Remove from memory and disk. Returns false when the board does not exist. */
  async remove(id: string): Promise<boolean> {
    const inMemory = this.records.delete(id);
    const onDisk = await this.repo.remove(id);
    return inMemory || onDisk;
  }

  async apply(
    id: string,
    commands: BoardCommand[],
    expectedRevision?: number,
  ): Promise<ApplyResult> {
    return this.withWriteLock(id, async () => {
      const record = await this.get(id);
      const currentState = this.toState(id, record);
      if (expectedRevision !== undefined && expectedRevision !== record.revision) {
        return {
          state: currentState,
          touched: [],
          diagnosis: diagnoseBoard(currentState),
          error: {
            code: "REVISION_CONFLICT",
            path: "expected_revision",
            expected: `revision ${record.revision}`,
            fix: "call board_get again and resend with the current revision",
          },
        };
      }
      const timestamp = Date.now();
      const result = applyCommandsToItems(record.items, commands, timestamp);

      if (!result.touched.length) {
        return { state: currentState, touched: [], diagnosis: diagnoseBoard(currentState) };
      }

      const revision = record.revision + 1;
      const nextState: BoardState = {
        id,
        name: record.meta.name,
        revision,
        items: result.items,
        updatedAt: timestamp,
      };
      const entry: HistoryEntry = {
        type: "commands",
        actor: commands[0]?.actor ?? "ai",
        revision,
        timestamp,
        commands,
        count: commands.length,
      };

      record.meta = {
        ...record.meta,
        name: record.meta.name,
        updatedAt: timestamp,
        revision,
        itemCount: Object.keys(result.items).length,
      };
      await this.repo.saveSnapshot(id, nextState, record.meta);
      record.history.push(entry);
      while (record.history.length > HISTORY_LIMIT) record.history.shift();
      try {
        await this.repo.appendEvent(id, entry);
      } catch {
        // Event log is an audit trail; the snapshot is authoritative.
      }
      record.items = result.items;
      record.revision = revision;
      record.updatedAt = timestamp;

      return {
        state: this.toState(id, record),
        touched: result.touched,
        diagnosis: diagnoseBoard(this.toState(id, record)),
      };
    });
  }

  private async withWriteLock<T>(id: string, run: () => Promise<T>): Promise<T> {
    const previous = this.writeTails.get(id) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.writeTails.set(id, tail);

    await previous;
    try {
      return await run();
    } finally {
      release();
      if (this.writeTails.get(id) === tail) this.writeTails.delete(id);
    }
  }

  private toState(id: string, record: BoardRecord): BoardState {
    return {
      id,
      name: record.meta.name,
      revision: record.revision,
      items: record.items,
      updatedAt: record.updatedAt,
    };
  }
}