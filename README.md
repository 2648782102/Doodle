# Doodle

本地优先、基于 Command + CRDT 的人机协作画板。

## 启动

```bash
pnpm install
pnpm dev
```

一个进程同时提供页面、API 和 WebSocket。

画板地址：<http://127.0.0.1:8787?board=default>

## 前端能力

- 语义节点：想法、决策、任务、风险、问题
- 语义连线：带关系标签的箭头
- 绘制：手绘、选择、移动、缩放、多选与基础图形编辑
- HANDOFF：查看人改了什么
- Inspector：查看当前选中对象

MCP 服务：

```bash
pnpm mcp
```

## 架构

- `packages/core`：纯领域层，Command 与 reducer
- `packages/crdt`：Yjs 文档封装
- `packages/server`：Fastify + WebSocket 同步服务
- `packages/client`：React + SVG 画板
- `packages/mcp`：MCP 工具入口

## 测试

```bash
pnpm test
```
