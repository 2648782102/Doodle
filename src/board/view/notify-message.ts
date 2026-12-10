/**
 * The one message a person sends when they want the agent to look.
 *
 * It is the human-attributed handoff, not the board. A full snapshot is what
 * `get_board` is for; this text has to be short enough to be a chat message
 * and specific enough that the agent can answer without guessing.
 */

import type { BoardItem, SimpleBoard } from "../types.js";
import { describeHandoff } from "./handoff.js";

const MESSAGE_LIMIT = 1800;

/**
 * Objects the person just put back with 撤销 AI.
 *
 * The author stays `ai`, so a plain diff would call the restore the agent's
 * own write. A later AI write of the same id drops it: that difference is
 * the agent's again.
 */
const DEFAULT_UNDO_SCOPE = "__default__";
const personUndoByBoard = new Map<string, Set<string>>();

function undoBucket(boardId?: string): Set<string> {
  const key = boardId || DEFAULT_UNDO_SCOPE;
  let set = personUndoByBoard.get(key);
  if (!set) {
    set = new Set<string>();
    personUndoByBoard.set(key, set);
  }
  return set;
}

function undoSetFor(boardId?: string): ReadonlySet<string> {
  const globalSet = personUndoByBoard.get(DEFAULT_UNDO_SCOPE);
  const scopedSet = boardId ? personUndoByBoard.get(boardId) : undefined;
  if (!globalSet && !scopedSet) return new Set<string>();
  return new Set([...(globalSet ?? []), ...(scopedSet ?? [])]);
}

export function notePersonUndo(
  change: { items?: readonly { id?: string }[]; updates?: readonly { id?: string }[] },
  boardId?: string,
): void {
  const bucket = undoBucket(boardId);
  for (const item of change.items ?? []) if (item?.id) bucket.add(item.id);
  for (const update of change.updates ?? []) if (update?.id) bucket.add(update.id);
}

export function forgetPersonUndo(ids: readonly string[], boardId?: string): void {
  if (boardId) {
    const scoped = personUndoByBoard.get(boardId);
    if (scoped) for (const id of ids) scoped.delete(id);
  }
  for (const set of personUndoByBoard.values()) {
    for (const id of ids) set.delete(id);
  }
}

export interface HumanDeltaBoard {
  id?: string;
  title?: string;
  revision: number;
  updatedAt?: string;
  items: BoardItem[];
}

export interface HumanDeltaMessage {
  /** False when the person has not changed anything since the baseline and has no selection. */
  needsAttention: boolean;
  /** One line for the page. The chat text stays in `text`. */
  summary: string;
  /** Chat text. Present either way, so the button can explain a no-op. */
  text: string;
}

function asBoard(snapshot: HumanDeltaBoard): SimpleBoard {
  return {
    version: 1,
    id: snapshot.id ?? "board",
    title: snapshot.title ?? "",
    revision: snapshot.revision,
    updatedAt: snapshot.updatedAt ?? "",
    items: snapshot.items,
    notes: [],
  };
}

/**
 * Which snapshot the notify button should diff against.
 *
 * The anchor is the board when this browser first saw it, then the board at
 * the last successful send. A reload must keep that anchor: resetting it to
 * the board just loaded makes every drawing done before the refresh look like
 * nothing happened. A stored anchor from another board, or one newer than the
 * board we can see, is not usable.
 */
export function pickNotifyBaseline<T extends { id?: string; revision: number }>(
  stored: T | null,
  loaded: T,
): { baseline: T; persist: boolean } {
  if (!stored || stored.id !== loaded.id || stored.revision > loaded.revision) {
    return { baseline: loaded, persist: true };
  }
  if (stored.revision < loaded.revision) return { baseline: stored, persist: false };
  return { baseline: loaded, persist: false };
}

const LABEL_SUFFIX = "_text";
const SELECTION_LIMIT = 12;

function clipLabel(value: string | undefined): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "未命名";
  return text.length > 24 ? `${text.slice(0, 23)}…` : text;
}

/**
 * Board ids behind the canvas selection.
 *
 * A selected label is `${id}_text`. That is the card, not a second object.
 */
export type SelectionAuthorship = "human" | "ai" | "mixed";

/**
 * Who drew the selected board objects.
 *
 * Labels map back to their card. Ids that are not on the board are ignored.
 * Empty and unknown selections say nothing, so the chip stays hidden.
 */
export function selectionAuthorship(
  items: readonly { id?: string; author?: string }[],
  ids: readonly string[],
): SelectionAuthorship | null {
  const wanted = new Set(ids);
  const authors = new Set<string>();
  for (const item of items) {
    if (!item.id || !wanted.has(item.id)) continue;
    if (item.author === "human" || item.author === "ai") authors.add(item.author);
  }
  if (authors.size === 0) return null;
  if (authors.size > 1) return "mixed";
  return authors.has("ai") ? "ai" : "human";
}

export function selectionAuthorLabel(kind: SelectionAuthorship | null): string | null {
  if (kind === "ai") return "AI 画的";
  if (kind === "human") return "人画的";
  if (kind === "mixed") return "人和 AI";
  return null;
}

export function selectedBoardIds(selected: Record<string, unknown> | null | undefined): string[] {
  if (!selected) return [];
  const ids: string[] = [];
  for (const [raw, on] of Object.entries(selected)) {
    if (!on) continue;
    const id = raw.endsWith(LABEL_SUFFIX) ? raw.slice(0, -LABEL_SUFFIX.length) : raw;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Point at the current selection when nothing has changed since the anchor.
 *
 * A selection is a pointer, not a second copy of the board: ids and short
 * labels only. Unknown ids are dropped.
 */
function selectionMessage(current: HumanDeltaBoard, selectedIds: readonly string[]): HumanDeltaMessage | null {
  const wanted = new Set(selectedBoardIds(Object.fromEntries(selectedIds.map((id) => [id, true]))));
  const picked = current.items.filter((item) => wanted.has(item.id));
  if (picked.length === 0) return null;
  const shown = picked.slice(0, SELECTION_LIMIT);
  const names = shown.map((item) => clipLabel(item.title || item.text || item.type)).join("、");
  const summary = `当前选中 ${picked.length} 个对象：${names}${picked.length > shown.length ? "…" : ""}。`;
  const lines = [
    `我选中了 Doodle 画板上的 ${picked.length} 个对象（rev ${current.revision}）。自上一版没有新的改动。`,
    summary,
    ...shown.map((item) => `- ${item.id} · 当前选中「${clipLabel(item.title || item.text || item.type)}」`),
    ...(picked.length > shown.length ? [`另有 ${picked.length - shown.length} 个选中对象没有列在这里。`] : []),
    "请用这些 id 做 draw_board.updates 回应，不要整板重画。",
  ];
  let text = lines.join("\n");
  if (text.length > MESSAGE_LIMIT) text = `${text.slice(0, MESSAGE_LIMIT - 1)}…`;
  return { needsAttention: true, summary, text };
}

/**
 * What to tell the agent about the person's changes since `baseline`.
 *
 * `baseline` is the anchored board, not everything currently on it. A null
 * baseline means "we have not anchored yet" and must not be sent as if the
 * whole board were a fresh human edit. A real human delta wins over a
 * selection. The selection is the message only when nothing changed, so
 * pointing at an object still gives the agent ids to answer.
 */
export function humanDeltaMessage(
  current: HumanDeltaBoard,
  baseline: HumanDeltaBoard | null,
  selectedIds: readonly string[] = [],
): HumanDeltaMessage {
  const handoff = describeHandoff(asBoard(current), baseline ? asBoard(baseline) : null, {
    personTouchedIds: undoSetFor(current.id),
  });
  if (!handoff.needsAttention) {
    return selectionMessage(current, selectedIds) ?? {
      needsAttention: false,
      summary: `还没有新的人为改动。当前 rev ${current.revision}。`,
      text: `Doodle：还没有新的人为改动。当前 rev ${current.revision}。`,
    };
  }
  const readings = handoff.readings.map((reading) => `- ${reading.id} · ${reading.reading}`);
  const lines = [
    `我改了 Doodle 画板（rev ${handoff.baseRevision} → rev ${handoff.revision}）。`,
    handoff.summary,
    ...readings,
    ...(handoff.omitted > 0 ? [`另有 ${handoff.omitted} 处没有列在这里。`] : []),
    "请用这些 id 做 draw_board.updates 回应，不要整板重画。",
  ];
  let text = lines.join("\n");
  if (text.length > MESSAGE_LIMIT) text = `${text.slice(0, MESSAGE_LIMIT - 1)}…`;
  return { needsAttention: true, summary: handoff.summary, text };
}
