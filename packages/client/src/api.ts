import type { BoardCommand, BoardState, HistoryEntry } from "@doodle/contracts";

export const BOARD_ID = new URLSearchParams(location.search).get("board") || "default";
const API = `/api/boards/${BOARD_ID}`;

export async function fetchBoard(): Promise<BoardState> {
  const response = await fetch(API);
  if (!response.ok) throw new Error(`加载画板失败：${response.status}`);
  return response.json();
}

export async function fetchHistory(): Promise<HistoryEntry[]> {
  const response = await fetch(`${API}/history`);
  if (!response.ok) throw new Error(`加载历史失败：${response.status}`);
  return response.json();
}

export async function sendCommand(command: BoardCommand): Promise<BoardState> {
  return sendCommands([command]);
}

export async function sendCommands(commands: BoardCommand[]): Promise<BoardState> {
  const response = await fetch(`${API}/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commands }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload?.ERROR_JSON?.message ?? `写入失败：${response.status}`);
  }
  return response.json();
}
