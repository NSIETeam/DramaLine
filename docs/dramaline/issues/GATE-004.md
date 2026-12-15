# [GATE-004] 全剧定角与逐集分镜、试拍审批和恢复 · 跨层回归与交接 [Spec #6]

## Parent

#6 · M1 · 基础工程与剧本理解 · `GATE-004` · `codex/gate-004`

## 1. 使用场景

导演确认一次全剧美术与演员，每集分别批准分镜和试拍，恢复时知道为什么停、从哪里继续。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[GATE-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/GATE-003.md)、[BASE-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0009-action-admission.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/project/revision_store.py → RevisionStore`、`lib/generation/batch_admission.py → BatchAdmission`、`frontend/src/components/studio/StudioPendingItems.tsx`、`tests/unit/lib/generation/test_batch_admission.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_gate_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "cast": true,
    "boards": [
      1,
      2
    ],
    "pilot": [
      1
    ],
    "episode": 2
  },
  "expected": {
    "allowed": false,
    "next": "pilot",
    "episode": 2
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。第 2 集缺试拍时选择批量，定位第二集试拍；签过第 1 集的入口仍可访问。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

在导演模式所有批量请求的服务端入口重读审批状态。写入审核人、时间、依据和原因，过期返回含受影响对象的冲突。 boards 摘要包含每镜 layout、blocking、camera、frame 与解释性豁免。编辑后只对实际引用了变更内容的镜及其相关审批标记过期。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

顺序为 cast → boards[集] → pilot[集] → batch[集]。确认绑定项目、集、阶段、输入摘要和版本；上游输入变化仅使依赖它的审批过期，保留历史。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 跳过第 2 集试拍直接提交批量请求，拒绝且新增供应商调用 0。
- 第 2 集改一条运镜使该集分镜与试拍需重新确认，第 1 集审批与已下载原片仍可用。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。第 2 集改一条运镜使该集分镜与试拍需重新确认，第 1 集审批与已下载原片仍可用。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_gate_flow.py
uv run python -m pytest -q tests/unit/lib/generation/test_batch_admission.py
python3 tools/dramaline/scope.py --task GATE-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: GATE-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
