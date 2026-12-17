// check.mjs — 短剧剧本/台本自动底线检查（Node 24，纯函数、零依赖）
// 输入两种文本之一：
//  (a) 拆剧报告 markdown：含 "## 时间轴" 与 "- 00:00:01,100 --> 00:00:03,000：对白" 时间码行；
//  (b) 小说台本粗稿：含 "### 场 1-2（分场推断）｜…" 场头与 "【对白】名字：yyy" / "【动作／叙述】zzz" 块行。
//
// 判定口径（与 check.test.mjs 一致）：
//  - 内容行 = 时间码行对白 / 【对白】块 / 【动作／叙述】块 / 行首“名字：台词”；markdown 标题与报告散文不计入。
//  - dialogueChars / actionChars 只统计去掉说话人前缀后的口播文字，按 Unicode 码点计数。
//  - estimatedSeconds = 对白字数/4.6 + 动作字数/4.2 + 0.35×内容行数，对整文求和后四舍五入到 2 位小数；
//    W4 的单场估算使用同一估算器（含该场每行气口）。
//  - W2 的“相邻”指对白序列相邻（两条对白之间隔着动作行/空行仍算连续对白）。
//  - W1 每对疑似错名各报一条（两个名字各一条），行号取该名字首次出现的行。
//  - W3 每行一条（消息列出该行命中的全部占位符）；W5 每（行，禁用词）各一条；W8 每（行，书面腔词）各一条。
//  - B4 只比较相邻两条时间码行的起始时间：本行起始早于上一行起始才命中。
//  - W6 每条超长对白一条：对白口播文字超过 LONG_LINE_LIMIT 码点即命中（一句应一口气说完）。
//  - W7 每集一条，仅在 options.wordBand={min,max} 时启用；口径由导出的 episodeTextStats() 统一提供
//    （与 coach.mjs 的 W7/O2 共用，算法见该函数注释）：按「第N集」分集，无「第N集」时按场头
//    “场 X-Y”的 X 归集；每集字数 = 对白 + 动作／叙述 + 集内正文的可见 CJK 汉字数，
//    不含标点、空白、场头/集标题行、说话人前缀、【对白】/【动作】等标记本身。
//    低于 min 或高于 max 即命中；行号取该集第一个「第N集」标题或场头。
//  - W8 只扫描对白／动作内容正文（不扫场头、标题与报告散文）；W8 词表是「检查词表（仅提示，不自动改）」，
//    与 coach.mjs 的「自动替换词表」不重叠（见 CHECK_BOOKISH_WORDS / CHECK_RULES）。
//  - 数量上限（防 OOM/响应过大）：W1 最多比对首次出现的 120 个说话人，W1 告警最多 200 条（含截断提示）；
//    其余提醒每规则最多 200 条、总计最多 1000 条，阻断项每规则最多 200 条、总计最多 500 条；
//    超限时追加 1 条 rule=LIMIT 的中文截断提示。

const DIALOGUE_RATE = 4.6;    // 对白口播：字/秒
const ACTION_RATE = 4.2;      // 动作／叙述口播：字/秒
const BREATH_PER_LINE = 0.35; // 每个内容行气口：秒
const SCENE_LIMIT = 120;      // 单场估算时长上限：秒
const LONG_LINE_LIMIT = 30;   // 单句对白字数上限：码点（一句一口气说完）
const PLACEHOLDERS = ['TBD', '待定', 'XXX', 'xxx', '？？？', '????'];
// 书面腔／AI 腔「检查词表（仅提示，不自动改）」：只作提醒，最终由人通读判断。
// 与 coach.mjs 的「自动替换词表」BOOKISH_MAP（进行/使得/然而/… 14 词）不重叠；两表取并集出问题，自动纠正只改后者。
export const CHECK_BOOKISH_WORDS = ['只见', '不禁', '缓缓', '深吸一口气', '眼中闪过', '嘴角勾起', '心中暗道', '话音刚落', '空气中弥漫'];
const BOOKISH = CHECK_BOOKISH_WORDS;

// 数量上限（防 O(n²) 与告警爆炸；与测试/汇报一致）
export const MAX_W1_NAMES = 120;       // 参与两两比对的说话人数上限（按首次出现顺序取前 N 个）
export const MAX_W1_WARNINGS = 200;    // W1 告警总上限（含 1 条截断提示）
export const MAX_WARNINGS_PER_RULE = 200;
export const MAX_WARNINGS_TOTAL = 1000;
export const MAX_BLOCKING_PER_RULE = 200;
export const MAX_BLOCKING_TOTAL = 500;

const NUM_TOKEN = '[0-9０-９]+|[一二三四五六七八九十百零〇两]+';
// 「第N集 / 第一集 / 集1 / EP1」分集标题（可选 markdown 前缀、括号、加粗），与 coach.mjs 共用
export const EPISODE_HEAD_RE = new RegExp(
  '^\\s*(?:#{1,6}\\s*)?(?:[-*•]\\s*)?(?:\\*\\*|__)?\\s*[【\\[（(]?\\s*(?:第\\s*(' + NUM_TOKEN + ')\\s*集|集\\s*([0-9０-９]+)|EP\\s*([0-9０-９]+))(?=\\s|[：:、.．,，\\-—–)）】\\]\\*《（(]|$)\\s*[】\\]）)]?\\s*(?:\\*\\*|__)?',
  'i',
);

const RE_TIMECODE = /^\s*[-*•]?\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*[：:]\s*(.*)$/;
const RE_SCENE = /^\s*#{0,6}\s*场\s*(\d+)\s*[-–—－]\s*(\d+)/;
const RE_MARKER = /^【([^】]+)】/;
const RE_SPEAKER = /^([^\s：:【】＃#｜|]{1,12})[：:]/;
const RE_NAME_CHAR = /[\u4e00-\u9fffA-Za-z]/;

const chars = (s) => [...s].length;
const sampleOf = (s) => [...s].slice(0, 60).join('');
const round2 = (x) => Math.round(x * 100) / 100;
const splitLines = (s) => String(s ?? '').split(/\r\n|\r|\n/);

// ---------- 分集字数口径（W7 / O2 共用，导出） ----------
// 可见汉字：CJK 统一表意文字（4E00–9FFF、3400–4DBF）；不含标点、空白、数字、拉丁字母与异体符号。
export function countVisibleHan(text) {
  let n = 0;
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)) n += 1;
  }
  return n;
}

// 中文数字 / 全角数字 → 整数（支持 一百零二 等），供「第N集」解析
export function cnToInt(raw) {
  let s = String(raw ?? '').trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (!s) return NaN;
  if (/^\d+$/.test(s)) return Number(s);
  const digits = {零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9};
  let total = 0;
  let num = 0;
  for (const ch of s) {
    if (Object.prototype.hasOwnProperty.call(digits, ch)) {
      num = digits[ch];
    } else if (ch === '十') {
      total += (num || 1) * 10;
      num = 0;
    } else if (ch === '百') {
      total += (num || 1) * 100;
      num = 0;
    } else {
      return NaN;
    }
  }
  return total + num;
}

// 解析一行「第N集」标题：返回 {n, restText, restChars} 或 null。
// 集号本身永不计入；标题后直接跟冒号（如「第1集：正文」）时，冒号后内容在集纲型块里计入正文；
// 无冒号（如「第1集 重生归来」）整行按集标题处理，不计。
function parseEpisodeHeadingLine(raw) {
  const m = EPISODE_HEAD_RE.exec(String(raw ?? ''));
  if (!m) return null;
  const n = cnToInt(m[1] ?? m[2] ?? m[3]);
  if (!Number.isFinite(n) || n <= 0 || n > 100000) return null;
  const restRaw = String(raw).slice(m[0].length);
  const colon = /^\s*[：:]/.exec(restRaw);
  let restText = '';
  if (colon) restText = restRaw.slice(colon[0].length).replace(/\*\*|__/g, '').trim();
  return {n, restText, restChars: countVisibleHan(restText)};
}

// 单行分类 + 可见汉字数（与 checkScript 的内容分类一致）：
//  - 场头/集标题/markdown 标题：不计；  - 时间码行/【对白】/行首“名字：”：只计对白口播（去前缀与标记）；
//  - 【动作／叙述】：只计动作正文；  - 其他非空普通行：按正文计；  - 空白：0。
function lineVisibleStats(raw) {
  const s = String(raw ?? '');
  if (!s.trim()) return {chars: 0, content: false, script: false};
  if (RE_SCENE.test(s)) return {chars: 0, content: false, script: true};
  if (EPISODE_HEAD_RE.test(s)) return {chars: 0, content: false, script: false};
  if (s.trimStart().startsWith('#')) return {chars: 0, content: false, script: false};
  const tc = RE_TIMECODE.exec(s);
  if (tc) {
    const content = tc[3].trim();
    const sp = parseSpeaker(content);
    return {chars: countVisibleHan((sp ? sp.text : content).trim()), content: true, script: true};
  }
  const content = s.trim().replace(/^[-*•]\s+/, '');
  const mk = RE_MARKER.exec(content);
  if (mk) {
    const body = content.slice(mk[0].length).trim();
    if (mk[1] === '对白') {
      const sp = parseSpeaker(body);
      return {chars: countVisibleHan((sp ? sp.text : body).trim()), content: true, script: true};
    }
    if (mk[1].includes('动作') || mk[1].includes('叙述')) {
      return {chars: countVisibleHan(body), content: true, script: true};
    }
    return {chars: 0, content: false, script: true};
  }
  const sp = parseSpeaker(content);
  if (sp) return {chars: countVisibleHan(sp.text.trim()), content: true, script: true};
  return {chars: countVisibleHan(content), content: true, script: false};
}

/**
 * 分集可见汉字统计（check.mjs W7 与 coach.mjs W7/O2/O3 共用的唯一口径）。
 * 分集：优先「第N集」（第1集/第一集/集1/EP1 等）；无「第N集」时按场头「场 X-Y」的 X 归集。
 * 每集字数 = 对白 + 动作／叙述 + 集内正文的可见 CJK 汉字数；不含标点、空白、场头、集标题行（「第N集」标签；
 * 无冒号的「第N集 标题」整行）、说话人前缀与【对白】/【动作】等标记本身。
 * 剧本型集（集内出现场头、对白、动作标记、时间码或「名字：」行）的「第N集：标题」按标题不计；
 * 集纲型集（无剧本结构，如「第1集：冲突、反转、钩子」）冒号后的条目内容计入。
 * @returns {{source:'episode'|'scenes'|'none', episodes:Array<{n:number,line:number,header:string,chars:number,sample:string}>}}
 */
export function episodeTextStats(text) {
  const lines = splitLines(text);
  // 1) 「第N集」分集
  const blocks = [];
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const head = parseEpisodeHeadingLine(raw);
    if (head) {
      cur = {n: head.n, line: i + 1, header: raw, restChars: head.restChars, bodyChars: 0, scriptLike: false, samples: []};
      blocks.push(cur);
      continue;
    }
    if (!cur) continue;
    const ls = lineVisibleStats(raw);
    if (ls.script) cur.scriptLike = true;
    if (ls.content && cur.samples.length < 6) cur.samples.push(raw);
    cur.bodyChars += ls.chars;
  }
  if (blocks.length) {
    return {
      source: 'episode',
      episodes: blocks.map((b) => ({
        n: b.n,
        line: b.line,
        header: b.header,
        chars: b.bodyChars + (b.scriptLike ? 0 : b.restChars),
        sample: sampleOf([b.header, ...b.samples].join('\n')),
      })),
    };
  }
  // 2) 无「第N集」：按场头「场 X-Y」的 X 归集
  const map = new Map();
  let curScene = null;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const sc = RE_SCENE.exec(raw);
    if (sc) {
      const x = Number(sc[1]);
      curScene = null;
      if (Number.isFinite(x) && x > 0) {
        curScene = map.get(x) || null;
        if (!curScene) {
          curScene = {n: x, line: i + 1, header: raw, chars: 0, samples: []};
          map.set(x, curScene);
        }
      }
      continue;
    }
    if (!curScene) continue;
    const ls = lineVisibleStats(raw);
    if (ls.content && curScene.samples.length < 6) curScene.samples.push(raw);
    curScene.chars += ls.chars;
  }
  const episodes = [...map.values()]
    .sort((a, b) => a.n - b.n)
    .map((e) => ({n: e.n, line: e.line, header: e.header, chars: e.chars, sample: sampleOf([e.header, ...e.samples].join('\n'))}));
  return {source: episodes.length ? 'scenes' : 'none', episodes};
}

// 规则说明（与 /api/coach/rules、UI、使用说明同步用；server.mjs 的 /api/check/rules 当前内联旧文案，建议改为引用本常量）
export const CHECK_RULES = [
  {rule: 'B1', level: 'blocking', name: '空内容', desc: '去掉空白后没有任何有效行'},
  {rule: 'B2', level: 'blocking', name: '重复场号', desc: '同一「场 X-Y」重复出现'},
  {rule: 'B3', level: 'blocking', name: '场号乱序', desc: '场号小于前一场'},
  {rule: 'B4', level: 'blocking', name: '时间轴乱序', desc: '时间码起始早于上一条'},
  {rule: 'W1', level: 'warning', name: '疑似错名（编辑距离 1）', desc: `说话人两两按 Unicode 码点编辑距离为 1 时各报一条；最多比对首次出现的 ${MAX_W1_NAMES} 个名字，W1 告警最多 ${MAX_W1_WARNINGS} 条（超限附 1 条截断提示）`},
  {rule: 'W2', level: 'warning', name: '相邻重复台词', desc: '相邻对白内容完全相同'},
  {rule: 'W3', level: 'warning', name: '占位符', desc: 'TBD/待定/XXX/？？？等占位符未填'},
  {rule: 'W4', level: 'warning', name: '单场时长超 120 秒', desc: '单场估算超过 120 秒'},
  {rule: 'W5', level: 'warning', name: '自定义禁用词', desc: '命中用户填写的禁用词'},
  {rule: 'W6', level: 'warning', name: '台词单句超 30 字', desc: '对白口播文字超过 30 码点'},
  {rule: 'W7', level: 'warning', name: '单集字数出界（按口径）', desc: '按「第N集」分集（无「第N集」时按场头「场 X-Y」的 X 归集）；每集字数 = 对白+动作/叙述+集内正文的可见 CJK 汉字，不含标点、空白、场头、集标题行、说话人前缀与【动作】等标记；与「检查纠正」W7/O2 同一算法；报告（无「第N集」/无场头）不产生 W7'},
  {rule: 'W8', level: 'warning', name: '疑似书面腔／AI 腔（检查词表，仅提示）', desc: `检查词表（仅提示，不自动改）：${BOOKISH.join('、')}；与「检查纠正」的自动替换词表（进行/使得/然而/因此/此时/随后/立即/十分/非常/是否/为何/尚未/随即/顿时）不重叠，自动纠正只处理后者`},
  {rule: 'LIMIT', level: 'warning', name: '提醒过多已截断', desc: `提醒每规则最多 ${MAX_WARNINGS_PER_RULE} 条、总计最多 ${MAX_WARNINGS_TOTAL} 条，阻断项每规则最多 ${MAX_BLOCKING_PER_RULE} 条、总计最多 ${MAX_BLOCKING_TOTAL} 条；超限附 1 条中文提示`},
];

const makeItem = (rule, line, raw, message) => ({
  rule,
  level: rule[0] === 'B' ? 'blocking' : 'warning',
  line,
  sample: sampleOf(raw),
  message,
});

// "00:00:01,100" / "00:00:01.100" -> 毫秒
function toMs(t) {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(t);
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0'));
}

// 行首“名字：”解析：名字 1~12 码点、不含空白与结构符号，且至少含一个汉字或字母
function parseSpeaker(content) {
  const m = RE_SPEAKER.exec(content);
  if (!m || !RE_NAME_CHAR.test(m[1])) return null;
  return { name: m[1], text: content.slice(m[0].length) };
}

// Unicode 码点上的 Levenshtein 编辑距离
function editDistance(a, b) {
  const s = [...a];
  const t = [...b];
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[t.length];
}

export function checkScript(text, options = {}) {
  if (text === undefined || text === null) text = '';
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  const opts = options && typeof options === 'object' ? options : {};

  // options.banned：字符串数组，大小写不敏感包含即中；去空、按小写去重，消息里保留原始写法
  const banned = [];
  const seen = new Set();
  if (Array.isArray(opts.banned)) {
    for (const w of opts.banned) {
      if (typeof w !== 'string') continue;
      const label = w.trim();
      const key = label.toLowerCase();
      if (!label || seen.has(key)) continue;
      seen.add(key);
      banned.push({ key, label });
    }
  }

  // options.wordBand：{min?, max?} 单集正文字数带；缺省不检查 W7（提纲口径 {min:100}，正文口径 {min:800,max:1200}）
  let wordBand = null;
  if (opts.wordBand && typeof opts.wordBand === 'object') {
    const min = Number(opts.wordBand.min);
    const max = Number(opts.wordBand.max);
    wordBand = {
      min: Number.isFinite(min) && min >= 0 ? min : null,
      max: Number.isFinite(max) && max > 0 ? max : null,
    };
    if (wordBand.min === null && wordBand.max === null) wordBand = null;
    else if (wordBand.min !== null && wordBand.max !== null && wordBand.min > wordBand.max) wordBand = null;
  }

  const rawLines = text.split(/\r\n|\r|\n/);
  const blocking = [];
  const warnings = [];
  const speakers = new Map(); // 名字 -> {line, raw}（首次出现）
  const dialogues = [];       // {line, text}
  const scenes = [];          // {x, y, id, line, raw, d, a, n}
  let currentScene = null;
  let lastStart = null;
  let lastStartLine = 0;
  let lastStartText = '';
  let dialogueChars = 0;
  let actionChars = 0;
  let contentLines = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const line = i + 1;

    // 场头：场 X-Y（X=集，Y=场）
    const sc = RE_SCENE.exec(raw);
    if (sc) {
      const x = Number(sc[1]);
      const y = Number(sc[2]);
      const id = `${x}-${y}`;
      const first = scenes.find((s) => s.x === x && s.y === y);
      if (first) {
        blocking.push(makeItem('B2', line, raw, `重复场号：场 ${id} 在第 ${first.line} 行已出现`));
      }
      const prev = scenes[scenes.length - 1];
      if (prev && (x < prev.x || (x === prev.x && y < prev.y))) {
        blocking.push(makeItem('B3', line, raw, `场号乱序：场 ${id} 小于前一场 场 ${prev.id}（第 ${prev.line} 行）`));
      }
      currentScene = { x, y, id, line, raw, d: 0, a: 0, n: 0 };
      scenes.push(currentScene);
      continue;
    }

    // 时间码行与普通行的正文抽取
    const tc = RE_TIMECODE.exec(raw);
    let timed = false;
    let content = '';
    if (tc) {
      timed = true;
      content = tc[3].trim();
      const start = toMs(tc[1]);
      if (lastStart !== null && start < lastStart) {
        blocking.push(makeItem('B4', line, raw, `时间轴乱序：本行起始 ${tc[1]} 早于上一条时间码（第 ${lastStartLine} 行）的 ${lastStartText}`));
      }
      lastStart = start;
      lastStartLine = line;
      lastStartText = tc[1];
    } else {
      content = raw.trim().replace(/^[-*•]\s+/, '');
    }

    // 内容分类：【对白】/【动作／叙述】标记优先，其次时间码行，其次行首“名字：”，其余忽略
    let kind = null;
    let body = content;
    const mk = RE_MARKER.exec(content);
    if (mk) {
      body = content.slice(mk[0].length).trim();
      if (mk[1] === '对白') kind = 'dialogue';
      else if (mk[1].includes('动作') || mk[1].includes('叙述')) kind = 'action';
    } else if (timed) {
      kind = 'dialogue';
    } else if (raw.trimStart().startsWith('#')) {
      kind = null;
    } else if (parseSpeaker(content)) {
      kind = 'dialogue';
    }

    if (kind === 'dialogue') {
      const sp = parseSpeaker(body);
      const speaker = sp ? sp.name : null;
      const spoken = (sp ? sp.text : body).trim();
      if (speaker && !speakers.has(speaker)) speakers.set(speaker, { line, raw });
      const prev = dialogues[dialogues.length - 1];
      if (spoken && prev && prev.text === spoken) {
        warnings.push(makeItem('W2', line, raw, `相邻重复台词：与第 ${prev.line} 行的对白内容完全相同`));
      }
      dialogues.push({ line, text: spoken });
      if (spoken) {
        contentLines += 1;
        const n = chars(spoken);
        if (n > LONG_LINE_LIMIT) {
          warnings.push(makeItem('W6', line, raw, `台词超长：单句 ${n} 字，超过 ${LONG_LINE_LIMIT} 字，建议一句一口气说完，改短或拆句`));
        }
        for (const w of BOOKISH) {
          if (spoken.includes(w)) warnings.push(makeItem('W8', line, raw, `台词疑似书面腔／AI 腔「${w}」（检查词表，仅提示，不自动改），请通读判断是否口语`));
        }
        dialogueChars += n;
        if (currentScene) {
          currentScene.d += n;
          currentScene.n += 1;
        }
      }
    } else if (kind === 'action') {
      const act = body.trim();
      if (act) {
        contentLines += 1;
        for (const w of BOOKISH) {
          if (act.includes(w)) warnings.push(makeItem('W8', line, raw, `叙述疑似书面腔／AI 腔「${w}」（检查词表，仅提示，不自动改），请通读判断是否口语`));
        }
        const n = chars(act);
        actionChars += n;
        if (currentScene) {
          currentScene.a += n;
          currentScene.n += 1;
        }
      }
    }
  }

  // W3 占位符 / W5 自定义禁用词：扫描全部行
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const line = i + 1;
    const hit = PLACEHOLDERS.filter((p) => raw.includes(p));
    if (hit.length > 0) {
      warnings.push(makeItem('W3', line, raw, `占位符未填：行内含 ${hit.join('、')}`));
    }
    const lower = raw.toLowerCase();
    for (const w of banned) {
      if (lower.includes(w.key)) {
        warnings.push(makeItem('W5', line, raw, `命中自定义禁用词「${w.label}」`));
      }
    }
  }

  // W1 疑似错名：两两比较说话人名字，编辑距离恰为 1 时各报一条。
  // 硬上限：最多比对首次出现的 MAX_W1_NAMES 个名字；W1 告警（含截断提示）最多 MAX_W1_WARNINGS 条。
  const allNames = [...speakers.keys()];
  const names = allNames.slice(0, MAX_W1_NAMES);
  const pairs = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      if (editDistance(names[i], names[j]) === 1) pairs.push([names[i], names[j]]);
    }
  }
  const namesTruncated = allNames.length > names.length;
  const pairsTruncated = pairs.length > MAX_W1_WARNINGS / 2;
  const w1Truncated = namesTruncated || pairsTruncated;
  const maxPairs = Math.min(pairs.length, w1Truncated ? Math.floor((MAX_W1_WARNINGS - 1) / 2) : MAX_W1_WARNINGS / 2);
  for (const [a, b] of pairs.slice(0, maxPairs)) {
    for (const name of [a, b]) {
      const other = name === a ? b : a;
      const at = speakers.get(name);
      warnings.push(makeItem('W1', at.line, at.raw, `疑似错名：说话人「${name}」与「${other}」按 Unicode 码点编辑距离为 1，请核对`));
    }
  }
  if (w1Truncated) {
    const parts = [];
    if (namesTruncated) parts.push(`说话人 ${allNames.length} 个，超过 ${MAX_W1_NAMES} 个上限，仅比对首次出现的 ${MAX_W1_NAMES} 个`);
    if (pairs.length > maxPairs) parts.push(`疑似错名 ${pairs.length} 对，仅列出前 ${maxPairs} 对`);
    warnings.push(makeItem('W1', 1, '', `疑似错名检查已截断：${parts.join('；')}；请人工核对人物名。`));
  }

  // W4 单场时长超标
  for (const s of scenes) {
    const sec = s.d / DIALOGUE_RATE + s.a / ACTION_RATE + s.n * BREATH_PER_LINE;
    if (sec > SCENE_LIMIT) {
      warnings.push(makeItem('W4', s.line, s.raw, `单场时长超标：场 ${s.id} 估算 ${round2(sec)} 秒，超过 ${SCENE_LIMIT} 秒上限`));
    }
  }

  // W7 单集字数出界：按 episodeTextStats() 的统一口径（与 coach W7/O2 共用；需 options.wordBand）
  if (wordBand) {
    const {episodes} = episodeTextStats(text);
    for (const e of episodes) {
      const low = wordBand.min != null && e.chars < wordBand.min;
      const high = wordBand.max != null && e.chars > wordBand.max;
      if (low) {
        warnings.push(makeItem('W7', e.line, e.header, `单集字数出界：第 ${e.n} 集正文 ${e.chars} 字，少于 ${wordBand.min} 字下限`));
      } else if (high) {
        warnings.push(makeItem('W7', e.line, e.header, `单集字数出界：第 ${e.n} 集正文 ${e.chars} 字，超过 ${wordBand.max} 字上限`));
      }
    }
  }

  // B1 空内容：去掉空白后无有效行
  const hasValidLine = rawLines.some((l) => l.trim() !== '');
  if (!hasValidLine) {
    blocking.push(makeItem('B1', 1, rawLines[0] ?? '', '空内容：去掉空白后没有任何有效行'));
  }

  // 阻断项 / 提醒数量上限（每规则、总计）并稳定排序；超限追加 1 条 rule=LIMIT 的中文提示
  const cappedBlocking = capAndSortBlocking(blocking);
  if (cappedBlocking.notice) warnings.push(cappedBlocking.notice);
  const finalBlocking = cappedBlocking.kept;
  const finalWarnings = capAndSortWarnings(warnings);

  return {
    ok: finalBlocking.length === 0,
    blocking: finalBlocking,
    warnings: finalWarnings,
    stats: {
      scenes: scenes.length,
      lines: contentLines,
      dialogueChars,
      actionChars,
      estimatedSeconds: round2(dialogueChars / DIALOGUE_RATE + actionChars / ACTION_RATE + contentLines * BREATH_PER_LINE),
    },
  };
}

// 阻断项上限：每规则 ≤ MAX_BLOCKING_PER_RULE、总计 ≤ MAX_BLOCKING_TOTAL（预留 1 条提醒位的 LIMIT 提示）
function capAndSortBlocking(blocking) {
  const sorted = blocking.slice().sort((a, b) => a.line - b.line);
  const perRule = new Map();
  const kept = [];
  let dropped = 0;
  for (const it of sorted) {
    const n = perRule.get(it.rule) || 0;
    if (n >= MAX_BLOCKING_PER_RULE) {
      dropped += 1;
      continue;
    }
    perRule.set(it.rule, n + 1);
    kept.push(it);
  }
  const budget = MAX_BLOCKING_TOTAL - 1;
  if (kept.length > budget) {
    dropped += kept.length - budget;
    kept.length = budget;
  }
  let notice = null;
  if (dropped > 0) {
    notice = makeItem('LIMIT', 1, '', `阻断项过多，已截断：共 ${sorted.length} 条，仅保留前 ${kept.length} 条（每规则最多 ${MAX_BLOCKING_PER_RULE} 条、总计最多 ${MAX_BLOCKING_TOTAL} 条）；另有 ${dropped} 条未列出，请先处理前 ${kept.length} 条后重新检查。`);
  }
  return {kept, notice};
}

// 提醒上限：每规则 ≤ MAX_WARNINGS_PER_RULE、总计 ≤ MAX_WARNINGS_TOTAL（含 1 条 LIMIT 截断提示）
function capAndSortWarnings(warnings) {
  const original = warnings.length;
  const sorted = warnings.slice().sort((a, b) => a.line - b.line);
  const perRule = new Map();
  const kept = [];
  let dropped = 0;
  for (const it of sorted) {
    const n = perRule.get(it.rule) || 0;
    if (n >= MAX_WARNINGS_PER_RULE) {
      dropped += 1;
      continue;
    }
    perRule.set(it.rule, n + 1);
    kept.push(it);
  }
  const budget = MAX_WARNINGS_TOTAL - 1;
  if (kept.length > budget) {
    dropped += kept.length - budget;
    kept.length = budget;
  }
  if (dropped > 0) {
    kept.push(makeItem('LIMIT', 1, '', `提醒过多，已截断：共 ${original} 条，仅保留前 ${kept.length} 条（每规则最多 ${MAX_WARNINGS_PER_RULE} 条、总计最多 ${MAX_WARNINGS_TOTAL} 条）；另有 ${dropped} 条未列出，请分批检查或先处理阻断项。`));
  }
  return kept.sort((a, b) => a.line - b.line);
}
