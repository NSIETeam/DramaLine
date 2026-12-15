# [ROUTE-001] 评估镜头难度并给出可解释的候选生产计划 · 业务规则与验证 [Spec #20]

## Parent

#20 · M4 · 试拍与视频生产 · `ROUTE-001` · `codex/route-001`

## 1. 使用场景

用不同生成策略处理空镜、对白、双人交接和情绪高潮，避免整集按最高规格付费。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0015-request-capabilities.md)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/script/shot_models.py → shot_project`、`lib/script/reference_video/request_projection.py → project_reference_unit_request`、`frontend/src/components/studio/shots/ShotBatchBar.tsx`、`tests/integration/lib/script/reference_video/test_reference_unit_request_projection.py`。
- MODIFY：无。
- CREATE：`lib/director/route.py`。
- TEST：`tests/unit/lib/director/test_route.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `route.py`。 `route_shot(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "people": 2,
    "handover": true,
    "cameraMove": true,
    "emotionalPeak": false
  },
  "expected": {
    "score": 4,
    "candidates": 3
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 route_shot(payload)，返回经校验的领域结果。对四项布尔因子分别求和后映射候选数，返回各项贡献。识别同镜多种控制需求与预算上限，人工选择保留来源。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

按镜写入难度因子、候选上限和模型推荐，预估总条数。仅生成计划，实际派发由试拍和批次任务负责。 读取 F15 预演包和 F18 能力表。控制通道明确支持才可传入，普通图像模型使用已审核美术帧或构图文字。额外关键帧进入报价，禁止把灰模当作角色参考。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

基础 0 分。两人及以上加 1，关键道具交接加 2，复杂运镜加 1，重点情绪加 2。0～1 分建议 1 条、2～3 分 2 条、4 分以上 3 条；只在可用模型中选择，保留人工覆盖。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 所有候选模型都缺少必需能力，镜头标记 blocked，禁止静默切换项目模式。
- 空镜得到 1 条，双人递物得到 2 条，手工压到 1 条后刷新仍为 1。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。所有候选模型都缺少必需能力，镜头标记 blocked，禁止静默切换项目模式。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_route.py
uv run python -m pytest -q tests/integration/lib/script/reference_video/test_reference_unit_request_projection.py
python3 tools/dramaline/scope.py --task ROUTE-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: ROUTE-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
