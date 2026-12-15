import type { BoardCommand, BoardItem, BoardItems } from "@doodle/contracts";

type ItemPatch = Partial<Pick<BoardItem, "x" | "y" | "w" | "h" | "text" | "color" | "kind" | "relation" | "points">>;

function patchFrom(item: BoardItem): ItemPatch {
  return {
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    text: item.text,
    color: item.color,
    ...(item.kind ? { kind: item.kind } : {}),
    ...(item.relation ? { relation: item.relation } : {}),
    ...(item.points ? { points: item.points } : {}),
  };
}

function itemInputFrom(item: BoardItem): Omit<BoardItem, "id" | "createdAt" | "updatedAt" | "author"> {
  return {
    type: item.type,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    text: item.text,
    color: item.color,
    ...(item.kind ? { kind: item.kind } : {}),
    ...(item.relation ? { relation: item.relation } : {}),
    ...(item.startItemId ? { startItemId: item.startItemId } : {}),
    ...(item.endItemId ? { endItemId: item.endItemId } : {}),
    ...(item.points ? { points: item.points } : {}),
  };
}

/** Compute commands that restore `before` from `after`. */
export function inverseCommands(before: BoardItems, after: BoardItems): BoardCommand[] {
  const inverse: BoardCommand[] = [];

  for (const [id, item] of Object.entries(after)) {
    const previous = before[id];
    if (!previous) {
      inverse.push({ type: "item.remove", actor: "human", ids: [id] });
    } else if (JSON.stringify(previous) !== JSON.stringify(item)) {
      inverse.push({ type: "item.update", actor: "human", id, patch: patchFrom(previous) });
    }
  }

  for (const [id, item] of Object.entries(before)) {
    if (!after[id]) {
      inverse.push({
        type: "item.add",
        actor: "human",
        item: { id, ...itemInputFrom(item) },
      });
    }
  }

  return inverse;
}

export interface HandoffItem {
  id: string;
  revision: number;
  action: "新增" | "修改" | "删除";
  text: string;
}

function describeUpdate(command: Extract<BoardCommand, { type: "item.update" }>): string {
  const patch = command.patch;
  if (patch.text !== undefined) return `改文字为「${patch.text}」`;
  if (patch.x !== undefined || patch.y !== undefined) return "移动了位置";
  if (patch.w !== undefined || patch.h !== undefined) return "调整了大小";
  if (patch.kind !== undefined) return "改了节点类型";
  if (patch.relation !== undefined) return "改了连线关系";
  if (patch.color !== undefined) return "改了颜色";
  if (patch.points !== undefined) return "调整了手绘笔迹";
  return "修改了对象";
}

export function humanHandoff(history: Array<{ actor: string; revision: number; commands: BoardCommand[] }>): HandoffItem[] {
  const items: HandoffItem[] = [];
  for (const entry of history) {
    if (entry.actor !== "human") continue;
    for (const command of entry.commands) {
      if (command.type === "item.add") {
        items.push({
          id: command.item.id ?? "",
          revision: entry.revision,
          action: "新增",
          text: command.item.text || command.item.kind || "对象",
        });
      } else if (command.type === "item.update") {
        items.push({
          id: command.id,
          revision: entry.revision,
          action: "修改",
          text: describeUpdate(command),
        });
      } else if (command.type === "item.remove") {
        for (const id of command.ids) {
          items.push({ id, revision: entry.revision, action: "删除", text: id });
        }
      }
    }
  }
  return items.slice(-12).reverse();
}
