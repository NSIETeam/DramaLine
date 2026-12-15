# [PILOT-003] 每集自动选试拍镜并由导演确认批量放行 · 工作台交互 [Spec #22]

## Parent

#22 · M4 · 试拍与视频生产 · `PILOT-003` · `codex/pilot-003`

## 1. 使用场景

先用少量镜头验证人物、说话和复杂动作，再让导演决定该集是否值得批量生产。 本次只交付「工作台交互」。

## 2. 依赖和现状

前置合并要求：[PILOT-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/PILOT-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0009-action-admission.md) · [社区原文](https://github.com/ArcReel/ArcReel/issues/4454)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/generation/batch_admission.py → BatchAdmission`、`server/services/media/batch_submission.py → submit_web_tasks`、`frontend/src/components/studio/shots/ShotBatchBar.tsx`、`tests/integration/server/services/media/test_batch_submission.py`。
- MODIFY：无。
- CREATE：`frontend/src/components/studio/director/Pilot.panel.tsx`。
- TEST：`frontend/src/components/studio/director/Pilot.panel.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

导出 `Pilot`，行为由下列组件测试固定。导出 section="pilot" 及 default 组件，使用 DirectorPanelProps 和共享 api.ts。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先写受控组件测试，采用现有工作台控件和语言机制。准备空、加载、部分失败、成功和只读态。
2. 并排播放试拍、显示覆盖标签和费用，可替换试拍镜、退回分镜或批准本集。
3. 取消和 Esc 回到原焦点；异步响应按项目和当前对象过滤。禁用重复提交，冲突时保留本地编辑并提示重新加载。

## 6. 上下游行为

通过现有 batch 提交试拍，保存候选版本及导演放行的输入摘要；素材、画幅或模型变化后要求重新确认相关试拍。 优先用交互或复杂运镜覆盖越轴、遮挡等高风险段，试拍须绑定分镜中已确认的空间修订。比对实际视频与预演首中尾，记录偏差再放行。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

每集按角色特写、对白、交互三类依次取首个未覆盖镜头，单镜可覆盖多类，最多 3 镜。缺类写出原因，可人工替换；试拍前要求分镜确认和费用预留。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- s2 试拍失败时不能批准整集，补拍仅重试 s2。
- 批准后只需提交 s3；第 1 集放行不自动批准第 2 集。

## 9. 本票验收断言

- [ ] 同镜满足两类显示两个原因和一次费用。试拍后移动机位，旧放行提示过期。
- [ ] 组件测试注入失败或空数据，核对可见原因、禁用状态和回调参数。展示截图或键盘操作记录。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run src/components/studio/director/Pilot.panel.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task PILOT-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: PILOT-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
