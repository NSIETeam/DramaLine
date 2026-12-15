# [BASE-004] 独立工作台的导演扩展入口与基线验证 · 空白与旧库实机验收 [Spec #2]

## Parent

#2 · M1 · 基础工程与剧本理解 · `BASE-004` · `codex/base-004`

## 1. 使用场景

把后续功能接入真实工作台，隔离每个项目的导演草案，给多模型开发提供稳定入口。 本次只交付「空白与旧库实机验收」。

## 2. 依赖和现状

前置合并要求：[BASE-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-003.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0001-project-write-boundary.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/project/project_store.py → update_project`、`server/routers/projects/projects.py → get_project`、`frontend/src/components/studio/StudioWorkbench.tsx`、`tests/integration/lib/project/test_project_manager_concurrent_save.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/server/director/test_base_flow.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "activeEpisode": 1,
    "collapsed": false
  },
  "expected": {
    "activeEpisode": 1,
    "collapsed": false
  }
}
```

## 5. 实施顺序

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 在临时项目用真实应用路由测试读写和并发。手动通过启动实例访问首页、进入项目与切集，检查页面刷新及旧项目原有资产。
3. 完整重放，分别断言原件哈希、状态、费用次数和恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

保存工作区偏好，接入按功能名注册的处理器与变更事件。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

定义 v1 命令信封和分区修订。空项目读取为 revision=0。由项目管理器在锁内比较当前分区版本，再合并 director_v1 对象，旧字段完整保留。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 两个窗口以版本 0 写不同偏好，只有一个写入，另一个收到 409。
- 旧工程首次打开时字节不变。重复同一 requestId 返回原修订，写入次数为 1。

## 9. 本票验收断言

- [ ] 记录首页和 /health 状态、两窗口冲突和现有工作台入口可达，核对日志里同一命令只提交一次。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_base_flow.py
uv run python -m pytest -q tests/integration/lib/project/test_project_manager_concurrent_save.py
python3 tools/dramaline/scope.py --task BASE-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: BASE-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
