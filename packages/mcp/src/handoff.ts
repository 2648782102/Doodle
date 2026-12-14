import type { HistoryEntry } from "@doodle/contracts";

function touchedFromEntry(entry: HistoryEntry): string[] {
  if (Array.isArray((entry as { commands?: unknown }).commands)) {
    const touched = new Set<string>();
    for (const command of (entry as { commands: Array<Record<string, unknown>> }).commands) {
      if (command.type === "item.add" && typeof command.item === "object" && command.item && "id" in command.item) {
        const id = (command.item as { id?: unknown }).id;
        if (typeof id === "string") touched.add(id);
      }
      if (command.type === "item.update" && typeof command.id === "string") touched.add(command.id);
      if (command.type === "item.remove" && Array.isArray(command.ids)) {
        for (const id of command.ids) if (typeof id === "string") touched.add(id);
      }
    }
    return [...touched];
  }

  const legacy = entry as unknown as { id?: unknown; ids?: unknown; item?: { id?: unknown } };
  const touched: string[] = [];
  if (typeof legacy.id === "string") touched.push(legacy.id);
  if (Array.isArray(legacy.ids)) {
    for (const id of legacy.ids) if (typeof id === "string") touched.push(id);
  }
  if (typeof legacy.item?.id === "string") touched.push(legacy.item.id);
  return touched;
}

export function buildHandoff(history: HistoryEntry[], sinceRevision: number) {
  const changes = history.filter((entry) => entry.actor === "human" && entry.revision > sinceRevision);
  const touched = new Set<string>();
  for (const entry of changes) {
    for (const id of touchedFromEntry(entry)) touched.add(id);
  }
  return {
    sinceRevision,
    changes: changes.length,
    touched: [...touched],
    summary: changes.length
      ? `人在这段时间提交了 ${changes.length} 个意图命令`
      : "人这段时间没有改动画板",
  };
}
