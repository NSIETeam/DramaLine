# [MODEL-002] 按配置解析候选模型能力与兼容原因 · 服务接入与修订保存 [Spec #19]

## Parent

#19 · M4 · 试拍与视频生产 · `MODEL-002` · `codex/model-002`

## 1. 使用场景

根据已配置的模型确定哪种画幅、时长、参考图数和发声方式可用，避免在试拍时盲目试错。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[MODEL-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/MODEL-001.md)、[BASE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0015-request-capabilities.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/1753)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/generation/video_request_facts.py → VideoRequestFacts`、`lib/script/reference_video/request_projection.py → project_reference_unit_request`、`frontend/src/components/studio/shots/ShotEstimate.tsx`、`tests/integration/server/routers/providers/test_provider_models_api.py`。
- MODIFY：无。
- CREATE：`server/services/director/model.py`。
- TEST：`tests/integration/server/director/test_model.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `model.py`。导出 SECTION="model" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/model.py` 中的 `filter_models`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 只读取配置能力和请求投影，输出 referenceImage、firstLast、depth、pose、cameraPath 五项独立枚举与限制。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

展示模型对比表、被排除原因、推荐选择与待核实状态，支持重新读取配置。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按上游 catalog 和实际 endpoint 的有效能力取交集；逐项解释时长、比例、参考数量、音频和路由限制。优先用户指定可用模型，缺失能力列为待核实。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 未配置供应商时显示配置入口并保持已有分镜。
- 模型最大参考数未知时列待核实；能力查询图片、视频及语音付费请求均为 0。

## 9. 本票验收断言

- [ ] 通过 model 分区命令验证正常路径和失败恢复。模型最大参考数未知时列待核实；能力查询图片、视频及语音付费请求均为 0。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_model.py
uv run python -m pytest -q tests/integration/server/routers/providers/test_provider_models_api.py
python3 tools/dramaline/scope.py --task MODEL-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: MODEL-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
