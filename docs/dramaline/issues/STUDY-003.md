# [STUDY-003] 爆款学习库与单集转写·弹幕分析 · 工作台交互 [Spec 205]

## Parent

205 · M7 · 剧本创作与市场洞察 · `STUDY-003` · `codex/study-003`

## 1. 使用场景

编剧写剧本时随手可查爆款拆解。已收集 931 部拆解、65 部试读、53 篇方法论，均为公开阅读材料。并对单集做「转写+弹幕时间对齐」学习分析。本次只交付「工作台交互」：参考侧栏与单集分析报告页。

## 2. 依赖和现状

前置合并要求：`STUDY-002` 合并后认领，缺失时报告具体编号。侧栏检索读语料索引，报告页读对齐报告。界面文案沿用现有 i18next 实例，组件内中英文资源。

## 3. 精确文件边界

- READ：`server/services/study/analyze.py`、`lib/study/index.py`、`lib/study/align.py`。
- MODIFY：无。
- CREATE：`frontend/src/components/study/StudySidebar.tsx`、`frontend/src/components/study/EpisodeReport.tsx`。
- TEST：`frontend/src/components/study/StudySidebar.test.tsx`、`frontend/src/components/study/EpisodeReport.test.tsx`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

`StudySidebar.tsx` 检索语料条目并渲染来源分级徽标。`EpisodeReport.tsx` 渲染时间码对白、弹幕峰值时间轴、上下文引用与可信度标记。读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "schemaVersion": 1,
  "episodeId": "ep-01",
  "transcriptSource": "subtitle",
  "segments": [
    {
      "segmentId": "seg-1",
      "speaker": "林晚",
      "startMs": 0,
      "endMs": 4200,
      "text": "你还是来了。",
      "confidence": "confirmed",
      "contextRef": "corpus-0142"
    }
  ],
  "windows": [
    {
      "windowIndex": 0,
      "startMs": 0,
      "endMs": 30000,
      "danmakuCount": 21,
      "isPeak": true
    }
  ],
  "danmakuMissing": false
}
```

侧栏条目沿用 `STUDY-001` 的索引对象，键名不变。徽标取 sourceGrade，成片拆解徽标必须附「非完整台本」说明。

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例。定义 props 类型与纯渲染分支，错误展示携带对象 ID 和字段路径。
2. 实现 StudySidebar。按剧、题材、人物、场次过滤，每条渲染 sourceGrade 徽标与覆盖集数。结果为空显示无匹配，不猜补条目。
3. 实现 EpisodeReport。对白按时间码排序，弹幕峰值在时间轴高亮，上下文引用可展开，可信度 confirmed、inferred、unknown 分色标记。禁止文件写入、网络请求与真实计费。

## 6. 上下游行为

上游 `STUDY-002` 产出对齐报告，`STUDY-001` 产出索引与窗口。下游 `STUDY-004` 做跨层回归。转写未授权时报告页只显示授权门提示，不发起上传。跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

来源分级必须体现：成片拆解不等于完整台本；试读是部分正文；拆解是结构笔记；弹幕是观众反应采样。弹幕缺失显示缺失，不补零。可信度 confirmed、inferred、unknown 不混用。密钥只走服务端环境配置 HONGGUO_ASR_API_KEY，绝不进前端。只展示本地或用户有权处理的媒体，不做 DRM 解密。

## 8. 异常及联调预期

- 弹幕为空时峰值轴显示无弹幕采样，窗口计数显示 0 并标缺失。
- 未知说话人显示 unknown，不猜名字。上下文引用缺失显示 null，不虚构条目。
- 未显式同意时报告页显示授权门提示，不触发任何上传。

## 9. 本票验收断言

- [ ] 断言样例中所有字段与类型被渲染。成片拆解徽标带「非完整台本」说明。
- [ ] 构造空弹幕、unknown 说话人与缺上下文输入。断言无静默猜测、无补零渲染、相同输入结果稳定。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
pnpm --dir frontend exec vitest run frontend/src/components/study/StudySidebar.test.tsx
pnpm --dir frontend exec vitest run frontend/src/components/study/EpisodeReport.test.tsx
pnpm --dir frontend typecheck
python3 tools/dramaline/scope.py --task STUDY-003 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: STUDY-003`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
