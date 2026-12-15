# [WARD-001] 按集和镜头范围切换角色造型与年龄状态 · 业务规则与验证 [Spec #10]

## Parent

#10 · M2 · 美术与虚拟演员 · `WARD-001` · `codex/ward-001`

## 1. 使用场景

同一角色在雨夜和次日换装，保留面部身份、声音和之前交付的镜头。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0006-asset-identity-and-looks.md) · [社区原文](https://github.com/chatfire-AI/huobao-drama/issues/148)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/project/asset_derivatives.py → resolve_derivative_sheet_source`、`lib/project/episode_asset_references.py → episode_asset_shot_ids`、`frontend/src/components/studio/assets/AssetStage.tsx`、`tests/integration/server/routers/assets/test_character_derivative_sheet_api.py`。
- MODIFY：无。
- CREATE：`lib/director/ward.py`。
- TEST：`tests/unit/lib/director/test_ward.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `ward.py`。 `resolve_wardrobe(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "role": "岚",
    "range": [
      "E2S02",
      "E2S04"
    ],
    "look": "青衣",
    "shots": [
      "E2S01",
      "E2S02",
      "E2S04",
      "E2S05"
    ]
  },
  "expected": {
    "looks": [
      "雨披",
      "青衣",
      "青衣",
      "雨披"
    ]
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 resolve_wardrobe(payload)，返回经校验的领域结果。按当前镜序映射起止 ID 到索引；首尾包含。缺锚、反向或同级重叠不同造型返回冲突，禁止字符串比较镜号。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

将明确生效的造型指向角色衍生图，计算变更影响范围；重排后按锚点镜号重算并提示失效区间。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

使用上游角色与造型分离模型。按本集镜头序列解析闭区间，镜头级覆盖优先于场次，再回退基础造型；同优先级的冲突要求导演裁决。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 删除起始锚点后提示重新选择，禁止把青衣扩展到全剧。
- 在 E2S02 和 E2S04 间插入镜头，继承青衣。第 1 集雨披和声线标识保持原值。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。删除起始锚点后提示重新选择，禁止把青衣扩展到全剧。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_ward.py
uv run python -m pytest -q tests/integration/server/routers/assets/test_character_derivative_sheet_api.py
python3 tools/dramaline/scope.py --task WARD-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: WARD-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
