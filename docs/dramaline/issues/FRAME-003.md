# [FRAME-003] 生成前选择 9:16 或 16:9 并核对重构图范围 · 工作台交互 [Spec #15]

## Parent

#15 · M3 · 导演与分镜 · `FRAME-003` · `codex/frame-003`

## 1. 使用场景

让用户在实际生成前选择横屏或竖屏。更改构图时区分可复用的角色资产和要重做的画面。 本次只交付「工作台交互」。

## 2. 依赖和现状

前置合并要求：[FRAME-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/FRAME-002.md)、[BASE-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-003.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0015-request-capabilities.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/1753)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/final_cut/render_plan.py → output_profile_for_aspect_ratio`、`lib/generation/video_request_facts.py → VideoRequestFacts`、`frontend/src/components/studio/lobby/NewProjectDialog.tsx`、`tests/unit/lib/final_cut/test_render_plan.py`。
- MODIFY：无。
- CREATE：`frontend/src/components/studio/director/Frame.panel.tsx`。
- TEST：`frontend/src/components/studio/director/Frame.panel.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

导出 `Frame`，行为由下列组件测试固定。导出 section="frame" 及 default 组件，使用 DirectorPanelProps 和共享 api.ts。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "from": "9:16",
    "to": "16:9",
    "media": [
      "portrait",
      "shot",
      "video"
    ]
  },
  "expected": {
    "reuse": [
      "portrait"
    ],
    "review": [
      "shot",
      "video"
    ],
    "landscape": true
  }
}
```

## 5. 实施顺序

1. 先写受控组件测试，采用现有工作台控件和语言机制。准备空、加载、部分失败、成功和只读态。
2. 在首次生成前给出两张比例真实的构图预览，切换后展示受影响镜、预计调用和取消入口。
3. 取消和 Esc 回到原焦点；异步响应按项目和当前对象过滤。禁用重复提交，冲突时保留本地编辑并提示重新加载。

## 6. 上下游行为

将选择持久化到本次制作配置并贯穿分镜图、视频请求、预演和导出。切换已拍画幅创建新制作版本，旧文件留存，生成方式沿用项目设定。 画幅改变只重算白模的投影视窗、安全区与关联审批。保留米制场景、角色身高和全剧定角。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

仅接受 9:16 和 16:9。竖版按上下纵深与字幕留白组织，横版按左右调度和视线安排。由 output_profile_for_aspect_ratio 取得输出规格；以比例、构图和素材依据定位过期项。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 既选模型只支持竖屏时选横屏，给出不支持原因，媒体提交 0 次。
- 取消切换恢复原计划；同画幅重复确认不增加版本，历史竖屏粗剪可下载。

## 9. 本票验收断言

- [ ] 点竖版、切横版再取消，检查原值及预览宽高。仅支持单比例时展示具体限制。
- [ ] 组件测试注入失败或空数据，核对可见原因、禁用状态和回调参数。展示截图或键盘操作记录。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run src/components/studio/director/Frame.panel.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task FRAME-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: FRAME-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
