# [VISION-004] 视觉审片定位穿帮、身份变化和动作缺失 · 跨层回归与交接 [Spec #25]

## Parent

#25 · M5 · 审片与声音 · `VISION-004` · `codex/vision-004`

## 1. 使用场景

把人工翻找错误镜头变成可定位的复核清单，附原文依据、实际帧、对照资产和时间点。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[VISION-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/VISION-003.md)、[TAKE-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/TAKE-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0012-artifact-selection-and-currency.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/infra/media_probe.py → probe_video_frame_times`、`lib/backends/text_backends/base.py → TextGenerationResult`、`frontend/src/components/studio/shots/ShotViewer.tsx`、`tests/integration/server/services/presentation/test_timeline_final_cut.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_vision_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "durationMs": 4000,
    "evidenceMs": [
      0,
      2000,
      3960
    ],
    "expected": "铜铃在白砚手中",
    "observed": "铜铃在岚手中"
  },
  "expected": {
    "category": "prop",
    "atMs": 2000,
    "review": true
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。点击铜铃告警定位 2000ms 并看到两组依据。缺帧时显示人工复核，可跳到邻镜。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

复用探测器和已配置的多模态后端，按原片哈希、参考版本、提示版本缓存审片结果。无视觉能力、缺帧、低置信度均送人工复核。 将实际帧与 F15 的人、物、左右、视线及遮挡预期按镜内时间对照，附上相邻镜证据。预演通过的镜头仍须核对实片。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按实际可解码范围抽首、中、尾帧和已标注动作处的帧，带上相邻镜尾帧。调用具备图像输入的模型，约束输出为类别、置信度 0..1、在范围内的时间、证据和期望。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 模型返回 5100 ms 或虚构的证据帧则拒收并标记需人工复核。
- 模拟回包置信度 0.42 不触发重拍；同一原片重复打开审片结果新增模型请求 0。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。模拟回包置信度 0.42 不触发重拍；同一原片重复打开审片结果新增模型请求 0。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_vision_flow.py
uv run python -m pytest -q tests/integration/server/services/presentation/test_timeline_final_cut.py
python3 tools/dramaline/scope.py --task VISION-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: VISION-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
