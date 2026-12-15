# DramaLine

每次只认领一个有明确编号的执行任务。在独立工作目录中按允许路径修改，提交一个 PR。保留原剧本、已确认选择、历史素材与供应商任务编号。共享契约冲突时报告具体依赖与复现步骤。

## 执行任务

按 [DEVELOPMENT.md](DEVELOPMENT.md) 认领 [TASK_INDEX.md](TASK_INDEX.md) 中的一个任务。先读 [CONTRACTS.md](CONTRACTS.md) 和对应本地议题。`docs/dramaline/tasks.json` 中的 `allowed` 是本票完整写集合，`tests` 为必交测试。`codex/<任务 ID 小写>` 分支与 `Task: ID`、`Closes #编号` 两行须一致。超出边界的改动由维护者拆票。受保护的历史回归、契约和流程按原样执行。执行票的文档证据写入 PR，网站文档和译文由获授权的维护 PR 同步。

## 基础工作台

开源自托管、Agent 驱动的 AI 视频创作工作台：创作者经 Web 工作台、内嵌多引擎 Agent 或外部 `/mcp` 协作，完成从源文件到成片或剪映草稿的可审核生产流水线。

三层结构为 `frontend/`（React SPA）→ `server/`（FastAPI、应用服务、Agent 运行时与 MCP）→ `lib/`（领域核心与基础设施）；项目数据落在项目目录，业务库同时兼容 SQLite 与 PostgreSQL。内嵌创作 Agent 配置源在 `agent_runtime_profile/`；市场源与模型目录的独立 uv workspace 子包在 `packages/`。

## 工具链与校验

后端使用 `uv`，前端与文档站使用 `pnpm`。改动代码或测试时，按 `docs/agents/testing.md` 选跑相关测试；push 前运行受影响域完整闸门：

```bash
uv run python scripts/gate.py --changed            # 开发快检（默认相对 origin/main）
uv run python scripts/gate.py --changed --full     # push 前完整运行受影响域
uv run python scripts/gate.py backend frontend     # 或直接点名域；各域规则见 --list
```

新增或升级依赖见 `docs/agents/dependencies.md`；开发服务器、数据库迁移、分支与提交规范见 `CONTRIBUTING.md`。

## 文档与约定

- **产品与术语**：产品边界与设计原则见 `PRODUCT.md`；领域与界面规范用词见 `GLOSSARY.md`。
- **架构**：模块边界、扩展供应商与工作流阶段见 `website/docs/dev/architecture.md`。
- **文档维护**：改动可观察行为或项目约定时同步更新相关文档及译文；调整领域术语、ADR、公开文档或文档结构前读 `docs/agents/domain.md`。
- **议题与分诊**：GitHub Issues，Spec/ticket 约定见 `docs/agents/issue-tracker.md`，标签状态机见 `docs/agents/triage-labels.md`。
