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
//  - W7 每集一条，仅在 options.wordBand={min,max} 时启用：按场头“场 X-Y”的 X 聚合该集内容字数
//    （对白 + 动作／叙述），低于 min 或高于 max 即命中；行号取该集第一个场头。
//  - W8 只扫描对白／动作内容正文（不扫场头、标题与报告散文）。

const DIALOGUE_RATE = 4.6;    // 对白口播：字/秒
const ACTION_RATE = 4.2;      // 动作／叙述口播：字/秒
const BREATH_PER_LINE = 0.35; // 每个内容行气口：秒
const SCENE_LIMIT = 120;      // 单场估算时长上限：秒
const LONG_LINE_LIMIT = 30;   // 单句对白字数上限：码点（一句一口气说完）
const PLACEHOLDERS = ['TBD', '待定', 'XXX', 'xxx', '？？？', '????'];
// 疑似书面腔／AI 腔提示词：只作提醒，最终由人通读判断
const BOOKISH = ['只见', '不禁', '缓缓', '深吸一口气', '眼中闪过', '嘴角勾起', '心中暗道', '话音刚落', '空气中弥漫'];

const RE_TIMECODE = /^\s*[-*•]?\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*[：:]\s*(.*)$/;
const RE_SCENE = /^\s*#{0,6}\s*场\s*(\d+)\s*[-–—－]\s*(\d+)/;
const RE_MARKER = /^【([^】]+)】/;
const RE_SPEAKER = /^([^\s：:【】＃#｜|]{1,12})[：:]/;
const RE_NAME_CHAR = /[\u4e00-\u9fffA-Za-z]/;

const chars = (s) => [...s].length;
const sampleOf = (s) => [...s].slice(0, 60).join('');
const round2 = (x) => Math.round(x * 100) / 100;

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
          if (spoken.includes(w)) warnings.push(makeItem('W8', line, raw, `台词疑似书面腔／AI 腔「${w}」，请通读判断是否口语`));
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
          if (act.includes(w)) warnings.push(makeItem('W8', line, raw, `叙述疑似书面腔／AI 腔「${w}」，请通读判断是否口语`));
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

  // W1 疑似错名：两两比较说话人名字，编辑距离恰为 1 时各报一条
  const names = [...speakers.keys()];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      if (editDistance(names[i], names[j]) !== 1) continue;
      for (const name of [names[i], names[j]]) {
        const other = name === names[i] ? names[j] : names[i];
        const at = speakers.get(name);
        warnings.push(makeItem('W1', at.line, at.raw, `疑似错名：说话人「${name}」与「${other}」按 Unicode 码点编辑距离为 1，请核对`));
      }
    }
  }

  // W4 单场时长超标
  for (const s of scenes) {
    const sec = s.d / DIALOGUE_RATE + s.a / ACTION_RATE + s.n * BREATH_PER_LINE;
    if (sec > SCENE_LIMIT) {
      warnings.push(makeItem('W4', s.line, s.raw, `单场时长超标：场 ${s.id} 估算 ${round2(sec)} 秒，超过 ${SCENE_LIMIT} 秒上限`));
    }
  }

  // W7 单集字数出界：按场头“场 X-Y”的 X 聚合对白＋动作字数（需 options.wordBand）
  if (wordBand) {
    const episodes = new Map(); // 集号 -> {line, raw, n}
    for (const s of scenes) {
      const e = episodes.get(s.x);
      const n = s.d + s.a;
      if (e) e.n += n;
      else episodes.set(s.x, { line: s.line, raw: s.raw, n });
    }
    for (const [x, e] of [...episodes].sort((a, b) => a[0] - b[0])) {
      const low = wordBand.min != null && e.n < wordBand.min;
      const high = wordBand.max != null && e.n > wordBand.max;
      if (low) {
        warnings.push(makeItem('W7', e.line, e.raw, `单集字数出界：第 ${x} 集正文 ${e.n} 字，少于 ${wordBand.min} 字下限`));
      } else if (high) {
        warnings.push(makeItem('W7', e.line, e.raw, `单集字数出界：第 ${x} 集正文 ${e.n} 字，超过 ${wordBand.max} 字上限`));
      }
    }
  }

  // B1 空内容：去掉空白后无有效行
  const hasValidLine = rawLines.some((l) => l.trim() !== '');
  if (!hasValidLine) {
    blocking.push(makeItem('B1', 1, rawLines[0] ?? '', '空内容：去掉空白后没有任何有效行'));
  }

  blocking.sort((a, b) => a.line - b.line);
  warnings.sort((a, b) => a.line - b.line);

  return {
    ok: blocking.length === 0,
    blocking,
    warnings,
    stats: {
      scenes: scenes.length,
      lines: contentLines,
      dialogueChars,
      actionChars,
      estimatedSeconds: round2(dialogueChars / DIALOGUE_RATE + actionChars / ACTION_RATE + contentLines * BREATH_PER_LINE),
    },
  };
}
