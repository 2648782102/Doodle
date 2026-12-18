import type { BoardCommand, BoardMeta, BoardState, HistoryEntry } from "@doodle/contracts";
import { CONTRACT_VERSION, schemaBundle } from "@doodle/contracts";
import type { z } from "zod";
import { buildHandoff } from "./handoff.js";

export interface DoodleApiErrorPayload {
  code: string;
  path?: string;
  expected?: string;
  fix?: string;
  issues?: Array<{ path: string; expected: string }>;
}

export class DoodleApiError extends Error {
  payload: unknown;
  constructor(payload: unknown) {
    super("Doodle API error");
    this.payload = payload;
  }
}

export interface DoodleApi {
  baseUrl?: string;
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  patch<T>(path: string, body: unknown): Promise<T>;
}

export function createClient(baseUrl: string): DoodleApi {
  const call = async <T>(path: string, init?: RequestInit): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      });
    } catch (error) {
      throw new DoodleApiError({
        ERROR_JSON: {
          code: "BACKEND_UNAVAILABLE",
          path: "DOODLE_URL",
          expected: `a reachable Doodle server at ${baseUrl}`,
          fix: "start the server (node packages/server/dist/main.js) and retry",
          received: error instanceof Error ? error.message : String(error),
        },
      });
    }
    const text = await response.text();
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text };
    }
    if (!response.ok) throw new DoodleApiError(payload);
    return payload as T;
  };
  return {
    baseUrl,
    get: (path) => call(path),
    post: (path, body) => call(path, { method: "POST", body: JSON.stringify(body) }),
    patch: (path, body) => call(path, { method: "PATCH", body: JSON.stringify(body) }),
  };
}

export interface ToolOutput {
  payload: Record<string, unknown>;
  image?: { base64: string; mimeType: string };
  images?: Array<{ base64: string; mimeType: string }>;
}

export function errorPayload(error: unknown): DoodleApiErrorPayload {
  if (!(error instanceof DoodleApiError)) return { code: "UNKNOWN_ERROR", expected: String(error) };
  const payload = error.payload as { ERROR_JSON?: DoodleApiErrorPayload } | undefined;
  if (payload?.ERROR_JSON) return payload.ERROR_JSON;
  const raw = error.payload as { statusCode?: number } | undefined;
  return {
    code: "BACKEND_ERROR",
    path: "server",
    expected: "a successful response from the Doodle server",
    fix: "retry; if it persists, check the server log",
    ...(raw?.statusCode ? { received: `HTTP ${raw.statusCode}` } : {}),
  };
}

/** Keys the argument schema dropped, so typos inside commands are visible instead of silent. */
export function droppedKeys(raw: unknown, parsed: unknown, path: string, out: string[] = []): string[] {
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    raw.forEach((entry, index) => droppedKeys(entry, parsed[index], `${path}[${index}]`, out));
    return out;
  }
  if (raw && parsed && typeof raw === "object" && typeof parsed === "object") {
    const rawObject = raw as Record<string, unknown>;
    const parsedObject = parsed as Record<string, unknown>;
    for (const key of Object.keys(rawObject)) {
      if (!(key in parsedObject)) out.push(`${path}.${key}`);
      else droppedKeys(rawObject[key], parsedObject[key], `${path}.${key}`, out);
    }
  }
  return out;
}

/** Turn a zod failure into the same repairable ERROR_JSON the server uses. */
export function argumentIssues(error: z.ZodError, raw: unknown, prefix = "arguments"): DoodleApiErrorPayload {
  const issues = error.issues.slice(0, 5).map((issue) => {
    let received: string | undefined;
    try {
      let cursor: unknown = raw;
      for (const key of issue.path) {
        if (cursor === null || typeof cursor !== "object") {
          cursor = undefined;
          break;
        }
        cursor = (cursor as Record<string, unknown>)[String(key)];
      }
      if (cursor !== undefined) received = JSON.stringify(cursor)?.slice(0, 120);
    } catch {
      received = undefined;
    }
    return {
      path: [prefix, ...issue.path.map(String)].join("."),
      expected: issue.message,
      code: String(issue.code),
      ...(received ? { received } : {}),
    };
  });
  const first = issues[0];
  return {
    code: first?.code ?? "INVALID_ARGUMENTS",
    path: first?.path ?? prefix,
    expected: first?.expected ?? "valid arguments",
    fix: "fix the fields at the listed paths and resend",
    ...(first?.received ? { received: first.received } : {}),
    issues,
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

export async function boardGet(
  api: DoodleApi,
  baseUrl: string,
  board: string,
  params: { view?: "summary" | "structure" | "full"; since_revision?: number; include_image?: boolean },
): Promise<ToolOutput> {
  const state = await api.get<BoardState>(`/api/boards/${board}`);
  const payload: Record<string, unknown> = { board: projectState(state, params.view ?? "summary") };
  if (params.since_revision !== undefined) {
    const history = await api.get<HistoryEntry[]>(`/api/boards/${board}/history`);
    payload.handoff = buildHandoff(history, params.since_revision);
  }
  if (params.include_image) {
    const response = await fetch(`${baseUrl}/api/boards/${board}/png`);
    if (!response.ok) throw new DoodleApiError({ ERROR_JSON: { code: "EXPORT_FAILED", expected: `png ${response.status}` } });
    const base64 = Buffer.from(await response.arrayBuffer()).toString("base64");
    return { payload, image: { base64, mimeType: "image/png" } };
  }
  return { payload };
}

async function currentRevision(api: DoodleApi, board: string): Promise<number> {
  const state = await api.get<BoardState>(`/api/boards/${board}`);
  return state.revision;
}

interface SubmitParams {
  commands: BoardCommand[];
  expected_revision?: number;
  dry_run?: boolean;
  replace?: boolean;
  include_image?: boolean;
  ignoredFields?: string[];
}

interface CommandsResponse {
  revision?: number;
  dryRun?: boolean;
  touched?: string[];
  diagnosis?: unknown[];
  metrics?: unknown;
  quality?: unknown;
  view?: { aggregated?: boolean };
  ignoredFields?: string[];
  image?: { base64: string; mimeType: string };
}

export async function submitCommands(api: DoodleApi, board: string, params: SubmitParams): Promise<ToolOutput> {
  let commands = params.commands;
  if (params.replace) {
    const state = await api.get<BoardState>(`/api/boards/${board}`);
    const ids = Object.keys(state.items);
    if (ids.length) commands = [{ type: "item.remove", actor: "ai", ids }, ...commands];
  }
  const expected = params.expected_revision ?? (await currentRevision(api, board));
  const response = await api.post<CommandsResponse>(`/api/boards/${board}/commands`, {
    commands,
    expected_revision: expected,
    ...(params.dry_run ? { dry_run: true } : {}),
  });
  if (response.dryRun) {
    return {
      payload: {
        PREVIEW_JSON: {
          dryRun: true,
          mode: params.replace ? "replace" : "merge",
          metrics: response.metrics ?? null,
          diagnosis: response.diagnosis ?? [],
          touched: response.touched ?? [],
          ...(response.ignoredFields?.length || params.ignoredFields?.length
            ? { ignoredFields: [...(response.ignoredFields ?? []), ...(params.ignoredFields ?? [])] }
            : {}),
        },
        QUALITY_JSON: response.quality ?? null,
        ...(response.view ? { view: response.view } : {}),
      },
      ...(response.image ? { image: response.image } : {}),
    };
  }
  let image: ToolOutput["image"];
  if (params.include_image) {
    const png = await fetch(`${api.baseUrl ?? "http://127.0.0.1:8787"}/api/boards/${board}/png`);
    if (png.ok) image = { base64: Buffer.from(await png.arrayBuffer()).toString("base64"), mimeType: "image/png" };
  }
  return {
    payload: {
      CHANGE_JSON: {
        revision: response.revision,
        applied: commands.length,
        touched: response.touched ?? [],
        ...(response.ignoredFields?.length || params.ignoredFields?.length
          ? { ignoredFields: [...(response.ignoredFields ?? []), ...(params.ignoredFields ?? [])] }
          : {}),
      },
      DIAGNOSIS_JSON: response.diagnosis ?? [],
      METRICS_JSON: response.metrics ?? null,
      QUALITY_JSON: response.quality ?? null,
      ...(response.view ? { view: response.view } : {}),
    },
    ...(image ? { image } : {}),
  };
}


export async function boardRevert(api: DoodleApi, board: string, revision: number, expectedRevision?: number): Promise<ToolOutput> {
  const response = await api.post<BoardState & { metrics?: unknown }>(`/api/boards/${board}/revert`, {
    revision,
    ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
  });
  return { payload: { CHANGE_JSON: { revision: response.revision }, METRICS_JSON: response.metrics ?? null } };
}

/** Dry-run the same diagram under several layouts and return their metrics side by side. */
export async function compareLayouts(
  api: DoodleApi,
  board: string,
  diagram: Record<string, unknown>,
  layouts: string[],
): Promise<ToolOutput> {
  const revision = await currentRevision(api, board);
  const variants = [];
  const images: Array<{ base64: string; mimeType: string }> = [];
  for (const layout of layouts) {
    const response = await api.post<CommandsResponse>(`/api/boards/${board}/commands`, {
      commands: [{ type: "diagram", actor: "ai", diagram: { ...diagram, layout } }],
      expected_revision: revision,
      dry_run: true,
    });
    variants.push({ layout, metrics: response.metrics ?? null, diagnosis: response.diagnosis ?? [] });
    if (response.image) images.push(response.image);
  }
  return { payload: { VARIANTS_JSON: variants }, ...(images.length ? { images } : {}) };
}

export async function boardList(api: DoodleApi): Promise<ToolOutput> {
  return { payload: { boards: await api.get<BoardMeta[]>("/api/boards") } };
}

/** The contract itself: vocabularies, limits and JSON Schema generated from the same zod source. */
export function boardSchema(): ToolOutput {
  return { payload: { SCHEMA_JSON: schemaBundle() } };
}

export async function boardCreate(api: DoodleApi, baseUrl: string, name?: string): Promise<ToolOutput> {
  const created = await api.post<{ id: string; name: string }>("/api/boards", name === undefined ? {} : { name });
  return { payload: { id: created.id, name: created.name, panelUrl: `${baseUrl}/?board=${created.id}` } };
}

export async function boardRename(api: DoodleApi, board: string, name: string): Promise<ToolOutput> {
  const meta = await api.patch<BoardMeta>(`/api/boards/${board}`, { name });
  return { payload: { id: meta.id, name: meta.name } };
}

export async function boardHistory(api: DoodleApi, board: string): Promise<ToolOutput> {
  return { payload: { history: await api.get<HistoryEntry[]>(`/api/boards/${board}/history`) } };
}

const RULES: string[] = [
    "版式覆盖范围（如实）：architecture / tiers / usecase / 带边的 flow 走分层引擎（流程图可直接用 layout=flow）；无边的 flow / timeline / compare 只是网格（不画 groups 容器）；时间轴、矩阵、树、类图没有专用版式——用 tiers+alignColumns 或 board_edit 手工版式（骨架见 examples.manualLayout）。",
    "alignColumns:true 让 tiers 各层共用同一列网格（矩阵、树、泳道的列能对齐）；equalFrames:true 让容器等宽贯穿。",
    "lanes 现在是安全的：先全部走主干，再只在不新增交叉的前提下把边分离到独立 lane（重叠减少、交叉不上升）。",
    "手工连线必须带 startItemId/endItemId 才计入 metrics；不带端点的 line 会让 connectors=0、指标全 0 是假象（诊断会报 UNCOUNTED_LINES）。纯装饰线不带端点即可。",
    "文字支持 \\n 硬换行（每段仍按宽度自动折行）；class / interface 的第一行是类名（标题栏），其余行是属性/方法。",
    "UML 关系用 edge.marker：generalization（空心三角，继承）、composition（实心菱形，组合）、aggregation（空心菱形，聚合）、none（无箭头）；marker 优先级高于 arrow。",
    "class / interface 框高度按行数自适应（最多 12 行）；TEXT_OVERFLOW 会把标题栏算进去。",
    "同一批 stdin 里的多个 tools/call 是并发执行的——有先后依赖（先写后读）时必须分开发送。",
    "容器 frame 会跟随成员节点移动且**只增不减**（等宽泳道带不会被收缩）；成员按移动前位置判定；改 frame 自身不会被被动到。",
    "容器成员是显式的：diagram 生成的节点与 frame 都带 groupId，同 groupId 即为成员（frame 跟随靠它，不再靠几何猜测）；手工画板没有 groupId 时才按移动前的位置推断。",
    "连线跟随规则：带 autoRoute 的引擎连线会跟随节点移动；显式给了 route 或 autoRoute:false 的线不跟随。item.add 的 line 只要带两端且没给 route，默认就是引擎连线。",
    "参数形状：nodeOrder 是扁平 node id 字符串数组；labelAt 是绝对坐标 {x,y}；edge.label:\"\" 只在 diagram 里隐藏标签，board_edit 用 labelHidden:true。",
    "class 框高度自适应只对 diagram 路径成立；board_edit 的 w/h 是必填值，不会自动长高。",
    "lanes 只在安全时生效（不新增交叉、不穿节点），密集图上可能几乎不改动，tiers 也可能残留重叠；detours 阈值约 240px。",
    "board_revert 用事件快照回滚，能精确恢复显式 route 与 item id；issues 超过 5 条时会带 truncated 与 totalIssues。",
    "board_revert 支持可选 expected_revision 做并发保护。",
    "命令类工具（board_diagram / board_edit / board_apply）的参数错误返回 JSON ERROR_JSON（含 issues 与 received），不再是纯文本。",
    "拼错的顶层参数（如 dryRun）会被直接拒绝（unrecognized_keys / UNKNOWN_BODY_FIELD），不会静默当成正式写入；命令内部的未知字段会在响应里以 ignoredFields 列出。",
    "文字换行支持 \\n、\\r\\n、U+2028、U+2029；渲染字体带 emoji 回退；role 徽章比图形宽会报 ROLE_OVERFLOW。",
    "服务端 PNG 导出不做复杂文字连字整形（天城文/泰文等），会报 COMPLEX_SCRIPT_UNSHAPED；画板客户端显示正常。actor 的名字画在声明框下方，ITEM_OVERLAP 已按视觉范围计算。",
    "item.update 改节点 x/y/w/h 会让引擎连线自动跟随；同一批里显式给了该线的 route（或 autoRoute:false）则尊重你的 route。容器 frame 不会跟随节点，需要单独 item.update。",
    "对齐与方向：alignColumns 只保证跨层同列（不是父节点居中）；direction 对 tiers 无效。",
    "标签比边长时会被自动隐藏，并报 LABEL_HIDDEN 诊断（带 edgeRefs）——需要标签就用 board_edit 设 labelHidden:false + labelAt。",
    "只读与预览不会创建画板：对不存在的 board 调 board_get / board_history / dry_run 会返回 BOARD_NOT_FOUND；item.update / item.remove 指向不存在的 id 会返回 ITEM_NOT_FOUND；语义错误一次返回最多 5 条 issues。",
    "item.add 的 id 不能与已有 item 重复（会报 ITEM_ID_EXISTS）；equalFrames:true 让所有容器等宽贯穿（泳道带、矩阵行）。",
    "诊断新增 UNCOUNTED_LINES（连线没端点没计入统计）、ITEM_OVERLAP（图形互相压盖）、TEXT_OVERFLOW（文字放不下）。",
    "先选版式：汇报级架构图 layout=tiers + detail=overview；组件级细节 layout=architecture + detail=full；用例图 layout=usecase。",
    "groups 划分子系统容器（虚线框）；tiers 的层序 = groups 声明顺序（自上而下）。",
    "edge.style：solid=调用/依赖（默认），dashed=数据流（箭头必须沿真实流向）；UML 关联用 arrow:false + label:\"\"。",
    "edge.relation 只能取 依赖/导致/属于/对比/下一步/数据流向/调用/关联；显示名用 edge.label 覆盖。",
    "node.role 是徽章（建议词表 service/module/store/gate/client/port/adapter/kernel/pipeline/tooling/source/cdn/legacy/actor/use case）；node.kind 是语义色。",
    "每个 node 给稳定 id；边不能自环、不能引用未声明的 id；node.group 必须在 groups 里声明。",
    "迭代：先 dry_run 看 metrics/diagnosis/预览图，满意再提交；要整图重画用 replace:true。",
    "诊断 DIAGNOSIS_JSON 的 edgeRefs 给出交叉/穿节点连线的 from->to，据此在布局级调整（移动节点后重新 diagram）。",
    "overview 聚合：每组对一条边，端点落在组内首个节点，标签为「关系名 ×N」，组内边会被丢弃——只适合表达层间关系，不要用它讲业务故事；要精确到组件用 detail=full。",
    "用了 detail=overview 时，响应会带 view.aggregated=true，QUALITY 也会给出 AGGREGATED_VIEW 原因——聚合流的端点不代表具体组件。",
    "full 模式下组内边：两端相邻走直线，否则走层间公共走线（可能绕远，metrics.detours 会提示）。",
    "metrics.overlaps = 多条连线共线重叠（比交叉更糟）；detours = 绕远；两者都会出现在 diagnosis（EDGE_OVERLAP / EDGE_DETOUR）。",
    "metrics.width > 2000 时不适合汇报：改用 tiers、减少每层节点，或接受横版。",
    "nodeOrder 固定组内左右顺序（布局不再重排），但不控制跨层列对齐；diagram 不接受节点坐标，移动节点用 board_edit（引擎连线会自动跟随）。",
    "edge.label 是自由文本，原样渲染（如 «include»、发起支付）；diagram 不支持 routeMode（布局决定走线）。",
    "dry_run 预览的是合并结果；要预览整图重画请同时传 replace:true（PREVIEW_JSON.mode 显示 merge/replace）。",
    "提交成功默认不回图；需要成图传 include_image:true（或再调 board_get include_image）。",
    "layout=usecase 的真实形态：参与者组横排在最左一列，用例按 include/extend 层级排在右侧各列，关联线默认共用主干（交叉 0 但可能 overlaps）。direction/detail 在该版式下无效。",
    "自动版式不达标时，手工版式是可靠路径：board_edit 用 item.add 显式给 id 与绝对坐标，显式 route 优先于 startItemId/endItemId 自动布线，再用 board_edit 的 dry_run 看 metrics。",
    "actor 图形（小人+名字）实际约占 170px 高，摆放时给 h≥150 并留出间距，否则会与相邻参与者重叠。",
    "try_layouts 现在每个候选都带预览图；CHANGE_JSON.touched 返回本次新增/修改的 item id（没显式给 id 的 item 也能从这里拿到）。",
    "层间多条边默认共用走线（交叉 0 但可能 overlaps）；若 overlaps 非 0，用 nodeOrder 调整节点顺序、把目标拆到相邻层，或对少量边用 board_edit 改 route。",
    "lanes：tiers 版式默认开启（安全分离：只在不新增交叉、不穿节点时把边从主干移开）；usecase/architecture 默认关，可在 diagram 里显式传 true/false。",
    "诊断 LINE_CROSSING 的 crossings 给出交叉配对与坐标（a × b @ x,y），可直接定位；edgeRefs 只给涉及的边。",
    "标签比边长时自动隐藏（不会压在相邻节点上）；label:\"\" 也会隐藏标签，但图例仍按 relation 展示。",
    "交叉点自动画“跳线”（被跨过的线留缺口，接近垂直的交叉才跳，每条线最多 4 处），密集交叉也能分辨；密集二分图（多参与者×多用例）建议按参与者拆分用例或分多张图。",
    "board_edit 新建 line 不给 route 也会按两端节点自动生成；手工连线不会被自动重路由（引擎连线带 autoRoute 才会跟随节点移动）。",
    "board_edit 里关联线要无标签用 labelHidden:true；线色请显式给深色（如 #64748b），默认 #fde68a 在米色底上几乎看不见。",
    "不确定版式时用 board_diagram 的 try_layouts 一次比较多个 layout 的 metrics（不落盘）。",
    "单批 commands 上限 50 条；需要更多时分多次 board_edit（每次带最新 expected_revision）。",
];

function appliesTo(rule: string): "diagram" | "board_edit" | "tooling" | "all" {
  if (/board_edit|item\.add|item\.update|item\.remove|手工版式|手工连线/.test(rule)) return "board_edit";
  if (/diagram|layout|edge\.|node\.|groups|nodeOrder|lanes|alignColumns|equalFrames|marker|metrics|诊断/.test(rule)) return "diagram";
  if (/tools\/call|参数|ERROR_JSON|board_get|board_revert|board_create|dry_run|提交|返回|issues|ignoredFields|try_layouts|include_image/.test(rule)) return "tooling";
  return "all";
}

export const GUIDE = {
  version: CONTRACT_VERSION,
  schemaTool: "board_schema",
  features: [
    "lanes",
    "alignColumns",
    "equalFrames",
    "markers",
    "hops",
    "hardLineBreaks",
    "frameFollow",
    "revertSnapshots",
    "qualityVerdict",
    "ignoredFields",
    "multiIssueErrors",
  ],
  /** id + appliesTo make the rules filterable; board_schema carries the machine-readable contract */
  conventions: RULES.map((rule, index) => ({
    id: `R${String(index + 1).padStart(2, "0")}`,
    appliesTo: appliesTo(rule),
    rule,
  })),
  itemFields: {
    "item.add.item": "type(note|rect|ellipse|line|stroke|text|frame|class|interface|actor|usecase|component|package|decision) · x · y · w · h · text · color · 可选 kind/role/style/arrow/marker/labelHidden/z/fontSize/locked/points/route/relation/startItemId/endItemId",
    "item.update.patch": "x · y · w · h · text · color · kind · relation · points · route · z · fontSize · locked · style · role · labelAt · arrow · marker · labelHidden · hops · autoRoute",
    "item.remove.ids": "要删除的 item id 数组（≥1）",
    note: "引擎连线（autoRoute）会跟随节点；显式 route 或 autoRoute:false 的线需要自己更新 route（绝对坐标点数组）。",
  },
  layouts: {
    architecture: "子系统竖列 + 全局分层布线（Sugiyama dummy 链），组件级细节",
    tiers: "按 groups 声明顺序的横向分层条带，概览用 detail=overview",
    usecase: "参与者组自动居左、系统边界居右",
    flow: "简单网格（flow/timeline/compare）",
  },
  limits: { nodes: 30, edges: 60, groups: 12, commandsPerBatch: 50, nameMaxLength: 60, groupTitleMaxLength: 40, edgeLabelMaxLength: 40, descriptionMaxLength: 200, titleMaxLength: 80 },
  examples: {
    manualLayout: {
      note: "自动版式不达标时的手工版式骨架：显式 id + 绝对坐标 + 显式 route，再 dry_run 看 metrics",
      commands: [
        { type: "item.add", actor: "ai", item: { id: "actor1", type: "actor", x: 40, y: 80, w: 120, h: 160, text: "住户", color: "#dbeafe" } },
        { type: "item.add", actor: "ai", item: { id: "uc1", type: "usecase", x: 420, y: 100, w: 220, h: 80, text: "开关灯与空调", color: "#dbeafe" } },
        { type: "item.add", actor: "ai", item: { id: "rel1", type: "line", x: 160, y: 160, w: 260, h: 0, text: "", color: "#64748b", startItemId: "actor1", endItemId: "uc1", arrow: false, labelHidden: true, route: [{ x: 160, y: 160 }, { x: 420, y: 160 }] } },
      ],
    },
    architectureOverview: {
      type: "diagram",
      actor: "ai",
      diagram: {
        title: "订单系统架构",
        description: "范围：运行时组件",
        layout: "tiers",
        detail: "overview",
        groups: [
          { id: "web", title: "① 接入层" },
          { id: "svc", title: "② 服务层" },
          { id: "data", title: "③ 数据层" },
        ],
        nodes: [
          { id: "api", label: "API 网关", group: "web", role: "gateway" },
          { id: "order", label: "订单服务", group: "svc", role: "service" },
          { id: "pay", label: "支付服务", group: "svc", role: "service" },
          { id: "db", label: "订单库", group: "data", role: "store" },
        ],
        edges: [
          { from: "api", to: "order", relation: "调用" },
          { from: "order", to: "pay", relation: "调用" },
          { from: "order", to: "db", relation: "数据流向", style: "dashed" },
        ],
      },
    },
    useCase: {
      type: "diagram",
      actor: "ai",
      diagram: {
        title: "商城用例",
        layout: "usecase",
        groups: [
          { id: "actors", title: "参与者" },
          { id: "system", title: "商城系统边界" },
        ],
        nodes: [
          { id: "buyer", label: "买家", shape: "actor", group: "actors", role: "actor" },
          { id: "browse", label: "浏览商品", shape: "usecase", group: "system", role: "use case" },
          { id: "checkout", label: "下单支付", shape: "usecase", group: "system", role: "use case" },
        ],
        edges: [
          { from: "buyer", to: "browse", relation: "关联", arrow: false, label: "" },
          { from: "buyer", to: "checkout", relation: "关联", arrow: false, label: "" },
          { from: "checkout", to: "browse", relation: "依赖", style: "dashed", label: "«include»" },
        ],
      },
    },
  },
};

export function boardGuide(): ToolOutput {
  return { payload: { GUIDE } };
}
