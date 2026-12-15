# [DIALOG-004] 对白听写、角色归属与声画同步复核 · 跨层回归与交接 [Spec #28]

## Parent

#28 · M5 · 审片与声音 · `DIALOG-004` · `codex/dialog-004`

## 1. 使用场景

从实际成片定位漏字、错词和声画错位，特别关注否定词、数字、电话音和换装后的角色声音。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[DIALOG-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/DIALOG-003.md)、[RESUME-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/RESUME-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0008-shared-playback-schedule.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4457)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/speech/speech_presentation.py → materialize_speech_presentation`、`lib/edit_timeline/subtitles.py → PlacedSubtitle`、`frontend/src/components/studio/edit/EditInspector.tsx`、`tests/unit/lib/speech/test_speech_presentation.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_dialog_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "expected": "船还没开。",
    "heard": "船已经开了。",
    "startMs": 10000
  },
  "expected": {
    "match": false,
    "seekMs": 10000,
    "needsHuman": true
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。点击“没”处差异跳到第 10 秒，仅标记听字正确后其他两项仍待核。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

按媒体摘要、区间和角色版本分别保存原片和交付片检查；允许单句录音替换并触发局部复听。缺 ASR 时展示待人工转写。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按时间线实际区间切音频，使用配置的转写适配器返回带时间戳文本。仅忽略标点和空白，保留否定、数字与次序。发声身份和口型各自人工确认。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 转写结果为空、无声轨或明显越界时标记待核对，不能视为通过。
- 同镜替换录音只使该镜交付复核过期，其他原片的审片结论仍在。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。同镜替换录音只使该镜交付复核过期，其他原片的审片结论仍在。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_dialog_flow.py
uv run python -m pytest -q tests/unit/lib/speech/test_speech_presentation.py
python3 tools/dramaline/scope.py --task DIALOG-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: DIALOG-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
