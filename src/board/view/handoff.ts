/**
 * "What did the person change since I last looked?"
 *
 * A board is a conversation, and the agent's half of it is knowing which of its
 * own drawings a person picked up. `visualDigest` describes the current state;
 * this describes the handoff between two states, attributed to authors, with:
 *   1. Multi-dimensional compound edit aggregation (relabel + move + restyle on
 *      one object are all preserved instead of dropping secondary changes).
 *   2. 2D spatial hit-testing on freehand `stroke` marks so circling, crossing,
 *      pointing, or nearby ink names the exact target BoardItem IDs.
 */

import { analyzeStrokeTargets } from "../model/spatial.js";
import type { BoardAuthor, BoardItem, SimpleBoard } from "../types.js";

const EDIT_LIMIT = 12;
const TEXT_LIMIT = 60;

export type HandoffChange = "added" | "edited" | "removed";

export interface HandoffEdit {
  id: string;
  change: HandoffChange;
  author: BoardAuthor;
  /** Persisted fields that differ; for a removal this is empty. */
  fields: string[];
  /** Final values, clipped, so the agent never needs a second read to see them. */
  now?: {
    type: string;
    text?: string;
    title?: string;
    x: number;
    y: number;
  };
}

export interface BoardHandoff {
  baseRevision: number;
  revision: number;
  needsAttention: boolean;
  humanEdits: HandoffEdit[];
  omitted: number;
  summary: string;
  /** What the changes appear to mean, so the agent can respond to intent. */
  readings: HandoffReading[];
  note: string;
}

export type HandoffKind =
  | "relabel"
  | "connect"
  | "move"
  | "resize"
  | "restyle"
  | "reorder"
  | "add-note"
  | "ink"
  | "remove"
  | "edit";

export interface HandoffReading {
  id: string;
  kind: HandoffKind;
  /** All change dimensions detected on this item when an edit is compound. */
  kinds?: HandoffKind[];
  /** Target item IDs hit by a freehand stroke or bound connector. */
  targetIds?: string[];
  /** Plain-language line the agent can quote or act on. */
  reading: string;
  /** A concrete, bounded suggestion - never an instruction to change code. */
  suggestion?: string;
}

export function handoffNextStep(handoff: BoardHandoff): string {
  if (!handoff.needsAttention) {
    return `NEXT: 人没有改动，不必重画或复述。需要更多对象时省略 since_revision 重读；下次差量基准为 ${handoff.revision}。`;
  }
  const edited = handoff.humanEdits.filter((edit) => edit.change === "edited").length;
  const added = handoff.humanEdits.filter((edit) => edit.change === "added").length;
  const removed = handoff.humanEdits.filter((edit) => edit.change === "removed").length;
  const kinds = [
    edited ? `${edited} 处修改` : "",
    added ? `${added} 处新增` : "",
    removed ? `${removed} 处删除` : "",
  ].filter(Boolean).join("、");
  const lead = handoff.readings[0];
  const detail = lead ? `最要紧的是：${lead.reading}。${lead.suggestion ?? ""}` : "";
  return `NEXT: 人改动了 ${kinds}。${detail}先回应这些改动，除非人的改动明显有误；下次差量基准为 ${handoff.revision}。`;
}

const COMPARED_FIELDS: Array<keyof BoardItem> = [
  "type", "x", "y", "w", "h", "text", "color", "title", "shape", "groupId", "groupIds",
  "emphasis", "variant", "role", "z", "startItemId", "endItemId", "author", "points", "style",
  "route", "labelAt",
];

function clip(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length <= TEXT_LIMIT ? normalized : `${normalized.slice(0, TEXT_LIMIT - 1)}…`;
}

function changedFields(before: BoardItem, after: BoardItem): string[] {
  const fields: string[] = [];
  for (const field of COMPARED_FIELDS) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) fields.push(field);
  }
  return fields;
}

function nowOf(item: BoardItem): HandoffEdit["now"] {
  return {
    type: item.type,
    ...(item.text ? { text: clip(item.text) } : {}),
    ...(item.title ? { title: clip(item.title) } : {}),
    x: Math.round(item.x),
    y: Math.round(item.y),
  };
}

/** Order the readings by how much they change the meaning of the board. */
const KIND_PRIORITY: HandoffKind[] = [
  "relabel", "connect", "add-note", "ink", "remove", "resize", "move", "restyle", "reorder", "edit",
];

function delta(previous: number, next: number): number {
  return Math.round(next - previous);
}

function direction(dx: number, dy: number): string {
  const horizontal = Math.abs(dx) < 8 ? "" : dx > 0 ? "右" : "左";
  const vertical = Math.abs(dy) < 8 ? "" : dy > 0 ? "下" : "上";
  return `${vertical}${horizontal}` || "原地";
}

function label(item: BoardItem): string {
  return clip(item.title || item.text || item.type);
}

function endpointName(byId: Map<string, BoardItem>, id: string | undefined): string {
  if (!id) return "";
  const item = byId.get(id);
  return item ? label(item) : "";
}

function connectionReading(item: BoardItem, byId: Map<string, BoardItem>, rebound: boolean): HandoffReading {
  const from = endpointName(byId, item.startItemId);
  const to = endpointName(byId, item.endItemId);
  const caption = clip(item.text || item.title || "");
  let reading: string;
  if (from && to) {
    reading = rebound
      ? `把箭头改接到「${from}」和「${to}」之间`
      : `从「${from}」连了一条箭头到「${to}」`;
  } else if (to) {
    reading = rebound ? `把箭头改指向「${to}」` : `画了一条箭头指向「${to}」`;
  } else if (from) {
    reading = rebound ? `把箭头的起点改到「${from}」` : `从「${from}」画出一条箭头`;
  } else {
    reading = caption ? `画了一条箭头「${caption}」` : "画了一条箭头";
  }
  if (caption && (from || to)) reading += `，并标了「${caption}」`;
  const targetIds = [item.startItemId, item.endItemId].filter((id): id is string => Boolean(id));
  return {
    id: item.id,
    kind: "connect",
    ...(targetIds.length ? { targetIds } : {}),
    reading,
    suggestion: "把这条箭头当成他们要表达的关系，顺着它回应；不要再画一条平行的线。",
  };
}

function formatTargets(ids: readonly string[], byId: Map<string, BoardItem>): string {
  return ids.slice(0, 4).map((id) => {
    const target = byId.get(id);
    return target ? `「${label(target)}」` : id;
  }).join("、");
}

function strokeReading(stroke: BoardItem, allItems: readonly BoardItem[], byId: Map<string, BoardItem>, edited: boolean): HandoffReading {
  const analysis = analyzeStrokeTargets(stroke, allItems);
  const targets = analysis.targetIds;
  const prefix = edited ? "改了手写笔迹，" : "手写";
  if (analysis.gesture === "circle" && targets.length) {
    return {
      id: stroke.id,
      kind: "ink",
      targetIds: targets,
      reading: `${prefix}圈出了${formatTargets(targets, byId)}（id: ${targets.slice(0, 4).join(", ")}）`,
      suggestion: "重点回应被圈住的这些对象，不要把笔迹当成噪声擦掉。",
    };
  }
  if (analysis.gesture === "cross" && targets.length) {
    return {
      id: stroke.id,
      kind: "ink",
      targetIds: targets,
      reading: `${prefix}划过并标记了${formatTargets(targets, byId)}（id: ${targets.slice(0, 4).join(", ")}）`,
      suggestion: "检查被划中对象的文字或状态是否需要修改、强调或删除。",
    };
  }
  if (analysis.gesture === "point" && analysis.pointedId) {
    return {
      id: stroke.id,
      kind: "ink",
      targetIds: [analysis.pointedId],
      reading: `${prefix}指向了${formatTargets([analysis.pointedId], byId)}（id: ${analysis.pointedId}）`,
      suggestion: "顺着手绘指向的对象回应，不要忽略这一笔的指向关系。",
    };
  }
  if (analysis.gesture === "nearby" && targets.length) {
    return {
      id: stroke.id,
      kind: "ink",
      targetIds: targets,
      reading: edited
        ? `改了${formatTargets(targets, byId)}（id: ${targets.slice(0, 4).join(", ")}）旁边的手写笔迹`
        : `在${formatTargets(targets, byId)}（id: ${targets.slice(0, 4).join(", ")}）旁边手写了一笔`,
      suggestion: "结合紧邻的对象理解这一笔标注的位置意图，不要把它当成噪声擦掉。",
    };
  }
  return {
    id: stroke.id,
    kind: "ink",
    reading: edited
      ? `改了手写的那一笔（位置 ${analysis.bounds.x}, ${analysis.bounds.y}）`
      : `手写了一笔（位置 ${analysis.bounds.x}, ${analysis.bounds.y}），想在附近标出或圈出一块内容`,
    suggestion: edited
      ? "按改过的笔迹看，不要用旧的那一笔继续推断。"
      : "先看这一笔靠近哪些对象，按它的位置回应，不要把它当成噪声擦掉。",
  };
}

/**
 * Aggregate all meaningful dimensions of a single item edit instead of early-returning
 * on the first branch and swallowing secondary moves, resizes, or restyles.
 */
function readEdit(
  before: BoardItem,
  after: BoardItem,
  byId: Map<string, BoardItem>,
  allItems: readonly BoardItem[],
): HandoffReading | undefined {
  const textChanged = before.text !== after.text || before.title !== after.title;
  const moved = delta(before.x, after.x) !== 0 || delta(before.y, after.y) !== 0;
  const resized = delta(before.w, after.w) !== 0 || delta(before.h, after.h) !== 0;
  const rebound = before.startItemId !== after.startItemId || before.endItemId !== after.endItemId;
  const restyled = before.color !== after.color
    || JSON.stringify(before.style) !== JSON.stringify(after.style)
    || before.variant !== after.variant
    || before.emphasis !== after.emphasis;

  // Rebound arrows naturally adjust endpoint coordinates; treat connection as the whole intent unless relabelled.
  if (after.type === "line" && rebound && !textChanged) {
    return connectionReading(after, byId, true);
  }
  if (after.type === "stroke" && JSON.stringify(before.points) !== JSON.stringify(after.points)) {
    return strokeReading(after, allItems, byId, true);
  }

  const parts: Array<{ kind: HandoffKind; reading: string; suggestion?: string; targetIds?: string[] }> = [];

  if (textChanged) {
    const was = clip(before.text || before.title || "");
    const now = clip(after.text || after.title || "");
    parts.push({
      kind: "relabel",
      reading: was
        ? `把「${was}」改成了「${now}」，这是含义上的修正`
        : `给这个对象补了文字「${now}」`,
      suggestion: `按新的说法「${now}」调整周边标签或说明，保持一致。`,
    });
  }
  if (after.type === "line" && rebound) {
    const conn = connectionReading(after, byId, true);
    parts.push({ kind: "connect", reading: conn.reading, suggestion: conn.suggestion, targetIds: conn.targetIds });
  }
  if (resized) {
    const width = delta(before.w, after.w);
    const height = delta(before.h, after.h);
    parts.push({
      kind: "resize",
      reading: `把「${label(after)}」从 ${Math.round(before.w)}×${Math.round(before.h)} 改成了 ${Math.round(after.w)}×${Math.round(after.h)}`
        + `（${width >= 0 ? "变宽" : "变窄"}、${height >= 0 ? "变高" : "变矮"}），在强调或弱化这块内容`,
      suggestion: `检查「${label(after)}」变大后是否压住了相邻对象，必要时重新排布。`,
    });
  }
  if (moved && !(after.type === "line" && rebound)) {
    const dx = delta(before.x, after.x);
    const dy = delta(before.y, after.y);
    parts.push({
      kind: "move",
      reading: `把「${label(after)}」向${direction(dx, dy)}移动了（${dx >= 0 ? "+" : ""}${dx}, ${dy >= 0 ? "+" : ""}${dy}），这是布局偏好`,
      suggestion: `保持这个新位置，不要自动还原；如需整理，先问人是否要重排。`,
    });
  }
  if (restyled) {
    parts.push({
      kind: "restyle",
      reading: `改了「${label(after)}」的样式（颜色或强调），在突出它`,
      suggestion: `让其他对象继续保持次要，别用同样强的样式抢焦点。`,
    });
  }
  if (before.z !== after.z) {
    parts.push({
      kind: "reorder",
      reading: `调整了「${label(after)}」的层级，它现在更靠${(after.z ?? 0) > (before.z ?? 0) ? "上" : "下"}层`,
    });
  }
  /*
   * A connector's bends and caption anchor are meaning, not decoration.
   *
   * Dragging one arrow around a card leaves x/y/w/h untouched, so without this
   * the handoff reported nothing at all and the agent never learned the person
   * rerouted it.
   */
  if (JSON.stringify(before.route) !== JSON.stringify(after.route)) {
    parts.push({
      kind: "connect",
      reading: `把「${label(after)}」这条连线改成了 ${after.route?.length ?? 0} 个拐点的走线，在绕开某个对象`,
      suggestion: `保持这个走线，不要把它拉直；它绕开的地方是人特意留出来的。`,
    });
  }
  if (JSON.stringify(before.labelAt) !== JSON.stringify(after.labelAt)) {
    parts.push({
      kind: "move",
      reading: `把「${label(after)}」的标签挪到了别处，在给这条连线腾位置`,
      suggestion: `保留新的标签位置；它避开的地方是这条连线要读清的部分。`,
    });
  }

  // An edit no reader has a sentence for is still a change a person made: without
  // this the copied text hands over a count and no id to answer with.
  if (!parts.length) {
    return {
      id: after.id,
      kind: "edit",
      reading: `改了「${label(after)}」的 ${changedFields(before, after).join("、")}`,
      suggestion: "这一处没有更具体的读法；先读当前画板确认它现在是什么，再回应。",
    };
  }
  if (parts.length === 1) {
    return {
      id: after.id,
      kind: parts[0].kind,
      ...(parts[0].targetIds?.length ? { targetIds: parts[0].targetIds } : {}),
      reading: parts[0].reading,
      ...(parts[0].suggestion ? { suggestion: parts[0].suggestion } : {}),
    };
  }

  const kinds = parts.map((part) => part.kind);
  const targetIds = parts.flatMap((part) => part.targetIds ?? []);
  const combinedReading = `${parts[0].reading}；同时${parts.slice(1).map((part) => part.reading).join("；并")}`;
  const combinedSuggestion = parts.map((part) => part.suggestion).filter(Boolean).slice(0, 2).join(" ");
  return {
    id: after.id,
    kind: parts[0].kind,
    kinds,
    ...(targetIds.length ? { targetIds } : {}),
    reading: combinedReading,
    ...(combinedSuggestion ? { suggestion: combinedSuggestion } : {}),
  };
}

export function describeHandoff(
  current: SimpleBoard,
  previous: SimpleBoard | null | undefined,
  options: { removedByAi?: boolean; personTouchedIds?: ReadonlySet<string> } = {},
): BoardHandoff {
  const before = new Map((previous?.items ?? []).map((item) => [item.id, item]));
  const after = new Map(current.items.map((item) => [item.id, item]));
  const edits: HandoffEdit[] = [];
  const readings: HandoffReading[] = [];

  for (const [id, item] of after) {
    const old = before.get(id);
    if (!old) {
      const restored = item.author !== "human" && (options.personTouchedIds?.has(id) ?? false);
      if (item.author === "human" || restored) {
        edits.push({ id, change: "added", author: "human", fields: ["__new"], now: nowOf(item) });
        if (restored) {
          readings.push({
            id,
            kind: "add-note",
            reading: `把「${label(item)}」放回去了`,
            suggestion: "这是撤销，不要再删掉，除非人明确要求。",
          });
        } else if (item.type === "line") {
          readings.push(connectionReading(item, after, false));
        } else if (item.type === "stroke") {
          readings.push(strokeReading(item, current.items, after, false));
        } else {
          readings.push({
            id,
            kind: "add-note",
            reading: `新增了「${label(item)}」，是想补上一块内容`,
            suggestion: `先回应这块新内容；如果它与已有对象重叠，画的时候让开。`,
          });
        }
      }
      continue;
    }
    const fields = changedFields(old, item);
    if (!fields.length) continue;
    const restored = item.author !== "human" && (options.personTouchedIds?.has(id) ?? false);
    if (item.author === "human" || restored) {
      edits.push({ id, change: "edited", author: "human", fields, now: nowOf(item) });
      const reading = readEdit(old, item, after, current.items);
      if (reading) readings.push(reading);
    }
  }
  if (!options.removedByAi) {
    for (const [id, old] of before) {
      if (!after.has(id)) {
        edits.push({ id, change: "removed", author: "human", fields: [] });
        readings.push({
          id,
          kind: "remove",
          reading: `删掉了「${label(old)}」`,
          suggestion: `接受这个删除，不要把它画回来，除非人明确要求。`,
        });
      }
    }
  }

  readings.sort((left, right) => KIND_PRIORITY.indexOf(left.kind) - KIND_PRIORITY.indexOf(right.kind));

  const omitted = Math.max(0, edits.length - EDIT_LIMIT);
  const visible = edits.slice(0, EDIT_LIMIT);
  const needsAttention = visible.length > 0;
  const summary = needsAttention
    ? `人改动了 ${edits.length} 处：新增 ${count(edits, "added")} · 修改 ${count(edits, "edited")} · 删除 ${count(edits, "removed")}。`
    : "自上一版本以来人没有改动；画板只包含 AI 自己的变化或完全没变。";

  return {
    baseRevision: previous?.revision ?? 0,
    revision: current.revision,
    needsAttention,
    humanEdits: visible,
    omitted,
    summary,
    readings: readings.slice(0, EDIT_LIMIT),
    note: "Human-attributed final-state differences only; not a click or operation log, and never an instruction to change code.",
  };
}

function count(edits: HandoffEdit[], change: HandoffChange): number {
  return edits.filter((edit) => edit.change === change).length;
}
