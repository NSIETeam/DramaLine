---
id: contributing
title: Contributing Guide
sidebar_position: 2
custom_edit_url: https://github.com/NSIETeam/DramaLine/blob/main/CONTRIBUTING.md
---

# Contributing Guide {#contributing}

Pick one available task in [Issues](https://github.com/NSIETeam/DramaLine/issues). Read [AGENTS.md](https://github.com/NSIETeam/DramaLine/blob/main/AGENTS.md) and work on a dedicated branch in a separate checkout. Include the issue number, verification results and rollback procedure in the pull request. Maintainers merge changes.

## Local Development Environment {#local-development}

If you use Claude Code on Windows and Git checked out symbolic links as regular files, enable Developer Mode in Windows Settings. Then use Git for Windows to clone the repository into a new directory on a local NTFS volume with symbolic links enabled.

```powershell
git clone -c core.symlinks=true https://github.com/NSIETeam/DramaLine.git DramaLine-links
cd DramaLine-links
(Get-Item CLAUDE.md).LinkType  # Should return SymbolicLink
```

```bash
# Prerequisites: Python 3.14+, Node.js 26.14.0+, uv, pnpm (ffmpeg ships with the Python dependency imageio-ffmpeg)
# The documentation site website/ pins its Node version in website/.node-version
# Operating system: Linux / macOS / Windows (Linux/WSL2/Docker is recommended for production)

# Install dependencies
uv sync
cd frontend && pnpm install && cd ..

# Install the pre-commit hooks once (ruff / eslint / actionlint / zizmor)
uv run pre-commit install

# Initialize the database
uv run alembic upgrade head

# Start the backend (terminal 1)
# Note: --reload-dir is required to limit the watched directories; otherwise watchfiles scans
# node_modules / .venv / .git / .worktrees and hundreds of thousands of files, using over 50% of one CPU core
uv run uvicorn server.app:app --reload --reload-dir server --reload-dir lib --port 1241
# On native Windows, drop --reload: with reload enabled, uvicorn on Windows switches to an event loop
# that cannot create subprocesses, so the built-in Agent cannot launch Claude Code. Restart the backend manually after code changes
uv run uvicorn server.app:app --port 1241

# Start the frontend (terminal 2)
cd frontend && pnpm dev

# Open http://localhost:5173
```

When developing in parallel with separate git worktrees, new worktrees do not copy the `projects/` data directory. Automated tests use isolated temporary directories by default. If you need to manually debug a real project in a separate worktree, stop any backend instance writing to the original directory, copy an exclusive data directory clone, and point `ARCREEL_DATA_DIR` to that copy—do not let multiple instances share the main checkout's default data root, as sharing the SQLite database causes lock and startup migration conflicts.

### Documentation Site {#docs-site}

The documentation site in `website/` has its own `pnpm` lockfile. See `website/.node-version` for the Node.js version.

```bash
cd website
pnpm install --frozen-lockfile
pnpm start                 # Local preview
pnpm check                 # Type, format, translation sync, and site consistency checks
pnpm build                 # Build both locales and check links and anchors
```

Site search is available in the built site. Run `pnpm serve` after building to preview it.

## Testing {#testing}

Run `uv run python scripts/gate.py --changed` during development. Add `--full` before pushing to run the complete checks for each affected domain. Incremental backend quick checks share `.testmondata` seeds across worktrees by current `merge-base` in a shared cache directory (defaults to `~/.cache/arcreel/testmon-seeds/`, overridable via `ARCREEL_TESTMON_SEED_DIR`): a single-file snapshot is published atomically only after a cold-start full collection passes (retaining the 2 most recent baselines), and new worktrees matching the same `merge-base` inherit it automatically to skip cold start. For domain and test selection, see "工具链与校验" (Toolchain and checks) in [`AGENTS.md`](https://github.com/NSIETeam/DramaLine/blob/main/AGENTS.md) and [`docs/agents/testing.md`](https://github.com/NSIETeam/DramaLine/blob/main/docs/agents/testing.md).

Pull requests and pushes to `main` run CI checks for the affected domains. Frontend or backend changes require `e2e-live` to pass. Skipping this job fails `ci-required`. Nightly runs the full live E2E suite and reports the results of deep checks. Weekly and release-candidate runs cover all domains, including container health and database compatibility. After changing shared configuration, run **Weekly and release verification** manually in GitHub Actions to check it before the next scheduled run.

### Frontend Live E2E Tests {#frontend-page-tests}

`frontend/e2e/live/` is a full-stack Playwright suite that starts an isolated backend with the built frontend to verify core cross-layer business flows. To run it locally:

```bash
cd frontend
pnpm exec playwright install chromium
pnpm e2e:live
```

For parallel runs, set a separate port (`E2E_PORT`, default 4174) and output directory (`E2E_OUTPUT_DIR`, default `frontend/test-results`) for each suite. Failed tests retain a trace. With `CI=1`, set `PLAYWRIGHT_HTML_OUTPUT_DIR` to choose the HTML report directory. For visual and interactive verification, start an isolated instance with `scripts/local_instance.py start` and attach screenshots or a screen recording to the pull request.

## Dependency Management {#dependency-management}

For the steps to add or upgrade a dependency, see [`docs/agents/dependencies.md`](https://github.com/NSIETeam/DramaLine/blob/main/docs/agents/dependencies.md).

## Documentation Maintenance {#docs-maintenance}

The [documentation site](https://docs.arc-reel.com/en/) publishes the Chinese source from `website/docs/` and the English translations from `website/i18n/en/`. Local previews and builds copy the root `CONTRIBUTING.md` into the site. Update both locales in the same pull request when changing a published page, the README, this guide, or site UI copy. Follow the documentation maintenance instructions in [AGENTS.md](https://github.com/NSIETeam/DramaLine/blob/main/AGENTS.md) to review and verify translations.

### Page Responsibilities {#page-responsibilities}

- **README** explains what ArcReel is for, shows publishable examples, and gives the shortest path to getting started.
- **User guides** explain how creators use ArcReel. The getting-started guide covers the first run, and topic guides cover full workflows and their limits.
- **Operations docs** cover deployment, upgrades, backup and recovery, and database migration.
- **Developer docs** help contributors set up a development environment, understand the architecture, and find extension points. The glossary and ADRs provide domain definitions and decision context.

### Writing Conventions {#writing-conventions}

Update the relevant documentation in the same pull request as the feature change. Write Markdown headings in published pages as `## Heading {#english-id}` with the same anchor in both locales.

Before publishing screenshots, videos, or examples, remove credentials, internal addresses, personal information, and private project content. Confirm that any novels, brands, music, and other materials are cleared for publication. Show real ArcReel output and identify the currency and example whenever you list costs.

## Workflow {#workflow}

### Branch Strategy (trunk-based) {#branching-strategy}

Start with an accepted `main`. Each PR closes one execution task.

### Branch Naming Convention {#branch-naming}

Use `codex/` followed by the lowercase task ID, such as `codex/cast-008`.

### Short Branch Lifetime {#short-lived-branches}

Update the base and check task scope before merging.

### Squash Merge {#squash-merge}

Maintainers merge. Include the task ID and evidence in the body.

## Commit Conventions {#commit-convention}

Use conventional commits. Describe the behavior and target in the title.

## Release Process {#release-process}

Maintainers release an accepted commit manually.

### Workflow {#release-workflow}

Verify the backend, frontend, upgrades, delivery, licensing, corresponding source and artifact digests.

### commit type → version increment {#commit-type-version-bump}

Use patch versions for fixes and minor versions for compatible features. Maintainers review breaking changes separately.

### Commit Examples {#commit-examples}

`feat(casting): preview casting candidates`
