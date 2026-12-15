# [CAST-003] 主要角色海选、单候选重试与正式定角 · 请求构造 [Spec #8]

## Parent

#8 · M2 · 美术与虚拟演员 · `CAST-003` · `codex/cast-003`

## 1. 使用场景

导演只给人物设定即可并排比较四个不同演员，同一候选重试时保留其他候选及正式定妆。 本次只交付「请求构造」。

## 2. 依赖和现状

前置合并要求：[CAST-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/CAST-001.md)、[STYLE-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/STYLE-001.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0006-asset-identity-and-looks.md) · [社区原文](https://github.com/chatfire-AI/huobao-drama/issues/90)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`server/routers/assets/asset_sheets.py → preview_asset_sheet_batch`、`lib/generation/asset_admission.py → require_asset_idle`、`frontend/src/components/studio/assets/AssetStage.tsx`、`tests/integration/server/routers/assets/test_character_derivative_sheet_api.py`。
- MODIFY：无。
- CREATE：`lib/director/cast_request.py`。
- TEST：`tests/unit/lib/director/test_cast_request.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `cast_request.py`。 候选字段 id、characterId 为 string，imageUrl、errorMessage 为 string|null，status 为 queued/generating/completed/failed。画廊输入 candidates、selectedCandidateId:string|null、onPreview(id)、onRetry(id)。a–d 仅为固定测试 ID。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "characterId": "role-001",
    "styleRevision": 3,
    "count": 4
  },
  "expected": {
    "ids": [
      "a",
      "b",
      "c",
      "d"
    ],
    "selectedCandidateId": null
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 build_cast_requests。令四项共用故事年龄、背景、构图及风格，分别给出脸型、眉眼、体型等差异；保留候选 ID、风格引用和提示摘要。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

检查任务归属、输入摘要及素材版本后执行候选操作。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

同一角色、同一美术修订下生成四个稳定候选 ID；候选独立于正式资产。只有导演确认时才提升为正式选用的素材版本。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- C 失败只能重做 C，其他三张文件哈希不变。
- 确认 B 后 A 的迟到结果只进入候选历史，跨集仍使用 B。

## 9. 本票验收断言

- [ ] 四份请求共用 styleRevision=3，身份描述各异。空角色拒绝；纯构造无供应商调用。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_cast_request.py
uv run python -m pytest -q tests/integration/server/routers/assets/test_character_derivative_sheet_api.py
python3 tools/dramaline/scope.py --task CAST-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: CAST-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
