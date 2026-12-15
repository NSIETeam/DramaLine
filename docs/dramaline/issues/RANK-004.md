# [RANK-004] 按剧情表演和技术质量推荐同镜候选 · 跨层回归与交接 [Spec #26]

## Parent

#26 · M5 · 审片与声音 · `RANK-004` · `codex/rank-004`

## 1. 使用场景

在多条有效候选中优先保留情绪符合原文、前后动作衔接自然的版本，并向导演解释原因。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[RANK-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/RANK-003.md)、[VISION-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/VISION-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0012-artifact-selection-and-currency.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/artifacts/version_manager.py → VersionManager`、`lib/script/item_excerpt.py → position_snapshot`、`frontend/src/components/studio/shots/ShotVersionPopover.tsx`、`tests/unit/lib/artifacts/test_version_manager.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_rank_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "A": [
      90,
      80,
      80,
      100
    ],
    "B": [
      80,
      80,
      80,
      80
    ]
  },
  "expected": {
    "scores": {
      "A": 86.5,
      "B": 80
    },
    "recommended": "A"
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。展开 A 得分 86.5 的四项计算，标记错人后移出推荐，先前人工选片依然可见。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

保存分项得分、证据和推荐依据，读取人工选择优先级。推荐计算不直接改变当前选用版本。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

每项 0..100。情绪 35%、动作 25%、连续性 25%、清晰度 15%，保留两位小数。存在确认的错人或错台词时排除；证据不全列人工复核，同分按稳定 ID 排序。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- A 得分最高但已确认错人，推荐 B；两条均缺证据则无自动推荐。
- 相同输入顺序交换仍得相同排名。已锁定 B 时计算结果不会修改正式版本。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。相同输入顺序交换仍得相同排名。已锁定 B 时计算结果不会修改正式版本。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_rank_flow.py
uv run python -m pytest -q tests/unit/lib/artifacts/test_version_manager.py
python3 tools/dramaline/scope.py --task RANK-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: RANK-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
