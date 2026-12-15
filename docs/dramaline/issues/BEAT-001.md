# [BEAT-001] 按场次标记冲突、情绪变化与信息揭示点 · 业务规则与验证 [Spec #5]

## Parent

#5 · M1 · 基础工程与剧本理解 · `BEAT-001` · `codex/beat-001`

## 1. 使用场景

把剧本变成有动机、冲突和停顿的表演计划，防止镜头在剧情揭晓前展示秘密。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0003-incremental-script-authoring.md)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/script/script_writer.py → ScriptWriter`、`lib/script/item_excerpt.py → item_excerpt`、`frontend/src/components/studio/script/ScriptEditor.tsx`、`tests/integration/lib/script/test_script_writer.py`。
- MODIFY：无。
- CREATE：`lib/director/beat.py`。
- TEST：`tests/unit/lib/director/test_beat.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `beat.py`。 `sequence_beats(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "lines": [
      "岚握着封信。",
      "岚拆信。",
      "信里写着七十。"
    ],
    "fact": "七十"
  },
  "expected": {
    "revealLine": 3,
    "hiddenBefore": [
      1,
      2
    ]
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 sequence_beats(payload)，返回经校验的领域结果。将揭示行设为事实可见下界，先检查证据存在，再检查每个节拍引用的事实集合与行号。场次顺序以源文为准。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

保存场次情绪规划并将已确认的节拍送入写镜上下文。断流续做未完成场次，锁住手改节拍。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

给文本模型传原文、已知事实和场次目标，要求返回有序 beats。每项带 sourceLines、情绪起止、角色目标、节奏及首次可见事实。校验每个事实的首次揭示位置。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 让第 1 镜特写信中数字，结果列出提前揭示和证据行 3。
- 将拆信前插入一处沉默，事实仍绑定原文行而非镜号；模型中断后已确认的第一场不重写。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。让第 1 镜特写信中数字，结果列出提前揭示和证据行 3。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_beat.py
uv run python -m pytest -q tests/integration/lib/script/test_script_writer.py
python3 tools/dramaline/scope.py --task BEAT-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: BEAT-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
