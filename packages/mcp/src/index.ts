import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  commandsSchema,
  DIAGRAM_LAYOUTS,
  diagramInputSchema,
  itemCommandsSchema,
  VIEW_LEVELS,
  type BoardCommand,
} from "@doodle/contracts";
import {
  boardCreate,
  boardGet,
  boardGuide,
  boardHistory,
  boardList,
  boardRename,
  boardRevert,
  boardSchema,
  compareLayouts,
  createClient,
  argumentIssues,
  droppedKeys,
  errorPayload,
  submitCommands,
  type ToolOutput,
} from "./tools.js";

const BASE_URL = process.env.DOODLE_URL ?? "http://127.0.0.1:8787";
const BOARD_ID = process.env.DOODLE_BOARD ?? "default";
const api = createClient(BASE_URL);

function toResult(output: ToolOutput) {
  const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
    { type: "text", text: JSON.stringify(output.payload, null, 2) },
  ];
  if (output.image) content.push({ type: "image", data: output.image.base64, mimeType: output.image.mimeType });
  for (const image of output.images ?? []) content.push({ type: "image", data: image.base64, mimeType: image.mimeType });
  return { content, structuredContent: output.payload };
}

async function safe(run: () => Promise<ToolOutput>) {
  try {
    return toResult(await run());
  } catch (error) {
    return toResult({ payload: { ERROR_JSON: errorPayload(error) } });
  }
}

const boardParam = z.string().optional().describe(`target board id; defaults to DOODLE_BOARD (${BOARD_ID})`);

// The MCP SDK rejects bad arguments before our handler runs (plain-text error). For the command
// tools we advertise the fields loosely and validate here, so callers get repairable ERROR_JSON.
const looseDiagramArgs = z
  .object({
    diagram: z.any().describe("diagram payload: nodes[{id,label,kind,shape,group,role}] · edges[{from,to,relation,style,label,arrow,marker}] · layout(flow|timeline|compare|architecture|tiers|usecase) · detail(full|overview) · groups · groupOrder · nodeOrder · lanes · equalFrames · alignColumns · legend — see board_guide"),
    expected_revision: z.any().optional().describe("optional; omitted = current revision"),
    replace: z.any().optional().describe("true = clear the board first"),
    dry_run: z.any().optional().describe("true = preview only"),
    include_image: z.any().optional().describe("attach the rendered PNG after a successful write"),
    try_layouts: z.any().optional().describe("array of layouts to compare (dry run)"),
    board: z.any().optional().describe("target board id"),
  })
  .passthrough();

const diagramArgs = z.object({
  diagram: diagramInputSchema,
  expected_revision: z.number().int().min(0).optional(),
  replace: z.boolean().default(false),
  dry_run: z.boolean().default(false),
  include_image: z.boolean().default(false),
  try_layouts: z.array(z.enum(DIAGRAM_LAYOUTS)).max(4).optional(),
  board: z.string().optional(),
}).strict();

const looseEditArgs = z
  .object({
    commands: z.any().describe("1-50 item commands: item.add{item:{id,type,x,y,w,h,text,color,...}} · item.update{id,patch} · item.remove{ids}"),
    expected_revision: z.any().optional(),
    dry_run: z.any().optional(),
    include_image: z.any().optional(),
    board: z.any().optional(),
  })
  .passthrough();

const editArgs = z.object({
  commands: itemCommandsSchema,
  expected_revision: z.number().int().min(0).optional(),
  dry_run: z.boolean().default(false),
  include_image: z.boolean().default(false),
  board: z.string().optional(),
}).strict();

const looseApplyArgs = z
  .object({
    commands: z.any().describe("1-50 commands: diagram + item.add/update/remove"),
    expected_revision: z.any().optional(),
    replace: z.any().optional(),
    dry_run: z.any().optional(),
    include_image: z.any().optional(),
    board: z.any().optional(),
  })
  .passthrough();

const applyArgs = z.object({
  commands: commandsSchema,
  expected_revision: z.number().int().min(0).optional(),
  replace: z.boolean().default(false),
  dry_run: z.boolean().default(false),
  include_image: z.boolean().default(false),
  board: z.string().optional(),
}).strict();

const server = new McpServer({ name: "doodle", version: "3.0.0" });

server.registerTool(
  "board_guide",
  {
    description: "制图规范与最小示例（带 id / appliesTo，可按场景筛）。首次画图先读它；需要精确字段、枚举与上限时用 board_schema。",
    inputSchema: z.object({}),
  },
  async () => toResult(boardGuide()),
);

server.registerTool(
  "board_schema",
  {
    description: "机器可读契约：枚举词表、限制值与 JSON Schema（由同一份 zod 生成，不会与实现漂移）。不确定字段/枚举/上限时查它。",
    inputSchema: z.object({}),
  },
  async () => toResult(boardSchema()),
);

server.registerTool(
  "board_get",
  {
    description: "读取画板。view: summary(默认,省token) / structure(骨架) / full；since_revision 拿人的 HANDOFF；include_image 附 PNG 成图。",
    inputSchema: z.object({
      view: z.enum(VIEW_LEVELS).default("summary"),
      since_revision: z.number().int().min(0).optional(),
      include_image: z.boolean().default(false),
      board: boardParam,
    }),
  },
  async ({ view, since_revision, include_image, board }) =>
    safe(() => boardGet(api, BASE_URL, board ?? BOARD_ID, { view, since_revision, include_image })),
);

server.registerTool(
  "board_diagram",
  {
    description:
      "用结构化 diagram 生成整张图（推荐入口）。版式/线型/角色规范见 board_guide。expected_revision 省略时自动取当前 revision；replace:true 先清空画板再画（整图重画）；dry_run:true 只预览不落盘，返回 PREVIEW_JSON {mode, metrics, diagnosis, touched} + 预览图。正式提交返回 CHANGE_JSON / DIAGNOSIS_JSON / METRICS_JSON。",
    inputSchema: looseDiagramArgs,
  },
  async (args) => {
    const parsed = diagramArgs.safeParse(args);
    if (!parsed.success) return toResult({ payload: { ERROR_JSON: argumentIssues(parsed.error, args) } });
    const { diagram, expected_revision, replace, dry_run, include_image, try_layouts, board } = parsed.data;
    const ignoredFields = droppedKeys(args, parsed.data, "arguments");
    return safe(() =>
      try_layouts?.length
        ? compareLayouts(api, board ?? BOARD_ID, diagram as unknown as Record<string, unknown>, try_layouts)
        : submitCommands(api, board ?? BOARD_ID, {
            commands: [{ type: "diagram", actor: "ai", diagram } as BoardCommand],
            expected_revision,
            replace,
            dry_run,
            include_image,
            ignoredFields,
          }),
    );
  },
);

server.registerTool(
  "board_edit",
  {
    description: "精修：item.add / item.update / item.remove 批量命令（1-50 条）。expected_revision 省略时自动取当前 revision；dry_run 预览不落盘，同样返回 metrics + diagnosis + 预览图（手工改 route 后用它验证交叉数）。",
    inputSchema: looseEditArgs,
  },
  async (args) => {
    const parsed = editArgs.safeParse(args);
    if (!parsed.success) return toResult({ payload: { ERROR_JSON: argumentIssues(parsed.error, args) } });
    const { commands, expected_revision, dry_run, include_image, board } = parsed.data;
    const ignoredFields = droppedKeys(args, parsed.data, "arguments");
    return safe(() =>
      submitCommands(api, board ?? BOARD_ID, {
        commands: commands as BoardCommand[],
        expected_revision,
        dry_run,
        include_image,
        ignoredFields,
      }),
    );
  },
);

server.registerTool(
  "board_apply",
  {
    description:
      "通用批量提交（diagram + item 命令混合，1-50 条）。优先用 board_diagram / board_edit；本工具用于需要混合命令的场合。expected_revision 省略时自动取当前 revision；replace / dry_run 语义同 board_diagram。",
    inputSchema: looseApplyArgs,
  },
  async (args) => {
    const parsed = applyArgs.safeParse(args);
    if (!parsed.success) return toResult({ payload: { ERROR_JSON: argumentIssues(parsed.error, args) } });
    const { commands, expected_revision, replace, dry_run, include_image, board } = parsed.data;
    const ignoredFields = droppedKeys(args, parsed.data, "arguments");
    return safe(() =>
      submitCommands(api, board ?? BOARD_ID, {
        commands: commands as BoardCommand[],
        expected_revision,
        replace,
        dry_run,
        include_image,
        ignoredFields,
      }),
    );
  },
);

server.registerTool(
  "board_revert",
  {
    description: "把画板回滚到某个历史 revision（0 = 空板）。用于画错时撤销；事件日志不完整时返回 HISTORY_INCOMPLETE。",
    inputSchema: z.object({ revision: z.number().int().min(0), expected_revision: z.number().int().min(0).optional().describe("optional optimistic lock"), board: boardParam }),
  },
  async ({ revision, expected_revision, board }) => safe(() => boardRevert(api, board ?? BOARD_ID, revision, expected_revision)),
);

server.registerTool(
  "board_show",
  { description: "给出人查看和编辑画板的本地地址", inputSchema: z.object({ board: boardParam }) },
  async ({ board }) =>
    safe(async () => {
      const id = board ?? BOARD_ID;
      await api.get(`/api/boards/${id}`);
      return { payload: { panelUrl: `${BASE_URL}/?board=${id}` } };
    }),
);

server.registerTool(
  "board_history",
  { description: "读取画板最近的意图命令历史", inputSchema: z.object({ board: boardParam }) },
  async ({ board }) => safe(() => boardHistory(api, board ?? BOARD_ID)),
);

server.registerTool(
  "board_list",
  { description: "列出服务器上的所有画板（id、名称、对象数、revision、更新时间），按最近更新排序。", inputSchema: z.object({}) },
  async () => safe(() => boardList(api)),
);

server.registerTool(
  "board_create",
  {
    description: "创建新画板，返回 {id, name, panelUrl}。之后在 board_diagram / board_get 等工具传 board=<id> 即可直接操作新画板（无需重启 MCP）。",
    inputSchema: z.object({ name: z.string().max(60).optional() }),
  },
  async ({ name }) => safe(() => boardCreate(api, BASE_URL, name)),
);

server.registerTool(
  "board_rename",
  { description: "重命名画板。name 需为 1-60 个字符。", inputSchema: z.object({ name: z.string(), board: boardParam }) },
  async ({ name, board }) => safe(() => boardRename(api, board ?? BOARD_ID, name)),
);

await server.connect(new StdioServerTransport());
