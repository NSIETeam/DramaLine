# 交给执行模型

从 [任务索引](TASK_INDEX.md) 选择一条可领取任务。认领前检查 GitHub 实际状态和分配人。下列例子使用基础存储任务。

```sh
gh issue view 32 --repo NSIETeam/DramaLine --json title,body,labels,assignees,comments
gh issue edit 32 --repo NSIETeam/DramaLine --add-assignee @me --add-label in-progress --remove-label ready-for-agent
git fetch origin main
git worktree add -b codex/base-001 ../DramaLine-base-001 origin/main
cd ../DramaLine-base-001
uv sync --frozen
pnpm --dir frontend install --frozen-lockfile
```

按本机工作目录规范选择独立路径。在同一账号下运行多个模型时由调度者给每个会话分配不同的任务 ID。多人执行以 `assignees`、`in-progress` 和已有分支为准。每个模型只处理一条执行任务，给它的指令可以直接使用下段。

> 执行 NSIETeam/DramaLine 的 #32 BASE-001。先读 AGENTS.md、CONTRACTS.md、该 Issue 和 docs/dramaline/tasks.json 对应条目。检查前置合并并认领，在独立分支 codex/base-001 工作。先复现正常与失败样例，再只改 MODIFY / CREATE / TEST 文件。按 Issue 第 9、10 节验收。出现缺失契约、前置错误、需要扩大范围或接单状态未知时，保留复现步骤并交维护者。交一个草稿 PR，列实际输出、命令和回退方式，等待维护者验收。

## 提交前

1. 检查 `git diff` 和新增文件。仅暂存任务列出的文件，执行议题的定向测试、范围检查和受影响域闸门。已有回归只读。检查器从目标提交加载清单，比较当前暂存树与共同祖先，连同已有分支提交一起核验。
2. 使用 conventional commit。推送独立分支，用 `.github/pull_request_template.md` 填写 `Task: BASE-001` 和 `Closes #32` 各一行，替换成实际编号。使用 `gh pr create --draft --base main --body-file <正文文件>`。实际测试命令、通过数、失败恢复、界面证据、收费影响和回退都要可核对。
3. 将 `in-progress` 改成 `needs-review`。CI 使用目标分支上的范围脚本检查文件、测试、并发 PR 和先决任务的合并提交。出现冲突时将目标分支同步到本分支并重跑。合并由维护者决定，`high-risk` 逐项检查费用与数据恢复，`needs-human` 由导演提供签收证据。

## 维护者接力

每批合并后，从最新 main 运行 `python3 tools/dramaline/ready.py` 预览新可领任务，再追加 `--apply` 同步 `blocked` 与 `ready-for-agent`。先决任务须有已合并到 main 的同编号 PR，手动关闭 Issue 仍需核对合并证据。`TASK_INDEX.md` 是初始排程，实时状态看 GitHub。

任务外的维护由仓库所有者从本仓 `codex/maintenance-<主题>` 分支提交独立 PR，在正文写 `Maintenance:` 与原因，列出影响和验证方式。该路径适用于调整任务契约、更新 GitHub 依赖或回退。范围检查会验证候选任务图，产品回归仍按变更域执行。改动议题时同步本地镜像、白名单和 GitHub 正文，核对父子及阻塞关系。若上游已被回退，先把受影响任务恢复为 blocked 并重新确认依赖。
