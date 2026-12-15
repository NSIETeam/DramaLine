# [VISION-003] 视觉审片定位穿帮、身份变化和动作缺失 · 工作台交互 [Spec #25]

## Parent

#25 · M5 · 审片与声音 · `VISION-003` · `codex/vision-003`

## 1. 使用场景

把人工翻找错误镜头变成可定位的复核清单，附原文依据、实际帧、对照资产和时间点。 本次只交付「工作台交互」。

## 2. 依赖和现状

前置合并要求：[VISION-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/VISION-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0012-artifact-selection-and-currency.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/infra/media_probe.py → probe_video_frame_times`、`lib/backends/text_backends/base.py → TextGenerationResult`、`frontend/src/components/studio/shots/ShotViewer.tsx`、`tests/integration/server/services/presentation/test_timeline_final_cut.py`。
- MODIFY：无。
- CREATE：`frontend/src/components/studio/director/Vision.panel.tsx`。
- TEST：`frontend/src/components/studio/director/Vision.panel.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

导出 `Vision`，行为由下列组件测试固定。导出 section="vision" 及 default 组件，使用 DirectorPanelProps 和共享 api.ts。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先写受控组件测试，采用现有工作台控件和语言机制。准备空、加载、部分失败、成功和只读态。
2. 在播放器按时间点展示证据帧与角色或道具对照，可跳转、确认异常、记误报或重审。
3. 取消和 Esc 回到原焦点；异步响应按项目和当前对象过滤。禁用重复提交，冲突时保留本地编辑并提示重新加载。

## 6. 上下游行为

复用探测器和已配置的多模态后端，按原片哈希、参考版本、提示版本缓存审片结果。无视觉能力、缺帧、低置信度均送人工复核。 将实际帧与 F15 的人、物、左右、视线及遮挡预期按镜内时间对照，附上相邻镜证据。预演通过的镜头仍须核对实片。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按实际可解码范围抽首、中、尾帧和已标注动作处的帧，带上相邻镜尾帧。调用具备图像输入的模型，约束输出为类别、置信度 0..1、在范围内的时间、证据和期望。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 模型返回 5100 ms 或虚构的证据帧则拒收并标记需人工复核。
- 模拟回包置信度 0.42 不触发重拍；同一原片重复打开审片结果新增模型请求 0。

## 9. 本票验收断言

- [ ] 点击铜铃告警定位 2000ms 并看到两组依据。缺帧时显示人工复核，可跳到邻镜。
- [ ] 组件测试注入失败或空数据，核对可见原因、禁用状态和回调参数。展示截图或键盘操作记录。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run src/components/studio/director/Vision.panel.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task VISION-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: VISION-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
