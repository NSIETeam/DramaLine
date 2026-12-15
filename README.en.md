# DramaLine

A self-hosted production workspace for Chinese 3D-style animated shorts, independently maintained by NSIETeam. The imported ArcReel studio provides asset management, generation, editing and export. Script-only casting, director approvals and visual review are planned in [Issues](https://github.com/NSIETeam/DramaLine/issues).

The target is a three-episode production starting with a finished script. Choose portrait or landscape framing, approve the cast for the series, then review storyboards and pilot footage for each episode before rendering.

[Task index](TASK_INDEX.md) · [Development](DEVELOPMENT.md) · [Architecture](ARCHITECTURE.md) · [Contracts](CONTRACTS.md) · [Acceptance](TESTING.md)

Planned spatial previews derive editable sets, actor blocking and camera paths from draft shots. Review them during storyboard approval and compare the pilot footage with the planned composition.

## Local development

Use Python 3.14, uv, Node.js 26.14+ and pnpm. Use an isolated data directory for each checkout.

```sh
git clone https://github.com/NSIETeam/DramaLine.git
cd DramaLine
uv sync --frozen
pnpm --dir frontend install --frozen-lockfile
uv run alembic upgrade head
uv run uvicorn server.app:app --host 127.0.0.1 --port 1241
```

Run `pnpm --dir frontend dev` in a second terminal at the repository root. Open the local address printed by Vite. Configure providers in Settings for live generation. Tests use isolated data and simulated services.

[Agent guide](AGENTS.md) · [Product](PRODUCT.md) · [Source and modifications](UPSTREAM.md) · [License](LICENSE) · [Additional terms](NOTICE)

Powered by ArcReel — https://github.com/ArcReel/ArcReel
