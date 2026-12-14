import type { BoardCommand } from "./types.js";

export interface Handoff {
  actor: "human" | "ai";
  commands: number;
  summary: string;
  touched: string[];
}

export function describeHandoff(commands: BoardCommand[]): Handoff {
  const human = commands.filter((command) => command.actor === "human");
  const touched = new Set<string>();
  for (const command of commands) {
    if (command.type === "item.add" && command.item.id) touched.add(command.item.id);
    if (command.type === "item.update" || command.type === "item.remove") {
      for (const id of command.type === "item.remove" ? command.ids : [command.id]) touched.add(id);
    }
  }
  return {
    actor: human.length ? "human" : "ai",
    commands: commands.length,
    summary: human.length
      ? `人提交了 ${human.length} 个意图命令`
      : `AI 提交了 ${commands.length} 个意图命令`,
    touched: [...touched],
  };
}
