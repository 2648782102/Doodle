import type { BoardCommand, BoardState, HistoryEntry } from "@doodle/contracts";

export const BOARD_ID = new URLSearchParams(location.search).get("board") || "default";
const API = `/api/boards/${BOARD_ID}`;

export async function fetchBoard(): Promise<BoardState> {
  return fetch(API).then((response) => response.json());
}

export async function fetchHistory(): Promise<HistoryEntry[]> {
  return fetch(`${API}/history`).then((response) => response.json());
}

export async function sendCommand(command: BoardCommand): Promise<BoardState> {
  return fetch(`${API}/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
  }).then((response) => response.json());
}
