# Changelog

## v2.0.0 — 2026-12-18（首个对外版本）

首个本地版本：单机、单进程、默认只监听 `127.0.0.1`。

### AI 协作
- 12 个 MCP 工具：`board_guide` / `board_schema` / `board_diagram` / `board_edit` / `board_apply` /
  `board_get` / `board_revert` / `board_show` / `board_history` / `board_list` / `board_create` / `board_rename`
- 契约可查询：`board_schema` 从同一份 zod 生成词表、限制与 JSON Schema
- 可修复错误协议：`ERROR_JSON {code, path, expected, fix, received}`，一次返回多条 `issues`（超出带 `truncated`）
- 无副作用预览 `dry_run`、整图重画 `replace`、多版式对比 `try_layouts`、精确回滚 `board_revert`
- 响应带 `QUALITY_JSON`（`ok | improve | fix` + 原因），`detail=overview` 会显式标注 `view.aggregated`

### 引擎
- 分层布局（架构 / 分层 / 用例 / 带边的流程图），图种由 `core/profiles.ts` 配置表描述
- 安全 lane 分离（构造性保证不增加交叉与穿节点）、交叉点跳线、`alignColumns` / `equalFrames`
- 文本硬换行、UML marker（继承 / 组合 / 聚合）、显式容器成员 `groupId`
- 诊断：交叉（含配对与坐标）、共线重叠、穿节点、绕远、标签隐藏、未计分连线、压盖、溢出、徽章溢出、复杂文字

### 工程
- 统一渲染：`core/scene.ts` 是唯一"画什么"的来源，服务端与客户端逐元素一致
- 176 测试，含属性测试与模糊测试（不变量：lanes 不劣化、可复现、revert 精确、dry_run 无副作用、容器只增不减）
- 资源边界：文本 ≤ 4000 字、每板 ≤ 5000 对象、坐标 ≤ 1e6、尺寸 ≤ 1e5、事件日志快照窗口 200 个 revision
- WebSocket 只接受本机来源
- 只支持当前数据格式（`{schemaVersion:1, state, meta}`）：不兼容旧版本文件，旧文件会被隔离；回滚只认带快照的 revision
- 无兼容层与历史包袱：没有 legacy 分支、没有死字段、没有几何猜测兜底、没有仅测试使用的生产 API
