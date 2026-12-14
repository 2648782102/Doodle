import { applyCommandsToItems, diagnoseBoard } from "@doodle/core";
import type { BoardCommand, BoardItems, BoardState, BoardWarning, HistoryEntry, RepairError } from "@doodle/contracts";
import { BoardRepository } from "../repos/board-repo.js";

interface BoardRecord {
  items: BoardItems;
  revision: number;
  updatedAt: number;
  history: HistoryEntry[];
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

    const { snapshot, history } = await this.repo.load(id);

    const record: BoardRecord = {
      items: snapshot?.items ?? {},
      revision: snapshot?.revision ?? 0,
      updatedAt: snapshot?.updatedAt ?? Date.now(),
      history,
    };
    this.records.set(id, record);
    return record;
  }

  async ensure(id: string): Promise<BoardState> {
    const record = await this.get(id);
    return this.toState(id, record);
  }

  async getState(id: string): Promise<BoardState> {
    const record = await this.get(id);
    return this.toState(id, record);
  }

  async getHistory(id: string): Promise<HistoryEntry[]> {
    const record = await this.get(id);
    return record.history;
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

      await this.repo.saveSnapshot(id, nextState);
      record.history.push(entry);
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
      revision: record.revision,
      items: record.items,
      updatedAt: record.updatedAt,
    };
  }
}
