# [TAKE-001] 多候选审片、单镜重拍与历史选片回退 · 业务规则与验证 [Spec #24]

## Parent

#24 · M4 · 试拍与视频生产 · `TAKE-001` · `codex/take-001`

## 1. 使用场景

导演可查看同镜的多次表演，选回旧版本并复用已有原片，避免后返回的新候选覆盖导演选择。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0012-artifact-selection-and-currency.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/artifacts/version_manager.py → VersionManager`、`lib/artifacts/media_artifact_currency.py → build_current_video_artifact_basis`、`frontend/src/components/studio/shots/ShotVersionPopover.tsx`、`tests/integration/server/services/currency/test_artifact_version_restore.py`。
- MODIFY：无。
- CREATE：`lib/director/take.py`。
- TEST：`tests/unit/lib/director/test_take.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `take.py`。 `choose_take(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "selected": "A",
    "choose": "B",
    "lateArrival": "C"
  },
  "expected": {
    "selected": "B",
    "available": [
      "A",
      "B",
      "C"
    ],
    "newVideoRequests": 0
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 choose_take(payload)，返回经校验的领域结果。选用动作依据 expectedSelected 和候选内容版本，迟到结果只加入历史。检查文件存在、剪辑长度和过期标志，再返回选择。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

沿用上游版本管理器及恢复服务同步视频、产物清单和脚本指针，保留审片意见和历史文件。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以稳定镜号、内容版本和生成依据定位候选；先保存结果后选择。选片核查旧选择和素材存在性，时长不足原剪辑区间时标出缺口。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- B 文件损坏或选片期间版本发生变化，回退全部指针并保留 A。
- A→B→A 恢复原片哈希；候选 C 仍可审阅，已有交付历史仍然能下载。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。B 文件损坏或选片期间版本发生变化，回退全部指针并保留 A。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_take.py
uv run python -m pytest -q tests/integration/server/services/currency/test_artifact_version_restore.py
python3 tools/dramaline/scope.py --task TAKE-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: TAKE-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
