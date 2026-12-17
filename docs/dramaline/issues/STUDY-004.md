# [STUDY-004] 爆款学习库与单集转写·弹幕分析 · 跨层回归与工具封装 [Spec 205]

## Parent

205 · M7 · 剧本创作与市场洞察 · `STUDY-004` · `codex/study-004`

## 1. 使用场景

编剧写剧本时随手可查爆款拆解。已收集 931 部拆解、65 部试读、53 篇方法论，均为公开阅读材料。并对单集做「转写+弹幕时间对齐」学习分析。本次只交付「跨层回归与工具封装」：集成回归与命令行入口。

## 2. 依赖和现状

前置合并要求：`STUDY-003` 合并后认领，缺失时报告具体编号。字幕与弹幕用脱敏 fixture，转写走隔离模拟服务。真实转写 API 未实测，报告中明确标注验证状态。

## 3. 精确文件边界

- READ：`server/services/study/analyze.py`、`server/services/study/asr.py`、`lib/study/align.py`、`tests/fixtures/study/sample.srt`、`tests/fixtures/study/sample-danmaku.json`、`tests/fixtures/study/asr-response.json`。
- MODIFY：无。
- CREATE：`server/services/study/cli.py`。
- TEST：`tests/integration/study/test_analyze_roundtrip.py`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

命令行入口 `cli.py`，以 `uv run python -m server.services.study.cli` 调用与 `analyze_episode` 同一编排。读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "requestId": "study-004-001",
    "command": "analyze",
    "episodeId": "ep-01",
    "subtitlePath": "tests/fixtures/study/sample.srt",
    "consentGranted": false,
    "danmakuPath": "tests/fixtures/study/sample-danmaku.json"
  },
  "expected": {
    "transcriptSource": "subtitle",
    "uploadedAudio": false,
    "asrVerificationStatus": "simulated",
    "report": {
      "windowCount": 2,
      "peakCount": 1,
      "danmakuCount": 54,
      "danmakuMissing": false
    }
  }
}
```

asrVerificationStatus 取 verified、simulated、unknown。真实 API 未实测时只写 simulated 或 unknown，禁止写 verified。

## 5. 实施顺序

1. 先在指定集成测试文件用 fixture 写正例和反例。输入经 requestId 幂等，领域错误携带对象 ID 和字段路径。
2. 实现 cli.py。参数解析后调用同一编排，结果以 JSON 输出，键名与第 4 节一致。重复 requestId 重放返回原结果。
3. 逐条覆盖字幕优先、无授权不上传、超限保留成果、空弹幕、未知说话人。返回新对象，重复计算结果一致。禁止 UI、真实计费与真实上传。

## 6. 上下游行为

上游 `STUDY-001` 提供领域模型，`STUDY-002` 提供编排与适配器，`STUDY-003` 消费报告。命令行与工作台读同一报告对象。跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

转写走授权门：字幕优先；无字幕时仅在用户显式同意后上传音频到转写 API（OpenAI 兼容 /audio/transcriptions，whisper-1 verbose_json 出时间戳转 SRT）。密钥只走服务端环境配置 HONGGUO_ASR_API_KEY，端点固定 HONGGUO_ASR_BASE_URL 且仅 https、禁重定向。25MB 上限给出降码率、截段、改用本地 SRT 的提示。失败或超限保留已有成果，不自动重复扣费。绝不上传视频与弹幕。弹幕缺失保留缺失，不补零。

## 8. 异常及联调预期

- 无字幕且未显式同意时不上传音频，报告标 awaitingConsent。
- 超过 25MB 时拒绝上传并保留已有成果，不自动重复扣费。
- 弹幕为空时窗口计数为 0 并标缺失。未知说话人记 unknown，不猜名字。
- 真实转写 API 未实测，asrVerificationStatus 只写 simulated 或 unknown。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。字幕优先时 uploadedAudio 恒为 false。
- [ ] 构造未同意、超限、空弹幕与未知说话人输入。断言无静默猜测、原对象深比较相等、重放返回原结果。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/integration/study/test_analyze_roundtrip.py
uv run python -m pytest -q tests/unit/server/services/study/test_analyze.py
uv run python -m pytest -q tests/unit/lib/study/test_align.py
python3 tools/dramaline/scope.py --task STUDY-004 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: STUDY-004`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
