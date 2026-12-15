# [RESUME-003] 批量制作与断线恢复中的重复付费保护 · 工作台交互 [Spec #23]

## Parent

#23 · M4 · 试拍与视频生产 · `RESUME-003` · `codex/resume-003`

## 1. 使用场景

在已有分镜和试拍审批的前提下生产剩余镜头，断网、超时或关机后复用已接单与已下载的结果。 本次只交付「工作台交互」。

## 2. 依赖和现状

前置合并要求：[RESUME-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/RESUME-002.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0011-generation-recovery.md) · [社区原文](https://github.com/chatfire-AI/huobao-drama/issues/88)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/generation/restart_recovery.py → RestartRecovery`、`lib/generation/generation_queue.py → GenerationQueue`、`frontend/src/components/studio/shared/TaskCenterPopover.tsx`、`tests/integration/lib/generation/test_restart_recovery.py`。
- MODIFY：无。
- CREATE：`frontend/src/components/studio/director/Resume.panel.tsx`。
- TEST：`frontend/src/components/studio/director/Resume.panel.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

导出 `Resume`，行为由下列组件测试固定。导出 section="resume" 及 default 组件，使用 DirectorPanelProps 和共享 api.ts。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "shots": 5,
    "failed": [
      3
    ],
    "retry": [
      3
    ],
    "restart": true
  },
  "expected": {
    "submits": [
      1,
      1,
      2,
      1,
      1
    ],
    "completed": 5
  }
}
```

## 5. 实施顺序

1. 先写受控组件测试，采用现有工作台控件和语言机制。准备空、加载、部分失败、成功和只读态。
2. 按镜显示状态、上次操作、恢复查询、重新下载和明确重试；未知状态展示服务商核对步骤和原 ID。
3. 取消和 Esc 回到原焦点；异步响应按项目和当前对象过滤。禁用重复提交，冲突时保留本地编辑并提示重新加载。

## 6. 上下游行为

复用 GenerationQueue、RestartRecovery.dispatch_resumable 和 retry_artifact_download；批次回执与镜号关联，结算与文件落盘冲突时先核查已提交产物。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

区分待提交、已接单、结果待取、接单未知、明确失败、成功。沿用 provider_job_id 恢复；未知返回核对动作，失败需显式重试，下载失败仅重取。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 提交返回前断线时写 unknown，重启不新增提交。测试队列记录必须仍能查到原镜号。
- 已知 job-old 的下载超时只重新取件；同一用户重复点击刷新不创建新任务。

## 9. 本票验收断言

- [ ] 重启后展开第 3 镜并点一次重试，核对另四镜各一次。接单未知时仅展示核查入口。
- [ ] 组件测试注入失败或空数据，核对可见原因、禁用状态和回调参数。展示截图或键盘操作记录。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run src/components/studio/director/Resume.panel.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task RESUME-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: RESUME-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
