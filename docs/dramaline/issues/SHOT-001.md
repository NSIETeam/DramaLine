# [SHOT-001] 生成带叙事动机、轴线和表演提示的导演分镜 · 业务规则与验证 [Spec #14]

## Parent

#14 · M3 · 导演与分镜 · `SHOT-001` · `codex/shot-001`

## 1. 使用场景

将场次节拍拆成有景别、机位、表演动作及原文证据的镜头，重要反应镜不重复台词。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0005-shot-content-and-inputs.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4457)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/script/script_writer.py → ScriptWriter`、`lib/script/script_batch_edit.py → ScriptBatchEditor`、`frontend/src/components/studio/script/ScriptEditor.tsx`、`tests/integration/lib/script/test_script_writer.py`。
- MODIFY：无。
- CREATE：`lib/director/shot.py`。
- TEST：`tests/unit/lib/director/test_shot.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `shot.py`。 `validate_shots(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "beat": "迟疑",
    "lines": [
      "岚按住铜铃。",
      "岚：还没开。",
      "白砚停下。"
    ]
  },
  "expected": {
    "intent": [
      "动作",
      "发言",
      "反应"
    ],
    "speakers": [
      null,
      "岚",
      null
    ]
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 validate_shots(payload)，返回经校验的领域结果。逐镜对齐 sourceLines，建立每句对白唯一归属，动作镜和反应镜 speakers 为空。校验相邻动作起止与当前可见事实。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

复用 ScriptWriter 和 ScriptBatchEditor 的增量写稿、锚点校验和原稿引用；先预览差异再应用，手工定稿镜需单独解除锁定。 每镜草案补 sceneId、演员进出位置、注视对象、主要动作方向、运镜起止意图及证据行，缺项写 unknown。交 F15 自动排演。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

先按节拍规划动机与反应，再生成结构化镜头草案。每镜保留 beatId、sourceLines、景别、动作起止、镜头运动和真实发声者；台词逐句回填。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 模型把第三镜的白砚写成发声者，指出原文行 2 并阻止错误回填。
- 生成在第二镜后中断，恢复时第一镜的人工表演提示仍在，台词只出现一次。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。模型把第三镜的白砚写成发声者，指出原文行 2 并阻止错误回填。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_shot.py
uv run python -m pytest -q tests/integration/lib/script/test_script_writer.py
python3 tools/dramaline/scope.py --task SHOT-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: SHOT-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
