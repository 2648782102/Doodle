import * as Y from "yjs";
import type { BoardItem, BoardItems } from "@doodle/core";

type UpdateListener = (update: Uint8Array) => void;

/**
 * CRDT-backed board content. Revision is intentionally NOT stored here;
 * the server owns revision so it stays authoritative across replicas.
 */
export class YBoard {
  readonly doc = new Y.Doc();
  private readonly items: Y.Map<BoardItem>;
  private readonly listeners = new Set<UpdateListener>();

  constructor(_id = "default") {
    this.items = this.doc.getMap("items");
  }

  getItems(): BoardItems {
    const items: BoardItems = {};
    this.items.forEach((item, id) => {
      items[id] = item;
    });
    return items;
  }

  /** Replace board content from an authoritative snapshot. */
  setItems(items: BoardItems): void {
    this.doc.transact(() => {
      const existing = new Set(this.items.keys());
      for (const [id, item] of Object.entries(items)) {
        if (JSON.stringify(this.items.get(id)) !== JSON.stringify(item)) {
          this.items.set(id, item);
        }
        existing.delete(id);
      }
      for (const id of existing) this.items.delete(id);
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
