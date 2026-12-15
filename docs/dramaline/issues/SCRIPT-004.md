# [SCRIPT-004] 导入成稿、自动分集与逐句追溯 · 跨层回归与交接 [Spec #3]

## Parent

#3 · M1 · 基础工程与剧本理解 · `SCRIPT-004` · `codex/script-004`

## 1. 使用场景

导入多集 TXT、Markdown、DOCX 或粘贴稿后，核对台词顺序、数字和否定词，准确定位到原文。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[SCRIPT-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/SCRIPT-003.md)、[BASE-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0002-episode-source-ownership.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/episode/episode_source_commands.py → cut_episodes`、`lib/episode/episode_planner.py → EpisodePlanner`、`frontend/src/components/studio/script/EpisodeSourceView.tsx`、`tests/integration/lib/episode/test_episode_planner.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_script_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "filename": "灯河.md",
    "text": "第1集\n岚：不是十七，是七十。\n第2集\n白砚：灯还亮着。"
  },
  "expected": {
    "episodes": [
      1,
      2
    ],
    "dialogue": [
      "不是十七，是七十。",
      "灯还亮着。"
    ]
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。先贴入两集，打开第二句证据，修改否定词再提交，验证焦点回到首个冲突行。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

通过现有源文加载器和 cut_episodes 注册新集。保持手工调整过的本集原文，整本更新只产生待核对差异。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以源文件、集号、段落序号和原句 SHA-256 定位。按显式集标题切分，缺少标题时沿用 EpisodePlanner 提议边界并要求确认。对白原句与视觉描述分开。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 将“不是”或“七十”删掉，报告第 1 集第 2 行差异，正式稿不落盘。
- 同稿再次导入新增 0 集。换行符不同的 TXT 与 Word 表格返回相同发声文本，空文档给出空稿提示。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。同稿再次导入新增 0 集。换行符不同的 TXT 与 Word 表格返回相同发声文本，空文档给出空稿提示。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_script_flow.py
uv run python -m pytest -q tests/integration/lib/episode/test_episode_planner.py
python3 tools/dramaline/scope.py --task SCRIPT-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: SCRIPT-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
