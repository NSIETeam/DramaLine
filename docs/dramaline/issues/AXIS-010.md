# [AXIS-010] 分镜后自动搭建场景白模、规划走位与运镜轴线并检查连续性 · 自动排演服务与局部失效 [Spec #16]

## Parent

#16 · M3 · 导演与分镜 · `AXIS-010` · `codex/axis-010`

## 1. 使用场景

导演能够在开拍前发现人物无动机换边、反打视线相同和递交动作断裂。 本次只交付「自动排演服务与局部失效」。

## 2. 依赖和现状

前置合并要求：[AXIS-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/AXIS-002.md)、[AXIS-009](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/AXIS-009.md)、[SHOT-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/SHOT-002.md)、[PROP-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/PROP-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0005-shot-content-and-inputs.md) · [社区原文](https://github.com/Stonewuu/ai-fusion-video/issues/2)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/script/reference_video/reference_assets.py → resolve_reference_assets`、`lib/script/script_structure_validator.py → validate_script_structure`、`frontend/src/components/studio/shots/ShotInspector.tsx`、`tests/unit/lib/script/test_script_structure_validator.py`。
- MODIFY：无。
- CREATE：`server/services/director/axis.py`。
- TEST：`tests/integration/server/director/test_axis.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `axis.py`。导出 SECTION="axis" 及 async handle(ctx, command)，由注册表加载。 统一使用 [灯铺空间样本](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/fixtures/space.json)，脚点为 [x,y,z] 米，时间为镜内毫秒。按 layoutId、shotId、revision 引用，摄影视锥与演员关系轴独立。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 注册 axis 的 draft/edit/waive/revoke/preview。读取正式分镜草案和场景资产，自动执行搭景、走位、运镜、检测与投影。分开持久化 layout 和镜内覆写。按引用摘要更新受影响镜和剪接点。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

在检查器并排显示相邻两镜和可解释的轴线警告，支持跳转、填写越轴理由与撤回。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

以同场相邻镜头为比较范围，记录左右位、视线、运动方向与开始结束姿势。越轴需中性过渡或明确导演豁免，换场重置空间参考。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 画外发声者没有出镜时跳过该人物视线检查。
- 插入正面过渡镜后清除越轴告警，其他场次的人工确认继续有效。

## 9. 本票验收断言

- [ ] 移动东门仅影响引用灯铺的镜，改单条轨迹仅重算该镜及邻接点。并发修改返回 409；重放预演无付费。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_axis.py
uv run python -m pytest -q tests/unit/lib/script/test_script_structure_validator.py
python3 tools/dramaline/scope.py --task AXIS-010 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: AXIS-010`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
