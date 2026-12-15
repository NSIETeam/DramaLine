# [PILOT-001] 每集自动选试拍镜并由导演确认批量放行 · 业务规则与验证 [Spec #22]

## Parent

#22 · M4 · 试拍与视频生产 · `PILOT-001` · `codex/pilot-001`

## 1. 使用场景

先用少量镜头验证人物、说话和复杂动作，再让导演决定该集是否值得批量生产。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0009-action-admission.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4454)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/generation/batch_admission.py → BatchAdmission`、`server/services/media/batch_submission.py → submit_web_tasks`、`frontend/src/components/studio/shots/ShotBatchBar.tsx`、`tests/integration/server/services/media/test_batch_submission.py`。
- MODIFY：无。
- CREATE：`lib/director/pilot.py`。
- TEST：`tests/unit/lib/director/test_pilot.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `pilot.py`。 `select_pilot(payload)` 返回对象，保留示例中的键名。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "shots": [
      {
        "id": "s1",
        "kinds": [
          "close",
          "speech"
        ]
      },
      {
        "id": "s2",
        "kinds": [
          "action"
        ]
      },
      {
        "id": "s3",
        "kinds": [
          "close"
        ]
      }
    ]
  },
  "expected": {
    "pilot": [
      "s1",
      "s2"
    ],
    "remaining": [
      "s3"
    ]
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 select_pilot(payload)，返回经校验的领域结果。按 close、speech、action 顺序遍历，已有镜覆盖则跳过。每类优先选带空间风险镜，同风险按原序，去重并返回缺类。
3. 返回新对象，重复计算结果一致。外部文本、图片与音频适配器的结果作为已解析输入传入，禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

通过现有 batch 提交试拍，保存候选版本及导演放行的输入摘要；素材、画幅或模型变化后要求重新确认相关试拍。 优先用交互或复杂运镜覆盖越轴、遮挡等高风险段，试拍须绑定分镜中已确认的空间修订。比对实际视频与预演首中尾，记录偏差再放行。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

每集按角色特写、对白、交互三类依次取首个未覆盖镜头，单镜可覆盖多类，最多 3 镜。缺类写出原因，可人工替换；试拍前要求分镜确认和费用预留。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- s2 试拍失败时不能批准整集，补拍仅重试 s2。
- 批准后只需提交 s3；第 1 集放行不自动批准第 2 集。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。s2 试拍失败时不能批准整集，补拍仅重试 s2。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/director/test_pilot.py
uv run python -m pytest -q tests/integration/server/services/media/test_batch_submission.py
python3 tools/dramaline/scope.py --task PILOT-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: PILOT-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
