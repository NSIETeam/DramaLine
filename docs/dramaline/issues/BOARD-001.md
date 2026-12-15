# [BOARD-001] 编辑分镜、局部修订与有声预演的导演确认 · 业务规则与验证 [Spec #18]

## Parent

#18 · M3 · 导演与分镜 · `BOARD-001` · `codex/board-001`

## 1. 使用场景

拍摄前用定妆参考、分镜图或动作卡配声音预演，导演可以调序、插镜、撤销并确认整集分镜。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0007-independent-timeline-revisions.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/edit_timeline/service.py → EditTimelineService`、`server/services/presentation/timeline_preview.py → TimelinePreviewService`、`frontend/src/components/studio/shots/ShotsStage.tsx`、`tests/integration/lib/edit_timeline/test_service_edit.py`。
- MODIFY：无。
- CREATE：`lib/director/board.py`。
- TEST：`tests/unit/lib/director/test_board.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `board.py`。 `reorder_board(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 reorder_board(payload)，返回经校验的领域结果。用镜号和长度组成有序记录后移动，校验锚点仍存在，按前缀和得到 startsMs；分镜与成片时间线各有独立修订。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

用脚本和时间线各自的修订提交编辑。分镜确认绑定原文、当前资产、画幅和镜头摘要，撤销按历史快照恢复。 本集确认页接入 F15 俯视图和取景器。保留首中尾、轨迹摘要、越轴理由和待核对项。出现未解决的几何阻塞时定位镜号；通过后仅签一次本集分镜。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

复用上游时间线和预演时钟，按稳定镜号维护原声与对白顺序。分镜重排生成新的预演草案，已经编辑过的时间线保持独立。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 另一个窗口删除锚点 s2 后提交，返回冲突并保留本地草稿。
- 缺图时显示动作卡，预演新增视频请求为 0。恢复旧快照后查看先前已导出的时间线。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。另一个窗口删除锚点 s2 后提交，返回冲突并保留本地草稿。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_board.py
uv run python -m pytest -q tests/integration/lib/edit_timeline/test_service_edit.py
python3 tools/dramaline/scope.py --task BOARD-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: BOARD-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
