# [TAKE-003] 多候选审片、单镜重拍与历史选片回退 · 工作台交互 [Spec #24]

## Parent

#24 · M4 · 试拍与视频生产 · `TAKE-003` · `codex/take-003`

## 1. 使用场景

导演可查看同镜的多次表演，选回旧版本并复用已有原片，避免后返回的新候选覆盖导演选择。 本次只交付「工作台交互」。

## 2. 依赖和现状

前置合并要求：[TAKE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/TAKE-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0012-artifact-selection-and-currency.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/artifacts/version_manager.py → VersionManager`、`lib/artifacts/media_artifact_currency.py → build_current_video_artifact_basis`、`frontend/src/components/studio/shots/ShotVersionPopover.tsx`、`tests/integration/server/services/currency/test_artifact_version_restore.py`。
- MODIFY：无。
- CREATE：`frontend/src/components/studio/director/Take.panel.tsx`。
- TEST：`frontend/src/components/studio/director/Take.panel.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

导出 `Take`，行为由下列组件测试固定。导出 section="take" 及 default 组件，使用 DirectorPanelProps 和共享 api.ts。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "selected": "A",
    "choose": "B",
    "lateArrival": "C"
  },
  "expected": {
    "selected": "B",
    "available": [
      "A",
      "B",
      "C"
    ],
    "newVideoRequests": 0
  }
}
```

## 5. 实施顺序

1. 先写受控组件测试，采用现有工作台控件和语言机制。准备空、加载、部分失败、成功和只读态。
2. 在版本弹窗支持双片对照、单镜重拍、选用和回退，展示哪一版被时间线引用。
3. 取消和 Esc 回到原焦点；异步响应按项目和当前对象过滤。禁用重复提交，冲突时保留本地编辑并提示重新加载。

## 6. 上下游行为

沿用上游版本管理器及恢复服务同步视频、产物清单和脚本指针，保留审片意见和历史文件。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以稳定镜号、内容版本和生成依据定位候选；先保存结果后选择。选片核查旧选择和素材存在性，时长不足原剪辑区间时标出缺口。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- B 文件损坏或选片期间版本发生变化，回退全部指针并保留 A。
- A→B→A 恢复原片哈希；候选 C 仍可审阅，已有交付历史仍然能下载。

## 9. 本票验收断言

- [ ] 选 B 后 C 到达，仍高亮 B；恢复 A 时预览剪辑缺口，取消后仍为 B。
- [ ] 组件测试注入失败或空数据，核对可见原因、禁用状态和回调参数。展示截图或键盘操作记录。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run src/components/studio/director/Take.panel.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task TAKE-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: TAKE-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
