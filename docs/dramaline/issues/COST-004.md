# [COST-004] 落实项目、单集和重拍的估价、预留及额度控制 · 跨层回归与交接 [Spec #21]

## Parent

#21 · M4 · 试拍与视频生产 · `COST-004` · `codex/cost-004`

## 1. 使用场景

让导演知道哪一集、哪次重拍会消耗多少预算，同时挡住两个并发提交同时透支额度。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[COST-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/COST-003.md)、[MODEL-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/MODEL-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0016-usage-and-api-estimates.md) · [社区原文](https://github.com/Forget-C/Jellyfish/issues/9)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/billing/ledger.py → Ledger`、`lib/billing/usage_summary.py → build_summary`、`frontend/src/components/studio/shots/ShotEstimate.tsx`、`tests/integration/lib/billing/test_ledger.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_cost_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "currency": "CNY",
    "limit": 10000,
    "settled": 6200,
    "pending": 3000,
    "proposed": 900
  },
  "expected": {
    "available": 800,
    "allowed": false,
    "shortfall": 100
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。展示 800 可用与差额 100，输入 800 可继续。切换币种时保留原币种数字和未核价状态。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

在项目锁内按 requestId 预留；沿用 Ledger 的 call_id 归集实际用量及 API 估价，已接单但结果不明时保留预留，确知未接单才释放。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

同币种使用整数最小货币单位。可用额=预算−已结算−在途预留。依次检查项目、单集与重拍额度；未知价或跨币种要求单次明确授权，未知保留为未知。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 余额 800 时并发两笔 600，只有一笔获得预留，第二笔应暂停。
- 同一 call_id 重复结算一次只扣一次；未知价不计零，已发生的失败调用仍可追溯。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。同一 call_id 重复结算一次只扣一次；未知价不计零，已发生的失败调用仍可追溯。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_cost_flow.py
uv run python -m pytest -q tests/integration/lib/billing/test_ledger.py
python3 tools/dramaline/scope.py --task COST-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: COST-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
