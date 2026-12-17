# [STUDY-002] 爆款学习库与单集转写·弹幕分析 · 服务接入与转写授权 [Spec 205]

## Parent

205 · M7 · 剧本创作与市场洞察 · `STUDY-002` · `codex/study-002`

## 1. 使用场景

编剧写剧本时随手可查爆款拆解。已收集 931 部拆解、65 部试读、53 篇方法论，均为公开阅读材料。并对单集做「转写+弹幕时间对齐」学习分析。本次只交付「服务接入与转写授权」：分析编排与转写适配器契约。

## 2. 依赖和现状

前置合并要求：`STUDY-001` 合并后认领，缺失时报告具体编号。弹幕拉取用 openhongguo SDK listDanmaku(seriesId, episodeId)，按 30 秒窗口分页去重，已实测可用。转写 API 未实测，先以隔离模拟服务验收。

## 3. 精确文件边界

- READ：`lib/study/index.py`、`lib/study/align.py`。
- MODIFY：无。
- CREATE：`server/services/study/__init__.py`、`server/services/study/analyze.py`、`server/services/study/asr.py`。
- TEST：`tests/unit/server/services/study/test_analyze.py`、`tests/fixtures/study/sample.srt`、`tests/fixtures/study/sample-danmaku.json`、`tests/fixtures/study/asr-response.json`。
- PROTECTED：其余路径，包括历史测试、锁文件、CI、任务清单、许可与其他任务代码。若缺少授权，附目标路径和失败原因交维护者拆票。

## 4. 数据与接口

编排模块 `analyze.py`。 `analyze_episode(payload)` 依次执行字幕优先、授权门、ASR、SRT 解析、弹幕拉取、对齐报告。读[共享契约](https://github.com/NSIETeam/DramaLine/blob/main/CONTRACTS.md)。下面是所属功能的最小业务样例，省略外层信封。局部交付以第 5、9 节为准。

```json
{
  "input": {
    "requestId": "study-002-001",
    "episodeId": "ep-01",
    "subtitlePath": null,
    "audioPath": "/data/media/ep-01.m4a",
    "consentGranted": true,
    "danmakuSource": "sdk",
    "seriesId": "series-88"
  },
  "expected": {
    "transcriptSource": "asr",
    "uploadedAudio": true,
    "report": {
      "windowCount": 2,
      "peakCount": 1,
      "danmakuCount": 54,
      "danmakuMissing": false
    }
  }
}
```

适配器 `asr.py`。 `transcribe(audioPath, consentGranted)` 输入本地音频路径与已同意标志，输出 segments，键名固定为 startMs、endMs、text。密钥只读环境变量 HONGGUO_ASR_API_KEY，端点固定 HONGGUO_ASR_BASE_URL。

```json
{
  "input": {
    "audioPath": "/data/media/ep-01.m4a",
    "consentGranted": true
  },
  "expected": {
    "segments": [
      {
        "startMs": 0,
        "endMs": 4200,
        "text": "你还是来了。"
      }
    ]
  }
}
```

## 5. 实施顺序

1. 先在指定测试文件用固定输入写正例和反例，fixture 逐文件给出 sample.srt、sample-danmaku.json、asr-response.json。定义类型与纯函数，领域错误携带对象 ID 和字段路径。
2. 实现 analyze_episode。有字幕直接解析 SRT 跳过 ASR；无字幕先查 consentGranted，未同意返回 awaitingConsent 且不发起任何上传。whisper-1 verbose_json 的时间戳转成 segments 再转 SRT 回存。
3. 实现 transcribe。仅 https 端点且禁重定向，请求体只含音频。超过 25MB 拒绝上传并返回降码率、截段、改用本地 SRT 三条提示。失败或超限保留已有成果，不自动重复扣费。返回新对象，重复计算结果一致。禁止 UI 与真实计费。

## 6. 上下游行为

上游 `STUDY-001` 提供语料索引与对齐模型。下游 `STUDY-003` 渲染对齐报告，`STUDY-004` 做跨层回归。弹幕只走 SDK 分页去重或导入本地弹幕 JSON（id/text/offset_ms）。跨层调用遵循前置契约，改动止于本票路径。

## 7. 必须保留的业务规则

转写走授权门：字幕优先；无字幕时仅在用户显式同意后上传音频到转写 API（OpenAI 兼容 /audio/transcriptions，whisper-1 verbose_json 出时间戳转 SRT）。密钥只走服务端环境配置 HONGGUO_ASR_API_KEY，端点固定 HONGGUO_ASR_BASE_URL 且仅 https、禁重定向。25MB 上限给出降码率、截段、改用本地 SRT 的提示。失败或超限保留已有成果，不自动重复扣费。绝不上传视频与弹幕。只处理本地或用户有权处理的媒体，不做 DRM 解密。弹幕缺失保留缺失，不补零。

## 8. 异常及联调预期

- 无字幕且未显式同意时返回 awaitingConsent，uploadedAudio 为 false，网络层零请求。
- 音频超过 25MB 时拒绝上传，已有转写段与对齐报告保留，不重复扣费。
- 弹幕接口失败或返回空时报告标 danmakuMissing 为 true，窗口计数保留实际值。
- 端点为 http 或跟随重定向时拒绝调用，报出字段路径。绝不上传视频与弹幕。

## 9. 本票验收断言

- [ ] 断言样例中所有 expected 字段与类型。字幕存在时 transcriptSource 为 subtitle 且 uploadedAudio 为 false。
- [ ] 构造未同意、超限、空弹幕与重复 requestId 输入。断言无静默猜测、原对象深比较相等、重放返回原结果。
- [ ] 运行下列命令，记录测试数、关键实际值及上游回归结果。禁止跳过断言、批量更新快照或发起真实收费回归。

## 10. 可复制命令

先按[开发指南](https://github.com/NSIETeam/DramaLine/blob/main/DEVELOPMENT.md)认领，在仓库根目录执行。范围检查前暂存本票改动。

```sh
uv run python -m pytest -q tests/unit/server/services/study/test_analyze.py
uv run python -m pytest -q tests/unit/lib/study/test_index.py
uv run python -m pytest -q tests/unit/lib/study/test_align.py
python3 tools/dramaline/scope.py --task STUDY-002 --base origin/main
uv run python scripts/gate.py --changed --full
```

## 11. 完成与交接

一个草稿 PR，正文独占一行写 `Task: STUDY-002`，另一行写 `Closes #本票数字编号`，替换为当前议题号。列出修改文件、输入与实际输出、失败恢复证据和依赖合并链接。高风险项需人工复核，交付前保留原始测试结果。

## 12. 停止和回退

共享契约不符、超出路径或出现未决付费回执时停止该操作，记录可复现最小输入。回退用独立 revert PR，先检查已合并的依赖方；保留素材、账本、项目与历史审批。
