import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = process.env.DOODLE_URL ?? "http://127.0.0.1:8787";
const BOARD_ID = process.env.DOODLE_BOARD ?? "default";

type ItemType = "note" | "rect" | "ellipse" | "line" | "stroke";

interface BoardItem {
  id: string;
  type: ItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
  author: "human" | "ai";
}

interface BoardState {
  id: string;
  revision: number;
  items: Record<string, BoardItem>;
  updatedAt: number;
}

type HistoryEntry = {
  type: string;
  actor: "human" | "ai";
  revision?: number;
  id?: string;
  ids?: string[];
  item?: { id?: string };
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json() as Promise<T>;
}

const point = z.object({ x: z.number(), y: z.number() });

const itemInput = z.object({
  type: z.enum(["note", "rect", "ellipse", "line", "stroke"]),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  text: z.string().default(""),
  color: z.string().default("#fde68a"),
  points: z.array(point).optional(),
});

const commandSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("item.add"),
    item: itemInput.extend({ id: z.string().optional() }),
  }),
  z.object({
    type: z.literal("item.update"),
    id: z.string(),
    patch: z
      .object({
        x: z.number(),
        y: z.number(),
        w: z.number(),
        h: z.number(),
        text: z.string(),
        color: z.string(),
      })
      .partial(),
  }),
  z.object({
    type: z.literal("item.remove"),
    ids: z.array(z.string()).min(1),
  }),
]);

const server = new McpServer({ name: "doodle-v2", version: "2.0.0" });

function toolResult(payload: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function projectState(state: BoardState, view: "summary" | "structure" | "full") {
  if (view === "summary") {
    const byType: Record<string, number> = {};
    const byAuthor: Record<string, number> = {};
    for (const item of Object.values(state.items)) {
      byType[item.type] = (byType[item.type] ?? 0) + 1;
      byAuthor[item.author] = (byAuthor[item.author] ?? 0) + 1;
    }
    return { id: state.id, revision: state.revision, itemCount: Object.keys(state.items).length, byType, byAuthor };
  }
  if (view === "structure") {
    return {
      id: state.id,
      revision: state.revision,
      items: Object.values(state.items).map((item) => ({
        id: item.id,
        type: item.type,
        x: Math.round(item.x),
        y: Math.round(item.y),
        w: Math.round(item.w),
        h: Math.round(item.h),
      })),
    };
  }
  return state;
}

function buildHandoff(history: HistoryEntry[], sinceRevision: number) {
  const changes = history.filter(
    (entry) => entry.actor === "human" && typeof entry.revision === "number" && entry.revision > sinceRevision,
  );
  const touched = new Set<string>();
  for (const entry of changes) {
    if (entry.type === "item.add" && entry.item?.id) touched.add(entry.item.id);
    if (entry.type === "item.update" && entry.id) touched.add(entry.id);
    if (entry.type === "item.remove") for (const id of entry.ids ?? []) touched.add(id);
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

server.registerTool(
  "board_get",
  {
    description: "读取画板。默认 summary 省 token；structure 看对象骨架；full 看完整状态。传 since_revision 得到人的 HANDOFF。",
    inputSchema: z.object({
      view: z.enum(["summary", "structure", "full"]).default("summary"),
      since_revision: z.number().int().min(0).optional(),
      include_image: z.boolean().default(false),
    }),
  },
  async ({ view, since_revision, include_image }) => {
    const state = await api<BoardState>(`/api/boards/${BOARD_ID}`);
    const payload: Record<string, unknown> = { board: projectState(state, view) };
    if (since_revision !== undefined) {
      const history = await api<HistoryEntry[]>(`/api/boards/${BOARD_ID}/history`);
      payload.handoff = buildHandoff(history, since_revision);
    }
    const content: Array<
      | { type: "text"; text: string }
      | { type: "image"; data: string; mimeType: string }
    > = [{ type: "text", text: JSON.stringify(payload, null, 2) }];
    if (include_image) {
      const response = await fetch(`${BASE_URL}/api/boards/${BOARD_ID}/png`);
      if (!response.ok) throw new Error(await response.text());
      const bytes = Buffer.from(await response.arrayBuffer()).toString("base64");
      content.push({ type: "image", data: bytes, mimeType: "image/png" });
    }
    return { content, structuredContent: payload };
  },
);

server.registerTool(
  "board_apply",
  {
    description:
      "批量提交意图命令。AI 不需要写 actor，默认 ai。支持 item.add / item.update / item.remove，一次最多 50 条。",
    inputSchema: z.object({
      commands: z.array(commandSchema).min(1).max(50),
    }),
  },
  async ({ commands }) => {
    const prepared = commands.map((command) => ({ ...command, actor: "ai" as const }));
    const state = await api<BoardState>(`/api/boards/${BOARD_ID}/commands`, {
      method: "POST",
      body: JSON.stringify({ commands: prepared }),
    });
    return toolResult({ revision: state.revision, applied: prepared.length });
  },
);

server.registerTool(
  "board_show",
  {
    description: "给出人查看和编辑画板的本地地址",
    inputSchema: z.object({}),
  },
  async () => {
    return toolResult({ panelUrl: `${BASE_URL}/?board=${BOARD_ID}` });
  },
);

server.registerTool(
  "board_history",
  { description: "读取画板最近的意图命令历史", inputSchema: z.object({}) },
  async () => {
    const history = await api<HistoryEntry[]>(`/api/boards/${BOARD_ID}/history`);
    return toolResult({ history });
  },
);

await server.connect(new StdioServerTransport());
