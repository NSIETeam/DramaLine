# [SCRIPT-001] 导入成稿、自动分集与逐句追溯 · 业务规则与验证 [Spec #3]

## Parent

#3 · M1 · 基础工程与剧本理解 · `SCRIPT-001` · `codex/script-001`

## 1. 使用场景

导入多集 TXT、Markdown、DOCX 或粘贴稿后，核对台词顺序、数字和否定词，准确定位到原文。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0002-episode-source-ownership.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/episode/episode_source_commands.py → cut_episodes`、`lib/episode/episode_planner.py → EpisodePlanner`、`frontend/src/components/studio/script/EpisodeSourceView.tsx`、`tests/integration/lib/episode/test_episode_planner.py`。
- MODIFY：无。
- CREATE：`lib/director/script.py`。
- TEST：`tests/unit/lib/director/test_script.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `script.py`。 `index_script(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 index_script(payload)，返回经校验的领域结果。按原文件保留段落映射与换行偏移。仅行首独立集标题可切段，台词内的“第2集”保留；对白去说话人前缀后逐码点比较。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

通过现有源文加载器和 cut_episodes 注册新集。保持手工调整过的本集原文，整本更新只产生待核对差异。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以源文件、集号、段落序号和原句 SHA-256 定位。按显式集标题切分，缺少标题时沿用 EpisodePlanner 提议边界并要求确认。对白原句与视觉描述分开。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 将“不是”或“七十”删掉，报告第 1 集第 2 行差异，正式稿不落盘。
- 同稿再次导入新增 0 集。换行符不同的 TXT 与 Word 表格返回相同发声文本，空文档给出空稿提示。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。将“不是”或“七十”删掉，报告第 1 集第 2 行差异，正式稿不落盘。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_script.py
uv run python -m pytest -q tests/integration/lib/episode/test_episode_planner.py
python3 tools/dramaline/scope.py --task SCRIPT-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: SCRIPT-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
