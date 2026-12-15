# [PROP-001] 追踪道具持有、位置及损坏状态的连续变化 · 业务规则与验证 [Spec #12]

## Parent

#12 · M2 · 美术与虚拟演员 · `PROP-001` · `codex/prop-001`

## 1. 使用场景

关键道具被交出、放下或损坏后，下一镜和下一集能沿用正确状态。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0005-shot-content-and-inputs.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/project/episode_asset_references.py → episode_asset_shot_ids`、`lib/script/script_batch_edit.py → execute`、`frontend/src/components/studio/script/ShotForm.tsx`、`tests/integration/lib/script/test_script_batch_edit.py`。
- MODIFY：无。
- CREATE：`lib/director/prop.py`。
- TEST：`tests/unit/lib/director/test_prop.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `prop.py`。 `fold_props(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "item": "铜铃",
    "owner": "岚",
    "events": [
      [
        "E1S03",
        "give",
        "白砚"
      ],
      [
        "E2S02",
        "place",
        "柜台"
      ]
    ]
  },
  "expected": {
    "owner": null,
    "location": "柜台",
    "lastHolder": "白砚"
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 fold_props(payload)，返回经校验的领域结果。以集序、镜头索引、tMs、事件序号排序，重复 eventId 幂等。give 更新 owner，place 保存 lastHolder 并清 owner，非法转移停在冲突前。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

将事件绑定稳定镜号，写入后从最早变动处重算后续依赖；矛盾记录列出源镜和目标镜。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按集序、分镜顺序及镜内事件顺序折叠拾取、递交、放下和损坏事件。每次记录起始持有人及前后状态，禁止无证据复位。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- E1S04 未归还就再次出现在岚手中，报告与 E1S03 冲突。
- 重排递交镜后重算下游状态；相同事件重放一次时物品数量仍为 1。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。E1S04 未归还就再次出现在岚手中，报告与 E1S03 冲突。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_prop.py
uv run python -m pytest -q tests/integration/lib/script/test_script_batch_edit.py
python3 tools/dramaline/scope.py --task PROP-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: PROP-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
