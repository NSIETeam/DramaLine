# [PACE-001] 依台词实长和模型时长档规划单镜节奏 · 业务规则与验证 [Spec #17]

## Parent

#17 · M3 · 导演与分镜 · `PACE-001` · `codex/pace-001`

## 1. 使用场景

保护长对白、动作停顿和整集时长，避免分镜完成后才发现模型拍不了。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0015-request-capabilities.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/speech/speech_rate.py → estimate_spoken_seconds`、`lib/capabilities/duration_input.py → duration_input_limit_error`、`frontend/src/components/studio/script/ShotForm.tsx`、`tests/unit/lib/speech/test_speech_rate.py`。
- MODIFY：无。
- CREATE：`lib/director/pace.py`。
- TEST：`tests/unit/lib/director/test_pace.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `pace.py`。 `fit_duration(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 fit_duration(payload)，返回经校验的领域结果。计算 speechMs + pauseMs，对正整数档去重排序取首个不小于总长者。无可用档返回需拆句并保留最小值。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

批量提交前核对真实时长和模型档。调整时长只更新目标镜与节奏表，必要时要求导演复核。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

录音时长优先，其次 estimate_spoken_seconds；单位毫秒。加表演停顿后向上匹配可用档，再验整集范围，超限时按标点提议拆分并显示最小可行秒数。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 只有 4000 ms 档时返回需拆镜，保持整句，视频调用为 0。
- 恰好 5000 ms 匹配 5000，三镜目标 12 秒而最短 15 秒时保留分镜并标明差 3 秒。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。只有 4000 ms 档时返回需拆镜，保持整句，视频调用为 0。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_pace.py
uv run python -m pytest -q tests/unit/lib/speech/test_speech_rate.py
python3 tools/dramaline/scope.py --task PACE-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: PACE-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
