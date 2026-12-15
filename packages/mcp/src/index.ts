import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  commandsSchema,
  VIEW_LEVELS,
  type BoardMeta,
  type BoardState,
  type HistoryEntry,
} from "@doodle/contracts";
import { buildHandoff } from "./handoff.js";

const BASE_URL = process.env.DOODLE_URL ?? "http://127.0.0.1:8787";
const BOARD_ID = process.env.DOODLE_BOARD ?? "default";

class DoodleApiError extends Error {
  payload: unknown;
  constructor(payload: unknown) {
    super("Doodle API error");
    this.payload = payload;
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    const text = await response.text();
    let payload: unknown = { error: text };
    try {
      payload = JSON.parse(text);
    } catch {
      // keep plain text
    }
    throw new DoodleApiError(payload);
  }
  return response.json() as Promise<T>;
}

function errorPayload(error: unknown): unknown {
  if (!(error instanceof DoodleApiError)) {
    return { code: "UNKNOWN_ERROR", message: String(error) };
  }
  const payload = error.payload as { ERROR_JSON?: unknown } | undefined;
  return payload?.ERROR_JSON ?? error.payload;
}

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

const server = new McpServer({ name: "doodle", version: "2.0.0" });

server.registerTool(
  "board_get",
  {
    description: "读取画板。默认 summary 省 token；structure 看对象骨架；full 看完整状态。传 since_revision 得到人的 HANDOFF。",
    inputSchema: z.object({
      view: z.enum(VIEW_LEVELS).default("summary"),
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
      const base64 = Buffer.from(await response.arrayBuffer()).toString("base64");
      content.push({ type: "image", data: base64, mimeType: "image/png" });
    }
    return { content, structuredContent: payload };
  },
);

server.registerTool(
  "board_apply",
  {
    description:
      "批量提交意图命令。优先用 diagram 表达结构：声明 groups 划分子系统容器、title/description 写标题与范围、node.role 标架构角色(service/module/store/gate/client)、edge.style 区分实线调用与虚线数据流(虚线箭头必须沿真实流向)。汇报级架构图用 layout=tiers + detail=overview(横向分层条带+组间聚合流, 线少层清)；组件级细节图用 layout=architecture + detail=full(Sugiyama 分层+dummy 链布线)。引擎自动减交叉、避障、按词换行自适应尺寸、生成图例。item.add/update 用于精修。expected_revision 来自 board_get，防止覆盖人的新改动。返回 CHANGE_JSON 和 DIAGNOSIS_JSON(LINE_CROSSING/EDGE_THROUGH_NODE 真实几何诊断+itemIds，据此布局级迭代)；失败返回可修复 ERROR_JSON。AI 不需要写 actor，默认 ai。",
    inputSchema: z.object({
      commands: commandsSchema,
      expected_revision: z.number().int().min(0),
    }),
  },
  async ({ commands, expected_revision }) => {
    try {
      const state = await api<BoardState & { diagnosis?: unknown[] }>(`/api/boards/${BOARD_ID}/commands`, {
        method: "POST",
        body: JSON.stringify({ commands, expected_revision }),
      });
      return toolResult({
        CHANGE_JSON: { revision: state.revision, applied: commands.length },
        DIAGNOSIS_JSON: state.diagnosis ?? [],
      });
    } catch (error) {
      return toolResult({ ERROR_JSON: errorPayload(error) });
    }
  },
);

server.registerTool(
  "board_show",
  { description: "给出人查看和编辑画板的本地地址", inputSchema: z.object({}) },
  async () => toolResult({ panelUrl: `${BASE_URL}/?board=${BOARD_ID}` }),
);

server.registerTool(
  "board_history",
  { description: "读取画板最近的意图命令历史", inputSchema: z.object({}) },
  async () => toolResult({ history: await api<HistoryEntry[]>(`/api/boards/${BOARD_ID}/history`) }),
);

server.registerTool(
  "board_list",
  { description: "列出服务器上的所有画板（id、名称、对象数、revision、更新时间），按最近更新排序。", inputSchema: z.object({}) },
  async () => {
    try {
      return toolResult({ boards: await api<BoardMeta[]>("/api/boards") });
    } catch (error) {
      return toolResult({ ERROR_JSON: errorPayload(error) });
    }
  },
);

server.registerTool(
  "board_create",
  {
    description:
      "创建新画板，返回 {id, name, panelUrl}。注意：本 MCP 进程的目标画板由 DOODLE_BOARD 环境变量决定（当前 " +
      BOARD_ID +
      "）；要操作新画板，请用 DOODLE_BOARD=<新id> 重启/配置 MCP 服务器。",
    inputSchema: z.object({ name: z.string().optional() }),
  },
  async ({ name }) => {
    try {
      const created = await api<{ id: string; name: string }>("/api/boards", {
        method: "POST",
        body: JSON.stringify(name === undefined ? {} : { name }),
      });
      return toolResult({ id: created.id, name: created.name, panelUrl: `${BASE_URL}/?board=${created.id}` });
    } catch (error) {
      return toolResult({ ERROR_JSON: errorPayload(error) });
    }
  },
);

server.registerTool(
  "board_rename",
  { description: "重命名当前画板（DOODLE_BOARD 指定的画板）。name 需为 1-60 个字符。", inputSchema: z.object({ name: z.string() }) },
  async ({ name }) => {
    try {
      const meta = await api<BoardMeta>(`/api/boards/${BOARD_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      return toolResult({ id: meta.id, name: meta.name });
    } catch (error) {
      return toolResult({ ERROR_JSON: errorPayload(error) });
    }
  },
);

await server.connect(new StdioServerTransport());
