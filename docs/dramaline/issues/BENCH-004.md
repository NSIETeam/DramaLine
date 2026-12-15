# [BENCH-004] 原创《灯河》三集真实制作与导演验收 · 三集双画幅实拍与交接 [Spec #31]

## Parent

#31 · M6 · 三集连续交付 · `BENCH-004` · `codex/bench-004`

## 1. 使用场景

用一份可公开的三集原创剧本验证无素材起步、换装、道具易手、真声画及人工返工，记录真实成本与效果。 本次只交付「三集双画幅实拍与交接」。

## 2. 依赖和现状

前置合并要求：[BENCH-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BENCH-003.md)、[EXPORT-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/EXPORT-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0016-usage-and-api-estimates.md)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/final_cut/render_plan.py → plan_render`、`lib/billing/usage_summary.py → build_summary`、`frontend/src/components/studio/StudioExport.tsx`、`tests/integration/server/services/presentation/test_timeline_final_cut.py`。
- MODIFY：无。
- CREATE：`docs/dramaline/acceptance/real-run.md`。
- TEST：`tests/integration/server/director/test_bench_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "seconds": [
      60,
      75,
      90
    ],
    "paidCents": [
      3000,
      4000,
      5000
    ],
    "selected": 24,
    "generated": 30
  },
  "expected": {
    "costPerMinuteCents": 3200,
    "yieldPercent": 80,
    "seconds": 225
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。切换两个画幅检查三集签收及原始分母，缺账单标为未知；打开白模对照并查看失败样本。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。 另在导演授权的预算和外部环境下实拍两种画幅各三集，逐集 60–90 秒，检查每组七次确认、实片声音及剪映打开。留脱敏数据、失败样本与签收日期。缺任一项保留 needs-human。

## 6. 上下游行为

汇总交付清单、审片记录和 API 用量，按集导出脱敏报告。实际账单由导演核对录入，缺失时标记 unknown。 同镜成对比较常规分镜与白模辅助版本，单列越轴、错位、穿帮、废片、返工分钟和实付。比例、模型、预算分层，记录实际样本量和未支持的控制通道。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

将自动化仿真和授权实拍分开记账。每集记录画幅、片长、模型、调用、入选与废弃版本、人工分钟、估算和实付。只有真实交付和导演确认齐备才能标记通过。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 只有模拟推镜或任意集缺少实片和签收时，最终状态仍为待实拍。
- 缺一张账单时实际总成本标为未知；分别验证横屏与竖屏样本，保留两种独立验收记录。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。缺一张账单时实际总成本标为未知；分别验证横屏与竖屏样本，保留两种独立验收记录。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_bench_flow.py
uv run python -m pytest -q tests/integration/server/services/presentation/test_timeline_final_cut.py
python3 tools/dramaline/scope.py --task BENCH-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: BENCH-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
