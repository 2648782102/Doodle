# 文档目录

先读 [`../README.md`](../README.md) 了解安装与产品概览；AI coding agent 请先读 [`../AGENTS.md`](../AGENTS.md)。

| 文档 | 用途 |
|---|---|
| [`PRODUCT_DIRECTION.md`](PRODUCT_DIRECTION.md) | 产品定义、边界与体验原则 |
| [`DECISIONS.md`](DECISIONS.md) | 当前生效的技术决策 |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | 源码结构、Board v1 状态、MCP 工具面、HTTP API 与安全模型 |
| [`DIAGRAM_GUIDE.md`](DIAGRAM_GUIDE.md) | `diagram` 的字段、`replace` 语义、布局上限与已知坑 |
| [`FAQ.md`](FAQ.md) | 插件目录、隐私、本地状态、支持渠道 |
| [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md) | 首次自检与常见故障 |
| [`SUBMISSION.md`](SUBMISSION.md) | 公共提交已备材料与 OpenAI 侧资格门槛 |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | 本地搭建、测试与 PR 规范 |
| [`../RELEASING.md`](../RELEASING.md) | 发布流程与发布前检查 |
| [`../examples/README.md`](../examples/README.md) | MCP 配置片段与最小客户端 |

政策文件（`SECURITY.md` / `PRIVACY.md` / `SUPPORT.md` / `TERMS.md`）在根目录，面向 GitHub 与审核方；版本记录在 [`../CHANGELOG.md`](../CHANGELOG.md)。

## 约定

- 文档只描述**当前**契约。历史由 git 提交和 `CHANGELOG.md` 承载：不要保留“已完成目标”“已闭环审计”“归档设计稿”这类第二份记录，它们会与源码分叉，成为开发的噪声。
- 中文用于入口与产品文档（根 `README.md`、本索引、`PRODUCT_DIRECTION.md`、`DIAGRAM_GUIDE.md`）；英文用于工程记录与对外材料。`README.en.md` 与 `README.md` 结构对应，只做语言差异。
- 新增文档前先问：这件事能不能是一条测试、一个守卫、或现有文档里的一行？能就不建文件。

发布前跑 `npm run check`。改动 MCP 工具面、画板协议、插件打包或安全边界时，同步更新架构、agent 手册、测试、CI 与两个离线守卫。
