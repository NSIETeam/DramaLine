# [BOARD-002] 编辑分镜、局部修订与有声预演的导演确认 · 服务接入与修订保存 [Spec #18]

## Parent

#18 · M3 · 导演与分镜 · `BOARD-002` · `codex/board-002`

## 1. 使用场景

拍摄前用定妆参考、分镜图或动作卡配声音预演，导演可以调序、插镜、撤销并确认整集分镜。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[BOARD-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BOARD-001.md)、[WARD-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/WARD-002.md)、[AXIS-014](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/AXIS-014.md)、[PACE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/PACE-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0007-independent-timeline-revisions.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/edit_timeline/service.py → EditTimelineService`、`server/services/presentation/timeline_preview.py → TimelinePreviewService`、`frontend/src/components/studio/shots/ShotsStage.tsx`、`tests/integration/lib/edit_timeline/test_service_edit.py`。
- MODIFY：无。
- CREATE：`server/services/director/board.py`。
- TEST：`tests/integration/server/director/test_board.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `board.py`。导出 SECTION="board" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/board.py` 中的 `reorder_board`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "order": [
      "s1",
      "s2",
      "s3"
    ],
    "move": "s3",
    "before": "s2",
    "lengthMs": [
      3000,
      4000,
      5000
    ]
  },
  "expected": {
    "order": [
      "s1",
      "s3",
      "s2"
    ],
    "startsMs": [
      0,
      3000,
      8000
    ],
    "totalMs": 12000
  }
}
```

## 5. 实施顺序

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 整合 AXIS 输出，读取变更邻镜告警、豁免及画幅。用当前整集摘要调用 GATE 的分镜确认，再次检查编辑期间的并发变更。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

复用审片网格的插入、删除、排序和查看版本入口，提供带声预演、差异摘要及本集分镜确认。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

复用上游时间线和预演时钟，按稳定镜号维护原声与对白顺序。分镜重排生成新的预演草案，已经编辑过的时间线保持独立。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 另一个窗口删除锚点 s2 后提交，返回冲突并保留本地草稿。
- 缺图时显示动作卡，预演新增视频请求为 0。恢复旧快照后查看先前已导出的时间线。

## 9. 本票验收断言

- [ ] 通过 board 分区命令验证正常路径和失败恢复。缺图时显示动作卡，预演新增视频请求为 0。恢复旧快照后查看先前已导出的时间线。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_board.py
uv run python -m pytest -q tests/integration/lib/edit_timeline/test_service_edit.py
python3 tools/dramaline/scope.py --task BOARD-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: BOARD-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
