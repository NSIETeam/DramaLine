# [EDIT-001] 常见改动的批量编辑与安全预览 · 业务规则与验证 [Spec 203]

## Parent

#203 · M7 · 剧本创作与市场洞察 · `EDIT-001` · `codex/edit-001`

## 1. 使用场景

人做常见改动必须简单：改名、换说话人、改场景日夜、拆并场、跨集移动、范围替换。全部带预览与逐项采纳，整批可撤销，锁定段落不被批量改。 本次只交付「业务规则与验证」。

## 2. 依赖和现状

前置合并要求：可立即认领。业务前提见 Spec `202`：写作域模型、导入与版本由 WRT 票交付。本票为纯规则层，输入固定为第 4 节载荷形状，不依赖服务、存储与 UI。后续批量扩展由各前置任务提供，缺失时报告具体编号。

## 3. 精确文件边界

- READ：`lib/script/script_batch_edit.py`、`tests/integration/lib/script/test_script_batch_edit.py`（现有批量编辑惯例与回归，仅对照）。
- MODIFY：无。
- CREATE：`lib/writing/edit.py`。
- TEST：`tests/unit/lib/writing/test_edit.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `edit.py`。`preview_edit(payload)` 返回候选差异，`apply_edit(payload, selection)` 返回新载荷与撤销日志。action 枚举含 renameCharacter、changeSpeaker、rewriteHeading、splitScene、mergeScene、moveAcrossEpisodes、findReplace。每项差异含 changeId、kind、location、before、after、reason、defaultSelected，锁定段落进 skipped 并带 reason。载荷信封沿用 schemaVersion:1、camelCase、有限数值，缺失信息用 `unknown`，可空引用用 `null`。 读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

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

1. 先在指定测试文件用固定输入写正例和反例：改名三种范围、引用绑定、同名普通词排除、对白称谓默认不改、锁定段落跳过。
2. 实现 preview_edit：逐项差异含 before、after、位置、命中原因与 defaultSelected。换说话人、场头改写（场景、内外、日夜）、拆场并场、跨集移动并重编号、范围查找替换共用同一差异形状，预览无副作用。
3. 实现 apply_edit：按勾选集应用，整批写撤销日志，撤销后与原输入逐段相等。返回新对象，重复计算结果一致。禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

服务端 preview 返回候选差异，apply 落盘并写回执。工作台改动预览面板逐项勾选采纳、全选与反选，误伤普通词高亮并提供排除入口，另有撤销入口。 跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

改名范围分本场、本集、全剧三档；引用绑定生效于发言人、人物表与已绑定引用。普通词与同名误伤默认排除，对白中的称谓需单独勾选。锁定段落不被批量改。跨集移动并重编号，序号仅用于展示。整批撤销后与原稿逐段相等。

## 8. 异常及联调预期

- 同名普通词命中进 changes 并标 reason=ordinaryWordMatch，defaultSelected 为 false，不静默改动。
- 无命中返回空 changes 与空 skipped，不报错。撤销日志缺失或段落已改时拒绝撤销并报告受影响段落 ID。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。改名三档范围、引用绑定、普通词排除、对白称谓默认不改、锁定段落跳过均与样例一致。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定，撤销后逐段相等。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/writing/test_edit.py
uv run python -m pytest -q tests/integration/lib/script/test_script_batch_edit.py
python3 tools/dramaline/scope.py --task EDIT-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: EDIT-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
