# [PACE-002] 依台词实长和模型时长档规划单镜节奏 · 服务接入与修订保存 [Spec #17]

## Parent

#17 · M3 · 导演与分镜 · `PACE-002` · `codex/pace-002`

## 1. 使用场景

保护长对白、动作停顿和整集时长，避免分镜完成后才发现模型拍不了。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[PACE-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/PACE-001.md)、[VOICE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/VOICE-002.md)、[SHOT-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/SHOT-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0015-request-capabilities.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/speech/speech_rate.py → estimate_spoken_seconds`、`lib/capabilities/duration_input.py → duration_input_limit_error`、`frontend/src/components/studio/script/ShotForm.tsx`、`tests/unit/lib/speech/test_speech_rate.py`。
- MODIFY：无。
- CREATE：`server/services/director/pace.py`。
- TEST：`tests/integration/server/director/test_pace.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `pace.py`。导出 SECTION="pace" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/pace.py` 中的 `fit_duration`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "speechMs": 4200,
    "pauseMs": 400,
    "allowedMs": [
      4000,
      5000,
      6000
    ]
  },
  "expected": {
    "minMs": 4600,
    "requestMs": 5000
  }
}
```

## 5. 实施顺序

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 优先探测实际录音，缺录音才估算，按所选模型的持续时间能力生成方案；每集另计实际时间线长度。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

在镜头行显示台词、停顿、实际申请和整集汇总，提供接受拆分、改时长或保留草稿。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

录音时长优先，其次 estimate_spoken_seconds；单位毫秒。加表演停顿后向上匹配可用档，再验整集范围，超限时按标点提议拆分并显示最小可行秒数。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 只有 4000 ms 档时返回需拆镜，保持整句，视频调用为 0。
- 恰好 5000 ms 匹配 5000，三镜目标 12 秒而最短 15 秒时保留分镜并标明差 3 秒。

## 9. 本票验收断言

- [ ] 通过 pace 分区命令验证正常路径和失败恢复。恰好 5000 ms 匹配 5000，三镜目标 12 秒而最短 15 秒时保留分镜并标明差 3 秒。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_pace.py
uv run python -m pytest -q tests/unit/lib/speech/test_speech_rate.py
python3 tools/dramaline/scope.py --task PACE-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: PACE-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
