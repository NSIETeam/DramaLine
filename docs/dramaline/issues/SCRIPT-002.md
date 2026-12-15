# [SCRIPT-002] 导入成稿、自动分集与逐句追溯 · 服务接入与修订保存 [Spec #3]

## Parent

#3 · M1 · 基础工程与剧本理解 · `SCRIPT-002` · `codex/script-002`

## 1. 使用场景

导入多集 TXT、Markdown、DOCX 或粘贴稿后，核对台词顺序、数字和否定词，准确定位到原文。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[SCRIPT-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/SCRIPT-001.md)、[BASE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0002-episode-source-ownership.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/episode/episode_source_commands.py → cut_episodes`、`lib/episode/episode_planner.py → EpisodePlanner`、`frontend/src/components/studio/script/EpisodeSourceView.tsx`、`tests/integration/lib/episode/test_episode_planner.py`。
- MODIFY：无。
- CREATE：`server/services/director/script.py`。
- TEST：`tests/integration/server/director/test_script.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `script.py`。导出 SECTION="script" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/script.py` 中的 `index_script`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 导入预览返回新建、冲突、复用三组；应用时再核对整稿摘要及源文快照。DOCX 在适配层转为有序段落和表格行。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

在原文视图并排展示分集起止行与台词，点击行号跳回原稿，缺失、重复或未确认边界时禁用确认。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以源文件、集号、段落序号和原句 SHA-256 定位。按显式集标题切分，缺少标题时沿用 EpisodePlanner 提议边界并要求确认。对白原句与视觉描述分开。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 将“不是”或“七十”删掉，报告第 1 集第 2 行差异，正式稿不落盘。
- 同稿再次导入新增 0 集。换行符不同的 TXT 与 Word 表格返回相同发声文本，空文档给出空稿提示。

## 9. 本票验收断言

- [ ] 通过 script 分区命令验证正常路径和失败恢复。同稿再次导入新增 0 集。换行符不同的 TXT 与 Word 表格返回相同发声文本，空文档给出空稿提示。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_script.py
uv run python -m pytest -q tests/integration/lib/episode/test_episode_planner.py
python3 tools/dramaline/scope.py --task SCRIPT-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: SCRIPT-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
