# [BASE-002] 独立工作台的导演扩展入口与基线验证 · 受保护的服务端入口 [Spec #2]

## Parent

#2 · M1 · 基础工程与剧本理解 · `BASE-002` · `codex/base-002`

## 1. 使用场景

把后续功能接入真实工作台，隔离每个项目的导演草案，给多模型开发提供稳定入口。 本次只交付「受保护的服务端入口」。

## 2. 依赖和现状

前置合并要求：[BASE-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/BASE-001.md)。基线来自 ArcReel 快照 `2f169d2`。相关实现见 [上游设计记录](https://github.com/NSIETeam/DramaLine/blob/2f169d20cd4978681a1d281b5cdd02866f9690d2/docs/adr/0001-project-write-boundary.md) · [社区原文](https://github.com/ArcReel/ArcReel/pull/4548)。后续导演扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/project/project_store.py → update_project`、`server/routers/projects/projects.py → get_project`、`frontend/src/components/studio/StudioWorkbench.tsx`、`tests/integration/lib/project/test_project_manager_concurrent_save.py`。
- MODIFY：`server/app.py`。
- CREATE：`server/services/director/base.py`、`server/services/director/__init__.py`、`server/services/director/registry.py`、`server/routers/director.py`。
- TEST：`tests/integration/server/director/test_base.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `base.py`。导出 SECTION="base" 及 async handle(ctx, command)，由注册表加载。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 读 BASE 契约并校验项目归属、输入摘要、前置快照和目标修订。把 I/O 放在服务边界，真实业务校验复用领域模块。
2. 在 server/app.py 注册受现有 get_current_user 保护的 APIRouter。启动时按约定注册已有的 director 模块，只暴露注册表中的 section。读接口取快照，命令通过 handle(ctx, command) 调用。base 实现偏好保存、输入校验与变更事件。
3. 复用既有服务、队列和版本管理。先持久化请求意图再发起有副作用操作，重放查回执，接单未知进入核对。只读路径零写入。

## 6. 上下游行为

在工作台顶栏提供「导演」入口，打开侧栏选择集、显示上次保存的阶段。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

定义 v1 命令信封和分区修订。空项目读取为 revision=0。由项目管理器在锁内比较当前分区版本，再合并 director_v1 对象，旧字段完整保留。 导演选择按稳定 ID 关联。旧工程默认读空分区，人工改动和原始素材须可恢复。

## 8. 异常及联调预期

- 两个窗口以版本 0 写不同偏好，只有一个写入，另一个收到 409。
- 旧工程首次打开时字节不变。重复同一 requestId 返回原修订，写入次数为 1。

## 9. 本票验收断言

- [ ] 未登录请求拒绝；合法写后再读 revision=1；未知 section 返回 404，重复请求事件一次。
- [ ] 在写入边界模拟故障或重放，核对旧版本可读、无重复副作用。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/server/director/test_base.py
uv run python -m pytest -q tests/integration/lib/project/test_project_manager_concurrent_save.py
python3 tools/dramaline/scope.py --task BASE-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: BASE-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
