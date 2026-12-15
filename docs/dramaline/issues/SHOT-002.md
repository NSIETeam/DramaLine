# [SHOT-002] 生成带叙事动机、轴线和表演提示的导演分镜 · 服务接入与修订保存 [Spec #14]

## Parent

#14 · M3 · 导演与分镜 · `SHOT-002` · `codex/shot-002`

## 1. 使用场景

将场次节拍拆成有景别、机位、表演动作及原文证据的镜头，重要反应镜不重复台词。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[SHOT-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/SHOT-001.md)、[BEAT-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BEAT-002.md)、[LOOK-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/LOOK-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0005-shot-content-and-inputs.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4457)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/script/script_writer.py → ScriptWriter`、`lib/script/script_batch_edit.py → ScriptBatchEditor`、`frontend/src/components/studio/script/ScriptEditor.tsx`、`tests/integration/lib/script/test_script_writer.py`。
- MODIFY：无。
- CREATE：`server/services/director/shot.py`。
- TEST：`tests/integration/server/director/test_shot.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `shot.py`。导出 SECTION="shot" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/shot.py` 中的 `validate_shots`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 为每个 beat 请求有序结构化镜头，验证后按稳定 ID 回写草案。输出白模输入记录及缺项，已确认编辑优先。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

显示按节拍分组的可编辑分镜卡，标注无台词反应镜与证据行，允许只重新规划当前节拍。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

先按节拍规划动机与反应，再生成结构化镜头草案。每镜保留 beatId、sourceLines、景别、动作起止、镜头运动和真实发声者；台词逐句回填。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 模型把第三镜的白砚写成发声者，指出原文行 2 并阻止错误回填。
- 生成在第二镜后中断，恢复时第一镜的人工表演提示仍在，台词只出现一次。

## 9. 本票验收断言

- [ ] 通过 shot 分区命令验证正常路径和失败恢复。生成在第二镜后中断，恢复时第一镜的人工表演提示仍在，台词只出现一次。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_shot.py
uv run python -m pytest -q tests/integration/lib/script/test_script_writer.py
python3 tools/dramaline/scope.py --task SHOT-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: SHOT-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
