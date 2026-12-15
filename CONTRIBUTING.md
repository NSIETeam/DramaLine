# 贡献指南

从 [Issues](https://github.com/NSIETeam/DramaLine/issues) 选择一个可认领子任务。先阅读 [AGENTS.md](https://github.com/NSIETeam/DramaLine/blob/main/AGENTS.md)，每个任务在独立目录和独立分支完成。提交 PR 时写明对应任务、验证结果与回退方法。维护者负责合并。

## 本地开发环境


在 Windows 上使用 Claude Code 时，若符号链接被检出为普通文件，请先在 Windows 设置中启用开发人员模式，再用 Git for Windows 将仓库克隆到新的本地 NTFS 目录，保留符号链接。

```powershell
git clone -c core.symlinks=true https://github.com/NSIETeam/DramaLine.git DramaLine-links
cd DramaLine-links
(Get-Item CLAUDE.md).LinkType  # 应返回 SymbolicLink
```

```bash
# 前置要求：Python 3.14+, Node.js 26.14.0+, uv, pnpm（ffmpeg 随 Python 依赖 imageio-ffmpeg 安装）
# 文档站 website/ 的 Node 版本固定于 website/.node-version
# 操作系统：Linux / macOS / Windows（生产部署推荐 Linux/WSL2/Docker）

# 安装依赖
uv sync
cd frontend && pnpm install && cd ..

# 一次性安装 pre-commit 钩子（ruff / eslint / actionlint / zizmor）
uv run pre-commit install

# 初始化数据库
uv run alembic upgrade head

# 启动后端 (终端 1)
# 注意：必须用 --reload-dir 限定监视目录，否则 watchfiles 会扫描
# node_modules / .venv / .git / .worktrees 等数十万个文件，单核 CPU 占用超过 50%
uv run uvicorn server.app:app --reload --reload-dir server --reload-dir lib --port 1241
# Windows 原生环境去掉 --reload：uvicorn 启用 reload 时在 Windows 上改用不支持子进程的事件循环，
# 内置 Agent 无法拉起 Claude Code。改代码后手动重启后端
uv run uvicorn server.app:app --port 1241

# 启动前端 (终端 2)
cd frontend && pnpm dev

# 访问 http://localhost:5173
```

使用独立 git worktree 并行开发时，新建 worktree 不会整拷 `projects/` 数据目录。自动化测试默认使用独立临时目录；若需在独立 worktree 中手工调试真实项目，请先停止正在写入原目录的后端实例，复制一份独占的数据目录副本并通过 `ARCREEL_DATA_DIR` 指定，不可让多个实例共用主检出的默认数据根，以免共享 SQLite 文件并引发启动迁移冲突。

### 文档站

文档站位于 `website/`，使用独立的 `pnpm` lockfile，Node.js 版本见 `website/.node-version`。

```bash
cd website
pnpm install --frozen-lockfile
pnpm start                 # 本地预览
pnpm check                 # 类型、格式、翻译同步及站点一致性检查
pnpm build                 # 构建中英文版本并检查链接和锚点
```

站内搜索在构建结果中可用。构建后运行 `pnpm serve` 预览。

## 测试

开发时运行 `uv run python scripts/gate.py --changed`，push 前追加 `--full` 以完整验证受影响域。后端增量快检按当前 `merge-base` 在共享缓存目录（默认 `~/.cache/arcreel/testmon-seeds/`，可通过 `ARCREEL_TESTMON_SEED_DIR` 覆盖）复用 `.testmondata` 种子：仅在冷启动全量采集全部通过后原子发布单文件快照并保留最近 2 份基线，新 worktree 命中同 `merge-base` 种子时自动继承并跳过冷启动。选域与测试说明见 [`AGENTS.md`](https://github.com/NSIETeam/DramaLine/blob/main/AGENTS.md) 的「工具链与校验」一节以及 [`docs/agents/testing.md`](https://github.com/NSIETeam/DramaLine/blob/main/docs/agents/testing.md)。

PR 和 `main` 推送按改动选择 CI 检查。前端或后端域变更时，`e2e-live` 必须通过，跳过该作业会导致 `ci-required` 失败。Nightly 每次运行全部实机用例并汇总深度检查结果。每周巡检和发布候选运行全部域，包括容器健康检查与数据库兼容矩阵。共享配置变更后，可在 GitHub Actions 中手动运行 **Weekly and release verification** 提前验证。

### 前端全栈实机测试

`frontend/e2e/live/` 是 Playwright 全栈实机测试套件，拉起隔离后端与当前前端构建验证核心跨层业务流。本地运行：

```bash
cd frontend
pnpm exec playwright install chromium
pnpm e2e:live
```

并行运行多份套件时，用 `E2E_PORT` 区分端口（默认 4174），用 `E2E_OUTPUT_DIR` 区分测试产物目录（默认 `frontend/test-results`）。失败时保留 trace。`CI=1` 时可用 `PLAYWRIGHT_HTML_OUTPUT_DIR` 设置 HTML 报告目录。检查界面外观与交互时，可通过 `scripts/local_instance.py start` 拉起隔离实例进行真机核验，并在 PR 中附上截图或录屏。

## 依赖管理

新增或升级依赖的步骤见 [`docs/agents/dependencies.md`](https://github.com/NSIETeam/DramaLine/blob/main/docs/agents/dependencies.md)。

## 文档维护

[文档站](https://docs.arc-reel.com/)发布 `website/docs/` 的中文源文和 `website/i18n/en/` 的英文译文。根目录的 `CONTRIBUTING.md` 会在本地预览和构建时自动复制到文档站。修改文档站页面、README、贡献指南或站点界面文案时，请在同一个 PR 中同步更新中英文。翻译核对与校验流程见 [AGENTS.md](https://github.com/NSIETeam/DramaLine/blob/main/AGENTS.md) 的文档维护指引。

### 各页职责

- **README** 介绍 ArcReel 的用途，展示可公开的案例，并给出最短上手路径。
- **用户指南** 说明创作者如何使用 ArcReel。入门教程负责首次使用路径，各主题指南负责完整操作和限制。
- **运维文档** 说明部署、升级、备份恢复和数据库迁移。
- **开发文档** 帮贡献者建立本地开发环境、理解架构和找到扩展入口。仓库内的术语表和 ADR 提供进一步的领域定义和决策背景。

### 写作约定

改动功能时，请在同一个 PR 中同步更新对应文档。上站页面的 Markdown 标题统一写作 `## 标题 {#english-id}`，以便中英文共用锚点。

发布截图、视频和示例前，请先清除凭证、内部地址、个人信息和私有项目内容，并确认所用的小说、品牌、音乐等素材均已获得发布授权。示例应展示 ArcReel 的实际产出；如需列出费用，应同时注明币种与适用案例。

## 工作流程

### 分支策略（trunk-based）

从已验收的 `main` 开始。每个 PR 只关闭一个执行任务。

### 分支命名约定

使用 `codex/` 加小写任务编号，例如 `codex/cast-008`。

### 短分支寿命

合并前更新基线并重新检查任务边界。

### Squash merge

由维护者合并。正文记录任务编号和证据。

## 提交规范

使用 conventional commits。标题写清具体行为与对象。

## 发版流程

维护者从已验收的提交手工发版。

### 工作流程

先检查前后端、升级与交付，核对许可证、对应源码和产物摘要。

### commit type → 版本步进

修复使用补丁版本，兼容功能使用次版本，破坏性变更由维护者单独评审。

### commit 示例

`feat(casting): 支持候选演员预览`
