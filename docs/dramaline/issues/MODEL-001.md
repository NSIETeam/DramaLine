# [MODEL-001] 按配置解析候选模型能力与兼容原因 · 业务规则与验证 [Spec #19]

## Parent

#19 · M4 · 试拍与视频生产 · `MODEL-001` · `codex/model-001`

## 1. 使用场景

根据已配置的模型确定哪种画幅、时长、参考图数和发声方式可用，避免在试拍时盲目试错。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0015-request-capabilities.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/1753)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/generation/video_request_facts.py → VideoRequestFacts`、`lib/script/reference_video/request_projection.py → project_reference_unit_request`、`frontend/src/components/studio/shots/ShotEstimate.tsx`、`tests/integration/server/routers/providers/test_provider_models_api.py`。
- MODIFY：无。
- CREATE：`lib/director/model.py`。
- TEST：`tests/unit/lib/director/test_model.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `model.py`。 `filter_models(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "ratio": "16:9",
    "refs": 3,
    "models": [
      {
        "id": "a",
        "maxRefs": 2
      },
      {
        "id": "b",
        "maxRefs": 4
      }
    ]
  },
  "expected": {
    "eligible": [
      "b"
    ],
    "excluded": {
      "a": "too_many_refs"
    }
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 filter_models(payload)，返回经校验的领域结果。逐项筛时长、画幅、参考数和控制通道，区分 false 与 unknown。maxRefs 为含所有普通参考的上限。保留用户选择与排除理由。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

通过已配置供应商的能力查询和请求投影返回逐模型诊断。只读查询无需真实试生成；换模型使旧的费用估算失效。 分别返回图像参考、首尾帧、深度、姿态、轨迹控制能力以及数量限制。能力未知走保守路径，预演文件与正式角色参考分槽。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按上游 catalog 和实际 endpoint 的有效能力取交集；逐项解释时长、比例、参考数量、音频和路由限制。优先用户指定可用模型，缺失能力列为待核实。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 未配置供应商时显示配置入口并保持已有分镜。
- 模型最大参考数未知时列待核实；能力查询图片、视频及语音付费请求均为 0。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。未配置供应商时显示配置入口并保持已有分镜。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_model.py
uv run python -m pytest -q tests/integration/server/routers/providers/test_provider_models_api.py
python3 tools/dramaline/scope.py --task MODEL-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: MODEL-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
