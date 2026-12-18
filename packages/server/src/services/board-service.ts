import { applyCommandsToItems, diagnoseBoard, labelAnchor, measureBoard, rerouteMoved, type BoardMetrics } from "@doodle/core";
import { DIAGRAM_LIMITS, type BoardCommand, type BoardItems, type BoardMeta, type BoardState, type BoardWarning, type HistoryEntry, type RepairError } from "@doodle/contracts";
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

export interface PreviewResult {
  state: BoardState;
  touched: string[];
  diagnosis: BoardWarning[];
  metrics: BoardMetrics;
  error?: RepairError;
}

export type RevertResult =
  | { ok: true; state: BoardState; metrics: BoardMetrics }
  | { ok: false; error: RepairError };

export function invalidRevisionError(): RepairError {
  return {
    code: "INVALID_REVISION",
    path: "revision",
    expected: "an integer between 0 and current-1",
    fix: "call board_get for the current revision",
  };
}

export function historyIncompleteError(): RepairError {
  return {
    code: "HISTORY_INCOMPLETE",
    path: "revision",
    expected: "a revision reachable from the complete event log",
    fix: "choose a later revision or redraw the diagram",
  };
}

export class BoardService {
  private readonly records = new Map<string, BoardRecord>();
  private readonly writeTails = new Map<string, Promise<void>>();

  /** Engine-generated connectors follow moved endpoints; manual connectors stay untouched. */
  private withReroute(items: BoardItems, commands: BoardCommand[], before: BoardItems): { items: BoardItems; touched: string[] } {
    const moved = new Set<string>();
    const pinned = new Set<string>();
    const added = new Set<string>();
    for (const command of commands) {
      if (command.type === "item.update") {
        const patch = command.patch;
        if (patch.x !== undefined || patch.y !== undefined || patch.w !== undefined || patch.h !== undefined) moved.add(command.id);
        // an explicit route (or autoRoute:false) in the same batch must win over auto re-routing
        if (patch.route !== undefined || patch.autoRoute === false) pinned.add(command.id);
      }
      // lines laid out by a diagram in this batch must keep the layout's own routing
      if (command.type === "item.add" && command.item.id) added.add(command.item.id);
    }
    const patches = rerouteMoved(items, moved, { includeRouteless: true, pinned, skip: added });
    const next = { ...items };
    const touched = new Set(patches.map((entry) => entry.id));
    for (const { id, patch } of patches) {
      next[id] = { ...next[id], ...patch, labelAt: labelAnchor(patch.route) };
    }

    // containers follow the nodes that were inside them before the move
    for (const frame of Object.values(before).filter((item) => item.type === "frame")) {
      if (pinned.has(frame.id)) continue;
      const members = Object.values(before).filter((item) => {
        if (item.type === "frame" || item.type === "line" || item.type === "stroke" || item.type === "text") return false;
        // explicit containment wins; boards without groupId fall back to geometry
        if (frame.groupId) return item.groupId === frame.groupId;
        const cx = item.x + item.w / 2;
        const cy = item.y + item.h / 2;
        return cx >= frame.x && cx <= frame.x + frame.w && cy >= frame.y && cy <= frame.y + frame.h;
      });
      const movedMembers = members.filter((item) => moved.has(item.id));
      if (!movedMembers.length) continue;
      const rects = members.map((item) => next[item.id] ?? item);
      const current = next[frame.id];
      if (!current) continue;
      // frames only grow: equal-width bands and hand-sized containers are never shrunk
      const x = Math.min(current.x, Math.min(...rects.map((rect) => rect.x)) - 26);
      const y = Math.min(current.y, Math.min(...rects.map((rect) => rect.y)) - 66);
      const right = Math.max(current.x + current.w, Math.max(...rects.map((rect) => rect.x + rect.w)) + 26);
      const bottom = Math.max(current.y + current.h, Math.max(...rects.map((rect) => rect.y + rect.h)) + 26);
      const updated = { ...current, x, y, w: right - x, h: bottom - y };
      if (updated.x === current.x && updated.y === current.y && updated.w === current.w && updated.h === current.h) continue;
      next[frame.id] = updated;
      touched.add(frame.id);
    }

    if (!touched.size) return { items, touched: [] };
    return { items: next, touched: [...touched] };
  }

  /** Batch pre-check: no silent overwrite on item.add, no fake success on update/remove of missing ids. */
  async validateBatch(id: string, commands: BoardCommand[]): Promise<RepairError | null> {
    let items: BoardItems;
    try {
      items = (await this.loadRecord(id)).items;
    } catch {
      return null;
    }
    const present = new Set(Object.keys(items));
    const added = new Set<string>();
    for (let index = 0; index < commands.length; index += 1) {
      const command = commands[index];
      if (command.type === "item.remove") {
        for (const removed of command.ids) {
          if (!present.has(removed)) {
            return {
              code: "ITEM_NOT_FOUND",
              path: `commands[${index}].ids`,
              expected: "ids of items that exist on the board",
              fix: "call board_get to see existing ids, or drop the missing id",
              received: removed,
            };
          }
          present.delete(removed);
        }
      }
      if (command.type === "item.update" && !present.has(command.id)) {
        return {
          code: "ITEM_NOT_FOUND",
          path: `commands[${index}].id`,
          expected: "the id of an item that exists on the board",
          fix: "call board_get to see existing ids",
          received: command.id,
        };
      }
      if (command.type === "item.add" && command.item.id) {
        const itemId = command.item.id;
        if (present.has(itemId) || added.has(itemId)) {
          return {
            code: "ITEM_ID_EXISTS",
            path: `commands[${index}].item.id`,
            expected: "an id that is not already on the board",
            fix: "pick a new id, or remove the existing item first",
            received: itemId,
          };
        }
        added.add(itemId);
        present.add(itemId);
      }
    }
    if (present.size > DIAGRAM_LIMITS.itemsPerBoard) {
      return {
        code: "BOARD_ITEM_LIMIT",
        path: "commands",
        expected: `at most ${DIAGRAM_LIMITS.itemsPerBoard} items per board`,
        fix: "remove items or draw into another board",
        received: String(present.size),
      };
    }
    return null;
  }

  constructor(private readonly repo: BoardRepository) {}

  async get(id: string): Promise<BoardRecord> {
    const existing = this.records.get(id);
    if (existing) return existing;

    const record = await this.loadRecord(id);
    this.records.set(id, record);
    return record;
  }

  /** Build a record from disk without caching it, so read-only callers stay side-effect free. */
  private async loadRecord(id: string): Promise<BoardRecord> {
    const { snapshot, history, meta } = await this.repo.load(id);
    const updatedAt = snapshot?.updatedAt ?? Date.now();
    const revision = snapshot?.revision ?? 0;
    const items = snapshot?.items ?? {};

    return {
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
    // snapshots stay on disk only; the API returns the command trail
    return record.history.map(({ items: _items, ...rest }) => rest);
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
      const rerouted = this.withReroute(result.items, commands, record.items);
      const items = rerouted.items;
      const touched = [...new Set([...result.touched, ...rerouted.touched])];

      if (!result.touched.length) {
        return { state: currentState, touched: [], diagnosis: diagnoseBoard(currentState) };
      }

      const revision = record.revision + 1;
      const nextState: BoardState = {
        id,
        name: record.meta.name,
        revision,
        items,
        updatedAt: timestamp,
      };
      const entry: HistoryEntry = {
        type: "commands",
        actor: commands[0]?.actor ?? "ai",
        revision,
        timestamp,
        commands,
        count: commands.length,
        // snapshot so a later revert reproduces explicit routes exactly
        items,
      };

      record.meta = {
        ...record.meta,
        name: record.meta.name,
        updatedAt: timestamp,
        revision,
        itemCount: Object.keys(items).length,
      };
      await this.repo.saveSnapshot(id, nextState, record.meta);
      record.history.push(entry);
      while (record.history.length > HISTORY_LIMIT) record.history.shift();
      try {
        await this.repo.appendEvent(id, entry);
      } catch {
        // Event log is an audit trail; the snapshot is authoritative.
      }
      record.items = items;
      record.revision = revision;
      record.updatedAt = timestamp;

      return {
        state: this.toState(id, record),
        touched,
        diagnosis: diagnoseBoard(this.toState(id, record)),
      };
    });
  }

  /**
   * Apply commands to a copy of the current items without touching disk, revision,
   * history or connected clients. The returned state keeps the current revision.
   */
  async preview(
    id: string,
    commands: BoardCommand[],
    expectedRevision?: number,
  ): Promise<PreviewResult> {
    const record = this.records.get(id) ?? (await this.loadRecord(id));
    const currentState = this.toState(id, record);
    if (expectedRevision !== undefined && expectedRevision !== record.revision) {
      return {
        state: currentState,
        touched: [],
        diagnosis: diagnoseBoard(currentState),
        metrics: measureBoard(currentState),
        error: {
          code: "REVISION_CONFLICT",
          path: "expected_revision",
          expected: `revision ${record.revision}`,
          fix: "call board_get again and resend with the current revision",
        },
      };
    }

    const timestamp = Date.now();
    const result = applyCommandsToItems({ ...record.items }, commands, timestamp);
    const rerouted = this.withReroute(result.items, commands, record.items);
    const previewState: BoardState = {
      id,
      name: record.meta.name,
      revision: record.revision,
      items: rerouted.items,
      updatedAt: timestamp,
    };
    return {
      state: previewState,
      touched: [...new Set([...result.touched, ...rerouted.touched])],
      diagnosis: diagnoseBoard(previewState),
      metrics: measureBoard(previewState),
    };
  }

  /**
   * Roll the board back to the items of an earlier revision by replaying the event log.
   * Throws HistoryIncompleteError (code HISTORY_INCOMPLETE) when the log cannot rebuild it.
   */
  async revert(id: string, revision: number, expectedRevision?: number): Promise<RevertResult> {
    return this.withWriteLock(id, async () => {
      const record = await this.get(id);
      if (expectedRevision !== undefined && expectedRevision !== record.revision) {
        return {
          ok: false,
          error: {
            code: "REVISION_CONFLICT",
            path: "expected_revision",
            expected: `revision ${record.revision}`,
            fix: "call board_get again and resend with the current revision",
            received: String(expectedRevision),
          },
        };
      }
      if (!Number.isInteger(revision) || revision < 0 || revision >= record.revision) {
        return { ok: false, error: invalidRevisionError() };
      }

      const replayed = await this.repo.replay(id, revision);
      const timestamp = Date.now();
      const nextRevision = record.revision + 1;
      const nextState: BoardState = {
        id,
        name: record.meta.name,
        revision: nextRevision,
        items: replayed.items,
        updatedAt: timestamp,
      };
      const entry: HistoryEntry = {
        type: "revert",
        actor: "ai",
        revision: nextRevision,
        timestamp,
        commands: [],
        count: 0,
        revertedTo: revision,
        items: replayed.items,
      };

      record.meta = {
        ...record.meta,
        name: record.meta.name,
        updatedAt: timestamp,
        revision: nextRevision,
        itemCount: Object.keys(replayed.items).length,
      };
      await this.repo.saveSnapshot(id, nextState, record.meta);
      record.history.push(entry);
      while (record.history.length > HISTORY_LIMIT) record.history.shift();
      try {
        await this.repo.appendEvent(id, entry);
      } catch {
        // Event log is an audit trail; the snapshot is authoritative.
      }
      record.items = replayed.items;
      record.revision = nextRevision;
      record.updatedAt = timestamp;

      const state = this.toState(id, record);
      return { ok: true, state, metrics: measureBoard(state) };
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
