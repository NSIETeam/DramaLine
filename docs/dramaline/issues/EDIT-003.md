# [EDIT-003] 常见改动的批量编辑与安全预览 · 工作台交互 [Spec 203]

## Parent

#203 · M7 · 剧本创作与市场洞察 · `EDIT-003` · `codex/edit-003`

## 1. 使用场景

人做常见改动必须简单：改名、换说话人、改场景日夜、拆并场、跨集移动、范围替换。全部带预览与逐项采纳，整批可撤销，锁定段落不被批量改。 本次只交付「工作台交互」。

## 2. 依赖和现状

前置合并要求：[EDIT-002](https://github.com/NSIETeam/DramaLine/blob/main/docs/dramaline/issues/EDIT-002.md)。业务前提见 Spec `202`。面板约定照 BASE-003：导出 section 与默认组件，经 dramaline:open 事件进入上下文，使用现有 i18next 实例和组件内中英文资源。后续批量扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`frontend/src/components/writing/WritingPanel.tsx`、`frontend/src/components/studio/director/api.ts → readSection/sendCommand`、`server/services/writing/edit.py`、`tests/integration/lib/script/test_script_batch_edit.py`。
- MODIFY：无。
- CREATE：`frontend/src/components/writing/EditPreview.tsx`。
- TEST：`frontend/src/components/writing/EditPreview.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

工作台 `EditPreview.tsx` 导出 section="writingEdit" 及 default 组件，复用 `api.ts` 的 readSection / sendCommand 类型化传输。面板渲染候选差异列表，字段含 changeId、kind、location、before、after、reason、defaultSelected；支持逐项勾选采纳、全选与反选、误伤普通词的高亮与排除入口、撤销入口。载荷信封沿用 schemaVersion:1、camelCase、有限数值，缺失信息用 `unknown`，可空引用用 `null`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先写受控组件测试，采用现有工作台控件和语言机制。准备空、加载、部分失败、成功和只读态。
2. 实现 EditPreview：差异列表逐项勾选采纳，全选与反选切换 defaultSelected；reason=ordinaryWordMatch 的行高亮并提供排除入口；skipped 逐条显示 segmentId 与 reason=locked；撤销入口二次确认后执行。
3. 按 BASE-003 约定导出 section 与默认面板，dramaline:open 事件进入对应项目与集上下文。apply 前禁用重复提交，冲突时保留本地勾选并提示重新加载。

## 6. 上下游行为

服务端 preview 返回候选差异，apply 落盘并写回执，锁定段落跳过并报告。整批改动写撤销日志，撤销后与原稿逐段相等。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

改名范围分本场、本集、全剧三档；引用绑定生效于发言人、人物表与已绑定引用。普通词与同名误伤默认排除，对白中的称谓需单独勾选。锁定段落不被批量改，界面只报告不代改。

## 8. 异常及联调预期

- 预览含误伤普通词时高亮显示并默认不勾选，用户显式勾选才纳入 apply。
- 保存冲突返回 revision_conflict 时保留本地勾选并提示重新加载；撤销日志不可用时撤销入口禁用并显示原因。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。逐项勾选、全选与反选生效，普通词高亮且默认排除，锁定段落只报告不改。
- [ ] 组件测试注入失败或空数据，核对可见原因、禁用状态和回调参数。模拟 409 仍能复制草稿。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run src/components/writing/EditPreview.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task EDIT-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: EDIT-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
