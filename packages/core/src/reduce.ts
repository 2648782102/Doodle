import { createId } from "./ids.js";
import type { BoardCommand, BoardItem, BoardState } from "./types.js";

export function createBoard(id = "default"): BoardState {
  return { id, revision: 0, items: {}, updatedAt: Date.now() };
}

export function reduce(state: BoardState, command: BoardCommand): BoardState {
  const timestamp = Date.now();
  const items = { ...state.items };

  switch (command.type) {
    case "item.add": {
      const id = command.item.id ?? createId();
      const item: BoardItem = {
        ...command.item,
        id,
        author: command.actor,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      items[id] = item;
      return { ...state, items, revision: state.revision + 1, updatedAt: timestamp };
    }
    case "item.update": {
      const current = items[command.id];
      if (!current) return state;
      items[command.id] = {
        ...current,
        ...command.patch,
        author: command.actor,
        updatedAt: timestamp,
      };
      return { ...state, items, revision: state.revision + 1, updatedAt: timestamp };
    }
    case "item.remove": {
      let removed = false;
      for (const id of command.ids) {
        if (items[id]) {
          delete items[id];
          removed = true;
        }
      }
      if (!removed) return state;
      return { ...state, items, revision: state.revision + 1, updatedAt: timestamp };
    }
  }
}
