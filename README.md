# Doodle

本地优先、基于 Command 与服务器权威状态的**人机协作画板**。人在画布上画，AI 通过 MCP 提交意图命令，双方共享同一块板；每一次远端改动都会以马克笔脉冲高亮提醒对方。

## 启动

```bash
pnpm install
pnpm build      # 构建客户端与运行时
pnpm start      # 启动服务（一个进程同时提供页面、API 和 WebSocket）
```

画板地址：<http://127.0.0.1:8787?board=default>

开发模式：`pnpm dev`（客户端热更新 + 服务端 tsx）。

### 接入 MCP 客户端

先 `pnpm build:runtime`（或 `pnpm build`），然后在 MCP 客户端配置里加：

```json
{
  "mcpServers": {
    "doodle": {
      "command": "node",
      "args": ["<仓库路径>/packages/mcp/dist/index.js"],
      "env": {
        "DOODLE_URL": "http://127.0.0.1:8787",
        "DOODLE_BOARD": "default"
      }
    }
  }
}
```

`DOODLE_BOARD` 只是默认画板；每个工具都接受 `board` 参数，`board_create` 之后直接传 id 即可。

### 运行边界（本地单机工具）

- 单进程、单文件存储：数据在 `packages/data`（`DOODLE_DATA_DIR` 可改），不要同时起两个实例
- 默认只监听 `127.0.0.1`（`HOST` 可改）；**没有鉴权**，不要暴露到网络
- WebSocket 只接受本机来源（localhost / 127.0.0.1）
- 端口 `PORT`（默认 8787）
- 限制：节点 ≤ 30、边 ≤ 60、分组 ≤ 12、每批命令 ≤ 50、文本 ≤ 4000 字、每板 ≤ 5000 对象、
  坐标 ≤ 1e6、尺寸 ≤ 1e5；事件日志只为最近 200 个 revision 保留完整快照（更早的 revision 不能回滚）

## 功能

**画布**
- 无限画布：滚轮平移、Ctrl+滚轮/捏合缩放（指向光标）、空格或中键拖拽平移
- 工具：选择、平移、便签、方框、椭圆、判定（菱形）、文字、连线、手绘、橡皮
- 拖拽画形状、双击编辑文字、双击空白新建便签
- 框选、Shift 加选、8 向缩放手柄、拖动连接点拉出连线
- 移动时自动对齐参考线（边缘/中线吸附）+ 网格吸附（G 开关）
- 撤销/重做、复制/粘贴、副本、图层排序、锁定、对齐与等间距分布
- 右键上下文菜单、完整快捷键（按 `?` 查看）、小地图导航
- 语义节点：想法 / 决策 / 任务 / 风险 / 问题；UML 形状：类 / 接口 / 参与者 / 用例 / 组件 / 包
- 明暗双主题（纸面 / 夜间桌面），画布始终保持纸面质感

**协作**
- 服务器权威 revision + `expected_revision` 乐观锁，AI 不会覆盖人的新改动
- HANDOFF：远端改动触发对象脉冲高亮 + 活动流（人/AI 分色）
- WebSocket 实时同步，断线自动重连

**画板管理**
- 多画板：列表 / 新建 / 重命名 / 删除 / 切换
- 导出 PNG / SVG / JSON 快照；导入 JSON 生成新画板
- 空画板引导与一键示例图

## MCP 服务

```bash
pnpm mcp
```

环境变量：`DOODLE_URL`（默认 `http://127.0.0.1:8787`）、`DOODLE_BOARD`（默认 `default`）。

| 工具 | 说明 |
| --- | --- |
| `board_guide` | **先读它**：制图规范、版式选择、线型语义、角色词表、限制值、两个可直接套用的最小示例 |
| `board_schema` | 机器可读契约：枚举词表、限制值与 JSON Schema（由同一份 zod 生成，不会与实现漂移） |
| `board_diagram` | 用结构化 `diagram` 生成整张图（推荐入口）；`replace` 整图重画、`dry_run` 只预览 |
| `board_edit` | 精修：`item.add/update/remove` 批量命令 |
| `board_apply` | 通用批量提交（diagram + item 混合） |
| `board_get` | 读画板：summary / structure / full 三档省 token；`since_revision` 拿人的 HANDOFF；`include_image` 附 PNG |
| `board_revert` | 回滚到某个历史 revision（0 = 空板） |
| `board_show` | 返回人查看/编辑的本地地址 |
| `board_history` | 最近的意图命令历史 |
| `board_list` | 列出所有画板 |
| `board_create` | 新建画板 |
| `board_rename` | 重命名画板 |

所有工具都接受可选 `board` 参数（默认 `DOODLE_BOARD`），`board_create` 之后直接传 `board=<id>` 即可操作新画板。
`expected_revision` 省略时自动取当前 revision；`dry_run: true` 返回 `PREVIEW_JSON {mode, metrics, diagnosis, touched}` + 预览图且不落盘（对不存在的画板返回 `BOARD_NOT_FOUND`，绝不创建）；
提交成功返回 `CHANGE_JSON`（含 `touched` id）/ `DIAGNOSIS_JSON` / `METRICS_JSON`（宽高、对象数、交叉点数、重叠对数、穿节点数、绕远数）/
`QUALITY_JSON`（`ok | improve | fix` + 原因，阈值收在服务端）；`detail=overview` 时额外返回 `view.aggregated`。
`board_diagram` 还支持 `try_layouts`（一次比较多个版式，每个候选带预览图）与 `include_image`。
失败统一返回可修复的 `ERROR_JSON {code, path, expected, fix, received}`，校验错误附带 `issues`（最多 5 条，超出时带 `truncated` / `totalIssues`）。
顶层参数拼错（如 `dryRun`）会被直接拒绝；命令内部的未知字段在响应 `ignoredFields` 中列出。

### diagram 制图规范（引擎 v2）

`board_apply` 的 `diagram` 命令一次生成高可用图，约定如下：

- **分组**：`groups: [{id, title}]` + 节点 `group` 声明子系统容器（虚线框），引擎做组内分层 + 组间元布局，重心排序减交叉。
- **分层概览**：`layout: "tiers"` + `detail: "overview"` 产出可直接汇报的分层架构图——子系统按 SCC 缩点依赖序成为横向条带（主体层在上），
  组间流聚合为每组对一条带关系/条数标签的边，组内不画线；`detail: "full"` 保留全部边用于钻取。
  `layout: "architecture"` 为子系统竖列 + 全局分层布线（Sugiyama dummy 链），适合组件级细节图。
- **流向**：`direction: "LR" | "TB"` 声明依赖流主方向。
- **线型语义**：实线 = 调用/依赖（caller→callee）；`style: "dashed"` = 数据流，**箭头必须沿真实流向**（如快照服→客户端）。
- **角色**：节点 `role`（service/module/store/gate/client/…）渲染为徽章；`kind` 保留语义色（想法/决策/任务/风险/问题）。
- **标题与范围**：`title` / `description` 生成标题块；图例自动生成（线型、节点色、容器含义）。
- **自适应**：节点尺寸按标签词感知换行自适应（拉丁单词不拦腰断）；连线避障正交布线；标签落在最长段中点（`labelAt`）。
- **反馈闭环**：返回 `DIAGNOSIS_JSON` 含真实几何诊断（`LINE_CROSSING` 折线交叉、`EDGE_THROUGH_NODE` 穿节点），据此迭代 `item.update` 精修。
  告警带 `edgeRefs {id, from, to}`，可直接对应回输入的边。注意：消交叉应在**布局级**迭代（移动节点/调整分组后重新 `diagram`）；
  单条边局部改 `route` 只做避让，实测朴素 margin 重路由会发散（交叉数上升），不要用它做全局修复。
  枢纽型密集图的剩余交叉需要全局边路由（cluster-Sugiyama / dummy-node 坐标赋值），属引擎后续工作。
- **校验**：未知边端点、节点 id 重复、自环、未声明的 `group` 都会在提交前拒绝并给出修复建议。
- **UML 关联线**：`arrow: false` 无箭头，`label: ""` 不显示标签（`labelHidden`）；图例按本图实际线型/标签生成。
- **可控性**：`groupOrder` 定列/层序，`nodeOrder` 定组内左右顺序（布局不再重排）；diagram 不接受节点坐标，
  移动节点用 `board_edit`：带 `autoRoute` 的引擎连线会自动跟随（同步 `labelAt` 与包围盒），显式 `route` 或 `autoRoute:false` 的线不跟随；
  容器 frame 会跟随成员节点移动且只增不减。
- **版式覆盖**：`architecture` / `tiers` / `usecase` / **带边的 `flow`** 走分层引擎（流程图可直接用）；无边的 `flow/timeline/compare` 只是网格。
  矩阵、树、泳道用 `tiers` + `alignColumns`（跨层同列）/ `equalFrames`（等宽容器）；`lanes` 只在不新增交叉、不穿节点时把边从主干分离。
- **表达力**：文本支持 `\n` / `\r\n` / U+2028 硬换行（`class` 首行为类名，其余为属性/方法）；`edge.marker` 提供
  `generalization`（空心三角）/ `composition`（实心菱形）/ `aggregation`（空心菱形）/ `none`；交叉点自动画跳线（`hops`）。
- **诊断清单**：`LINE_CROSSING`（带配对与坐标）、`EDGE_OVERLAP`、`EDGE_THROUGH_NODE`、`EDGE_DETOUR`（阈值 240px）、
  `LABEL_HIDDEN`、`UNCOUNTED_LINES`（无端点连线不计入指标）、`ITEM_OVERLAP`、`TEXT_OVERFLOW`、`ROLE_OVERFLOW`、
  `COMPLEX_SCRIPT_UNSHAPED`（服务端 PNG 不做复杂文字连字整形）。
- **回滚**：`board_revert` 基于事件快照，能精确恢复显式 `route` 与 item id，支持可选 `expected_revision` 并发保护。
- **容器成员是显式的**：diagram 生成的节点与 frame 都带 `groupId`，同 `groupId` 即为成员（frame 跟随、压盖判断都基于它）；
  手工画板没有 `groupId` 时才回退到几何推断。
- **不变量有属性测试兜底**：`packages/{core,contracts,server}/src/*invariants*.test.ts` 与 `fuzz.test.ts` 断言
  lanes 分离绝不劣化、可复现、revert 精确复现、dry_run 无副作用、容器只增不减、300 组模糊输入永不抛异常。

## CLI

```bash
node packages/cli/dist/main.js boards          # 列出画板
node packages/cli/dist/main.js new "我的板"     # 新建
node packages/cli/dist/main.js get default     # summary（--full 完整 JSON）
node packages/cli/dist/main.js apply cmds.json # 提交命令批
node packages/cli/dist/main.js png default out.png
```

## 架构

- `packages/contracts`：领域类型 + zod 校验 + 可修复错误协议（单一事实来源）
- `packages/core`：纯领域层——Command reducer、diagram 自动布局、ports/连线路由、diagnose、handoff
- `packages/server`：Fastify + WebSocket；快照 JSON 落盘 + `events.jsonl` 审计日志（历史上限 500）；PNG/SVG 渲染
- `packages/client`：React + SVG 画板
- `packages/mcp`：MCP 工具入口
- `packages/cli`：HTTP 客户端命令行
- `packages/data`：画板持久化数据

### REST API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/boards` | 画板列表（BoardMeta[]） |
| POST | `/api/boards` | 新建（可选 `{name}`） |
| GET | `/api/boards/:id` | 画板状态 |
| PATCH | `/api/boards/:id` | 重命名 |
| DELETE | `/api/boards/:id` | 删除 |
| GET | `/api/boards/:id/history` | 命令历史 |
| GET | `/api/boards/:id/png` | PNG 导出 |
| GET | `/api/boards/:id/svg` | SVG 导出 |
| POST | `/api/boards/:id/commands` | 提交命令（必须 `expected_revision`，冲突 409） |
| WS | `/ws?board=:id` | 实时广播 `{revision, state, touched, actor}` |

## 测试

```bash
pnpm test        # vitest 全量
pnpm typecheck   # tsc --noEmit
pnpm build       # 客户端 + 服务端运行时
```
