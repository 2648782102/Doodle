/**
 * Board construction and item-level mutation.
 *
 * Every mutation goes through `touchBoard`, so a revision always increases and
 * `updatedAt` always moves. That invariant is what makes the optimistic
 * revision check in `store.ts` and the delta projection in `agent-view.ts`
 * trustworthy.
 */

import { MAX_ITEMS, MAX_NOTES, MAX_TEXT } from "./limits.js";
import type {
  BoardAuthor, BoardItem, BoardItemInput, BoardItemPatch, BoardNote, SimpleBoard,
} from "./types.js";
import { makeId, now } from "./clock.js";
import { isAuthor, normalizeItem, parseBoard } from "./validate.js";
import { BoardValidationError } from "../errors.js";
import { stableItemFingerprint } from "./fingerprint.js";
import { withComfortableInk } from "./predicates.js";
import { retargetBoundLines } from "./size.js";

export function touchBoard(board: SimpleBoard): SimpleBoard {
  return { ...board, revision: board.revision + 1, updatedAt: now() };
}

/**
 * The capacity ceiling is a bound, so it owes the caller a repair.
 *
 * "Board item limit reached" told a model nothing it could act on: not how many
 * objects exist, not how many it tried to add, and not that the answer is a
 * second board. The reply now carries all three.
 */
function itemLimitError(existing: number, adding: number): BoardValidationError {
  return new BoardValidationError(
    `Board holds ${existing} objects; adding ${adding} would exceed the ${MAX_ITEMS} limit`,
    "BOARD_ITEM_LIMIT",
    "items",
    `at most ${MAX_ITEMS} objects on one board`,
    `Remove objects with remove_ids, or put the extra content on a second board: draw_board.library {type: "create", switchTo: false} then draw there.`,
  );
}

export function createEmptyBoard(): SimpleBoard {
  const timestamp = now();
  return {
    version: 1,
    id: makeId("board"),
    title: "和 AI 一起画",
    revision: 0,
    updatedAt: timestamp,
    items: [],
    notes: [],
  };
}

export function createStarterBoard(): SimpleBoard {
  const timestamp = now();
  const authorStamp = `starter_${timestamp}`;
  const title = "Doodle · 和 AI 一起画";
  const items: BoardItem[] = [
    {
      id: "starter_title", type: "text", x: 40, y: 36, w: 560, h: 44,
      text: "Doodle · 人和 AI 的共享画板", color: "#ffffff", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_hint", type: "text", x: 40, y: 82, w: 680, h: 32,
      text: "画一个对象或写一句短标签，AI 会从同一张画布继续", color: "#ffffff", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_human", type: "note", x: 40, y: 150, w: 210, h: 120,
      text: "人\n在这里随手画", color: "#f6d365", author: "human",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_board", type: "rect", x: 330, y: 150, w: 230, h: 120,
      text: "同一张无限画布", color: "#c7d8ff", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_ai", type: "note", x: 640, y: 150, w: 210, h: 120,
      text: "AI\n用 MCP 读 / 画", color: "#b8e0d2", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_arrow_human", type: "line", x: 250, y: 210, w: 70, h: 0,
      text: "画", color: "#64748b", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_arrow_ai", type: "line", x: 560, y: 210, w: 70, h: 0,
      text: "读 / 画", color: "#64748b", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_loop", type: "text", x: 40, y: 320, w: 810, h: 32,
      text: "get_board  →  show_board / draw_board  →  人继续画", color: "#ffffff", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
    {
      id: "starter_boundary", type: "text", x: 40, y: 370, w: 810, h: 32,
      text: "项目结构只是可画的主题之一；画板不写项目文件", color: "#ffffff", author: "ai",
      createdAt: timestamp, updatedAt: timestamp,
    },
  ];
  const notes: BoardNote[] = [{
    id: `note_${authorStamp}`,
    author: "ai",
    body: "欢迎来到 Doodle。随手画，AI 会从同一张画布继续。",
    createdAt: timestamp,
  }];
  return { version: 1, id: `board_${authorStamp}`, title, revision: 0, updatedAt: timestamp, items, notes };
}


export function addBoardItem(board: SimpleBoard, input: BoardItemInput): SimpleBoard {
  const normalized = normalizeItem(input);
  if (board.items.length >= MAX_ITEMS) throw itemLimitError(board.items.length, 1);
  const timestamp = now();
  const item: BoardItem = { ...normalized, createdAt: timestamp, updatedAt: timestamp };
  return touchBoard({ ...board, items: [...board.items, item] });
}

function rejectTypeChange(existing: BoardItem, patch: Partial<BoardItemInput>, path: string): void {
  if (patch.type !== undefined && patch.type !== existing.type) {
    throw new BoardValidationError(
      `Cannot change ${JSON.stringify(existing.id)} from ${existing.type} to ${String(patch.type)}`,
      "TYPE_CHANGE_FORBIDDEN",
      path,
      `type stays ${existing.type}`,
      `Remove the item and add a new one of the other type. A patch must not turn a card into an arrow.`,
    );
  }
}

/** Keep a stored scene copy on the same coordinates the item just moved to. A line keeps its dragged bends unless the endpoint moved. */
function syncSceneGeometry(item: BoardItem, previous?: BoardItem): BoardItem {
  const element = item.scene?.element;
  if (!element) return item;
  const endpointMoved = !previous || previous.x !== item.x || previous.y !== item.y || previous.w !== item.w || previous.h !== item.h;
  return {
    ...item,
    scene: {
      ...item.scene,
      element: {
        ...element,
        x: item.x,
        y: item.y,
        width: Math.abs(item.w),
        height: Math.abs(item.h),
        ...(item.type === "line" && endpointMoved ? { points: [[0, 0], [item.w, item.h]] } : {}),
      },
    },
  };
}

/**
 * A bound arrow is part of the cards it joins.
 *
 * Moving a card through the API used to leave the arrow at the old coordinates,
 * so the picture still claimed a connection that was no longer drawn. One moved
 * end is enough to redraw the arrow; an unbound line is left where it was.
 */
function followBoundArrows(before: SimpleBoard, after: SimpleBoard, explicitIds: Set<string>): SimpleBoard {
  const prior = new Map(before.items.map((item) => [item.id, item]));
  const moved = new Set<string>();
  for (const item of after.items) {
    const old = prior.get(item.id);
    if (!old || item.type === "line") continue;
    if (old.x !== item.x || old.y !== item.y || old.w !== item.w || old.h !== item.h) moved.add(item.id);
  }
  if (!moved.size) return after;
  const retargeted = retargetBoundLines(after.items, moved, explicitIds);
  const items = retargeted.map((item, index) =>
    item !== after.items[index] || moved.has(item.id) ? syncSceneGeometry(item) : item);
  return { ...after, items };
}

export function updateBoardItem(
  board: SimpleBoard,
  id: string,
  patch: Partial<BoardItemInput>,
  author: BoardAuthor = "human",
): SimpleBoard {
  const existing = board.items.find((item) => item.id === id);
  if (!existing) {
    throw new BoardValidationError(
      `No item has the id ${JSON.stringify(id)}`,
      "ITEM_NOT_FOUND",
      "updates[].id",
      "an id that exists on this board",
      `Re-read the board with get_board and use one of its item ids; ids are not recreated between calls.`,
    );
  }
  rejectTypeChange(existing, patch, "updates[].type");
  const creator = existing.createdBy ?? existing.author;
  const normalized = normalizeItem({ ...existing, ...patch, id, author, createdBy: creator });
  const timestamp = now();
  const next = touchBoard({
    ...board,
    items: board.items.map((item) => item.id === id
      ? syncSceneGeometry({ ...normalized, createdAt: existing.createdAt, updatedAt: timestamp }, existing)
      : item),
  });
  return followBoundArrows(board, next, new Set([id]));
}

export function addBoardItems(board: SimpleBoard, inputs: BoardItemInput[]): SimpleBoard {
  if (board.items.length + inputs.length > MAX_ITEMS) throw itemLimitError(board.items.length, inputs.length);
  const timestamp = now();
  const items = inputs.map((input) => {
    const normalized = withComfortableInk(normalizeItem(input));
    return { ...normalized, createdAt: timestamp, updatedAt: timestamp } satisfies BoardItem;
  });
  return touchBoard({ ...board, items: [...board.items, ...items] });
}

export function updateBoardItems(
  board: SimpleBoard,
  updates: BoardItemPatch[],
  author: BoardAuthor = "human",
  options?: { authorFromPatch?: boolean },
): SimpleBoard {
  /*
   * Every requested update must name a real item.
   *
   * This looped over the *board* and looked each item up in the patch map, so
   * an update for an id that does not exist was silently dropped while the
   * call still reported success. A model revising five labels and mistyping one
   * id would be told all five landed. Checking the request instead of the board
   * is what makes the report honest.
   */
  const knownIds = new Set(board.items.map((item) => item.id));
  const seen = new Map<string, number>();
  for (const [index, update] of updates.entries()) {
    if (!knownIds.has(update.id)) {
      throw new BoardValidationError(
        `Update ${index} targets ${JSON.stringify(update.id)}, which is not on this board`,
        "ITEM_NOT_FOUND",
        `updates[${index}].id`,
        "an id that exists on this board",
        `Re-read the board with get_board and use one of its item ids. Nothing was written; re-send the whole batch with the corrected id.`,
      );
    }
    /*
     * Two updates for one id silently kept only the last.
     *
     * The map below is keyed by id, so the earlier patch vanished while the
     * reply reported the full batch applied. Merging them would guess the
     * caller's intent; naming the repeat is honest and keeps the batch atomic.
     */
    const first = seen.get(update.id);
    if (first !== undefined) {
      throw new BoardValidationError(
        `Updates ${first} and ${index} both target ${JSON.stringify(update.id)}`,
        "DUPLICATE_UPDATE",
        `updates[${index}].id`,
        "one update per item id",
        `Merge the two patches into one, or send them in separate calls. Only the last would have applied.`,
      );
    }
    seen.set(update.id, index);
  }
  const patches = new Map(updates.map((update) => [update.id, update.patch]));
  const timestamp = now();
  let changed = false;
  const items = board.items.map((item) => {
    const patch = patches.get(item.id);
    if (!patch) return item;
    /*
     * A patch that restates the stored values is not an edit.
     *
     * The canvas sends the whole item back when it believes something moved.
     * Because change detection used to compare JSON in insertion order, a pan
     * — which touches no board object — produced such a patch on every gesture:
     * byte-identical values, a fresh `updatedAt`, a new revision, and a
     * whole-board write at 400 objects. Skipping the no-op keeps the revision
     * meaning "the board changed" and stops idle gestures from rewriting the
     * file. `touchBoard` is only reached when at least one patch differs, so a
     * batch of no-op patches leaves revision and `updatedAt` untouched.
     */
    rejectTypeChange(item, patch, "updates[].type");
    const patchAuthor = options?.authorFromPatch && isAuthor(patch.author) ? patch.author : author;
    const creator = item.createdBy ?? item.author;
    const merged = {
      ...item,
      ...patch,
      id: item.id,
      author: patchAuthor,
      ...(creator !== patchAuthor ? { createdBy: creator } : { createdBy: undefined }),
    };
    if (stableItemFingerprint(merged) === stableItemFingerprint(item)) return item;
    const recolor = patchAuthor === "ai" && !options?.authorFromPatch && (patch.color !== undefined || patch.style?.textColor !== undefined);
    const normalized = recolor ? withComfortableInk(normalizeItem(merged)) : normalizeItem(merged);
    changed = true;
    return syncSceneGeometry({ ...normalized, createdAt: item.createdAt, updatedAt: timestamp }, item);
  });
  if (!changed) return board;
  return followBoundArrows(board, touchBoard({ ...board, items }), new Set(updates.map((update) => update.id)));
}

export function removeBoardItems(board: SimpleBoard, ids: string[]): SimpleBoard {
  /*
   * A removal that silently skips an unknown id reports a cleanup that did not
   * happen. Name the missing id instead, with its position in the request.
   */
  const presentIds = new Set(board.items.map((item) => item.id));
  for (const [index, id] of ids.entries()) {
    if (!presentIds.has(id)) {
      throw new BoardValidationError(
        `remove_ids[${index}] names ${JSON.stringify(id)}, which is not on this board`,
        "ITEM_NOT_FOUND",
        `remove_ids[${index}]`,
        "an id that exists on this board",
        `Re-read the board with get_board and use one of its item ids. Nothing was removed.`,
      );
    }
  }
  const removeSet = new Set(ids);
  return touchBoard({
    ...board,
    items: board.items.filter((item) => {
      if (removeSet.has(item.id)) return false;
      /*
       * An arrow that named a deleted object is a ghost: it still draws toward
       * a card that is gone. Drop the arrow instead of clearing only the binding.
       */
      if (item.type === "line" && (
        (item.startItemId && removeSet.has(item.startItemId))
        || (item.endItemId && removeSet.has(item.endItemId))
      )) return false;
      return true;
    }),
    notes: board.notes.map((note) => note.itemId && removeSet.has(note.itemId) ? { ...note, itemId: undefined } : note),
  });
}

export function replaceBoardContent(current: SimpleBoard, incoming: unknown): SimpleBoard {
  let hydrated = incoming;
  if (incoming && typeof incoming === "object" && Array.isArray((incoming as { items?: unknown[] }).items)) {
    const srcById = new Map(current.items.filter((i) => i.type === "image" && i.src).map((i) => [i.id, i.src!]));
    if (srcById.size > 0) {
      hydrated = {
        ...(incoming as Record<string, unknown>),
        items: (incoming as { items: Array<Record<string, unknown>> }).items.map((raw) => {
          if (raw && typeof raw === "object" && raw.type === "image" && !raw.src && typeof raw.id === "string" && srcById.has(raw.id)) {
            return { ...raw, src: srcById.get(raw.id) };
          }
          return raw;
        }),
      };
    }
  }
  const parsed = parseBoard(hydrated);
  return touchBoard({ ...parsed, id: current.id, title: current.title, revision: current.revision });
}


export function removeBoardItem(board: SimpleBoard, id: string): SimpleBoard {
  if (!board.items.some((item) => item.id === id)) {
    throw new BoardValidationError(
      `No item has the id ${JSON.stringify(id)}`,
      "ITEM_NOT_FOUND",
      "remove_ids[]",
      "an id that exists on this board",
      `Re-read the board with get_board and use one of its item ids. Nothing was removed.`,
    );
  }
  return removeBoardItems(board, [id]);
}

export function addBoardNote(
  board: SimpleBoard,
  input: { body: string; author: BoardAuthor; itemId?: string },
): SimpleBoard {
  const body = input.body.trim().slice(0, MAX_TEXT);
  /*
   * A note is the free-text annotation attached to an object. It is part of
   * Board v1 and still reachable from `replace_board` payloads, so its
   * rejections get the same shape as everything else.
   */
  if (!body) {
    throw new BoardValidationError(
      "A note needs a body",
      "NOTE_BODY_REQUIRED",
      "notes[].body",
      "a non-empty string",
      `Send the note text in body; whitespace only is treated as empty.`,
    );
  }
  if (!isAuthor(input.author)) {
    throw new BoardValidationError(
      `Note author ${JSON.stringify(input.author)} is not "human" or "ai"`,
      "INVALID_AUTHOR",
      "notes[].author",
      `"human" or "ai"`,
      `Attribution is what makes the board two-way, so a custom name is refused rather than coerced.`,
    );
  }
  if (input.itemId && !board.items.some((item) => item.id === input.itemId)) {
    throw new BoardValidationError(
      `Note references item ${JSON.stringify(input.itemId)}, which is not on this board`,
      "UNKNOWN_NOTE_ITEM",
      "notes[].itemId",
      "an item id from this board, or omit it",
      `Point the note at an existing item, or leave itemId out for a free-standing note.`,
    );
  }
  if (board.notes.length >= MAX_NOTES) {
    throw new BoardValidationError(
      `Board holds ${board.notes.length} notes; the limit is ${MAX_NOTES}`,
      "NOTE_LIMIT",
      "notes",
      `at most ${MAX_NOTES} notes`,
      `Remove an older note before adding another.`,
    );
  }
  const note: BoardNote = {
    id: makeId("note"),
    author: input.author,
    body,
    itemId: input.itemId,
    createdAt: now(),
  };
  return touchBoard({ ...board, notes: [...board.notes, note] });
}

export function boardCopyText(board: SimpleBoard): string {
  const items = board.items.map((item) => {
    const label = item.title ? `${item.title}：${item.text}` : item.text;
    const extra = item.type === "image" ? " · 图片" : item.type === "stroke" ? " · 手绘" : item.shape && item.type === "line" && item.shape !== "straight" ? ` · ${item.shape}` : "";
    return `- ${item.type} · ${label || "(空)"} · ${item.author} · ${Math.round(item.x)},${Math.round(item.y)}${extra}`;
  });
  const notes = board.notes.slice(-12).map((note) => `- ${note.author}: ${note.body}`);
  return [
    `Doodle · ${board.title} · revision ${board.revision}`,
    `画布对象 ${board.items.length}`,
    ...items,
    `最近留言 ${Math.min(board.notes.length, 12)}`,
    ...notes,
  ].join("\n");
}

function shortDigestText(text: string, limit = 60): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length <= limit ? normalized : `${normalized.slice(0, limit - 1)}…`;
}

