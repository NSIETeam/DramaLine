# [PROP-002] 追踪道具持有、位置及损坏状态的连续变化 · 服务接入与修订保存 [Spec #12]

## Parent

#12 · M2 · 美术与虚拟演员 · `PROP-002` · `codex/prop-002`

## 1. 使用场景

关键道具被交出、放下或损坏后，下一镜和下一集能沿用正确状态。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[PROP-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/PROP-001.md)、[SET-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/SET-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0005-shot-content-and-inputs.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2164)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/project/episode_asset_references.py → episode_asset_shot_ids`、`lib/script/script_batch_edit.py → execute`、`frontend/src/components/studio/script/ShotForm.tsx`、`tests/integration/lib/script/test_script_batch_edit.py`。
- MODIFY：无。
- CREATE：`server/services/director/prop.py`。
- TEST：`tests/integration/server/director/test_prop.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `prop.py`。导出 SECTION="prop" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/prop.py` 中的 `fold_props`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 将来源和目标绑定真实角色及场景 ID；重排后从首个变化事件回放，稳定状态与已收敛后缀可复用。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

显示持有人、存放位置及状态前后值，可跳转冲突两端并确认合理的画外变化。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按集序、分镜顺序及镜内事件顺序折叠拾取、递交、放下和损坏事件。每次记录起始持有人及前后状态，禁止无证据复位。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- E1S04 未归还就再次出现在岚手中，报告与 E1S03 冲突。
- 重排递交镜后重算下游状态；相同事件重放一次时物品数量仍为 1。

## 9. 本票验收断言

- [ ] 通过 prop 分区命令验证正常路径和失败恢复。重排递交镜后重算下游状态；相同事件重放一次时物品数量仍为 1。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_prop.py
uv run python -m pytest -q tests/integration/lib/script/test_script_batch_edit.py
python3 tools/dramaline/scope.py --task PROP-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: PROP-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
