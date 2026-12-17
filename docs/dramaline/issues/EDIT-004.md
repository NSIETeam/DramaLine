# [EDIT-004] 常见改动的批量编辑与安全预览 · 跨层回归与交接 [Spec 203]

## Parent

#203 · M7 · 剧本创作与市场洞察 · `EDIT-004` · `codex/edit-004`

## 1. 使用场景

人做常见改动必须简单：改名、换说话人、改场景日夜、拆并场、跨集移动、范围替换。全部带预览与逐项采纳，整批可撤销，锁定段落不被批量改。 本次只交付「跨层回归与交接」。

## 2. 依赖和现状

前置合并要求：[EDIT-003](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/EDIT-003.md)。业务前提见 Spec `202`。集成回归覆盖误伤普通词不误改、撤销后与原稿逐段相等、跨集移动重编号正确、并发冲突与锁定段落保护。后续批量扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/writing/edit.py`、`server/services/writing/edit.py`、`frontend/src/components/writing/EditPreview.tsx`、`tests/integration/lib/script/test_script_batch_edit.py`。
- MODIFY：无。
- CREATE：无。
- TEST：`tests/integration/writing/test_edit_roundtrip.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

交接范围为可重复的回归和实机证据。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 从空白项目准备最小上游快照，使用临时目录和真实应用入口。仅在外部服务边界模拟成功、失败、断流和迟到。
2. 集成回归常见改动链路：改名误伤普通词不误改，对白称谓勾选后才改；整批撤销后与原稿逐段相等；跨集移动重编号正确；锁定段落原文不变并被报告。
3. 完整重放，分别断言撤销日志、重编号结果、并发冲突与恢复结果。若发现业务错误，附失败断言并退回归属任务，保留可复现证据。

## 6. 上下游行为

工作台改动预览面板逐项勾选采纳、全选与反选，误伤普通词高亮并提供排除入口，另有撤销入口。服务端 preview 返回候选差异，apply 落盘并写回执，锁定段落跳过并报告。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

改名范围分本场、本集、全剧三档；引用绑定生效于发言人、人物表与已绑定引用。普通词与同名误伤默认排除。锁定段落不被批量改。跨集移动并重编号，序号仅用于展示。整批撤销后与原稿逐段相等。

## 8. 异常及联调预期

- 误伤普通词的命中经预览排除后不落盘，撤销后与原稿逐段相等。
- 两个客户端并发应用同一草案，只有一个落盘，另一个收到 revision_conflict；锁定段落跳过后其原文与哈希不变。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。误伤普通词不误改，锁定段落原文不变，撤销后逐段相等。
- [ ] 在写入边界模拟故障或重放，核对重编号结果、撤销日志和恢复结果。只读操作比较读前读后文件哈希。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/writing/test_edit_roundtrip.py
uv run python -m pytest -q tests/integration/lib/script/test_script_batch_edit.py
python3 tools/dramaline/scope.py --task EDIT-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: EDIT-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
