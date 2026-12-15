# [REPAIR-001] 按问题类型控制局部修复、重拍次数和费用 · 业务规则与验证 [Spec #27]

## Parent

#27 · M5 · 审片与声音 · `REPAIR-001` · `codex/repair-001`

## 1. 使用场景

只对能够明确定位且在预算内的缺陷返工，避免低置信度判断引起无限次付费。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0010-generation-batch-receipts.md) · [社区原文](https://github.com/chatfire-AI/huobao-drama/issues/84)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/generation/request_identity.py → request_input`、`lib/generation/batch_admission.py → BatchAdmission`、`frontend/src/components/studio/shots/ShotInspector.tsx`、`tests/integration/lib/generation/test_generation_queue_batches.py`。
- MODIFY：无。
- CREATE：`lib/director/repair.py`。
- TEST：`tests/unit/lib/director/test_repair.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `repair.py`。 `plan_repair(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "issue": "prop",
    "verified": true,
    "attempts": 2,
    "limit": 2,
    "budget": 3000
  },
  "expected": {
    "action": "manual",
    "newCalls": 0
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 plan_repair(payload)，返回经校验的领域结果。优先检查 verified、缺陷类别、目标版本与次数。视频限额 min(用户上限,2)，未设为 0；字幕、混音各走局部路径。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

以镜头、版本、缺陷和已执行次数生成修复键，先核对预算与审批，再复用重拍入口，结果回流审片。成功前保留旧候选。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

默认自动重拍额度为 0。显式开启后每镜最多 2 次且受用户设置的更低上限控制；错字幕交剪辑、错声音交混音、确认画面错误才走重拍。同一证据同次只提交一次。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 额度大于 0 但审批已失效，拒绝重拍并返回所需确认项。
- 并发两个相同修复请求只产生 1 条任务；字幕错误产生 0 条视频任务。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。额度大于 0 但审批已失效，拒绝重拍并返回所需确认项。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_repair.py
uv run python -m pytest -q tests/integration/lib/generation/test_generation_queue_batches.py
python3 tools/dramaline/scope.py --task REPAIR-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: REPAIR-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
