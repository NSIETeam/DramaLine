# [AXIS-013] 分镜后自动搭建场景白模、规划走位与运镜轴线并检查连续性 · 分镜检查器接线和撤销 [Spec #16]

## Parent

#16 · M3 · 导演与分镜 · `AXIS-013` · `codex/axis-013`

## 1. 使用场景

导演能够在开拍前发现人物无动机换边、反打视线相同和递交动作断裂。 本次只交付「分镜检查器接线和撤销」。

## 2. 依赖和现状

前置合并要求：[AXIS-010](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/AXIS-010.md)、[AXIS-011](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/AXIS-011.md)、[AXIS-012](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/AXIS-012.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0005-shot-content-and-inputs.md) · [社区原文](https://github.com/Stonewuu/ai-fusion-video/issues/2)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/script/reference_video/reference_assets.py → resolve_reference_assets`、`lib/script/script_structure_validator.py → validate_script_structure`、`frontend/src/components/studio/shots/ShotInspector.tsx`、`tests/unit/lib/script/test_script_structure_validator.py`。
- MODIFY：`frontend/src/components/studio/shots/ShotInspector.tsx`。
- CREATE：`frontend/src/components/studio/director/Axis.panel.tsx`。
- TEST：`frontend/src/components/studio/director/Axis.panel.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

导出 `Axis`，行为由下列组件测试固定。导出 section="axis" 及 default 组件，使用 DirectorPanelProps 和共享 api.ts。 统一使用 [灯铺空间样本](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/fixtures/space.json)，脚点为 [x,y,z] 米，时间为镜内毫秒。按 layoutId、shotId、revision 引用，摄影视锥与演员关系轴独立。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "scene": "灯铺",
    "pair": [
      "E1S01",
      "E1S02"
    ],
    "gazes": [
      "右",
      "右"
    ],
    "reverse": true
  },
  "expected": {
    "issues": [
      "gaze_conflict"
    ],
    "shots": [
      "E1S01",
      "E1S02"
    ]
  }
}
```

## 5. 实施顺序

1. 先写受控组件测试，采用现有工作台控件和语言机制。准备空、加载、部分失败、成功和只读态。
2. 在 ShotInspector 进入 Axis.panel，组合俯视、取景和相邻镜检查。点击告警同步时间游标，草稿局部撤销、保存、豁免与撤回。按 sceneId 和 shotId 隔离异步请求。
3. 取消和 Esc 回到原焦点；异步响应按项目和当前对象过滤。禁用重复提交，冲突时保留本地编辑并提示重新加载。

## 6. 上下游行为

针对修改镜及其前后邻镜重算告警，绑定两个镜号和修订；按理由保留人工豁免，换版后自动失效。 分镜草案之后自动搭建每个场景的米制白模，在同一时间轴上预演演员、道具和摄影机。区分人物关系轴、运动轴和摄影机轨迹。先检查再由导演在原有分镜环节修正。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以同场相邻镜头为比较范围，记录左右位、视线、运动方向与开始结束姿势。越轴需中性过渡或明确导演豁免，换场重置空间参考。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 画外发声者没有出镜时跳过该人物视线检查。
- 插入正面过渡镜后清除越轴告警，其他场次的人工确认继续有效。

## 9. 本票验收断言

- [ ] 拖动机位穿过关系轴后两个视图同步；保存理由并刷新可回看。409 时保留草稿，切镜不串数据。
- [ ] 组件测试注入失败或空数据，核对可见原因、禁用状态和回调参数。展示截图或键盘操作记录。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run src/components/studio/director/Axis.panel.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task AXIS-013 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: AXIS-013`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
