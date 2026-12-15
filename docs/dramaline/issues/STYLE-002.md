# [STYLE-002] 生成三维国漫画风样张并锁定全剧美术设定 · 服务接入与修订保存 [Spec #7]

## Parent

#7 · M2 · 美术与虚拟演员 · `STYLE-002` · `codex/style-002`

## 1. 使用场景

零素材时让导演在同一人物、同一构图下比较三种三维国漫质感，并在续集中沿用同一版设定。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[STYLE-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/STYLE-001.md)、[STORY-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/STORY-002.md)、[GATE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/GATE-002.md)、[FRAME-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/FRAME-002.md)、[COST-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/COST-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0012-artifact-selection-and-currency.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/2181)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/artifacts/generation_input.py → asset_sheet_input`、`lib/project/asset_fingerprints.py → compute_asset_fingerprints`、`frontend/src/components/studio/settings/StudioProjectSettings.tsx`、`tests/unit/lib/artifacts/test_asset_sheet_generation_input.py`。
- MODIFY：无。
- CREATE：`server/services/director/style.py`。
- TEST：`tests/integration/server/director/test_style.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `style.py`。导出 SECTION="style" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/style.py` 中的 `select_style`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "preset": "anim_cn_3d",
    "materials": [
      "瓷釉",
      "绸缎",
      "写实布纹"
    ],
    "selected": 1
  },
  "expected": {
    "material": "绸缎",
    "count": 3,
    "locked": true
  }
}
```

## 5. 实施顺序

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 复用图片队列和 COST 预留，生成同一构图的三张图。按槽位接收异步结果，审核前保留旧版。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

并排预览同构图样张，支持大图、选择、锁定和回看旧版，标出缺图与待重审镜头。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以 anim_cn_3d 为起点，冻结人物比例、材质、主光方向、色板、渲染词和排除项。默认生成 3 张同构图对照，材质为瓷釉、绸缎、写实布纹。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 候选 2 返回空图时不可锁定该张，其他两张继续可选。
- 锁定后更改全局模板描述，已有项目读到的材质仍为绸缎。

## 9. 本票验收断言

- [ ] 通过 style 分区命令验证正常路径和失败恢复。锁定后更改全局模板描述，已有项目读到的材质仍为绸缎。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_style.py
uv run python -m pytest -q tests/unit/lib/artifacts/test_asset_sheet_generation_input.py
python3 tools/dramaline/scope.py --task STYLE-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: STYLE-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
