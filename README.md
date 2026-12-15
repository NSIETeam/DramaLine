# DramaLine · 一键短剧流

从成稿出发的三维国漫导演工作台。NSIETeam 基于 ArcReel 独立开发。

**当前版本**包含可运行的 ArcReel 基础工作台、项目与资产管理、生成队列、剪辑和导出。DramaLine 的从零选角、分集审批和视觉审片列入[开发任务](https://github.com/NSIETeam/DramaLine/issues)。

**产品目标**是让只有剧本的作者选定横屏或竖屏，一次确认全剧角色与美术，逐集审核分镜和试拍，最终交付三集成片与剪映工程。

[任务索引](TASK_INDEX.md) · [模型交接](DEVELOPMENT.md) · [架构](ARCHITECTURE.md) · [接口契约](CONTRACTS.md) · [验收](TESTING.md)

规划中的空间预演将从分镜草案生成可编辑的场景白模、演员走位与摄影机轨迹，在分镜确认时检查，并与试拍实片对照。

## 本地开发

准备 Python 3.14、uv、Node.js 26.14+、pnpm。项目使用独立数据目录。在仓库根目录运行以下命令。

```sh
git clone https://github.com/NSIETeam/DramaLine.git
cd DramaLine
uv sync --frozen
pnpm --dir frontend install --frozen-lockfile
uv run alembic upgrade head
uv run uvicorn server.app:app --host 127.0.0.1 --port 1241
```

在第二个终端从仓库根目录运行 `pnpm --dir frontend dev`，打开终端提示的本机地址。生成需要在工作台设置中配置对应服务。测试使用隔离数据与模拟供应商。

[开发约定](AGENTS.md) · [产品边界](PRODUCT.md) · [上游来源与修改](UPSTREAM.md) · [许可](LICENSE) · [附加条款](NOTICE)

Powered by ArcReel — https://github.com/ArcReel/ArcReel
