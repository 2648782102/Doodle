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

export interface HumanDeltaBoard {
  id?: string;
  title?: string;
  revision: number;
  updatedAt?: string;
  items: BoardItem[];
}

export interface HumanDeltaMessage {
  /** False when the person has not changed anything since the baseline. */
  needsAttention: boolean;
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
 * What to tell the agent about the person's changes since `baseline`.
 *
 * `baseline` is the board when this page opened, or the board at the last
 * successful send. It is not "everything currently on the board".
 */
export function humanDeltaMessage(current: HumanDeltaBoard, baseline: HumanDeltaBoard | null): HumanDeltaMessage {
  const handoff = describeHandoff(asBoard(current), baseline ? asBoard(baseline) : null);
  if (!handoff.needsAttention) {
    return {
      needsAttention: false,
      text: `Doodle：自这次打开以来没有新的人为改动。当前 rev ${current.revision}。`,
    };
  }
  const readings = handoff.readings.map((reading) => `- ${reading.reading}`);
  const lines = [
    `我改了 Doodle 画板（rev ${handoff.baseRevision} → rev ${handoff.revision}）。`,
    handoff.summary,
    ...readings,
    ...(handoff.omitted > 0 ? [`另有 ${handoff.omitted} 处没有列在这里。`] : []),
    "请先回应这些改动，不要整板重画。",
  ];
  let text = lines.join("\n");
  if (text.length > MESSAGE_LIMIT) text = `${text.slice(0, MESSAGE_LIMIT - 1)}…`;
  return { needsAttention: true, text };
}
