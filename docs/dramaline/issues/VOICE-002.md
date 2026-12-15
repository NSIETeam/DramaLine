# [VOICE-002] 角色试音、画外发声归属与跨集声线锁定 · 服务接入与修订保存 [Spec #13]

## Parent

#13 · M2 · 美术与虚拟演员 · `VOICE-002` · `codex/voice-002`

## 1. 使用场景

让每个角色试听同一句原文的可用声线；电话、画外音与换装时继续使用本人声音。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[VOICE-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/VOICE-001.md)、[CAST-010](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/CAST-010.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0008-shared-playback-schedule.md) · [社区原文](https://github.com/chatfire-AI/huobao-drama/issues/85)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/speech/character_voice.py → character_voice_binding`、`lib/script/reference_video/voice_settings.py → VoiceRenderSettings`、`frontend/src/components/studio/assets/AssetStage.tsx`、`tests/integration/lib/generation/test_voice_sample_accounting.py`。
- MODIFY：无。
- CREATE：`server/services/director/voice.py`。
- TEST：`tests/integration/server/director/test_voice.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `voice.py`。导出 SECTION="voice" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/voice.py` 中的 `resolve_voice`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "role": "岚",
    "voice": "v7",
    "lines": [
      "岚：还没开。",
      "岚（电话）：等我。",
      "岚（画外）：回来。"
    ]
  },
  "expected": {
    "voices": [
      "v7",
      "v7",
      "v7"
    ],
    "onScreen": [
      true,
      false,
      false
    ]
  }
}
```

## 5. 实施顺序

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 由配置的配音适配器生成第一句样音并冻结使用依据，按文本和版本缓存，缺支持时进入独立音轨路径。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

提供试听、切换、停止和锁定按钮，重复切换先停止旧播放器，并列出该声线生效集。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按项目角色身份保存供应商、音色、样音版本和授权来源。以第一句原文对比可用声线，旁白独立。画外说话者保留发声引用并从出镜参考中排除。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 同名但身份未确认的旁白要求单独选择，避免复用岚的音色。
- 更换服装后保持 v7；重新试听已缓存的首句不会重复请求。

## 9. 本票验收断言

- [ ] 通过 voice 分区命令验证正常路径和失败恢复。更换服装后保持 v7；重新试听已缓存的首句不会重复请求。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_voice.py
uv run python -m pytest -q tests/integration/lib/generation/test_voice_sample_accounting.py
python3 tools/dramaline/scope.py --task VOICE-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: VOICE-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
