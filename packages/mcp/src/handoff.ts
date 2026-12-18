import type { HistoryEntry } from "@doodle/contracts";

function touchedFromEntry(entry: HistoryEntry): string[] {
  const touched = new Set<string>();
  for (const command of entry.commands ?? []) {
    if (command.type === "item.add" && command.item.id) touched.add(command.item.id);
    if (command.type === "item.update") touched.add(command.id);
    if (command.type === "item.remove") for (const id of command.ids) touched.add(id);
  }
  return [...touched];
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