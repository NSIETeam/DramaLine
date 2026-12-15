# [LOOK-001] 制作多视角定妆图、近景与基础情绪参考 · 业务规则与验证 [Spec #9]

## Parent

#9 · M2 · 美术与虚拟演员 · `LOOK-001` · `codex/look-001`

## 1. 使用场景

锁定一个演员后提供跨机位可用的脸、发型和体型参考，避免后续镜头继承宫格边框。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0006-asset-identity-and-looks.md) · [社区原文](https://github.com/Stonewuu/ai-fusion-video/issues/28)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/artifacts/generation_input.py → derivative_sheet_input`、`lib/project/asset_derivatives.py → resolve_derivative_sheet_source`、`frontend/src/components/studio/assets/EpisodeSheets.tsx`、`tests/integration/server/services/tasks/test_asset_sheet_generation_input_currency.py`。
- MODIFY：无。
- CREATE：`lib/director/look.py`。
- TEST：`tests/unit/lib/director/test_look.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `look.py`。 `plan_looks(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "actor": "岚",
    "base": "b@3",
    "ready": [
      "front",
      "side",
      "back",
      "body",
      "close",
      "joy",
      "anger",
      "grief"
    ]
  },
  "expected": {
    "missing": [
      "fear"
    ],
    "newCalls": 1
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 plan_looks(payload)，返回经校验的领域结果。固定 front/side/back/body/close/joy/anger/grief/fear 顺序，去重 ready，过期摘要按缺件处理，生成请求以角色、母版版本、槽位去重。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

按缺失槽提交设定图任务并登记产物，生成待选多视角总览，母版变化后对旧结果标识过期。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

从同一候选版本创建正面、侧面、背面、全身、近景和喜怒哀惧共 9 个槽位。每个槽位携带母版摘要和独立完成状态；出片只引用需要的单视图。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 背面使用了不同母版，整套显示待核对而非可确认。
- 缺惧表情仅新增 1 次请求；补齐后再次运行新增 0 次。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。背面使用了不同母版，整套显示待核对而非可确认。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_look.py
uv run python -m pytest -q tests/integration/server/services/tasks/test_asset_sheet_generation_input_currency.py
python3 tools/dramaline/scope.py --task LOOK-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: LOOK-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
