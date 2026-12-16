import { createId } from "./ids.js";
import { diagramToItems } from "./diagram.js";
import { labelAnchor } from "./geometry.js";
import type { BoardCommand, BoardItem, BoardItems, BoardState } from "./types.js";

export function createBoard(id = "default"): BoardState {
  return { id, revision: 0, items: {}, updatedAt: Date.now() };
}

export interface ApplyResult {
  items: BoardItems;
  touched: string[];
}

function nextZ(items: BoardItems): number {
  let max = 0;
  for (const item of Object.values(items)) max = Math.max(max, item.z ?? 0);
  return max + 1;
}

/** Pure item transformation. Revision is assigned by the server, not here. */
export function applyCommandToItems(
  items: BoardItems,
  command: BoardCommand,
  timestamp = Date.now(),
): ApplyResult {
  const next = { ...items };
  const touched: string[] = [];

  switch (command.type) {
    case "item.add": {
      const id = command.item.id ?? createId();
      next[id] = {
        ...command.item,
        id,
        z: command.item.z ?? nextZ(next),
        author: command.actor,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      touched.push(id);
      break;
    }
    case "item.update": {
      const current = next[command.id];
      if (!current) break;
      const updated: BoardItem = {
        ...current,
        ...command.patch,
        author: command.actor,
        updatedAt: timestamp,
      };
      if (command.patch.route) {
        // a new route invalidates old hop marks and the old label anchor
        if (command.patch.hops === undefined) updated.hops = undefined;
        if (command.patch.labelAt === undefined) updated.labelAt = labelAnchor(command.patch.route);
      }
      if (JSON.stringify(updated) === JSON.stringify(current)) break;
      next[command.id] = updated;
      touched.push(command.id);
      break;
    }
    case "item.remove": {
      for (const id of command.ids) {
        if (next[id]) {
          delete next[id];
          touched.push(id);
        }
      }
      break;
    }
    case "diagram": {
      let z = nextZ(next);
      for (const item of diagramToItems(command.diagram, command.actor, timestamp)) {
        // Paint order follows emission order (frames → edges → nodes → legend),
        // shifted above everything already on the board.
        next[item.id] = { ...item, z: z++ };
        touched.push(item.id);
      }
      break;
    }
  }

  return { items: next, touched };
}

export function applyCommandsToItems(
  items: BoardItems,
  commands: BoardCommand[],
  timestamp = Date.now(),
): ApplyResult {
  let current = items;
  const touched: string[] = [];
  for (const command of commands) {
    const result = applyCommandToItems(current, command, timestamp);
    current = result.items;
    touched.push(...result.touched);
  }
  return { items: current, touched };
}

/** Backward-compatible state-level reducer for pure tests and in-memory use. */
export function reduce(state: BoardState, command: BoardCommand): BoardState {
  const result = applyCommandToItems(state.items, command);
  return { ...state, items: result.items, revision: state.revision + 1, updatedAt: Date.now() };
}
