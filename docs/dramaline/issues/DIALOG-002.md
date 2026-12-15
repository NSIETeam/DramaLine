# [DIALOG-002] 对白听写、角色归属与声画同步复核 · 服务接入与修订保存 [Spec #28]

## Parent

#28 · M5 · 审片与声音 · `DIALOG-002` · `codex/dialog-002`

## 1. 使用场景

从实际成片定位漏字、错词和声画错位，特别关注否定词、数字、电话音和换装后的角色声音。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[DIALOG-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/DIALOG-001.md)、[RESUME-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/RESUME-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0008-shared-playback-schedule.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4457)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/speech/speech_presentation.py → materialize_speech_presentation`、`lib/edit_timeline/subtitles.py → PlacedSubtitle`、`frontend/src/components/studio/edit/EditInspector.tsx`、`tests/unit/lib/speech/test_speech_presentation.py`。
- MODIFY：无。
- CREATE：`server/services/director/dialog.py`。
- TEST：`tests/integration/server/director/test_dialog.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `dialog.py`。导出 SECTION="dialog" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/dialog.py` 中的 `diff_dialogue`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 提取实际播放音频区段，调用可用 ASR；缺失时接受人工听写。角色及唇形状态独立，按原片和交付片分别缓存。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

逐句展示原文、听写、差异与跳播按钮，标注“听字”“说话人”“口型”三个独立状态。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按时间线实际区间切音频，使用配置的转写适配器返回带时间戳文本。仅忽略标点和空白，保留否定、数字与次序。发声身份和口型各自人工确认。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 转写结果为空、无声轨或明显越界时标记待核对，不能视为通过。
- 同镜替换录音只使该镜交付复核过期，其他原片的审片结论仍在。

## 9. 本票验收断言

- [ ] 通过 dialog 分区命令验证正常路径和失败恢复。同镜替换录音只使该镜交付复核过期，其他原片的审片结论仍在。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_dialog.py
uv run python -m pytest -q tests/unit/lib/speech/test_speech_presentation.py
python3 tools/dramaline/scope.py --task DIALOG-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: DIALOG-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
