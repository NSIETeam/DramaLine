# [EXPORT-004] 三集连续性复核与逐集 MP4、字幕和剪映交付 · 跨层回归与交接 [Spec #30]

## Parent

#30 · M6 · 三集连续交付 · `EXPORT-004` · `codex/export-004`

## 1. 使用场景

导演逐集交片，同时核对三集角色、服饰、道具和时间线。剪辑师解压后能继续编辑。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[EXPORT-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/EXPORT-003.md)、[REPAIR-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/REPAIR-004.md)、[MIX-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/MIX-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0008-shared-playback-schedule.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4544)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`server/services/presentation/jianying_drafts.py → export_jianying_draft`、`lib/final_cut/service.py → FinalCutService`、`frontend/src/components/studio/StudioExport.tsx`、`tests/integration/server/services/presentation/test_timeline_jianying_draft.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_export_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "episodes": [
      1,
      2,
      3
    ],
    "failedExport": [
      2
    ],
    "format": "9:16"
  },
  "expected": {
    "ready": [
      1,
      3
    ],
    "retry": [
      2
    ],
    "regenerateVideo": false
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。打开第 2 集缺件详情，补件后单独导出，另两集下载仍指向相同文件。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

调用既有成片服务和 export_jianying_draft，临时目录完成解码、媒体引用和时长校验后发布。失败时保留成功集及历史交付。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

冻结每集时间线修订与素材版本，逐条比对跨集末态和初态。使用同一服务端时间安排生成 MP4、SRT、原片、分轨 WAV、剪映工程及摘要清单。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 第二集丢失引用音轨时标出相对路径和镜号，不发布完整成功标志。
- 替换第二集字幕后第一集、第三集媒体和原片摘要一致；横竖画幅分别解码核对。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。替换第二集字幕后第一集、第三集媒体和原片摘要一致；横竖画幅分别解码核对。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_export_flow.py
uv run python -m pytest -q tests/integration/server/services/presentation/test_timeline_jianying_draft.py
python3 tools/dramaline/scope.py --task EXPORT-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: EXPORT-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
