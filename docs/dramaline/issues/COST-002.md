# [COST-002] 落实项目、单集和重拍的估价、预留及额度控制 · 服务接入与修订保存 [Spec #21]

## Parent

#21 · M4 · 试拍与视频生产 · `COST-002` · `codex/cost-002`

## 1. 使用场景

让导演知道哪一集、哪次重拍会消耗多少预算，同时挡住两个并发提交同时透支额度。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[COST-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/COST-001.md)、[MODEL-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/MODEL-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0016-usage-and-api-estimates.md) · [社区原文](https://github.com/Forget-C/Jellyfish/issues/9)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/billing/ledger.py → Ledger`、`lib/billing/usage_summary.py → build_summary`、`frontend/src/components/studio/shots/ShotEstimate.tsx`、`tests/integration/lib/billing/test_ledger.py`。
- MODIFY：无。
- CREATE：`server/services/director/cost.py`。
- TEST：`tests/integration/server/director/test_cost.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `cost.py`。导出 SECTION="cost" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/cost.py` 中的 `quote_budget`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 用 call_id 关联预留、接单、结算与释放事件。相同 call_id 只入账一次，结果未知保持 pending，互斥区内重验可用额。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

同时列出预算、已用、预留、未知和待确认，按集与重拍筛选，确认显示金额及失效条件。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

同币种使用整数最小货币单位。可用额=预算−已结算−在途预留。依次检查项目、单集与重拍额度；未知价或跨币种要求单次明确授权，未知保留为未知。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 余额 800 时并发两笔 600，只有一笔获得预留，第二笔应暂停。
- 同一 call_id 重复结算一次只扣一次；未知价不计零，已发生的失败调用仍可追溯。

## 9. 本票验收断言

- [ ] 通过 cost 分区命令验证正常路径和失败恢复。同一 call_id 重复结算一次只扣一次；未知价不计零，已发生的失败调用仍可追溯。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_cost.py
uv run python -m pytest -q tests/integration/lib/billing/test_ledger.py
python3 tools/dramaline/scope.py --task COST-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: COST-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
