import * as Y from "yjs";
import { reduce } from "@doodle/core";
import type { BoardCommand, BoardItem, BoardState } from "@doodle/core";

type UpdateListener = (update: Uint8Array) => void;

/** CRDT-backed board document. Y.Doc is the source of truth. */
export class YBoard {
  readonly doc = new Y.Doc();
  private readonly items: Y.Map<BoardItem>;
  private readonly meta: Y.Map<unknown>;
  private readonly listeners = new Set<UpdateListener>();

  constructor(id = "default") {
    this.items = this.doc.getMap("items");
    this.meta = this.doc.getMap("meta");

    if (typeof this.meta.get("id") !== "string") this.meta.set("id", id);
    if (typeof this.meta.get("revision") !== "number") this.meta.set("revision", 0);
    if (typeof this.meta.get("updatedAt") !== "number") this.meta.set("updatedAt", Date.now());
  }

  getId(): string {
    return String(this.meta.get("id") ?? "default");
  }

  getState(): BoardState {
    const items: Record<string, BoardItem> = {};
    this.items.forEach((item, id) => {
      items[id] = item;
    });
    return {
      id: this.getId(),
      revision: Number(this.meta.get("revision") ?? 0),
      items,
      updatedAt: Number(this.meta.get("updatedAt") ?? 0),
    };
  }

  /** Restore an exact board state, e.g. when loading from disk. */
  loadState(state: BoardState): void {
    this.commit(state);
  }

  applyCommand(command: BoardCommand): BoardState {
    const current = this.getState();
    const next = reduce(current, command);
    if (next.revision !== current.revision) this.commit(next);
    return next;
  }

  private commit(next: BoardState): void {
    this.doc.transact(() => {
      const existing = new Set(this.items.keys());
      for (const [id, item] of Object.entries(next.items)) {
        if (JSON.stringify(this.items.get(id)) !== JSON.stringify(item)) {
          this.items.set(id, item);
        }
        existing.delete(id);
      }
      for (const id of existing) this.items.delete(id);
      this.meta.set("revision", next.revision);
      this.meta.set("updatedAt", next.updatedAt);
    }, "local");
    this.emit();
  }

  private emit(): void {
    const snapshot = this.encodeState();
    for (const listener of this.listeners) listener(snapshot);
  }

  onUpdate(listener: UpdateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  applyUpdate(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update, "remote");
  }

  encodeState(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc);
  }

  destroy(): void {
    this.doc.destroy();
  }
}
