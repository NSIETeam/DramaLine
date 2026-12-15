# [CAST-012] 主要角色海选、单候选重试与正式定角 · 完整联调 [Spec #8]

## Parent

#8 · M2 · 美术与虚拟演员 · `CAST-012` · `codex/cast-012`

## 1. 使用场景

导演只给人物设定即可并排比较四个不同演员，同一候选重试时保留其他候选及正式定妆。 本次只交付「完整联调」。

## 2. 依赖和现状

前置合并要求：[CAST-011](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/CAST-011.md)、[STYLE-004](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/STYLE-004.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0006-asset-identity-and-looks.md) · [社区原文](https://github.com/chatfire-AI/huobao-drama/issues/90)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`server/routers/assets/asset_sheets.py → preview_asset_sheet_batch`、`lib/generation/asset_admission.py → require_asset_idle`、`frontend/src/components/studio/assets/AssetStage.tsx`、`tests/integration/server/routers/assets/test_character_derivative_sheet_api.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_cast_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 候选字段 id、characterId 为 string，imageUrl、errorMessage 为 string|null，status 为 queued/generating/completed/failed。画廊输入 candidates、selectedCandidateId:string|null、onPreview(id)、onRetry(id)。a–d 仅为固定测试 ID。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 在真实临时项目走角色映射、四候选、C 重试、比较、确认 B、迟到回调和历史恢复，模拟服务商仅替换远端边界。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

检查任务归属、输入摘要及素材版本后执行候选操作。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

同一角色、同一美术修订下生成四个稳定候选 ID；候选独立于正式资产。只有导演确认时才提升为正式选用的素材版本。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- C 失败只能重做 C，其他三张文件哈希不变。
- 确认 B 后 A 的迟到结果只进入候选历史，跨集仍使用 B。

## 9. 本票验收断言

- [ ] 跨集读取同一 B；旧请求无法覆盖选择。对照正式资产版本数、计费次数与候选目录。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_cast_flow.py
uv run python -m pytest -q tests/integration/server/routers/assets/test_character_derivative_sheet_api.py
python3 tools/dramaline/scope.py --task CAST-012 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: CAST-012`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
