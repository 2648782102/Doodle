import type { BoardCommand, BoardItem, BoardMeta, BoardState, HistoryEntry } from "@doodle/contracts";

export const BOARD_ID = new URLSearchParams(location.search).get("board") || "default";
const API = `/api/boards/${BOARD_ID}`;

export type ApiError = Error & { code?: string };

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = payload?.ERROR_JSON;
    const cause = new Error(error?.expected ?? error?.message ?? `请求失败：${response.status}`) as ApiError;
    cause.code = error?.code;
    throw cause;
  }
  return response.json() as Promise<T>;
}

export async function fetchBoard(): Promise<BoardState> {
  return readJson(await fetch(API));
}

export async function fetchHistory(): Promise<HistoryEntry[]> {
  return readJson(await fetch(`${API}/history`));
}

export async function sendCommands(commands: BoardCommand[], expectedRevision: number): Promise<BoardState> {
  return readJson(
    await fetch(`${API}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commands, expected_revision: expectedRevision }),
    }),
  );
}

export async function fetchBoards(): Promise<BoardMeta[]> {
  return readJson(await fetch("/api/boards"));
}

export async function createBoard(name?: string): Promise<{ id: string; name: string }> {
  return readJson(
    await fetch("/api/boards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(name ? { name } : {}),
    }),
  );
}

export async function renameBoard(name: string): Promise<BoardMeta> {
  return readJson(
    await fetch(API, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  );
}

export async function deleteBoard(): Promise<void> {
  await readJson(await fetch(API, { method: "DELETE" }));
}

export const PNG_URL = `${API}/png`;
export const SVG_URL = `${API}/svg`;

export function switchBoard(id: string) {
  location.assign(`${location.pathname}?board=${encodeURIComponent(id)}`);
}

/** Import a snapshot as a brand-new board; returns the new board id. */
export async function importAsNewBoard(name: string, items: BoardItem[]): Promise<string> {
  const created = await createBoard(name.slice(0, 60) || "导入的画板");
  let revision = 0;
  const list = Object.values(items);
  for (let index = 0; index < list.length; index += 50) {
    const chunk = list.slice(index, index + 50);
    const commands: BoardCommand[] = chunk.map((item) => ({
      type: "item.add",
      actor: "human",
      item: {
        id: item.id,
        type: item.type,
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        text: item.text,
        color: item.color,
        ...(item.kind ? { kind: item.kind } : {}),
        ...(item.relation ? { relation: item.relation } : {}),
        ...(item.points ? { points: item.points } : {}),
        ...(item.startItemId ? { startItemId: item.startItemId } : {}),
        ...(item.endItemId ? { endItemId: item.endItemId } : {}),
        ...(item.startSide ? { startSide: item.startSide } : {}),
        ...(item.endSide ? { endSide: item.endSide } : {}),
        ...(item.ports ? { ports: item.ports } : {}),
        ...(item.fromPortId ? { fromPortId: item.fromPortId } : {}),
        ...(item.toPortId ? { toPortId: item.toPortId } : {}),
        ...(item.route ? { route: item.route } : {}),
        ...(item.routeMode ? { routeMode: item.routeMode } : {}),
        ...(item.z !== undefined ? { z: item.z } : {}),
        ...(item.fontSize !== undefined ? { fontSize: item.fontSize } : {}),
        ...(item.locked ? { locked: true } : {}),
      },
    }));
    const state = await readJson<BoardState>(
      await fetch(`/api/boards/${created.id}/commands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commands, expected_revision: revision }),
      }),
    );
    revision = state.revision;
  }
  return created.id;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function downloadRemote(url: string, filename: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`导出失败：${response.status}`);
  downloadBlob(await response.blob(), filename);
}