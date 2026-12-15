# [PILOT-002] 每集自动选试拍镜并由导演确认批量放行 · 服务接入与修订保存 [Spec #22]

## Parent

#22 · M4 · 试拍与视频生产 · `PILOT-002` · `codex/pilot-002`

## 1. 使用场景

先用少量镜头验证人物、说话和复杂动作，再让导演决定该集是否值得批量生产。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[PILOT-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/PILOT-001.md)、[BOARD-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BOARD-002.md)、[ROUTE-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/ROUTE-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0009-action-admission.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4454)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/generation/batch_admission.py → BatchAdmission`、`server/services/media/batch_submission.py → submit_web_tasks`、`frontend/src/components/studio/shots/ShotBatchBar.tsx`、`tests/integration/server/services/media/test_batch_submission.py`。
- MODIFY：无。
- CREATE：`server/services/director/pilot.py`。
- TEST：`tests/integration/server/director/test_pilot.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `pilot.py`。导出 SECTION="pilot" 及 async handle(ctx, command)，由注册表加载。 复用 `lib/director/pilot.py` 中的 `select_pilot`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 核对本集 boards、白模摘要、报价与模型；只提交已批准计划，完成后比对实拍与预演，签 pilot 后才能放行剩余镜。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

并排播放试拍、显示覆盖标签和费用，可替换试拍镜、退回分镜或批准本集。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

每集按角色特写、对白、交互三类依次取首个未覆盖镜头，单镜可覆盖多类，最多 3 镜。缺类写出原因，可人工替换；试拍前要求分镜确认和费用预留。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- s2 试拍失败时不能批准整集，补拍仅重试 s2。
- 批准后只需提交 s3；第 1 集放行不自动批准第 2 集。

## 9. 本票验收断言

- [ ] 通过 pilot 分区命令验证正常路径和失败恢复。批准后只需提交 s3；第 1 集放行不自动批准第 2 集。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_pilot.py
uv run python -m pytest -q tests/integration/server/services/media/test_batch_submission.py
python3 tools/dramaline/scope.py --task PILOT-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: PILOT-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
