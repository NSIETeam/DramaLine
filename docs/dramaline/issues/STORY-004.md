# [STORY-004] 抽取人物关系、地点与世界设定并保留证据 · 跨层回归与交接 [Spec #4]

## Parent

#4 · M1 · 基础工程与剧本理解 · `STORY-004` · `codex/story-004`

## 1. 使用场景

为全剧生成可校对的人物关系和别名清单，避免同一人被重复选角或把不同人误并。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[STORY-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/STORY-003.md)、[SCRIPT-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/SCRIPT-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0006-asset-identity-and-looks.md) · [社区原文](https://github.com/chatfire-AI/huobao-drama/issues/148)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/project/asset_operations.py → ProjectAssetOperations`、`lib/project/episode_asset_references.py → episode_asset_shot_ids`、`frontend/src/components/studio/assets/AssetStage.tsx`、`tests/integration/lib/project/test_asset_merge.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_story_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "lines": [
      "岚（小岚）是白砚的徒弟。"
    ],
    "confirmedAliases": {
      "小岚": "岚"
    }
  },
  "expected": {
    "people": [
      "岚",
      "白砚"
    ],
    "relation": [
      "岚",
      "师父",
      "白砚"
    ],
    "evidence": [
      1
    ]
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 以已注册分区、真实临时工程及实际服务调用复现工作台操作。展开师徒关系，撤销“小岚”合并并刷新；两个实体的证据仍各自可定位。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

按项目同步已确认的关系与资产引用，复用 upsert_assets，保留人工描述和改名映射。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

按集将带行号的原稿送到已配置的结构化文本生成器。解析人物、地点、道具、关系三元组和证据行；姓名去首尾空白。仅已确认的别名能合并身份。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 第二集的“小岚”可能为另一人时列为歧义，保持两个原始引用。
- 模型返回不存在的证据行 9 时拒收该条。重跑后用户修正的师徒关系仍然有效。

## 9. 本票验收断言

- [ ] 逐字段核对业务样例，保留版本、事件与供应商调用计数。模型返回不存在的证据行 9 时拒收该条。重跑后用户修正的师徒关系仍然有效。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_story_flow.py
uv run python -m pytest -q tests/integration/lib/project/test_asset_merge.py
python3 tools/dramaline/scope.py --task STORY-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: STORY-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
