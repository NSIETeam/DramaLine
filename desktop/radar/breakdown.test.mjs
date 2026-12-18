// breakdown.test.mjs — 拆爆款（边看边拆 / 上传视频后拆 / 已有报告再拆）离线单测。
// 不联网、不真转写、不 skip：chat / 本机识别环境 / extractLive / extractFrames 全部注入桩。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {store} from './radar.mjs';
import {
  createBreakdown,
  parseSubtitles,
  parseReport,
  attachReportDanmaku,
  extractTimeline,
  extractReportBody,
  computeStats,
  splitContentLines,
  formatMetricsTable,
  truncateTranscript,
  buildBreakdownMessages,
  buildBreakdownReport,
  normalizeAiMarkdown,
  checkAiOutput,
  missingDimensions,
  scrubSecrets,
  parseClockMs,
  formatTimecode,
  formatDuration,
  formatClock,
  breakdownTitleFromReport,
  DISCLAIMER,
  SOURCE_UPLOAD,
  SOURCE_THEATER,
  SOURCE_REPORT,
  SOURCE_REPORT_DANMAKU,
  WATCH_NO_REPORT_MSG,
  CONFIG_MSG,
  OFFLINE_MSG,
  CONSENT_MSG,
} from './breakdown.mjs';

// ---------------------------------------------------------------------------
// 测试夹具
// ---------------------------------------------------------------------------
const KEY = 'sk-test-secret-key-987654';
const MODEL_NAME = 'fake-model';

function fakeStore(initial = {}) {
  const docs = new Map();
  const order = [];
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  for (const [kind, key, value] of initial.entries ?? []) {
    docs.set(`${kind}:${key}`, clone(value));
    order.push(`${kind}:${key}`);
  }
  return {
    docs,
    get(kind, key) { const k = `${kind}:${key}`; return docs.has(k) ? clone(docs.get(k)) : null; },
    put(kind, key, value) {
      const k = `${kind}:${key}`;
      if (!docs.has(k)) order.push(k);
      docs.set(k, clone(value));
    },
    all(kind) {
      // 模拟 ORDER BY rowid DESC：后写入的在前
      return order.filter((k) => k.startsWith(`${kind}:`)).reverse().map((k) => clone(docs.get(k)));
    },
  };
}

function modelStore() {
  return fakeStore({entries: [['setting', 'model', {baseUrl: 'http://127.0.0.1:9/v1', model: MODEL_NAME, apiKey: KEY}]]});
}

const AI_OK = [
  '## ① 一句话卖点与题材定位',
  '- 一句话卖点：被退婚的女主当众亮出合同反手打脸。题材定位：都市逆袭、女频爽感（推断，依据开场冲突与台词）。',
  '- 依据与边界：材料只提供本集 24 秒转写与弹幕样本，没有播放量、完播率或平台热度数据，因此这里只谈内容定位，不对爆款表现下结论。',
  '## ② 开场 0–30 秒钩子/冲突',
  '- 00:00:00,000 原文「这婚我不结了」直接抛出冲突；00:00:08,000 原文「合同在这里。」给出反转钩子。',
  '- 钩子类型判断：属于「冲突前置 + 证据反转」的组合；0–30 秒内先给情绪冲突，再给一个待验证的问题（合同能否生效），符合短剧开场快速留人的常见节拍（推断）。',
  '## ③ 人设与关系张力',
  '- 林晚（被退婚方）与顾总（施压方）存在权力差与信息差；林晚握有合同是推断的反转支点。',
  '- 关系线索只来自台词中的称呼与动作，材料没有交代两人前史；若要写人设小传，需要补充前情或前几集转写，不能凭空设定。',
  '## ④ 节奏结构：铺垫→冲突→反转/爽点→集尾卡点',
  '- 00:00:00,000–00:00:03,000 冲突开场；00:00:03,000–00:00:08,000 对峙铺垫；00:00:08,000–00:00:16,000 反转亮合同；00:00:16,000–00:00:24,000 全场安静形成集尾卡点。单集材料，按本集时间轴逐段说明。',
  '- 时长占比估算：冲突开场约 3 秒、铺垫约 5 秒、反转约 8 秒、卡点约 8 秒；本集仅 24 秒，属于切片/片段级材料，不能据此推断整集甚至整剧的节奏。',
  '## ⑤ 台词与口语化',
  '- 金句：「这婚我不结了」（00:00:00,000）、「合同在这里。」（00:00:08,000）短促有力；未见明显长句，但需核对 ASR 断句。',
  '- 可改进点：顾总的「你确定？」只有三个字，压迫感可以更强；林晚亮合同时缺少动作提示，若改编可补一个递合同/摔合同的短动作。',
  '## ⑥ 弹幕/观众反应共振点',
  '- 数据事实：原报告弹幕样本 5 条（样本不完整，非全量），峰值 00:00–00:10 为 3 条（这是样本计数，不是全量观众情绪）；本集评论数 80 条为平台分集评论口径。原因假设：观众可能对开场即冲突与亮合同反转产生共振（推断，需更多样本验证）。',
  '- 口径提醒：评论数为平台分集评论口径，和弹幕样本不是同一口径，不能相加或互相换算；共振原因只是假设，不能当作平台数据结论。',
  '## ⑦ 可复用套路清单',
  '- 套路 1（本次材料证据）：开场 3 秒内抛退婚冲突（00:00:00,000）→ 8 秒亮合同反转（00:00:08,000）→ 集尾留白；适用女频逆袭，风险是撞车多。',
  '- 套路 2（通用套路）：施压者先嚣张、主角后亮证据；前置条件是证据前置埋伏笔；节拍为对峙→亮证→打脸。',
  '- 套路 3（可用于集纲）：把「合同/证据」换成任意可验证物件（录音、鉴定书、股权协议），先让反派否认，再让主角当场验证；集尾用全场安静或第三方反应做卡点。',
  '## ⑧ 风险与同质化提醒',
  '- 退婚/打脸桥段同质化严重；单集样本 + ASR 可能有错字漏句；弹幕非全量；本报告不构成平台表现判断。',
  '- 另外要留意价值导向与审核风险：当众羞辱、财物纠纷等情节需要控制尺度，避免教唆或过度渲染对立。',
  '## ⑨ 改编/练习作业',
  '- 作业 1：保留 00:00:00,000 的开场冲突，把「合同在这里」改为动作亮证，产出 30 秒开场并自检是否 3 秒内出现冲突。',
  '- 作业 2：给 00:00:16,000 的集尾加一句钩子台词，产出 3 个版本并互评。',
  '- 作业 3：把 00:00:03,000–00:00:08,000 的 5 秒对峙压缩成 3 秒，比较两种节奏的紧张感差异。',
  '',
  DISCLAIMER,
].join('\n');

function makeChat(result = AI_OK) {
  const calls = [];
  const fn = async (s, messages, opts) => {
    calls.push({s, messages, opts});
    if (result instanceof Error) throw result;
    if (typeof result === 'function') return result(messages, opts);
    return result;
  };
  fn.calls = calls;
  return fn;
}

function readyCfg(overrides = {}) {
  return {ffmpeg: '/fake/ffmpeg', python: '/fake/python', model: '/fake/model', speechPy: '/fake/speech.py', ready: true, problem: null, problems: [], ...overrides};
}

const THEATER_MD = `# 红果剧场：退婚千金 第2集

来源：红果剧场（公开播放下载）· 本机转写；非原始拍摄剧本，时间轴与台词由本机语音识别自动生成，可能存在错字、漏字与断句偏差。

- 剧名：退婚千金
- 集号：第 2 集
- 生成时间：2026-12-17T10:00:00.000Z
- 台词片段：4 段
- 弹幕样本：5 条（样本不完整）；弹幕接口统计 1200 条；本集评论数 80 条

## 弹幕共振峰值（10 秒桶）

共 2 个非空 10 秒桶；按样本条数取前 2 个。

| 时间窗 | 弹幕数 | 代表弹幕（按赞数） |
| --- | ---: | --- |
| 00:00–00:10 | 3 | 这也太爽了；反手一巴掌 |
| 00:20–00:30 | 2 | 合同呢 |

## 时间轴

- 00:00:00,000 --> 00:00:03,000：林晚：这婚我不结了
  - 弹幕 00:00:01,500：开场就炸（赞 12）
- 00:00:03,000 --> 00:00:08,000：顾总：你确定？
- 00:00:08,000 --> 00:00:16,000：林晚：合同在这里。
  - 弹幕 00:00:10,000：这也太爽了
- 00:00:16,000 --> 00:00:24,000：全场安静。
  - 弹幕 00:00:20,000：合同呢
  - 弹幕 00:00:21,000：反手一巴掌

## 未匹配片段的弹幕

- 弹幕 00:00:25,000：未完待续
`;

function theaterReport(id = 'rep-theater-1', overrides = {}) {
  return {
    id,
    jobId: 'job-1',
    title: '红果剧场：退婚千金 第2集',
    jobLog: [{name: '解析', status: 'done', detail: '', at: '2026-12-17T10:00:00.000Z'}],
    markdown: THEATER_MD,
    srt: '',
    createdAt: '2026-12-17T10:00:00.000Z',
    seriesId: 'series-1',
    episode: 2,
    ...overrides,
  };
}

function makeHarness({store: initialStore, configured = true, chat, resolveExtractPaths, extractLive, extractFrames} = {}) {
  const storeInst = initialStore || modelStore();
  // 测试便利：自定义 store 未写模型设置时补一份假模型配置（仅影响返回的 model 名与脱敏）
  if (storeInst && !storeInst.get('setting', 'model')) storeInst.put('setting', 'model', {baseUrl: 'http://127.0.0.1:9/v1', model: MODEL_NAME, apiKey: KEY});
  const chatImpl = chat || makeChat(AI_OK);
  const calls = {live: 0, frames: 0, resolve: 0};
  const resolveImpl = resolveExtractPaths || (() => { calls.resolve++; return readyCfg(); });
  const liveImpl = extractLive || (async () => { calls.live++; throw Error('不应调用真实本机转写'); });
  const framesImpl = extractFrames || (async () => { calls.frames++; return []; });
  const svc = createBreakdown({
    s: storeInst, dir: '/tmp/breakdown-test', chat: chatImpl,
    isConfigured: () => (typeof configured === 'function' ? configured() : configured),
    resolveExtractPaths: resolveImpl,
    extractLive: liveImpl,
    extractFrames: framesImpl,
  });
  async function call(path, {method = 'GET', json, raw, qs = {}, offline = false, limit} = {}) {
    const u = new URL('http://127.0.0.1' + path);
    for (const [k, v] of Object.entries(qs)) u.searchParams.set(k, String(v));
    let status = 200, sent = null, bodyCalled = false;
    const send = (v) => { sent = v; };
    const fail = (msg, s = 400) => { status = s; sent = {error: msg}; };
    const body = async (max) => {
      bodyCalled = true;
      if (raw !== undefined) {
        const b = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        if (b.length > max) throw Error('文件超出大小限制');
        return b;
      }
      if (json !== undefined) {
        const b = Buffer.from(JSON.stringify(json));
        if (b.length > max) throw Error('文件超出大小限制');
        return b;
      }
      return Buffer.alloc(0);
    };
    await svc.handle({req: {method}, res: null, p: u.pathname, q: u.searchParams, body, send, fail, offline, limit});
    return {status, data: sent, bodyCalled};
  }
  return {store: storeInst, chat: chatImpl, call, svc, calls};
}

// ---------------------------------------------------------------------------
// 纯函数：时间 / 字幕
// ---------------------------------------------------------------------------
test('时间工具：格式化与解析（含 VTT 短时间码）', () => {
  assert.equal(formatTimecode(0), '00:00:00,000');
  assert.equal(formatTimecode(3723456), '01:02:03,456');
  assert.equal(formatDuration(90000), '00:01:30');
  assert.equal(formatClock(10000), '00:10');
  assert.equal(formatClock(3661000), '1:01:01');
  assert.equal(parseClockMs('00:00:00,000'), 0);
  assert.equal(parseClockMs('01:02:03,456'), 3723456);
  assert.equal(parseClockMs('01:02.5'), 62500);
  assert.equal(parseClockMs('00:10'), 10000);
  assert.equal(parseClockMs('bad'), null);
  assert.equal(parseClockMs('00:99'), null);
});

test('字幕解析：SRT 多行/重叠/BOM/CRLF，VTT 头块与 cue 设置', () => {
  const srt = '\uFEFF1\r\n00:00:00,000 --> 00:00:09,000\r\n林晚：你好\r\n第二行\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\n<i>插话</i>';
  const segs = parseSubtitles(Buffer.from(srt));
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0], {startMs: 0, endMs: 9000, text: '林晚：你好\n第二行'});
  assert.equal(segs[1].text, '插话');
  const vtt = 'WEBVTT\n\nNOTE 测试\n不显示\n\ncue1\n01:00.001 --> 01:01.234 align:start\n<v 顾客>对白</v>\n\nSTYLE\n::cue { color: red }';
  const vs = parseSubtitles(Buffer.from(vtt));
  assert.deepEqual(vs, [{startMs: 60001, endMs: 61234, text: '对白'}]);
});

test('字幕解析：UTF-8 校验、时间码与空内容错误', () => {
  assert.throws(() => parseSubtitles(Buffer.from([0xff, 0xfe, 0x00, 0x41])), /UTF-8/);
  assert.throws(() => parseSubtitles(Buffer.from('1\n00:00:01,000 --> 00:00:00,500\nx')), /结束时间必须晚于开始时间|无法读取/);
  assert.throws(() => parseSubtitles(Buffer.from('1\n00:00:01 --> 00:00:02\nx')), /时间格式/);
  assert.throws(() => parseSubtitles(Buffer.from('abc')), /无法读取字幕/);
  assert.throws(() => parseSubtitles(Buffer.from('')), /非空/);
  assert.throws(() => parseSubtitles(Buffer.from('1\n00:00:01,000 --> 00:00:02,000\n   ')), /未找到有效/);
});

// ---------------------------------------------------------------------------
// 纯函数：报告解析
// ---------------------------------------------------------------------------
test('剧场报告解析：剧名/集号/时间轴/逐段弹幕/峰值/评论与样本口径', () => {
  const p = parseReport(THEATER_MD);
  assert.equal(p.title, '红果剧场：退婚千金 第2集');
  assert.equal(p.seriesTitle, '退婚千金');
  assert.equal(p.episodeIndex, 2);
  assert.equal(p.isTheater, true);
  assert.equal(p.isBreakdown, false);
  assert.equal(p.segments.length, 4);
  assert.deepEqual(p.segments[0], {startMs: 0, endMs: 3000, text: '林晚：这婚我不结了'});
  assert.deepEqual(p.segments[3], {startMs: 16000, endMs: 24000, text: '全场安静。'});
  // 逐段弹幕归属
  assert.equal(p.danmaku.length, 4);
  assert.equal(p.danmaku[0].segmentIndex, 0);
  assert.equal(p.danmaku[0].likes, 12);
  assert.equal(p.danmaku[0].text, '开场就炸');
  assert.equal(p.danmaku[2].segmentIndex, 3);
  assert.equal(p.orphan.length, 1);
  assert.equal(p.orphan[0].timeMs, 25000);
  // 峰值表
  assert.equal(p.peaks.length, 2);
  assert.deepEqual({startMs: p.peaks[0].startMs, endMs: p.peaks[0].endMs, count: p.peaks[0].count}, {startMs: 0, endMs: 10000, count: 3});
  assert.deepEqual(p.peaks[0].reps, ['这也太爽了', '反手一巴掌']);
  assert.equal(p.danmakuSampleCount, 5);
  assert.equal(p.danmakuTotal, 1200);
  assert.equal(p.commentCount, 80);
  assert.equal(p.partial, true);
  assert.equal(p.hasTimeline, true);
  assert.equal(p.source, '红果剧场（公开播放下载）· 本机转写；非原始拍摄剧本，时间轴与台词由本机语音识别自动生成，可能存在错字、漏字与断句偏差。');
});

test('旧拆剧报告与无时间轴报告的解析：峰值 bullet、正文兜底', () => {
  const old = `# 单集研究：第一集.srt

来源：导入字幕；非原始拍摄剧本。

## 弹幕峰值（每 10 秒计数，前五）

- 00:00:00,000 --> 00:00:10,000：4 条
- 00:00:10,000 --> 00:00:20,000：2 条

## 时间轴

- 00:00:00,000 --> 00:00:02,000：林晚：走。
  - 弹幕 00:00:01,000：好
- 00:00:02,000 --> 00:00:04,000：顾总：站住。
`;
  const p = parseReport(old);
  assert.equal(p.seriesTitle, '');
  assert.equal(p.episodeIndex, null);
  assert.equal(p.isTheater, false);
  assert.equal(p.segments.length, 2);
  assert.equal(p.peaks.length, 2);
  assert.equal(p.peaks[0].count, 4);
  assert.equal(p.peaks[0].startMs, 0);
  assert.equal(p.danmaku.length, 1);
  const plain = `# 某报告\n\n来源：测试；非原始拍摄剧本。\n\n## 剧情速览\n\n林晚：这婚我不结了。\n顾总：你确定？\n`;
  const pp = parseReport(plain);
  assert.equal(pp.hasTimeline, false);
  assert.equal(pp.segments.length, 0);
  const body = extractReportBody(plain);
  assert.match(body, /林晚：这婚我不结了/);
  assert.doesNotMatch(body, /^# 某报告/m);
  assert.doesNotMatch(body, /来源：/);
});

test('本模块上传报告附录时间轴可被再次解析（`## 附：转写/字幕时间轴（…）`）', () => {
  const md = `# 爆款拆解：测试

来源：${SOURCE_UPLOAD}

## AI 爆款拆解

正文

## 附：转写/字幕时间轴（本机识别/字幕原稿；AI 分析依据）

- 00:00:00,000 --> 00:00:05,000：第一句
- 00:00:05,000 --> 00:00:10,000：第二句
`;
  const tl = extractTimeline(md);
  assert.equal(tl.hasTimeline, true);
  assert.equal(tl.segments.length, 2);
  assert.equal(tl.segments[1].text, '第二句');
});

// ---------------------------------------------------------------------------
// 纯函数：确定性指标
// ---------------------------------------------------------------------------
test('纯台词剧场报告 + 结构化弹幕字段：attachReportDanmaku 并回 parseReport 结果', () => {
  const cleanMd = `# 红果剧场：退婚千金 第2集

来源：红果剧场（公开播放下载）· 本机转写；非原始拍摄剧本。

- 剧名：退婚千金
- 集号：第 2 集
- 台词片段：2 段

## 口径说明

- 本剧本只含台词时间轴（Markdown 与 SRT 同源），不含弹幕、评论或平台数据。

## 时间轴

- 00:00:00,000 --> 00:00:04,000：合同在这里。
- 00:00:04,000 --> 00:00:08,000：我签。
`;
  const parsed0 = parseReport(cleanMd);
  assert.equal(parsed0.danmaku.length, 0);
  assert.equal(parsed0.peaks.length, 0);
  assert.equal(parsed0.isTheater, true);
  const report = {
    markdown: cleanMd,
    danmakuSamples: [
      {timeMs: 1000, text: '开场就炸', likes: 12, segmentIndex: 0},
      {timeMs: 5000, text: '反手一巴掌', likes: 3, segmentIndex: 1},
      {timeMs: 9000, text: '未完待续', likes: 0, segmentIndex: null},
    ],
    peaks: [{startMs: 0, endMs: 10000, count: 3, reps: ['开场就炸', '反手一巴掌']}],
    danmakuSampleCount: 3,
    danmakuTotal: 1200,
    commentCount: 80,
    partial: true,
  };
  const parsed = attachReportDanmaku(parsed0, report);
  assert.equal(parsed.danmaku.length, 2);
  assert.equal(parsed.orphan.length, 1);
  assert.equal(parsed.peaks.length, 1);
  assert.equal(parsed.peaks[0].reps[0], '开场就炸');
  assert.equal(parsed.danmakuSampleCount, 3);
  assert.equal(parsed.danmakuTotal, 1200);
  assert.equal(parsed.commentCount, 80);
  assert.equal(parsed.partial, true);
  const stats = computeStats({segments: parsed.segments, report: parsed, sourceType: 'theater', material: '红果剧场本机转写', transcriptSource: '红果剧场本机转写（ASR）', title: '爆款拆解：退婚千金 第2集', seriesTitle: '退婚千金', episodeIndex: 2, notes: ''});
  assert.equal(stats.danmaku.samples, 3);
  assert.equal(stats.danmaku.maxPeak.count, 3);
  assert.equal(stats.danmaku.danmakuLines, 2);
});

test('确定性指标：字数/行数/对白动作粗分/场头/说话人/时长/弹幕口径', () => {
  const p = parseReport(THEATER_MD);
  const stats = computeStats({segments: p.segments, report: p, sourceType: 'theater', material: '红果剧场本机转写', transcriptSource: '红果剧场本机转写（ASR）', title: '爆款拆解：退婚千金 第2集', seriesTitle: '退婚千金', episodeIndex: 2, notes: '笔记'});
  assert.equal(stats.segments, 4);
  assert.equal(stats.lines, 4);
  assert.equal(stats.han, 24);
  assert.equal(stats.chars, 30);
  assert.equal(stats.dialogueLines, 3);
  assert.equal(stats.actionLines, 1);
  assert.equal(stats.dialogueRatio, 0.75);
  assert.equal(stats.speakerCount, 2);
  assert.deepEqual(stats.speakers.map((s) => s.name), ['林晚', '顾总']);
  assert.equal(stats.durationMs, 24000);
  assert.equal(stats.durationSec, 24);
  assert.equal(stats.fieldHeaders, 0);
  assert.equal(stats.timedSegments, 4);
  assert.equal(stats.scenes, 4);
  assert.equal(stats.sceneBasis, '时间码段');
  assert.equal(stats.episodeScope, '单集');
  assert.equal(stats.notesChars, 2);
  assert.equal(stats.danmaku.samples, 5);
  assert.equal(stats.danmaku.total, 1200);
  assert.equal(stats.danmaku.comments, 80);
  assert.equal(stats.danmaku.partial, true);
  assert.equal(stats.danmaku.peakCount, 2);
  assert.equal(stats.danmaku.maxPeak.count, 3);
  assert.equal(stats.danmaku.danmakuLines, 4);
  const table = formatMetricsTable(stats);
  assert.match(table, /\| 字数（汉字\/字符） \| 汉字 24 \/ 字符 30 \|/);
  assert.match(table, /\| 弹幕样本 \| 5 条（样本不完整） \|/);
  assert.match(table, /\| 评论数 \| 80 条 \|/);
  assert.match(table, /弹幕接口统计 \| 1200 条/);

  // 场头优先 + 无弹幕 + 抽帧
  const seg2 = [
    {startMs: 0, endMs: 1000, text: '场 1-1 客厅'},
    {startMs: 1000, endMs: 2000, text: '【对白】林晚：你好'},
    {startMs: 2000, endMs: 3000, text: '【动作／叙述】她转身离开。'},
    {startMs: 3000, endMs: 4000, text: '林晚：再见。'},
    {startMs: 4000, endMs: 5000, text: '（画外音）电话响了。'},
  ];
  const s2 = computeStats({segments: seg2, sourceType: 'subtitle', frameInfo: {count: 3, everySec: 10, failed: false}});
  assert.equal(s2.fieldHeaders, 1);
  assert.equal(s2.scenes, 1);
  assert.equal(s2.sceneBasis, '场头');
  assert.equal(s2.lines, 4);
  assert.equal(s2.dialogueLines, 2);
  assert.equal(s2.actionLines, 2);
  assert.equal(s2.danmaku, null);
  assert.equal(s2.frames.count, 3);
  const t2 = formatMetricsTable(s2);
  assert.match(t2, /弹幕\/评论样本 \| 未提供 \|/);
  assert.match(t2, /抽帧 \| 3 张（每 10 秒）/);
  // 空材料不崩
  const s3 = computeStats({segments: []});
  assert.equal(s3.lines, 0);
  assert.equal(s3.han, 0);
  assert.equal(s3.durationMs, 0);
  assert.equal(s3.sceneBasis, '时间码段');
});

test('多集材料识别（标题区间 / 片段内多个「第N集」）', () => {
  const multi = computeStats({segments: [{startMs: 0, endMs: 1000, text: '第1集\n林晚：走。'}, {startMs: 1000, endMs: 2000, text: '第2集\n顾总：站住。'}], title: '爆款拆解：合集'});
  assert.equal(multi.episodeScope, '多集');
  const single = computeStats({segments: [{startMs: 0, endMs: 1000, text: '林晚：走。'}], title: '爆款拆解：退婚千金 第2集', seriesTitle: '退婚千金', episodeIndex: 2});
  assert.equal(single.episodeScope, '单集');
  assert.equal(single.episodeIndex, 2);
});

// ---------------------------------------------------------------------------
// 纯函数：截断
// ---------------------------------------------------------------------------
test('长文截断：保留开头/结尾/弹幕峰值关键段，明确标注省略区间；短文本原样', () => {
  const short = [{startMs: 0, endMs: 1000, text: '短文本'}];
  const s = truncateTranscript(short, {maxChars: 100, peaks: []});
  assert.equal(s.truncated, false);
  assert.match(s.text, /短文本/);
  assert.equal(s.omittedSegments, 0);

  const segs = [];
  for (let i = 0; i < 500; i++) {
    let text = `第${i}段` + '台词内容'.repeat(30); // 每段约 130 字
    if (i === 0) text = 'HEAD_MARK ' + text;
    if (i === 499) text = 'TAIL_MARK ' + text;
    if (i === 300) text = 'PEAK_MARK ' + text;
    segs.push({startMs: i * 1000, endMs: i * 1000 + 900, text});
  }
  const peaks = [{startMs: 300000, endMs: 301000, count: 9}, {startMs: 10000, endMs: 11000, count: 2}];
  const tr = truncateTranscript(segs, {maxChars: 40000, peaks});
  assert.equal(tr.truncated, true);
  assert.ok(tr.originalChars > 40000);
  assert.equal(tr.maxChars, 40000);
  assert.ok(tr.keptChars <= 40000, `kept=${tr.keptChars}`);
  assert.match(tr.text, /HEAD_MARK/);
  assert.match(tr.text, /TAIL_MARK/);
  assert.match(tr.text, /PEAK_MARK/);
  assert.match(tr.text, /因篇幅省略第/);
  assert.ok(tr.omittedSegments > 0);
  assert.ok(tr.omissionRanges.length >= 1);
  assert.match(tr.note, /省略/);
  assert.match(tr.note, /第 \d+–\d+ 段/);
  assert.match(tr.note, /40000|40,000/);
  assert.equal(tr.omissionRanges.reduce((a, r) => a + r.segments, 0), tr.omittedSegments);
  // 无弹幕峰值时也均匀抽样覆盖全程
  const tr2 = truncateTranscript(segs, {maxChars: 12000, peaks: []});
  assert.equal(tr2.truncated, true);
  assert.match(tr2.text, /HEAD_MARK/);
  assert.match(tr2.text, /TAIL_MARK/);
  assert.ok(tr2.keptChars <= 12000);
  assert.ok(tr2.selectedIndexes.length > 10);
});

// ---------------------------------------------------------------------------
// 纯函数：prompt / 报告 / AI 输出自检 / 脱敏
// ---------------------------------------------------------------------------
test('prompt 构建：9 维度、只依据材料、指标、时间码、笔记原文、弹幕样本口径、无弹幕边界', () => {
  const p = parseReport(THEATER_MD);
  const stats = computeStats({segments: p.segments, report: p, sourceType: 'theater', material: '红果剧场本机转写（原报告「红果剧场：退婚千金 第2集」） + 公开弹幕/评论样本', transcriptSource: '红果剧场本机转写（ASR）', title: '爆款拆解：退婚千金 第2集', seriesTitle: '退婚千金', episodeIndex: 2, notes: '观看笔记：00:10 打脸很爽；怀疑峰值来自亮合同'});
  const notes = '观看笔记：00:10 打脸很爽；怀疑峰值来自亮合同';
  const tr = truncateTranscript(p.segments, {maxChars: 40000, peaks: p.peaks});
  const msgs = buildBreakdownMessages({mode: 'watch', sourceType: 'theater', title: '爆款拆解：退婚千金 第2集', seriesTitle: '退婚千金', episodeIndex: 2, episodeScope: '单集', material: stats.material, transcriptSource: stats.transcriptSource, stats, transcript: tr.text, truncation: tr, notes, reportTitle: '红果剧场：退婚千金 第2集', sourceReportTitle: '红果剧场：退婚千金 第2集'});
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, 'system');
  const sys = msgs[0].content, user = msgs[1].content;
  for (const k of ['只依据', '不编造', '区分', '样本、非全量', '1500–2500', DISCLAIMER]) assert.ok(sys.includes(k), `system 缺少 ${k}`);
  for (const k of ['① 一句话卖点与题材定位', '② 开场 0–30 秒钩子/冲突', '③ 人设与关系张力', '④ 节奏结构', '⑤ 台词与口语化', '⑥ 弹幕/观众反应共振点', '⑦ 可复用套路清单', '⑧ 风险与同质化提醒', '⑨ 改编/练习作业']) {
    assert.ok(sys.includes(k), `system 缺少维度 ${k}`);
    assert.ok(user.includes(k.split(' ')[0]), `user 缺少输出要求 ${k}`);
  }
  assert.ok(user.includes(notes), '用户笔记原文必须进入 prompt');
  assert.ok(user.includes('<<<') && user.includes('>>>'));
  assert.ok(user.includes('汉字 24 / 字符 30'));
  assert.ok(user.includes('弹幕样本：5 条（样本不完整）'));
  assert.ok(user.includes('本集评论数：80 条'));
  assert.ok(user.includes('00:00:00,000 --> 00:00:03,000：林晚：这婚我不结了'));
  assert.ok(user.includes('00:00–00:10：3 条'));
  assert.ok(user.includes('单集材料'));

  // 上传 SRT：无弹幕/无抽帧 → 明确不编造观众反应
  const st2 = computeStats({segments: [{startMs: 0, endMs: 2000, text: '林晚：走。'}], sourceType: 'subtitle', material: '上传字幕（SRT）· 文件名 a.srt', transcriptSource: '上传字幕（SRT）· 本地解析', title: '爆款拆解：a'});
  const m2 = buildBreakdownMessages({mode: 'upload', sourceType: 'subtitle', title: '爆款拆解：a', seriesTitle: 'a', episodeScope: '单集', material: st2.material, transcriptSource: st2.transcriptSource, stats: st2, transcript: '- 00:00:00,000 --> 00:00:02,000：林晚：走。', notes: ''});
  assert.ok(m2[1].content.includes('本次未提供弹幕/评论样本'));
  assert.ok(m2[1].content.includes('用户未提供观看笔记'));

  // 截断与抽帧边界进入 prompt
  const truncLike = {truncated: true, note: '转写原文共约 90000 字，省略第 5–10 段'};
  const st3 = computeStats({segments: [{startMs: 0, endMs: 1000, text: 'x'}], sourceType: 'asr', frameInfo: {count: 2, everySec: 10, failed: false}});
  const m3 = buildBreakdownMessages({mode: 'upload', sourceType: 'asr', stats: st3, transcript: '- 00:00:00,000 --> 00:00:01,000：x', truncation: truncLike, frames: {requested: true, count: 2, everySec: 10, failed: false, times: [0, 10000]}, warnings: ['抽帧失败：测试']});
  assert.ok(m3[1].content.includes('截断说明'));
  assert.ok(m3[1].content.includes('省略第 5–10 段'));
  assert.ok(m3[1].content.includes('抽帧时间点'));
  assert.ok(m3[1].content.includes('00:00、00:10'));
  assert.ok(m3[1].content.includes('不得据此编造画面内容'));
  assert.ok(m3[1].content.includes('抽帧失败：测试'));
});

test('报告拼装：来源行、开头指标表、口径、AI 正文、笔记原文、附录、文末免责声明', () => {
  const p = parseReport(THEATER_MD);
  const stats = computeStats({segments: p.segments, report: p, sourceType: 'theater', material: '红果剧场本机转写', transcriptSource: '红果剧场本机转写（ASR）', title: '爆款拆解：退婚千金 第2集', seriesTitle: '退婚千金', episodeIndex: 2, notes: '我的笔记'});
  const md = buildBreakdownReport({
    title: '爆款拆解：退婚千金 第2集', sourceLine: SOURCE_THEATER, model: MODEL_NAME, generatedAt: '2026-12-18T00:00:00.000Z',
    material: stats.material, transcriptSource: stats.transcriptSource, episodeScope: '单集', stats, aiMarkdown: AI_OK,
    notes: '我的笔记', appendix: '- 00:00:00,000 --> 00:00:03,000：林晚：这婚我不结了', appendixLabel: '附：转写/字幕时间轴（本机识别/字幕原稿；AI 分析依据）',
  });
  assert.match(md, /^# 爆款拆解：退婚千金 第2集\n\n来源：AI 爆款拆解（红果剧场本机转写 \+ 公开弹幕\/评论样本，非原始拍摄剧本）\n/);
  // 确定性指标表在开头（AI 正文之前）
  const tableAt = md.indexOf('## 确定性指标（代码计算，不依赖模型）');
  const aiAt = md.indexOf('## AI 爆款拆解');
  assert.ok(tableAt > 0 && tableAt < aiAt);
  assert.ok(md.indexOf('| 字数（汉字/字符） | 汉字 24 / 字符 30 |') > tableAt);
  assert.match(md, /- 生成模型：fake-model/);
  assert.match(md, /- 用户观看笔记：4 字/);
  assert.match(md, /## 口径与限制/);
  assert.match(md, /样本来自原报告行解析/);
  assert.match(md, /## 用户观看笔记（原文，已纳入拆解）\n\n> 我的笔记/);
  assert.match(md, /## 附：转写\/字幕时间轴/);
  assert.ok(md.trimEnd().endsWith(DISCLAIMER), '文末必须是免责声明');
  // 来源行可被 /api/library 的解析规则读出
  assert.equal(/来源：([^；\n]+)/.exec(md)?.[1]?.trim(), 'AI 爆款拆解（红果剧场本机转写 + 公开弹幕/评论样本，非原始拍摄剧本）');
  // 无弹幕材料有明确口径
  const st2 = computeStats({segments: [{startMs: 0, endMs: 1000, text: 'x'}], sourceType: 'subtitle'});
  const md2 = buildBreakdownReport({title: '爆款拆解：a', sourceLine: SOURCE_UPLOAD, stats: st2, aiMarkdown: '## ① 卖点\n正文', transcriptSource: '上传字幕（SRT）· 本地解析'});
  assert.match(md2, /本次材料未提供弹幕\/评论样本，报告不做观众反应判断/);
  assert.ok(md2.trimEnd().endsWith(DISCLAIMER));
});

test('AI 输出整理：去围栏、单#降级、去重复免责声明、长输出限长；自检缺失维度/短篇/无时间码', () => {
  const fenced = '```markdown\n# 爆款拆解\n\n## ① 一句话卖点与题材定位\n正文\n\n' + DISCLAIMER + '\n```';
  const n = normalizeAiMarkdown(fenced);
  assert.ok(n.startsWith('## 爆款拆解'));
  assert.ok(!n.includes('```'));
  assert.ok(!n.includes(DISCLAIMER), '模型自带的文末免责声明应移除，由报告统一追加');
  assert.equal(normalizeAiMarkdown('   '), '');
  // 自检
  const short = '## ① 卖点与定位\n只有卖点。';
  const miss = missingDimensions(short);
  assert.ok(miss.some((x) => x.includes('开场')));
  assert.ok(miss.some((x) => x.includes('弹幕')));
  const c1 = checkAiOutput(short);
  assert.ok(c1.warnings.some((w) => w.includes('未明确覆盖维度')));
  assert.ok(c1.warnings.some((w) => w.includes('短于建议')));
  assert.ok(c1.warnings.some((w) => w.includes('时间码')));
  const c2 = checkAiOutput(AI_OK);
  assert.equal(c2.missing.length, 0);
  assert.equal(c2.warnings.length, 0);
  assert.ok(c2.han >= 800);
  // 脱敏
  const s = fakeStore({entries: [['setting', 'model', {apiKey: KEY}]]});
  const out = scrubSecrets(`失败 ${KEY} Bearer abcdef123456 sk-abcdef123456 api_key=zzzzzzzzzzzz`, s);
  assert.ok(!out.includes(KEY));
  assert.ok(!out.includes('abcdef123456'));
  assert.ok(!out.includes('zzzzzzzzzzzz'));
});

test('标题推导：红果剧场 → 剧名 第N集；已有/单集研究标题不重复加前缀', () => {
  assert.equal(breakdownTitleFromReport('红果剧场：退婚千金 第2集'), '爆款拆解：退婚千金 第2集');
  assert.equal(breakdownTitleFromReport('单集研究：第一集.srt'), '爆款拆解：第一集');
  assert.equal(breakdownTitleFromReport('爆款拆解：已有'), '爆款拆解：已有');
  assert.equal(breakdownTitleFromReport('研究笔记：某剧'), '爆款拆解：某剧');
});

// ---------------------------------------------------------------------------
// 路由：health / 离线 / 未配置 / 找不到报告
// ---------------------------------------------------------------------------
test('health：不触网、返回四项；环境未就绪给出 problem 与 framesReady=false', async () => {
  let chatCalls = 0;
  const h = makeHarness({chat: async () => { chatCalls++; return AI_OK; }, resolveExtractPaths: () => readyCfg()});
  const r = await h.call('/api/breakdown/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, {modelConfigured: true, extractReady: true, extractProblem: null, framesReady: true});
  assert.equal(chatCalls, 0);
  // 离线也可查 health（只读本机探测，不触网）
  const ro = await h.call('/api/breakdown/health', {offline: true});
  assert.equal(ro.status, 200);
  // 环境未就绪
  const h2 = makeHarness({configured: false, resolveExtractPaths: () => ({ffmpeg: null, python: null, model: null, ready: false, problem: '本机识别环境未配置：未找到 ffmpeg（可设置 RADAR_FFMPEG）'})});
  const r2 = await h2.call('/api/breakdown/health');
  assert.deepEqual(r2.data, {modelConfigured: false, extractReady: false, extractProblem: '本机识别环境未配置：未找到 ffmpeg（可设置 RADAR_FFMPEG）', framesReady: false});
  // 方法不匹配 / 未知路径
  assert.equal((await h.call('/api/breakdown/health', {method: 'POST', json: {}})).status, 405);
  assert.equal((await h.call('/api/breakdown/nope')).status, 404);
  assert.equal((await h.call('/api/breakdown/watch')).status, 405);
});

test('离线：watch / upload / refine 均 400「请先关闭页面离线」，且不读 body / 不调模型', async () => {
  const st = fakeStore({entries: [['report', 'rep-theater-1', theaterReport()]]});
  const chat = makeChat(AI_OK);
  const h = makeHarness({store: st, chat});
  const w = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}, offline: true});
  assert.equal(w.status, 400);
  assert.equal(w.data.error, OFFLINE_MSG);
  assert.equal(w.bodyCalled, false);
  const u = await h.call('/api/breakdown/upload', {method: 'POST', raw: '1\n00:00:00,000 --> 00:00:02,000\nx', qs: {name: 'a.srt'}, offline: true});
  assert.equal(u.status, 400);
  assert.equal(u.data.error, OFFLINE_MSG);
  assert.equal(u.bodyCalled, false);
  const rf = await h.call('/api/breakdown/refine', {method: 'POST', json: {reportId: 'rep-theater-1'}, offline: true});
  assert.equal(rf.status, 400);
  assert.equal(rf.data.error, OFFLINE_MSG);
  assert.equal(chat.calls.length, 0);
});

test('未配置模型：watch / upload SRT / refine 均 400 并指向「我的 → 检查纠正与模型」', async () => {
  const st = fakeStore({entries: [['report', 'rep-theater-1', theaterReport()]]});
  const chat = makeChat(AI_OK);
  const h = makeHarness({store: st, configured: false, chat});
  const w = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}});
  assert.equal(w.status, 400);
  assert.equal(w.data.error, CONFIG_MSG);
  const u = await h.call('/api/breakdown/upload', {method: 'POST', raw: '1\n00:00:00,000 --> 00:00:02,000\n林晚：走。', qs: {name: 'a.srt'}});
  assert.equal(u.status, 400);
  assert.equal(u.data.error, CONFIG_MSG);
  // SRT 未配置时不应读取 body
  assert.equal(u.bodyCalled, false);
  const rf = await h.call('/api/breakdown/refine', {method: 'POST', json: {reportId: 'rep-theater-1'}});
  assert.equal(rf.status, 400);
  assert.equal(rf.data.error, CONFIG_MSG);
  assert.equal(chat.calls.length, 0);
});

test('watch：找不到本集剧场转写报告 → 400 指定文案（即使未配置模型也先提示先解析）', async () => {
  const st = fakeStore({entries: [['report', 'rep-other-ep', theaterReport('rep-other-ep', {title: '红果剧场：退婚千金 第3集', markdown: THEATER_MD.replaceAll('第 2 集', '第 3 集').replace('第2集', '第3集')})]]});
  const h = makeHarness({store: st, configured: false});
  const r = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}});
  assert.equal(r.status, 400);
  assert.equal(r.data.error, WATCH_NO_REPORT_MSG);
  // 报告编号不存在
  const r2 = await h.call('/api/breakdown/watch', {method: 'POST', json: {reportId: 'missing-id'}});
  assert.equal(r2.status, 400);
  assert.equal(r2.data.error, WATCH_NO_REPORT_MSG);
  // 参数缺失
  const r3 = await h.call('/api/breakdown/watch', {method: 'POST', json: {}});
  assert.equal(r3.status, 400);
  assert.match(r3.data.error, /缺少剧名|缺少/);
  const r4 = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 0}});
  assert.equal(r4.status, 400);
  assert.match(r4.data.error, /集号无效/);
  // 非法 JSON
  const r5 = await h.call('/api/breakdown/watch', {method: 'POST', raw: '{bad'});
  assert.equal(r5.status, 400);
});

// ---------------------------------------------------------------------------
// 路由：边看边拆
// ---------------------------------------------------------------------------
test('watch：按标题匹配最新剧场报告 → 假 chat 生成并入库；返回契约、来源、指标、笔记进入 prompt', async () => {
  const older = theaterReport('rep-old', {title: '红果剧场：退婚千金 第2集', markdown: THEATER_MD.replace('林晚：合同在这里。', '林晚：旧版合同。'), createdAt: '2026-12-16T10:00:00.000Z', jobLog: [{name: '解析', at: '2026-12-16T10:00:00.000Z'}]});
  const newer = theaterReport('rep-new', {createdAt: '2026-12-17T10:00:00.000Z'});
  // s.all 顺序：newest first（模拟 SQLite rowid DESC）
  const st = fakeStore({entries: [['report', 'rep-new', newer], ['report', 'rep-old', older]]});
  const chat = makeChat(AI_OK);
  const h = makeHarness({store: st, chat});
  const notes = '观看笔记：00:10 亮合同很爽；怀疑弹幕峰值来自打脸；第4段静场太长';
  const r = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesId: 'series-1', seriesTitle: '退婚千金', episodeIndex: 2, notes}});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data;
  assert.deepEqual(Object.keys(d).sort(), ['markdown', 'model', 'reportId', 'stats', 'title'].sort());
  assert.equal(d.title, '爆款拆解：退婚千金 第2集');
  assert.equal(d.model, MODEL_NAME);
  assert.equal(d.stats.segments, 4);
  assert.equal(d.stats.han, 24);
  // 报告入库
  const saved = st.get('report', d.reportId);
  assert.ok(saved);
  assert.equal(saved.id, d.reportId);
  assert.equal(saved.title, d.title);
  assert.equal(saved.srt, '');
  assert.ok(Array.isArray(saved.jobLog) && saved.jobLog.length >= 3);
  assert.ok(saved.jobLog.every((x) => x.at && x.name && x.status));
  assert.equal(saved.markdown, d.markdown);
  assert.equal(saved.model, MODEL_NAME);
  assert.equal(saved.sourceReportId, 'rep-new');
  assert.equal(saved.episode, 2);
  // 来源行 / 标题 / 文末
  const p = parseReport(d.markdown);
  assert.equal(p.title, '爆款拆解：退婚千金 第2集');
  assert.equal(p.source, SOURCE_THEATER);
  assert.equal(p.isBreakdown, true);
  assert.equal(/来源：([^；\n]+)/.exec(d.markdown)?.[1]?.trim(), 'AI 爆款拆解（红果剧场本机转写 + 公开弹幕/评论样本，非原始拍摄剧本）');
  assert.ok(d.markdown.trimEnd().endsWith(DISCLAIMER));
  assert.match(d.markdown, /## 确定性指标（代码计算，不依赖模型）/);
  assert.match(d.markdown, /\| 时长（估） \| 00:00:24（约 24 秒） \|/);
  assert.match(d.markdown, /\| 对白\/动作（粗分） \| 对白 3 行 \/ 其他 1 行（对白占 75.0%） \|/);
  assert.match(d.markdown, /\| 弹幕样本 \| 5 条（样本不完整） \|/);
  assert.match(d.markdown, /## 用户观看笔记（原文，已纳入拆解）\n\n> 观看笔记：/);
  // prompt 断言：假 chat 收到 system+user；最新报告内容进入；笔记进入；指标/弹幕/评论进入
  assert.equal(chat.calls.length, 1);
  const [messages, opts] = [chat.calls[0].messages, chat.calls[0].opts];
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
  assert.ok(messages[1].content.includes(notes));
  assert.ok(messages[1].content.includes('林晚：合同在这里。'));
  assert.ok(!messages[1].content.includes('林晚：旧版合同。'), '应选最新报告而不是旧报告');
  assert.ok(messages[1].content.includes('弹幕样本：5 条（样本不完整）'));
  assert.ok(messages[1].content.includes('本集评论数：80 条'));
  assert.ok(messages[1].content.includes('弹幕峰值'));
  assert.ok(messages[1].content.includes('汉字 24 / 字符 30'));
  assert.equal(opts.temperature, 0.4);
  assert.equal(opts.maxTokens, 4096);
  // 密钥不泄露
  assert.ok(!JSON.stringify(d).includes(KEY));
  assert.ok(!d.markdown.includes(KEY));
  assert.ok(!messages[1].content.includes(KEY) && !messages[0].content.includes(KEY));
});

test('watch：显式 reportId 优先；跨集标题按集号精确匹配（第2集不误配第20集）', async () => {
  const r2 = theaterReport('rep-2', {createdAt: '2026-12-17T10:00:00.000Z'});
  const r20 = theaterReport('rep-20', {title: '红果剧场：退婚千金 第20集', markdown: THEATER_MD.replaceAll('第 2 集', '第 20 集').replace('第2集', '第20集'), createdAt: '2026-12-18T10:00:00.000Z', episode: 20});
  const st = fakeStore({entries: [['report', 'rep-20', r20], ['report', 'rep-2', r2]]});
  const chat = makeChat(AI_OK);
  const h = makeHarness({store: st, chat});
  const res = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}});
  assert.equal(res.status, 200);
  assert.equal(res.data.title, '爆款拆解：退婚千金 第2集');
  assert.equal(st.get('report', res.data.reportId).sourceReportId, 'rep-2');
  // 显式 reportId 指向第20集
  const res2 = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2, reportId: 'rep-20'}});
  assert.equal(res2.status, 200);
  assert.equal(res2.data.title, '爆款拆解：退婚千金 第20集');
  assert.equal(st.get('report', res2.data.reportId).sourceReportId, 'rep-20');
});

test('watch：报告无时间轴 → 400；模型失败 → 502 中文且不泄露 key、不入库', async () => {
  const noTl = {id: 'rep-plain', title: '红果剧场：退婚千金 第2集', createdAt: '2026-12-17T10:00:00.000Z', markdown: '# 红果剧场：退婚千金 第2集\n\n来源：测试\n\n## 剧情简介\n\n没有时间轴。\n', srt: ''};
  const st = fakeStore({entries: [['report', 'rep-plain', noTl]]});
  const h = makeHarness({store: st});
  const r = await h.call('/api/breakdown/watch', {method: 'POST', json: {reportId: 'rep-plain'}});
  assert.equal(r.status, 400);
  assert.match(r.data.error, /没有可用的时间轴/);
  assert.equal(st.all('report').length, 1);

  // 模型失败：错误信息里带 key（模拟上游透传），必须脱敏且 502 中文
  const st2 = fakeStore({entries: [['report', 'rep-theater-1', theaterReport()]]});
  const chat = makeChat(new Error(`上游报错：${KEY} 鉴权失败`));
  const h2 = makeHarness({store: st2, chat});
  const r2 = await h2.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}});
  assert.equal(r2.status, 502);
  assert.match(r2.data.error, /上游报错/);
  assert.ok(!r2.data.error.includes(KEY));
  assert.ok(!JSON.stringify(r2.data).includes(KEY));
  assert.equal(st2.all('report').length, 1, '失败时不应入库新报告');

  // 非中文错误 → 中文 502
  const chat2 = makeChat(new Error('ECONNRESET'));
  const h3 = makeHarness({store: st2, chat: chat2});
  const r3 = await h3.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}});
  assert.equal(r3.status, 502);
  assert.match(r3.data.error, /模型调用失败/);

  // 空输出 → 502 中文
  const h4 = makeHarness({store: st2, chat: makeChat('   ') });
  const r4 = await h4.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}});
  assert.equal(r4.status, 502);
  assert.match(r4.data.error, /未返回有效|模型/);

  // 模型声称未配置 → 400 配置提示
  const h5 = makeHarness({store: st2, chat: makeChat(Object.assign(new Error('未配置平台模型'), {code: 'NOT_CONFIGURED'}))});
  const r5 = await h5.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2}});
  assert.equal(r5.status, 400);
  assert.equal(r5.data.error, CONFIG_MSG);
});

// ---------------------------------------------------------------------------
// 路由：上传视频后拆
// ---------------------------------------------------------------------------
test('upload SRT：无需 consent、假 chat 生成并入库；来源/标题/指标/附录时间轴/无弹幕口径', async () => {
  const st = modelStore();
  const chat = makeChat(AI_OK);
  const h = makeHarness({store: st, chat});
  const srt = '1\n00:00:00,000 --> 00:00:03,000\n林晚：这婚我不结了\n\n2\n00:00:03,000 --> 00:00:08,000\n顾总：你确定？\n';
  const notes = '改编关注点：想把开场冲突再提前，保留合同反转';
  const r = await h.call('/api/breakdown/upload', {method: 'POST', raw: srt, qs: {name: '退婚千金 第2集.srt', title: '退婚千金 第2集', notes, every: 10, frames: 1}});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data;
  assert.equal(d.title, '爆款拆解：退婚千金 第2集');
  assert.equal(d.model, MODEL_NAME);
  assert.equal(d.stats.sourceType, 'subtitle');
  assert.equal(d.stats.segments, 2);
  assert.equal(d.stats.lines, 2);
  assert.equal(d.stats.dialogueLines, 2);
  assert.equal(d.stats.actionLines, 0);
  assert.equal(d.stats.danmaku, null);
  assert.equal(d.stats.frames, null);
  assert.equal(d.frames, undefined);
  assert.equal(d.warnings, undefined);
  assert.equal(d.reportId.length, 36);
  const saved = st.get('report', d.reportId);
  assert.ok(saved);
  assert.equal(saved.title, d.title);
  assert.equal(saved.srt, '');
  assert.equal(saved.markdown, d.markdown);
  assert.equal(saved.sourceType, 'subtitle');
  assert.ok(saved.jobLog.some((x) => x.name === '解析字幕'));
  // 来源行（精确口径）
  assert.match(d.markdown, /^# 爆款拆解：退婚千金 第2集\n\n来源：AI 爆款拆解（本机转写\/字幕 \+ 公开弹幕\/评论样本，非原始拍摄剧本）\n/);
  assert.equal(/来源：([^；\n]+)/.exec(d.markdown)?.[1]?.trim(), 'AI 爆款拆解（本机转写/字幕 + 公开弹幕/评论样本，非原始拍摄剧本）');
  assert.ok(d.markdown.trimEnd().endsWith(DISCLAIMER));
  assert.match(d.markdown, /## 附：转写\/字幕时间轴（本机识别\/字幕原稿；AI 分析依据）/);
  assert.match(d.markdown, /- 00:00:00,000 --> 00:00:03,000：林晚：这婚我不结了/);
  assert.match(d.markdown, /\| 弹幕\/评论样本 \| 未提供 \|/);
  assert.match(d.markdown, /本次材料未提供弹幕\/评论样本/);
  assert.match(d.markdown, /## 用户观看笔记（原文，已纳入拆解）\n\n> 改编关注点：/);
  // prompt
  assert.equal(chat.calls.length, 1);
  const user = chat.calls[0].messages[1].content;
  assert.ok(user.includes(notes));
  assert.ok(user.includes('林晚：这婚我不结了'));
  assert.ok(user.includes('本次未提供弹幕/评论样本'));
  assert.ok(user.includes('上传字幕'));
  assert.ok(!user.includes(KEY));
  // 上传报告附录可被再次解析
  const p = parseReport(d.markdown);
  assert.equal(p.isBreakdown, true);
  assert.equal(p.segments.length, 2);
  assert.equal(p.segments[0].text, '林晚：这婚我不结了');
});

test('upload SRT：错误路径（格式/UTF-8/空文件/体积/不支持后缀/缺 name）', async () => {
  const st = modelStore();
  const h = makeHarness({store: st});
  const base = {method: 'POST', raw: 'x', qs: {name: 'a.txt'}};
  const badExt = await h.call('/api/breakdown/upload', base);
  assert.equal(badExt.status, 400);
  assert.match(badExt.data.error, /不支持此格式/);
  const noName = await h.call('/api/breakdown/upload', {method: 'POST', raw: 'x', qs: {}});
  assert.equal(noName.status, 400);
  assert.match(noName.data.error, /文件名/);
  const empty = await h.call('/api/breakdown/upload', {method: 'POST', raw: '', qs: {name: 'a.srt'}});
  assert.equal(empty.status, 400);
  assert.match(empty.data.error, /非空/);
  const badUtf8 = await h.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from([0xff, 0xfe, 0x41]), qs: {name: 'a.srt'}});
  assert.equal(badUtf8.status, 400);
  assert.match(badUtf8.data.error, /UTF-8/);
  const badTime = await h.call('/api/breakdown/upload', {method: 'POST', raw: '1\n00:00:00,000 --> 00:00:00,000\nx', qs: {name: 'a.srt'}});
  assert.equal(badTime.status, 400);
  assert.match(badTime.data.error, /时间码/);
  const tinyLimit = await h.call('/api/breakdown/upload', {method: 'POST', raw: '1\n00:00:00,000 --> 00:00:02,000\n林晚：走。', qs: {name: 'a.srt'}, limit: 10});
  assert.equal(tinyLimit.status, 413);
  assert.match(tinyLimit.data.error, /超出大小限制/);
  // 大写后缀大小写不敏感
  const upper = await h.call('/api/breakdown/upload', {method: 'POST', raw: '1\n00:00:00,000 --> 00:00:02,000\n林晚：走。', qs: {name: 'A.SRT'}});
  assert.equal(upper.status, 200);
  assert.equal(upper.data.title, '爆款拆解：A');
});

test('upload 音视频：缺 consent → 明确 400；先授权后环境（未就绪 → 400「本机识别环境未配置…」，不读 body/不调 ASR）', async () => {
  const st = modelStore();
  const chat = makeChat(AI_OK);
  let liveCalls = 0;
  const notReady = () => ({ffmpeg: null, python: null, model: null, ready: false, problem: '本机识别环境未配置：未找到 ffmpeg（可设置 RADAR_FFMPEG）'});
  const h = makeHarness({store: st, chat, resolveExtractPaths: notReady, extractLive: async () => { liveCalls++; return true; }});
  for (const consent of [undefined, '0', 'true', '']) {
    const qs = {name: 'ep.mp4', ...(consent === undefined ? {} : {consent})};
    const r = await h.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('fake-video'), qs});
    assert.equal(r.status, 400, `consent=${consent}`);
    assert.equal(r.data.error, CONSENT_MSG);
    assert.equal(r.bodyCalled, false, '缺 consent 不应读取 body');
  }
  // 音频同样需要授权
  const ra = await h.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('fake-audio'), qs: {name: 'ep.mp3'}});
  assert.equal(ra.status, 400);
  assert.equal(ra.data.error, CONSENT_MSG);
  // 已授权但环境未就绪：400 problem，不读 body、不调 ASR、不调模型
  const r2 = await h.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('fake-video'), qs: {name: 'ep.mp4', consent: '1'}});
  assert.equal(r2.status, 400);
  assert.match(r2.data.error, /^本机识别环境未配置：未找到 ffmpeg/);
  assert.equal(r2.bodyCalled, false);
  assert.equal(liveCalls, 0);
  assert.equal(chat.calls.length, 0);
  assert.equal(st.all('report').length, 0);
});

test('upload 音视频：假本机 ASR + 假抽帧 → 只把 {index,timeMs} 放进返回与报告，不泄露 base64；授权后成功入库', async () => {
  const st = modelStore();
  const chat = makeChat(AI_OK);
  const seen = {};
  const extractLive = async (bytes, {onSegment, onStep}) => {
    seen.bytesLen = bytes.length;
    onStep('分段识别', '1/2 段已出稿');
    onSegment({startMs: 0, endMs: 3000, text: '林晚：这婚我不结了'});
    onSegment({startMs: 3000, endMs: 8000, text: '顾总：你确定？'});
    onStep('分段识别', '2/2 段已出稿');
    return true;
  };
  const extractFrames = async (bytes, {everySec, max}) => {
    seen.everySec = everySec; seen.max = max;
    return [{index: 0, timeMs: 0, jpeg: 'BASE64_SHOULD_NOT_LEAK_A'}, {index: 1, timeMs: 10000, jpeg: 'BASE64_SHOULD_NOT_LEAK_B'}];
  };
  const h = makeHarness({store: st, chat, resolveExtractPaths: () => readyCfg(), extractLive, extractFrames});
  const r = await h.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('fake-mp4-bytes'), qs: {name: '退婚千金 第2集.mp4', title: '退婚千金 第2集', notes: '注意开场节奏', every: 15, frames: 1, consent: '1'}});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data;
  assert.equal(seen.bytesLen, 'fake-mp4-bytes'.length);
  assert.equal(seen.everySec, 15);
  assert.equal(seen.max, 24);
  assert.equal(d.title, '爆款拆解：退婚千金 第2集');
  assert.equal(d.stats.sourceType, 'asr');
  assert.equal(d.stats.segments, 2);
  assert.equal(d.stats.dialogueLines, 2);
  assert.equal(d.stats.danmaku, null);
  assert.equal(d.stats.frames.count, 2);
  assert.equal(d.stats.frames.everySec, 15);
  assert.equal(d.stats.frames.failed, false);
  assert.deepEqual(d.frames, [{index: 0, timeMs: 0}, {index: 1, timeMs: 10000}]);
  assert.ok(!JSON.stringify(d.frames).includes('jpeg'));
  assert.ok(!JSON.stringify(d).includes('BASE64_SHOULD_NOT_LEAK'));
  assert.ok(!d.markdown.includes('BASE64_SHOULD_NOT_LEAK'));
  assert.equal(d.warnings, undefined);
  assert.match(d.markdown, /来源：AI 爆款拆解（本机转写\/字幕 \+ 公开弹幕\/评论样本，非原始拍摄剧本）/);
  assert.match(d.markdown, /- 抽帧：2 张（每 15 秒抽 1 帧；仅记录时间点，图片不写入报告、不发送给模型）/);
  assert.match(d.markdown, /\| 抽帧 \| 2 张（每 15 秒） \|/);
  assert.ok(d.markdown.trimEnd().endsWith(DISCLAIMER));
  const saved = st.get('report', d.reportId);
  assert.ok(saved);
  assert.equal(saved.sourceType, 'asr');
  assert.deepEqual(saved.jobLog.map((x) => x.name), ['读取素材', '本机转写', '分段识别', '抽帧', 'AI 爆款拆解', '入库']);
  assert.ok(saved.jobLog.every((x) => x.status === 'done'));
  assert.equal(saved.jobLog.find((x) => x.name === '本机转写').detail, '2 段 · 本机识别，音频未上传外部转写');
  // prompt 含转写与抽帧时间点，不含 base64
  const user = chat.calls[0].messages[1].content;
  assert.ok(user.includes('林晚：这婚我不结了'));
  assert.ok(user.includes('抽帧时间点'));
  assert.ok(user.includes('00:00、00:10'));
  assert.ok(user.includes('不得据此编造画面内容'));
  assert.ok(!user.includes('BASE64_SHOULD_NOT_LEAK'));
  assert.ok(!user.includes(KEY));
});

test('upload 音视频：抽帧失败不阻断；ASR 失败给出中文错误且不入库；关闭抽帧时不调用 extractFrames', async () => {
  const st = modelStore();
  const chat = makeChat(AI_OK);
  const extractLive = async (bytes, {onSegment}) => { onSegment({startMs: 0, endMs: 2000, text: '林晚：走。'}); return true; };
  const h = makeHarness({
    store: st, chat, resolveExtractPaths: () => readyCfg(), extractLive,
    extractFrames: async () => { throw Error('抽帧失败：FFmpeg 退出码 1'); },
  });
  const r = await h.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('mp4'), qs: {name: 'a.mp4', consent: '1', every: 10, frames: 1}});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(Array.isArray(r.data.warnings));
  assert.ok(r.data.warnings.some((w) => w.includes('抽帧失败')));
  assert.equal(r.data.frames, undefined);
  assert.equal(r.data.stats.frames.failed, true);
  assert.equal(r.data.stats.frames.count, 0);
  assert.match(r.data.markdown, /抽帧失败：/);
  assert.match(r.data.markdown, /不影响拆解/);
  assert.match(r.data.markdown, /- 抽帧：失败（/);
  assert.ok(r.data.markdown.includes('林晚：走。'), '抽帧失败仍应生成拆解报告');
  assert.equal(st.get('report', r.data.reportId).jobLog.find((x) => x.name === '抽帧').status, 'error');

  // 关闭抽帧：不调用 extractFrames
  let frameCalls = 0;
  const h2 = makeHarness({store: modelStore(), chat: makeChat(AI_OK), resolveExtractPaths: () => readyCfg(), extractLive, extractFrames: async () => { frameCalls++; return []; }});
  const r2 = await h2.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('mp4'), qs: {name: 'a.mp4', consent: '1', frames: 0}});
  assert.equal(r2.status, 200);
  assert.equal(frameCalls, 0);
  assert.equal(r2.data.stats.frames, null);

  // ASR 失败：中文错误、不入库、不调模型
  const chat2 = makeChat(AI_OK);
  const h3 = makeHarness({store: modelStore(), chat: chat2, resolveExtractPaths: () => readyCfg(), extractLive: async () => { throw Error('本机识别失败：模型加载失败'); }});
  const r3 = await h3.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('mp4'), qs: {name: 'a.mp4', consent: '1'}});
  assert.equal(r3.status, 400);
  assert.match(r3.data.error, /本机识别失败/);
  assert.equal(chat2.calls.length, 0);
  // 素材过长
  const h4 = makeHarness({store: modelStore(), chat: makeChat(AI_OK), resolveExtractPaths: () => readyCfg(), extractLive: async () => { throw Error('素材过长，请截取后处理'); }});
  const r4 = await h4.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('mp4'), qs: {name: 'a.mp4', consent: '1'}});
  assert.equal(r4.status, 400);
  assert.match(r4.data.error, /素材过长/);
  // 未识别到有效台词
  const h5 = makeHarness({store: modelStore(), chat: makeChat(AI_OK), resolveExtractPaths: () => readyCfg(), extractLive: async () => true});
  const r5 = await h5.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('mp4'), qs: {name: 'a.mp4', consent: '1'}});
  assert.equal(r5.status, 400);
  assert.match(r5.data.error, /未识别到有效台词/);
  // 音频上传（无抽帧步骤）也能成功
  const h6 = makeHarness({store: modelStore(), chat: makeChat(AI_OK), resolveExtractPaths: () => readyCfg(), extractLive, extractFrames: async () => { throw Error('不应给音频抽帧'); }});
  const r6 = await h6.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('mp3'), qs: {name: 'a.mp3', consent: '1', frames: 1}});
  assert.equal(r6.status, 200);
  assert.equal(r6.data.stats.frames, null);
});

test('upload 音视频：模型失败 → 502 中文、不泄露 key、不入库；ASR 成功后 env 探测不再阻断', async () => {
  const st = modelStore();
  const extractLive = async (bytes, {onSegment}) => { onSegment({startMs: 0, endMs: 2000, text: '林晚：走。'}); return true; };
  const chat = makeChat(new Error(`HTTP 500: ${KEY}`));
  const h = makeHarness({store: st, chat, resolveExtractPaths: () => readyCfg(), extractLive, extractFrames: async () => []});
  const r = await h.call('/api/breakdown/upload', {method: 'POST', raw: Buffer.from('mp4'), qs: {name: 'a.mp4', consent: '1'}});
  assert.equal(r.status, 502);
  assert.ok(!r.data.error.includes(KEY));
  assert.match(r.data.error, /HTTP 500|模型/);
  assert.equal(st.all('report').length, 0);
});

// ---------------------------------------------------------------------------
// 路由：已有报告再拆 refine
// ---------------------------------------------------------------------------
test('refine：旧拆剧报告（单集研究）→ 另存爆款拆解；剧场报告→规范标题；无时间轴正文兜底；错误路径', async () => {
  const old = {
    id: 'rep-old-episode', title: '单集研究：第一集.srt', createdAt: '2026-12-16T08:00:00.000Z', srt: '',
    markdown: `# 单集研究：第一集.srt

来源：导入字幕；非原始拍摄剧本。

## 弹幕峰值（每 10 秒计数，前五）

- 00:00:00,000 --> 00:00:10,000：4 条

## 时间轴

- 00:00:00,000 --> 00:00:02,000：林晚：走。
  - 弹幕 00:00:01,000：好
- 00:00:02,000 --> 00:00:04,000：顾总：站住。
`,
  };
  const plain = {id: 'rep-plain', title: '研究笔记：某剧', createdAt: '2026-12-15T08:00:00.000Z', srt: '', markdown: '# 研究笔记：某剧\n\n来源：红果公开榜单；非原始拍摄剧本。\n\n## 剧情速览\n\n林晚当众退婚，顾总试图阻拦。她拿出合同反击。\n'};
  const st = fakeStore({entries: [['report', 'rep-old-episode', old], ['report', 'rep-theater-1', theaterReport()], ['report', 'rep-plain', plain]]});
  const chat = makeChat(AI_OK);
  const h = makeHarness({store: st, chat});
  const r = await h.call('/api/breakdown/refine', {method: 'POST', json: {reportId: 'rep-old-episode', notes: '旧报告再拆'}});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.title, '爆款拆解：第一集');
  const saved = st.get('report', r.data.reportId);
  assert.equal(saved.sourceReportId, 'rep-old-episode');
  assert.equal(saved.stats.segments, 2);
  assert.equal(saved.stats.danmaku.samples, 1);
  assert.equal(saved.stats.danmaku.maxPeak.count, 4);
  assert.equal(parseReport(r.data.markdown).source, SOURCE_REPORT_DANMAKU);
  assert.match(r.data.markdown, /已有报告「单集研究：第一集.srt」/);
  assert.ok(r.data.markdown.trimEnd().endsWith(DISCLAIMER));
  assert.ok(chat.calls[0].messages[1].content.includes('旧报告再拆'));
  assert.ok(chat.calls[0].messages[1].content.includes('林晚：走。'));
  // 剧场报告
  const r2 = await h.call('/api/breakdown/refine', {method: 'POST', json: {reportId: 'rep-theater-1'}});
  assert.equal(r2.status, 200);
  assert.equal(r2.data.title, '爆款拆解：退婚千金 第2集');
  assert.equal(parseReport(r2.data.markdown).source, SOURCE_THEATER);
  // 无时间轴报告 → 正文兜底（无时间码）
  const r3 = await h.call('/api/breakdown/refine', {method: 'POST', json: {reportId: 'rep-plain'}});
  assert.equal(r3.status, 200, JSON.stringify(r3.data));
  assert.equal(r3.data.title, '爆款拆解：某剧');
  assert.equal(r3.data.stats.sourceType, 'report');
  assert.match(r3.data.markdown, /无时间码/);
  assert.equal(parseReport(r3.data.markdown).source, SOURCE_REPORT);
  assert.match(r3.data.markdown, /本次材料未提供弹幕\/评论样本/);
  // 错误路径
  assert.equal((await h.call('/api/breakdown/refine', {method: 'POST', json: {}})).status, 400);
  assert.equal((await h.call('/api/breakdown/refine', {method: 'POST', json: {reportId: 'nope'}})).status, 400);
  const r4 = await h.call('/api/breakdown/refine', {method: 'POST', json: {reportId: 'nope'}});
  assert.match(r4.data.error, /未找到/);
});

test('watch 截断：超 4 万字转写保留关键段并在报告/prompt/stats 标注省略范围', async () => {
  const bigSegs = [];
  for (let i = 0; i < 400; i++) {
    bigSegs.push(`- ${formatTimecode(i * 1000)} --> ${formatTimecode(i * 1000 + 900)}：${i === 0 ? 'HEAD_MARK ' : ''}${i === 200 ? 'PEAK_MARK ' : ''}${i === 399 ? 'TAIL_MARK ' : ''}第${i}段` + '这是一段比较长的转写台词内容用来凑字数'.repeat(9));
  }
  const md = `# 红果剧场：长剧 第1集

来源：红果剧场（公开播放下载）· 本机转写；非原始拍摄剧本。

- 剧名：长剧
- 集号：第 1 集
- 弹幕样本：2 条；本集评论数 5 条

## 弹幕共振峰值（10 秒桶）

| 时间窗 | 弹幕数 | 代表弹幕（按赞数） |
| --- | ---: | --- |
| 03:20–03:30 | 2 | 这里炸了 |

## 时间轴

${bigSegs.join('\n')}
`;
  assert.ok(md.length > 40000);
  const st = fakeStore({entries: [['report', 'rep-big', {id: 'rep-big', title: '红果剧场：长剧 第1集', createdAt: '2026-12-17T10:00:00.000Z', markdown: md, srt: ''}]]});
  const chat = makeChat(AI_OK);
  const h = makeHarness({store: st, chat});
  const r = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '长剧', episodeIndex: 1}});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.stats.truncation.truncated, true);
  assert.ok(r.data.stats.truncation.originalChars > 40000);
  assert.ok(r.data.stats.truncation.omittedSegments > 0);
  assert.match(r.data.stats.truncation.note, /省略/);
  assert.match(r.data.markdown, /- 截断提示：/);
  assert.match(r.data.markdown, /## 口径与限制[\s\S]*- 截断：/);
  const user = chat.calls[0].messages[1].content;
  assert.ok(user.includes('截断说明'));
  assert.ok(user.includes('HEAD_MARK'));
  assert.ok(user.includes('TAIL_MARK'));
  assert.ok(user.includes('PEAK_MARK'));
  assert.ok(user.includes('因篇幅省略第'));
  assert.ok(user.includes('省略部分未纳入本次 AI 分析'));
  // 确定性指标按完整原文计算（不是截断后的）
  assert.equal(r.data.stats.segments, 400);
  assert.ok(r.data.stats.han > 40000);
});

test('真实本机 store（radar.mjs）兼容：watch 入库后可用 s.get / s.all 读回', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radar-breakdown-'));
  const s = store(join(dir, 'radar.sqlite'));
  try {
    s.put('setting', 'model', {baseUrl: 'http://127.0.0.1:9/v1', model: MODEL_NAME, apiKey: KEY});
    s.put('report', 'rep-real', theaterReport());
    const h = makeHarness({store: s});
    const r = await h.call('/api/breakdown/watch', {method: 'POST', json: {seriesTitle: '退婚千金', episodeIndex: 2, notes: '真实库测试'}});
    assert.equal(r.status, 200);
    const report = s.get('report', r.data.reportId);
    assert.ok(report && report.markdown === r.data.markdown);
    assert.ok(s.all('report').some((x) => x.id === r.data.reportId));
    assert.equal(s.get('report', r.data.reportId).title, '爆款拆解：退婚千金 第2集');
  } finally {
    s.db.close();
    await rm(dir, {recursive: true, force: true});
  }
});
