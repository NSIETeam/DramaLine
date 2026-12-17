# [STUDY-001] 爆款学习库与单集转写·弹幕分析 · 业务规则与验证 [Spec 205]

## Parent

205 · M7 · 剧本创作与市场洞察 · `STUDY-001` · `codex/study-001`

## 1. 使用场景

编剧写剧本时随手可查爆款拆解。已收集 931 部拆解、65 部试读、53 篇方法论，均为公开阅读材料。并对单集做「转写+弹幕时间对齐」学习分析。本次只交付「业务规则与验证」：语料索引模型与单集学习数据模型。

## 2. 依赖和现状

前置合并要求：可立即认领。语料是外部可配置数据目录，仓库只带脱敏小样例，不把全量语料进仓。后续服务接入由 `STUDY-002` 消费本票模型，缺失时报告具体编号。

## 3. 精确文件边界

- READ：无。
- MODIFY：无。
- CREATE：`lib/study/__init__.py`、`lib/study/index.py`、`lib/study/align.py`。
- TEST：`tests/unit/lib/study/test_index.py`、`tests/unit/lib/study/test_align.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

领域模块 `index.py`。 `parse_entry(payload)` 返回经校验的语料索引条目，`query_entries(entries, filters)` 按剧、题材、人物、场次检索。读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "entryId": "corpus-0142",
    "workType": "breakdown",
    "sourceGrade": "structureNotes",
    "subjectKind": "scene",
    "subjectName": "首集开场对峙",
    "publishedOn": "2025-06-30",
    "coveredEpisodes": [1, 2],
    "isFullScript": false
  },
  "expected": {
    "entryId": "corpus-0142",
    "sourceGrade": "structureNotes",
    "isFullScript": false,
    "coveredEpisodes": [1, 2]
  }
}
```

领域模块 `align.py`。 `align_episode(payload)` 以 30 秒窗口对齐对白段与弹幕条，返回窗口、弹幕峰值段与可信度。毫秒从单集起点计。

```json
{
  "input": {
    "dialogue": [
      {
        "segmentId": "seg-1",
        "speaker": "林晚",
        "startMs": 0,
        "endMs": 4200,
        "text": "你还是来了。",
        "confidence": "confirmed"
      }
    ],
    "danmaku": [
      {
        "danmakuId": "dm-1",
        "text": "名场面",
        "offsetMs": 1500
      }
    ],
    "windowMs": 30000
  },
  "expected": {
    "windows": [
      {
        "windowIndex": 0,
        "startMs": 0,
        "endMs": 30000,
        "danmakuCount": 1,
        "isPeak": false
      }
    ],
    "peakCount": 0
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 parse_entry 与 query_entries。来源分级取枚举 structureNotes、partialText、methodology、audienceSample。成片拆解记 structureNotes 且 isFullScript 为 false。缺失枚举记 unknown，可空引用用 null。
3. 实现 align_episode。弹幕按 30 秒窗口计数，峰值段取连续高密度窗口，阈值写死为窗口内 10 条。对白缺说话人记 unknown，可信度取 confirmed、inferred、unknown。返回新对象，重复计算结果一致。禁止文件写入、UI、网络和真实计费。

## 6. 上下游行为

下游 `STUDY-002` 用本票模型承载转写段与弹幕条，`STUDY-003` 用窗口与峰值段渲染时间轴。语料目录由部署方配置，仓库 fixture 逐文件脱敏。跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

来源分级必须体现：成片拆解不等于完整台本；试读是部分正文；拆解是结构笔记；弹幕是观众反应采样。弹幕缺失保留缺失，不补零。转写走授权门：字幕优先，无字幕时仅在用户显式同意后上传音频，绝不上传视频与弹幕。毫秒从单集起点计。ID 为稳定字符串，序号仅用于展示。

## 8. 异常及联调预期

- 弹幕为空时窗口计数为 0 且标记 missing，不出具峰值段。
- 未知说话人记 unknown，不猜名字。发布日期缺失记 unknown，不补当天日期。
- 来源分级缺失或越界时拒绝入库，报出字段路径与条目 ID。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。成片拆解条目 isFullScript 恒为 false。
- [ ] 构造缺字段与重复输入。断言无静默猜测、原对象深比较相等、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/lib/study/test_index.py
uv run python -m pytest -q tests/unit/lib/study/test_align.py
python3 tools/dramaline/scope.py --task STUDY-001 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: STUDY-001`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
