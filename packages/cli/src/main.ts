#!/usr/bin/env node
import fs from "node:fs/promises";

const BASE_URL = (process.env.DOODLE_URL ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const DEFAULT_BOARD = process.env.DOODLE_BOARD ?? "default";

interface BoardMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  itemCount: number;
}

interface BoardItem {
  type: string;
  [key: string]: unknown;
}

interface BoardState {
  id: string;
  name?: string;
  revision: number;
  items: Record<string, BoardItem>;
  updatedAt: number;
}

const HELP = `Doodle CLI — 本地人机协作画板

用法:
  doodle boards                          列出所有画板 (id/名称/对象数/revision)
  doodle new <name>                      创建画板并打印 id 与面板地址
  doodle get [board] [--full]            查看画板摘要；--full 输出完整 JSON
  doodle apply <commands.json> [--board id]
                                         提交命令批 ({commands, expected_revision?})
  doodle png <board> <out.png>           下载画板 PNG 到文件
  doodle help                            显示本帮助

环境:
  DOODLE_URL    服务器地址 (默认 http://127.0.0.1:8787)
  DOODLE_BOARD  缺省画板 id (默认 default)
`;

function fail(payload: unknown): never {
  console.error(JSON.stringify({ ERROR_JSON: payload }, null, 2));
  process.exit(1);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch (error) {
    fail({
      code: "SERVER_UNREACHABLE",
      path: "DOODLE_URL",
      expected: `a running Doodle server at ${BASE_URL}`,
      fix: "start the server (pnpm start) or set DOODLE_URL",
      cause: String(error),
    });
  }
  if (!response.ok) {
    const text = await response.text();
    try {
      const payload = JSON.parse(text) as { ERROR_JSON?: unknown };
      fail(payload.ERROR_JSON ?? payload);
    } catch (error) {
      if (error instanceof SyntaxError) fail({ code: "HTTP_ERROR", status: response.status, body: text });
      throw error;
    }
  }
  return response.json() as Promise<T>;
}

function summary(state: BoardState) {
  const byType: Record<string, number> = {};
  for (const item of Object.values(state.items)) {
    byType[item.type] = (byType[item.type] ?? 0) + 1;
  }
  return {
    id: state.id,
    name: state.name ?? state.id,
    revision: state.revision,
    itemCount: Object.keys(state.items).length,
    byType,
  };
}

async function cmdBoards(): Promise<void> {
  const boards = await api<BoardMeta[]>("/api/boards");
  if (!boards.length) {
    console.log("(没有画板；用 doodle new <name> 创建一个)");
    return;
  }
  for (const board of boards) {
    console.log(`${board.id}\t${board.name}\titems=${board.itemCount}\trev=${board.revision}`);
  }
}

async function cmdNew(name: string | undefined): Promise<void> {
  if (!name) fail({ code: "MISSING_NAME", path: "name", expected: "a board name", fix: "doodle new <name>" });
  const created = await api<{ id: string; name: string }>("/api/boards", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  console.log(`id: ${created.id}`);
  console.log(`name: ${created.name}`);
  console.log(`panel: ${BASE_URL}/?board=${created.id}`);
}

async function cmdGet(args: string[]): Promise<void> {
  const full = args.includes("--full");
  const board = args.find((arg) => !arg.startsWith("--")) ?? DEFAULT_BOARD;
  const state = await api<BoardState>(`/api/boards/${encodeURIComponent(board)}`);
  console.log(JSON.stringify(full ? state : summary(state), null, 2));
}

async function cmdApply(args: string[]): Promise<void> {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    fail({ code: "MISSING_FILE", path: "commands.json", expected: "a JSON file path", fix: "doodle apply <commands.json> [--board id]" });
  }
  const boardFlag = args.indexOf("--board");
  const board = boardFlag >= 0 ? args[boardFlag + 1] : DEFAULT_BOARD;
  if (!board) fail({ code: "MISSING_BOARD", path: "--board", expected: "a board id", fix: "doodle apply <file> --board <id>" });

  let payload: { commands?: unknown; expected_revision?: number };
  try {
    const text = (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "");
    payload = JSON.parse(text) as typeof payload;
  } catch (error) {
    fail({ code: "FILE_READ_ERROR", path: file, expected: "readable JSON {commands, expected_revision?}", fix: String(error) });
  }
  if (!payload || !Array.isArray(payload.commands)) {
    fail({ code: "INVALID_FILE", path: file, expected: "{commands: [...], expected_revision?: number}", fix: "wrap your command array in {\"commands\": [...]}" });
  }

  let expectedRevision = payload.expected_revision;
  if (expectedRevision === undefined) {
    const state = await api<BoardState>(`/api/boards/${encodeURIComponent(board)}`);
    expectedRevision = state.revision;
  }
  const result = await api<BoardState & { diagnosis?: unknown[]; touched?: string[] }>(
    `/api/boards/${encodeURIComponent(board)}/commands`,
    { method: "POST", body: JSON.stringify({ commands: payload.commands, expected_revision: expectedRevision }) },
  );
  console.log(JSON.stringify(result, null, 2));
}

async function cmdPng(args: string[]): Promise<void> {
  const [board, out] = args.filter((arg) => !arg.startsWith("--"));
  if (!board || !out) {
    fail({ code: "MISSING_ARGS", path: "png", expected: "<board> <out.png>", fix: "doodle png <board> <out.png>" });
  }
  const response = await fetch(`${BASE_URL}/api/boards/${encodeURIComponent(board)}/png`);
  if (!response.ok) {
    const text = await response.text();
    try {
      fail((JSON.parse(text) as { ERROR_JSON?: unknown }).ERROR_JSON ?? { code: "HTTP_ERROR", status: response.status });
    } catch (error) {
      if (error instanceof SyntaxError) fail({ code: "HTTP_ERROR", status: response.status, body: text });
      throw error;
    }
  }
  await fs.writeFile(out, Buffer.from(await response.arrayBuffer()));
  console.log(`saved ${out}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case "boards":
      return cmdBoards();
    case "new":
      return cmdNew(args.find((arg) => !arg.startsWith("--")));
    case "get":
      return cmdGet(args);
    case "apply":
      return cmdApply(args);
    case "png":
      return cmdPng(args);
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;
    default:
      console.error(`未知命令: ${command}\n`);
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});