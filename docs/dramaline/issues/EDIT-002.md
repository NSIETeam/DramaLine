# [EDIT-002] 常见改动的批量编辑与安全预览 · 服务接入与修订保存 [Spec 203]

## Parent

#203 · M7 · 剧本创作与市场洞察 · `EDIT-002` · `codex/edit-002`

## 1. 使用场景

人做常见改动必须简单：改名、换说话人、改场景日夜、拆并场、跨集移动、范围替换。全部带预览与逐项采纳，整批可撤销，锁定段落不被批量改。 本次只交付「服务接入与修订保存」。

## 2. 依赖和现状

前置合并要求：[EDIT-001](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/EDIT-001.md)、[WRT-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/WRT-002.md)。业务前提见 Spec `202`。preview 返回候选差异且无副作用，apply 落盘并写回执；锁定段落跳过并报告。后续批量扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/writing/edit.py`、`server/services/writing/section.py → handle`、`lib/project/project_store.py → update_project`、`tests/integration/lib/project/test_project_manager_concurrent_save.py`。
- MODIFY：无。
- CREATE：`server/services/writing/edit.py`。
- TEST：`tests/unit/server/services/writing/test_edit.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

服务模块 `edit.py`。导出 SECTION="edit" 及 async handle(ctx, command)，由同包注册加载。action 支持 preview 与 apply：preview 返回候选差异且无副作用，apply 按勾选集落盘并写回执，锁定段落跳过并在结果报告 skipped。回执按 requestId 查找：相同重放返回原结果，换内容复用 ID 返回 409，expectedRevision 不符返回 revision_conflict 并带 currentRevision 与 affectedIds。写入只经 ProjectStore.update_project 提交。载荷信封沿用 schemaVersion:1、camelCase、有限数值，缺失信息用 `unknown`，可空引用用 `null`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "action": "renameCharacter",
    "fromName": "齐安",
    "toName": "林安",
    "scope": "series",
    "bindings": [
      "speaker",
      "characterList",
      "boundReference"
    ],
    "includeDialogueMention": false,
    "excludeOrdinaryWord": true
  },
  "expected": {
    "changes": [
      {
        "changeId": "chg-001",
        "kind": "speaker",
        "location": {
          "episodeId": "ep-002",
          "sceneId": "sc-002",
          "segmentId": "sg-005"
        },
        "before": "齐安",
        "after": "林安",
        "reason": "speakerBinding",
        "defaultSelected": true
      },
      {
        "changeId": "chg-002",
        "kind": "dialogueMention",
        "location": {
          "episodeId": "ep-002",
          "sceneId": "sc-003",
          "segmentId": "sg-023"
        },
        "before": "齐安哥，快走。",
        "after": "林安哥，快走。",
        "reason": "dialogueMention",
        "defaultSelected": false
      },
      {
        "changeId": "chg-003",
        "kind": "ordinaryWord",
        "location": {
          "episodeId": "ep-001",
          "sceneId": "sc-001",
          "segmentId": "sg-014"
        },
        "before": "去找个叫齐安的人。",
        "after": "去找个叫林安的人。",
        "reason": "ordinaryWordMatch",
        "defaultSelected": false
      }
    ],
    "skipped": [
      {
        "segmentId": "sg-031",
        "reason": "locked"
      }
    ],
    "undoable": true
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例：preview 无副作用、apply 落盘、重复 requestId 重放、换内容复用 ID、expectedRevision 过期、锁定段落跳过。
2. 实现 `edit.py`：preview 组装候选差异并复用 EDIT-001 的规则结果，apply 按勾选集应用，经 ProjectStore.update_project 提交，锁内比较分区版本。
3. 锁定段落在 apply 时跳过并在结果报告 skipped，不做静默修改。回执摘要取规范化 JSON 的 SHA-256，回调内禁止重复获取项目锁或等待网络，仅在确有写入时发出变更事件。

## 6. 上下游行为

工作台改动预览面板逐项勾选采纳、全选与反选，误伤普通词高亮并提供排除入口，另有撤销入口。集成回归覆盖误伤普通词不误改、撤销后与原稿逐段相等、跨集移动重编号正确、并发冲突与锁定段落保护。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

改名范围分本场、本集、全剧三档；引用绑定生效于发言人、人物表与已绑定引用。普通词与同名误伤默认排除，对白中的称谓需单独勾选。锁定段落不被批量改。整批撤销后与原稿逐段相等。旧工程默认读空分区，人工改动和原始稿件须可恢复。

## 8. 异常及联调预期

- 两个客户端并发 apply 同一草案，只有一个落盘，另一个收到 revision_conflict 并保留本地勾选。
- 重复同一 requestId 返回原回执，写入次数为 1；锁定段落跳过并在结果报告 segmentId 与 reason=locked。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。preview 逐项差异与样例同形，apply 后回执含 skipped 报告，锁定段落原文不变。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定，回执幂等可查。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/server/services/writing/test_edit.py
uv run python -m pytest -q tests/integration/lib/project/test_project_manager_concurrent_save.py
python3 tools/dramaline/scope.py --task EDIT-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: EDIT-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
