/**
 * Object-level diff between the board a person has and the board their canvas
 * now projects.
 *
 * The write path used to send the whole board on every change. A diff turns a
 * one-object edit into one object's worth of bytes, and — with the server able
 * to merge disjoint ids — lets a person and an agent edit different objects
 * without either being rejected.
 *
 * Pure: no I/O, no clock, no ids minted here.
 */
import type { BoardItem, BoardItemInput } from "./types.js";
import { stableItemFingerprint } from "./fingerprint.js";

/*
 * Change detection compares values, not key order.
 *
 * The keys of a board object depend on who built it — the canvas projection,
 * `parseBoard`, or a patch spread over a stored item — so a plain
 * `JSON.stringify` reports identical objects as different. See
 * `model/fingerprint.ts` for the failure that produced.
 */
export { stableStringify } from "./fingerprint.js";

export interface BoardItemsDiff {
  added: BoardItemInput[];
  updated: Array<{ id: string; patch: Partial<BoardItemInput> }>;
  removed: string[];
}

function comparable(item: BoardItem): string {
  return stableItemFingerprint(item);
}

export function diffBoardItems(previous: BoardItem[], next: BoardItem[]): BoardItemsDiff {
  const before = new Map(previous.map((item) => [item.id, item]));
  const after = new Set(next.map((item) => item.id));
  const added: BoardItemInput[] = [];
  const updated: Array<{ id: string; patch: Partial<BoardItemInput> }> = [];

  for (const item of next) {
    const old = before.get(item.id);
    if (!old) {
      /*
       * Keep the id the canvas already used.
       *
       * Dropping it made the server mint a new one, while the arrow drawn in
       * the same gesture still named the canvas id. The write then failed
       * with "no item declares", and every later edit resent the same line.
       */
      const { createdAt: _createdAt, updatedAt: _updatedAt, ...input } = item;
      added.push(input as BoardItemInput);
      continue;
    }
    if (comparable(old) === comparable(item)) continue;
    /*
     * Send the whole item as the patch, not a computed field delta. A partial
     * patch cannot express "this field is gone", so a removed label or a dropped
     * connector binding would silently survive the merge. `createdAt` is
     * immutable and `id` identifies the target, so neither belongs in a patch.
     */
    const { id: _id, createdAt: _createdAt, ...patch } = item;
    /*
     * A missing key is not a deletion once the patch is spread over the stored
     * item. The canvas sends the whole object, so a label edited back to one
     * line, or a connector that was unbound, has to say the old field is gone.
     */
    const whole = patch as Partial<BoardItemInput>;
    if (old.title && whole.title === undefined) whole.title = "";
    if (old.groupId && whole.groupId === undefined) whole.groupId = "";
    if (old.groupIds && whole.groupIds === undefined) whole.groupIds = [];
    if (old.variant && whole.variant === undefined) whole.variant = "" as never;
    if (old.startItemId && whole.startItemId === undefined) whole.startItemId = "";
    if (old.endItemId && whole.endItemId === undefined) whole.endItemId = "";
    updated.push({ id: item.id, patch: whole });
  }

  const removed = previous.filter((item) => !after.has(item.id)).map((item) => item.id);
  return { added, updated, removed };
}

export function isEmptyDiff(diff: BoardItemsDiff): boolean {
  return diff.added.length === 0 && diff.updated.length === 0 && diff.removed.length === 0;
}

/** Ids a diff will touch, for conflict checks that only care about overlap. */
export function touchedIds(diff: BoardItemsDiff): Set<string> {
  return new Set([
    ...diff.updated.map((entry) => entry.id),
    ...diff.removed,
  ]);
}

/**
 * Ids that differ between two boards, used to detect a concurrent edit.
 *
 * Computed directly rather than through `diffBoardItems`: an added item's id is
 * the canvas id, which `touchedIds` does not report because a new object cannot
 * overlap a concurrent edit. Here both sides are already persisted boards.
 */
/**
 * Objects an AI write just added, changed, or removed.
 *
 * A removal has nothing left to badge, but the id still belongs to the batch
 * so undo can put the object back. A human-authored call marks nothing.
 * `updatedAt` is not a change; see `stableItemFingerprint`.
 */
export function aiTouchedIds(author: string | undefined, before: BoardItem[], after: BoardItem[]): string[] {
  if (author === "human") return [];
  const previous = new Map(before.map((item) => [item.id, comparable(item)]));
  const afterIds = new Set(after.map((item) => item.id));
  const ids: string[] = [];
  for (const item of after) {
    const old = previous.get(item.id);
    if (old === undefined || old !== comparable(item)) ids.push(item.id);
  }
  for (const item of before) {
    if (!afterIds.has(item.id)) ids.push(item.id);
  }
  return ids;
}

/**
 * The write that puts one AI batch back.
 *
 * Added ids are removed. Ids that already existed are patched back to the
 * earlier item. Ids the batch removed are added back. Anything else stays.
 * An empty id list reverts nothing.
 */
export function aiBatchRevert(before: readonly BoardItem[], after: readonly BoardItem[], ids: readonly string[]): BoardItemsDiff {
  const wanted = new Set(ids);
  const previous = new Map(before.map((item) => [item.id, item]));
  const reverted: BoardItem[] = [];
  for (const item of after) {
    if (!wanted.has(item.id)) {
      reverted.push(item);
      continue;
    }
    const old = previous.get(item.id);
    if (old) reverted.push(old);
  }
  const kept = new Set(reverted.map((item) => item.id));
  for (const id of wanted) {
    if (kept.has(id)) continue;
    const old = previous.get(id);
    if (old) reverted.push(old);
  }
  return diffBoardItems([...after], reverted);
}

/**
 * What the undo button should say about the batch the person is about to reverse.
 *
 * Counts are what the AI did, not the request that undoes it: an AI addition
 * is a removal in the revert, and an AI deletion is an addition.
 */
export function aiUndoLabel(batch: {
  added: number;
  edited: number;
  removed: number;
  removedNames?: readonly string[];
  removedKinds?: readonly string[];
  editedNames?: readonly string[];
  editedKinds?: readonly string[];
  addedNames?: readonly string[];
  addedKinds?: readonly string[];
}): string {
  const parts: string[] = [];
  if (batch.added > 0) parts.push(objectPhrase("新增", batch.added, batch.addedNames, batch.addedKinds));
  if (batch.edited > 0) parts.push(objectPhrase("改了", batch.edited, batch.editedNames, batch.editedKinds));
  if (batch.removed > 0) parts.push(objectPhrase("删了", batch.removed, batch.removedNames, batch.removedKinds));
  return parts.length ? `撤销 AI · ${parts.join(" · ")}` : "撤销 AI";
}

/**
 * Name the objects in one part of the batch.
 *
 * A title or text wins, because 「改了 1」 does not say which card.
 * With neither, the kind is the only thing left: a blank rectangle and an
 * arrow are not the same undo. Two names, then a count.
 */
function objectPhrase(verb: "新增" | "改了" | "删了", count: number, names?: readonly string[], kinds?: readonly string[]): string {
  const shown = (names ?? [])
    .map((name) => name.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 2)
    .map((name) => (name.length > 12 ? `${name.slice(0, 11)}…` : name));
  if (!shown.length) return unnamedObjects(verb, count, kinds);
  const listed = shown.map((name) => `「${name}」`).join("、");
  return count > shown.length ? `${verb}${listed} 等 ${count}` : `${verb}${listed}`;
}

const DELETED_KIND: Record<string, { one: string; many: string; noun: string }> = {
  note: { one: "一张便签", many: "张便签", noun: "便签" },
  text: { one: "一段文字", many: "段文字", noun: "文字" },
  rect: { one: "一块矩形", many: "块矩形", noun: "矩形" },
  ellipse: { one: "一个椭圆", many: "个椭圆", noun: "椭圆" },
  line: { one: "一条箭头", many: "条箭头", noun: "箭头" },
  stroke: { one: "一笔", many: "笔", noun: "笔迹" },
  image: { one: "一张图片", many: "张图片", noun: "图片" },
};

function unnamedObjects(verb: "新增" | "改了" | "删了", count: number, kinds: readonly string[] | undefined): string {
  const words = [...new Set((kinds ?? []).map((kind) => DELETED_KIND[kind]).filter((word) => word !== undefined))];
  if (words.length === 1) return count === 1 ? `${verb}${words[0].one}` : `${verb} ${count} ${words[0].many}`;
  if (words.length > 1) {
    const listed = words.slice(0, 2).map((word) => word.noun).join("、");
    return words.length > 2 || count > words.length ? `${verb}${listed} 等 ${count}` : `${verb}${listed}`;
  }
  return `${verb} ${count}`;
}

/** Badge on one object in the batch: a new object reads 新, an edit reads 改. */
export function aiBadgeLabel(id: string, addedIds: readonly string[]): "新" | "改" {
  return addedIds.includes(id) ? "新" : "改";
}

export function changedIds(before: BoardItem[], after: BoardItem[]): Set<string> {
  const previous = new Map(before.map((item) => [item.id, item]));
  const next = new Map(after.map((item) => [item.id, item]));
  const ids = new Set<string>();
  for (const [id, item] of next) {
    const old = previous.get(id);
    if (!old || comparable(old) !== comparable(item)) ids.add(id);
  }
  for (const id of previous.keys()) {
    if (!next.has(id)) ids.add(id);
  }
  return ids;
}
