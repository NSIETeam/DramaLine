# [COST-001] 落实项目、单集和重拍的估价、预留及额度控制 · 业务规则与验证 [Spec #21]

## Parent

#21 · M4 · 试拍与视频生产 · `COST-001` · `codex/cost-001`

## 1. 使用场景

让导演知道哪一集、哪次重拍会消耗多少预算，同时挡住两个并发提交同时透支额度。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0016-usage-and-api-estimates.md) · [社区原文](https://github.com/Forget-C/Jellyfish/issues/9)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/billing/ledger.py → Ledger`、`lib/billing/usage_summary.py → build_summary`、`frontend/src/components/studio/shots/ShotEstimate.tsx`、`tests/integration/lib/billing/test_ledger.py`。
- MODIFY：无。
- CREATE：`lib/director/cost.py`。
- TEST：`tests/unit/lib/director/test_cost.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `cost.py`。 `quote_budget(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 quote_budget(payload)，返回经校验的领域结果。拒绝负数、小数金额及浮点误差，分别计算三层可用值，取最严格限制。允许恰好用尽额度，缺报价给出 unknown。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

在项目锁内按 requestId 预留；沿用 Ledger 的 call_id 归集实际用量及 API 估价，已接单但结果不明时保留预留，确知未接单才释放。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

同币种使用整数最小货币单位。可用额=预算−已结算−在途预留。依次检查项目、单集与重拍额度；未知价或跨币种要求单次明确授权，未知保留为未知。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 余额 800 时并发两笔 600，只有一笔获得预留，第二笔应暂停。
- 同一 call_id 重复结算一次只扣一次；未知价不计零，已发生的失败调用仍可追溯。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。余额 800 时并发两笔 600，只有一笔获得预留，第二笔应暂停。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_cost.py
uv run python -m pytest -q tests/integration/lib/billing/test_ledger.py
python3 tools/dramaline/scope.py --task COST-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: COST-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
