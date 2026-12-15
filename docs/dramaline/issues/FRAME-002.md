# [FRAME-002] 生成前选择 9:16 或 16:9 并核对重构图范围 · 服务接入与修订保存 [Spec #15]

## Parent

#15 · M3 · 导演与分镜 · `FRAME-002` · `codex/frame-002`

## 1. 使用场景

让用户在实际生成前选择横屏或竖屏。更改构图时区分可复用的角色资产和要重做的画面。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[FRAME-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/FRAME-001.md)、[BASE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0015-request-capabilities.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/1753)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/final_cut/render_plan.py → output_profile_for_aspect_ratio`、`lib/generation/video_request_facts.py → VideoRequestFacts`、`frontend/src/components/studio/lobby/NewProjectDialog.tsx`、`tests/unit/lib/final_cut/test_render_plan.py`。
- MODIFY：无。
- CREATE：`server/services/director/frame.py`。
- TEST：`tests/integration/server/director/test_frame.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `frame.py`。导出 SECTION="frame" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/frame.py` 中的 `plan_frame`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 保存制作版本和画幅，在投影、请求和导出对应的上下文中暴露相同 aspectRatio。校验模型能力后才准许启动。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

在首次生成前给出两张比例真实的构图预览，切换后展示受影响镜、预计调用和取消入口。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

仅接受 9:16 和 16:9。竖版按上下纵深与字幕留白组织，横版按左右调度和视线安排。由 output_profile_for_aspect_ratio 取得输出规格；以比例、构图和素材依据定位过期项。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 既选模型只支持竖屏时选横屏，给出不支持原因，媒体提交 0 次。
- 取消切换恢复原计划；同画幅重复确认不增加版本，历史竖屏粗剪可下载。

## 9. 本票验收断言

- [ ] 通过 frame 分区命令验证正常路径和失败恢复。取消切换恢复原计划；同画幅重复确认不增加版本，历史竖屏粗剪可下载。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_frame.py
uv run python -m pytest -q tests/unit/lib/final_cut/test_render_plan.py
python3 tools/dramaline/scope.py --task FRAME-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: FRAME-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
