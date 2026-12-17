// coach.test.mjs — 阶段化检查 + 自动纠正 + AI 审阅路由；全程离线（AI 用 fetch 桩，绝不联网）
import test, {beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  coach,
  correctScript,
  splitLongSpoken,
  createCoach,
  COACH_RULES,
  STAGE_IDS,
  MAX_AI_INPUT,
  BOOKISH_MAP,
} from './coach.mjs';
import {saveConfig} from './model.mjs';

const HAN_RE = /[\u4e00-\u9fff]/g;
const han = (s) => (String(s ?? '').match(HAN_RE) || []).length;
const cp = (s) => [...String(s ?? '')].length;

const ENV_KEYS = ['RADAR_MODEL_BASE_URL', 'RADAR_MODEL_API_KEY', 'RADAR_MODEL_NAME'];
const originalFetch = globalThis.fetch;
const originalEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
});

// 正文/集纲构造器：按汉字数生成不触发长台词/重复/错名的分集文本
function draftBody(targetHan, {ep = 1} = {}) {
  const lines = [`第${ep}集`, `场 ${ep}-1 白天`];
  let total = han(lines[1]);
  let i = 0;
  while (total < targetHan) {
    const ch = '甲乙丙丁戊己庚辛壬癸'[i % 10];
    const sp = i % 2 ? '李四' : '张三';
    const rem = targetHan - total;
    const len = Math.min(18, rem);
    const line = `${sp}：${ch.repeat(len)}。`;
    lines.push(line);
    total += han(line);
    i += 1;
    if (i > 5000) break;
  }
  return {text: lines.join('\n'), chars: han(lines.slice(1).join('\n')), lines};
}

const outlineEp = (n, len, ch = '甲') => `第${n}集：${ch.repeat(len)}`;

const planFull = [
  '这是一个 120 分钟 70 集的男频漫剧。',
  '故事立意：被陷害的外卖员张三绝地反击，守住家人与尊严。',
  '人物小传：张三，30 岁，外卖员，隐忍但护短；反派李四，集团少爷。',
  '整体走向：从被赶出家门到创立自己的公司，最终揭穿李四的阴谋。',
].join('\n');

function assertIssueShape(result) {
  for (const it of result.issues) {
    assert.equal(typeof it.rule, 'string');
    assert.ok(it.rule.length > 0);
    assert.ok(['blocking', 'warning', 'info'].includes(it.level));
    assert.ok(Number.isInteger(it.line) && it.line >= 1, `line 应为正整数：${it.line}`);
    assert.equal(typeof it.message, 'string');
    assert.ok(it.message.length > 0, '每条 issue 都要有中文 message');
    assert.equal(typeof it.sample, 'string');
    assert.equal(typeof it.suggestion, 'string');
    assert.ok(it.suggestion.length > 0, `每条 issue 都要有可执行 suggestion：${it.rule}`);
  }
  assert.equal(result.ok, !result.issues.some((i) => i.level === 'blocking'));
  assert.equal(typeof result.corrected, 'string');
  assert.ok(Array.isArray(result.changes));
  assert.ok(Array.isArray(result.hints));
  assert.ok(Array.isArray(result.checklist));
  assert.equal(typeof result.stats, 'object');
  for (const c of result.changes) {
    assert.equal(typeof c.rule, 'string');
    assert.ok(Number.isInteger(c.line) && c.line >= 1);
    assert.equal(typeof c.before, 'string');
    assert.equal(typeof c.after, 'string');
    assert.equal(typeof c.note, 'string');
    assert.ok(c.note.length > 0);
  }
}

// changes 与 corrected / 原文差异必须对得上
function assertChangesCorrespond(result, original) {
  if (result.changes.length === 0) {
    assert.equal(result.corrected, original, '无 change 时 corrected 必须严格等于原文');
  } else {
    assert.notEqual(result.corrected, original, '有 change 时 corrected 应发生变化');
  }
  for (const c of result.changes) {
    if (c.before) assert.ok(original.includes(c.before), `before 应出现在原文：${c.before}`);
    if (c.after) assert.ok(result.corrected.includes(c.after), `after 应出现在纠正稿：${c.after}`);
  }
}

// ============ 策划 ============
test('策划：规格齐全 + 三要素齐全 → 无问题；缺规格与三要素 → warning 带 suggestion', () => {
  const good = coach({stage: 'plan', text: planFull});
  assert.equal(good.stage, 'plan');
  assert.equal(good.ok, true);
  assert.equal(good.issues.length, 0);
  assert.equal(good.corrected, planFull, '策划不做自动改写');
  assert.deepEqual(good.changes, []);
  assert.ok(good.hints.length > 0);
  assert.ok(good.checklist.length > 0);
  assertIssueShape(good);

  // 缺时长 / 集数；含受众男频、题材（逆袭）；缺故事立意
  const missing = coach({stage: 'plan', text: '这是一个男频故事，讲主角逆袭。\n人物小传：张三。\n整体走向：逆袭。'});
  assert.equal(missing.ok, true);
  const p1 = missing.issues.filter((i) => i.rule === 'P1');
  assert.equal(p1.length, 2);
  assert.ok(p1.every((i) => i.level === 'warning' && i.suggestion));
  assert.ok(p1.some((i) => i.message.includes('时长')));
  assert.ok(p1.some((i) => i.message.includes('集数')));
  assert.ok(!p1.some((i) => i.message.includes('受众')));
  assert.ok(!p1.some((i) => i.message.includes('题材')));
  const p3 = missing.issues.filter((i) => i.rule === 'P3');
  assert.equal(p3.length, 1);
  assert.match(p3[0].message, /故事立意/);
  assert.match(p3[0].suggestion, /故事立意/);
  assertIssueShape(missing);

  // 四项全缺 + 三要素全缺
  const all = coach({stage: 'plan', text: '讲一个主角逆袭的故事。'});
  assert.equal(all.issues.filter((i) => i.rule === 'P1').length, 3, '缺时长/集数/受众（逆袭算题材）');
  assert.equal(all.issues.filter((i) => i.rule === 'P3').length, 3);
});

test('策划：误输出分集提纲 → P2「要的是策划，不是提纲」；明确写「不要分集提纲」不误报', () => {
  const bad = coach({
    stage: 'plan',
    text: `${planFull}\n第1集：主角被赶出家门。\n第2集：主角觉醒金手指。\n第3集：主角打脸反派。`,
  });
  const p2 = bad.issues.filter((i) => i.rule === 'P2');
  assert.equal(p2.length, 1);
  assert.equal(p2[0].level, 'warning');
  assert.ok(p2[0].message.includes('要的是策划，不是提纲'));
  assert.ok(p2[0].suggestion.includes('不要输出分集提纲'));
  assert.equal(p2[0].line, 5, '行号指向首条分集条目');
  assert.ok(bad.ok, 'P2 只是提醒，不是阻断');
  assertIssueShape(bad);

  // “分集大纲/集纲”字样（无第N集）
  const wordy = coach({stage: 'plan', text: `${planFull}\n分集大纲如下：主角一路升级。`});
  assert.equal(wordy.issues.filter((i) => i.rule === 'P2').length, 1);

  // 明确否定：只要策划，不要输出分集提纲 → 不报 P2
  const neg = coach({stage: 'plan', text: `${planFull}\n只要策划，不要输出分集提纲。`});
  assert.equal(neg.issues.filter((i) => i.rule === 'P2').length, 0);
});

test('策划：空内容 B1 阻断；占位符/禁用词在策划阶段也检查', () => {
  const empty = coach({stage: 'plan', text: '  \n\t '});
  assert.equal(empty.stage, 'plan');
  assert.equal(empty.ok, false);
  assert.equal(empty.issues[0].rule, 'B1');
  assert.equal(empty.issues[0].level, 'blocking');
  assert.equal(empty.corrected, '  \n\t ');
  assertIssueShape(empty);

  const dirty = coach({stage: 'plan', text: `${planFull}\n反派名字待定，TBD。`});
  assert.ok(dirty.issues.some((i) => i.rule === 'W3' && i.message.includes('待定') && i.message.includes('TBD')));
  assert.ok(dirty.issues.every((i) => i.suggestion));
});

// ============ 集纲 ============
test('集纲：集数不足 → O1 提示「宁可重来，不要 30-40 集就停」；去重计数', () => {
  const text = [outlineEp(1, 150), outlineEp(2, 150), outlineEp(3, 150)].join('\n');
  const r = coach({stage: 'outline', text, targetEpisodes: 70});
  assert.equal(r.stage, 'outline');
  assert.equal(r.ok, true);
  const o1 = r.issues.filter((i) => i.rule === 'O1');
  assert.equal(o1.length, 1);
  assert.match(o1[0].message, /目标 70 集/);
  assert.match(o1[0].message, /仅写 3 集/);
  assert.ok(o1[0].suggestion.includes('宁可重来，不要 30-40 集就停'), '必须给“宁可重来”建议');
  assert.ok(r.hints.some((h) => h.includes('宁可重来，不要 30-40 集就停')));
  assert.ok(r.hints.some((h) => h.includes('100 字')));
  assert.equal(r.stats.episodeCount, 3);
  assert.equal(r.stats.episodeSource, 'episode');
  assert.deepEqual(r.stats.episodes.map((e) => e.chars), [150, 150, 150]);
  assert.equal(r.stats.band.name, 'outline');
  assert.equal(r.corrected, text, '集纲不做自动改写');
  assertIssueShape(r);

  // 去重计数：第1集重复两次，实际只写满 2 集（目标 2 集 → 不报 O1 不足）
  const dup = [outlineEp(1, 150), outlineEp(1, 150), outlineEp(2, 150)].join('\n');
  const rd = coach({stage: 'outline', text: dup, targetEpisodes: 2});
  assert.equal(rd.issues.filter((i) => i.rule === 'O1').length, 0);
  assert.ok(rd.issues.some((i) => i.rule === 'O4' && i.message.includes('重复')));

  // 目标缺省 70
  const def = coach({stage: 'outline', text: outlineEp(1, 150)});
  assert.match(def.issues.find((i) => i.rule === 'O1').message, /目标 70 集/);
});

test('集纲：每集 <100 字 → O2；截断（末集显著过短 / 结尾待续省略）→ O3', () => {
  const shortMid = [outlineEp(1, 150), outlineEp(2, 40), outlineEp(3, 150)].join('\n');
  const r1 = coach({stage: 'outline', text: shortMid, targetEpisodes: 3});
  const o2 = r1.issues.filter((i) => i.rule === 'O2');
  assert.equal(o2.length, 1);
  assert.match(o2[0].message, /第 2 集/);
  assert.match(o2[0].message, /40 字/);
  assert.equal(o2[0].line, 2);
  assert.equal(r1.issues.filter((i) => i.rule === 'O3').length, 0, '末集正常，不报截断');
  assert.ok(o2[0].suggestion.includes('100 字'));
  assertIssueShape(r1);

  // 末集显著过短：前面每集 150，末集 30
  const shortEnd = [outlineEp(1, 150), outlineEp(2, 150), outlineEp(3, 30)].join('\n');
  const r2 = coach({stage: 'outline', text: shortEnd, targetEpisodes: 3});
  assert.ok(r2.issues.some((i) => i.rule === 'O2' && i.message.includes('第 3 集')));
  const o3a = r2.issues.filter((i) => i.rule === 'O3');
  assert.equal(o3a.length, 1);
  assert.match(o3a[0].message, /疑似截断/);
  assert.match(o3a[0].message, /明显短于前面各集/);
  assert.ok(o3a[0].suggestion.includes('整体重来'));
  assert.equal(o3a[0].line, 3);
  assertIssueShape(r2);

  // 结尾「待续/…/省略」即使末集字数够也报 O3
  const tail1 = [outlineEp(1, 150), outlineEp(2, 150, '乙') + '……'].join('\n');
  const r3 = coach({stage: 'outline', text: tail1, targetEpisodes: 2});
  const o3b = r3.issues.filter((i) => i.rule === 'O3');
  assert.equal(o3b.length, 1);
  assert.match(o3b[0].message, /未完信号/);
  const tail2 = [outlineEp(1, 150), outlineEp(2, 150, '乙') + '（待续）'].join('\n');
  assert.equal(coach({stage: 'outline', text: tail2, targetEpisodes: 2}).issues.filter((i) => i.rule === 'O3').length, 1);
  const tail3 = [outlineEp(1, 150), outlineEp(2, 150, '乙') + '（省略）'].join('\n');
  assert.equal(coach({stage: 'outline', text: tail3, targetEpisodes: 2}).issues.filter((i) => i.rule === 'O3').length, 1);
});

test('集纲：集号缺号/乱序/重复 → O4；空内容 B1 阻断', () => {
  // 缺第 2 集
  const gap = [outlineEp(1, 150), outlineEp(3, 150), outlineEp(4, 150)].join('\n');
  const g = coach({stage: 'outline', text: gap, targetEpisodes: 4});
  const og = g.issues.filter((i) => i.rule === 'O4');
  assert.equal(og.length, 1);
  assert.match(og[0].message, /缺第 2 集/);

  // 乱序：第 2 集出现在第 3 集之后
  const disorder = [outlineEp(1, 150), outlineEp(3, 150), outlineEp(2, 150)].join('\n');
  const d = coach({stage: 'outline', text: disorder, targetEpisodes: 3});
  assert.ok(d.issues.some((i) => i.rule === 'O4' && /乱序/.test(i.message) && /第 2 集/.test(i.message)));

  // 重复
  const dup = [outlineEp(1, 150), outlineEp(1, 150), outlineEp(2, 150)].join('\n');
  const dp = coach({stage: 'outline', text: dup, targetEpisodes: 2});
  assert.ok(dp.issues.some((i) => i.rule === 'O4' && /重复/.test(i.message)));

  const empty = coach({stage: 'outline', text: '   '});
  assert.equal(empty.ok, false);
  assert.equal(empty.issues[0].rule, 'B1');
  assert.equal(empty.stage, 'outline');
  assert.equal(empty.corrected, '   ');
  assert.equal(empty.issues.filter((i) => i.rule === 'O1').length, 0, '空内容不再叠加集数不足');
});

// ============ 正文 ============
test('正文：长台词 >30 字 → W6（复用 checkScript），统计 longLines，给拆分建议', () => {
  const long = '我'.repeat(36) + '。';
  const text = `第1集\n场 1-1 白天\n张三：${long}\n李四：好。`;
  const r = coach({stage: 'draft', text, band: 'none'});
  assert.equal(r.stage, 'draft');
  assert.equal(r.ok, true);
  const w6 = r.issues.filter((i) => i.rule === 'W6');
  assert.equal(w6.length, 1);
  assert.equal(w6[0].level, 'warning');
  assert.equal(w6[0].line, 3);
  assert.ok(w6[0].sample.includes('我'));
  assert.match(w6[0].message, /37 字|超过 30 字/);
  assert.match(w6[0].suggestion, /30 字/);
  assert.equal(r.stats.longLines, 1);
  assert.equal(r.stats.contentLines, 2);
  assert.equal(r.stats.scenes, 1);
  assert.ok(r.stats.dialogueChars > 30);
  assert.equal(typeof r.stats.estimatedSeconds, 'number');
  assertIssueShape(r);
});

test('正文：书面腔词表（然而/因此/十分/是否等）→ W8；「十分钟/非常规/进行中」不误报', () => {
  const text = [
    '第1集',
    '场 1-1 白天',
    '张三：然而此时我们必须进行反击，因此十分危险，是否明白？',
    '张三：为何还不行动，尚未准备好？',
    '张三：随后立即出发，随即顿时明白，使得大家非常紧张。',
    '【动作／叙述】他随后进行观察，十分谨慎，非常规操作。',
    '李四：十分钟后出发，进行中，非常规操作。',
  ].join('\n');
  const r = coach({stage: 'draft', text, band: 'none'});
  const w8 = r.issues.filter((i) => i.rule === 'W8');
  const words = w8.map((i) => /「(.+?)」/.exec(i.message)?.[1]).filter(Boolean);
  for (const w of ['然而', '此时', '进行', '因此', '十分', '是否', '为何', '尚未', '随后', '立即', '随即', '顿时', '使得', '非常']) {
    assert.ok(words.includes(w), `应检出台词书面腔「${w}」`);
  }
  assert.equal(w8.filter((i) => i.line === 6).length, 0, '动作行不做词表检查');
  assert.equal(w8.filter((i) => i.line === 7).length, 0, '十分钟/进行中/非常规 不误报');
  assert.ok(w8.every((i) => i.level === 'warning' && i.suggestion && i.sample));
  assert.equal(r.stats.longLines, 0, '替换前这几句未超 30 字');
  assertIssueShape(r);
});

test('正文：错名（编辑距离 1）复用 checkScript W1；相邻重复 W2；均带行号/样例/建议', () => {
  const text = [
    '第1集',
    '张三：第一句。',
    '张三：第二句。',
    '张三：第三句。',
    '张山：第四句。',
    '张山推门进来。',
    '李四：你好。',
    '李四：你好。',
  ].join('\n');
  const r = coach({stage: 'draft', text, band: 'none'});
  const w1 = r.issues.filter((i) => i.rule === 'W1');
  assert.equal(w1.length, 2, '两个名字各报一条（与 checkScript 一致）');
  assert.ok(w1.every((i) => /张三/.test(i.message) && /张山/.test(i.message)));
  assert.ok(w1.every((i) => /编辑距离/.test(i.message)));
  assert.ok(w1.every((i) => i.line >= 2));
  assert.ok(w1.every((i) => i.suggestion));
  const w2 = r.issues.filter((i) => i.rule === 'W2');
  assert.equal(w2.length, 1);
  assert.equal(w2[0].line, 8);
  assert.ok(w2[0].suggestion.includes('删除'));
  assert.ok(r.stats.longLines === 0);
  assertIssueShape(r);
});

test('正文：单集字数出界（缺省正文 800-1200；outline 口径 ≥100；none 不查）', () => {
  const e1 = draftBody(920, {ep: 1}); // 在 800-1200 内
  const e2 = draftBody(600, {ep: 2}); // 不足 800
  const e3 = draftBody(1400, {ep: 3}); // 超过 1200
  assert.ok(e1.chars >= 800 && e1.chars <= 1200, `e1=${e1.chars}`);
  assert.ok(e2.chars < 800, `e2=${e2.chars}`);
  assert.ok(e3.chars > 1200, `e3=${e3.chars}`);
  const text = [e1.text, e2.text, e3.text].join('\n');

  const r = coach({stage: 'draft', text}); // 缺省 = 正文口径
  assert.equal(r.stats.band.name, 'draft');
  assert.equal(r.stats.band.min, 800);
  assert.equal(r.stats.band.max, 1200);
  assert.equal(r.stats.episodeCount, 3);
  assert.deepEqual(r.stats.episodes.map((e) => e.n), [1, 2, 3]);
  const w7 = r.issues.filter((i) => i.rule === 'W7');
  assert.equal(w7.length, 2);
  const low = w7.find((i) => i.message.includes('第 2 集'));
  const high = w7.find((i) => i.message.includes('第 3 集'));
  assert.match(low.message, /少于 800 字下限/);
  assert.match(low.suggestion, /1000-1200/);
  assert.match(low.suggestion, /800-900/);
  assert.match(high.message, /超过 1200 字上限/);
  assert.match(high.suggestion, /800-900/);
  assert.ok(!w7.some((i) => i.message.includes('第 1 集')), '在口径内的第 1 集不应报 W7');
  assert.ok(r.hints.some((h) => h.includes('生成 1000-1200') && h.includes('人工压到 800-900')));
  assert.equal(r.ok, true, 'W7 只是提醒');
  assertIssueShape(r);

  // outline 口径：每集 ≥100
  const shortEp = draftBody(60, {ep: 1});
  assert.ok(shortEp.chars < 100, `short=${shortEp.chars}`);
  const ro = coach({stage: 'draft', text: shortEp.text, band: 'outline'});
  assert.equal(ro.stats.band.name, 'outline');
  assert.equal(ro.stats.band.min, 100);
  const wo = ro.issues.filter((i) => i.rule === 'W7');
  assert.equal(wo.length, 1);
  assert.match(wo[0].message, /少于 100 字下限/);
  assert.match(wo[0].suggestion, /100 字/);

  // 不查：不报 W7、不报 D1，band=null，但仍保留“生成 1000-1200”提示
  const rn = coach({stage: 'draft', text: e2.text, band: 'none'});
  assert.equal(rn.stats.band, null);
  assert.equal(rn.issues.filter((i) => i.rule === 'W7').length, 0);
  assert.equal(rn.issues.filter((i) => i.rule === 'D1').length, 0);
  assert.ok(rn.hints.some((h) => h.includes('生成 1000-1200') && h.includes('人工压到 800-900')));

  // 未识别到分集结构 → D1
  const noStruct = '张三：今天天气很好。\n李四：我们出发吧。';
  const rd = coach({stage: 'draft', text: noStruct});
  const d1 = rd.issues.filter((i) => i.rule === 'D1');
  assert.equal(d1.length, 1);
  assert.equal(d1[0].level, 'warning');
  assert.ok(d1[0].suggestion.includes('第N集'));
  assert.equal(rd.stats.episodeCount, 0);
});

test('正文：复用 checkScript 的占位符/禁用词/重复场号/场号乱序/时间轴乱序；B 类阻断 ok=false', () => {
  const text = [
    '第1集',
    '场 1-1 夜',
    '张三：TBD，我们动手。',
    '张三：他说待定。',
    '场 1-1 夜',
    '张三：禁词在这里。',
    '场 2-1 夜',
    '场 1-2 夜',
    '张三：好。',
  ].join('\n');
  const r = coach({stage: 'draft', text, band: 'none', banned: ['禁词']});
  assert.equal(r.ok, false);
  const b2 = r.issues.filter((i) => i.rule === 'B2');
  assert.equal(b2.length, 1);
  assert.equal(b2[0].level, 'blocking');
  assert.equal(b2[0].line, 5);
  assert.ok(b2[0].suggestion);
  assert.ok(r.issues.some((i) => i.rule === 'B3' && i.level === 'blocking' && i.line === 8));
  const w3 = r.issues.filter((i) => i.rule === 'W3');
  assert.equal(w3.length, 2);
  assert.ok(w3.every((i) => i.level === 'warning' && i.suggestion && i.message.includes('占位符')));
  const w5 = r.issues.filter((i) => i.rule === 'W5');
  assert.equal(w5.length, 1);
  assert.equal(w5[0].line, 6);
  assert.ok(w5[0].message.includes('禁词'));
  assert.ok(w5[0].suggestion.includes('禁词'));
  assertIssueShape(r);

  // 时间轴乱序 B4
  const tc = ['- 00:00:05,000 --> 00:00:07,000：张三：你好。', '- 00:00:01,000 --> 00:00:02,000：李四：再见。'].join('\n');
  const rt = coach({stage: 'draft', text: tc, band: 'none'});
  const b4 = rt.issues.filter((i) => i.rule === 'B4');
  assert.equal(b4.length, 1);
  assert.equal(b4[0].level, 'blocking');
  assert.equal(b4[0].line, 2);
  assert.equal(rt.ok, false);
  assertIssueShape(rt);
});

test('正文：D2「上一集」仅 info；纯「第1集」不提示上一集', () => {
  const two = `${draftBody(900, {ep: 1}).text}\n${draftBody(900, {ep: 2}).text}`;
  const r = coach({stage: 'draft', text: two});
  const d2 = r.issues.filter((i) => i.rule === 'D2');
  assert.equal(d2.length, 1);
  assert.equal(d2[0].level, 'info');
  assert.ok(d2[0].message.includes('上一集'));
  assert.ok(d2[0].suggestion.includes('上一集全部正文'));
  assert.equal(r.ok, true, 'info 不影响 ok');
  assert.equal(r.stats.prevMarker, false);

  const withMarker = two.replace('第2集', '第2集（上一集回顾：张三被赶出家门）');
  const rm = coach({stage: 'draft', text: withMarker});
  assert.equal(rm.issues.filter((i) => i.rule === 'D2').length, 0);
  assert.equal(rm.stats.prevMarker, true);

  const single = coach({stage: 'draft', text: draftBody(900, {ep: 1}).text});
  assert.equal(single.issues.filter((i) => i.rule === 'D2').length, 0, '第 1 集不需要附上一集');
});

// ============ 审稿 ============
test('审稿：checkScript 全量（含阻断）+ 审稿清单 5 项 + 自动纠正', () => {
  const text = [
    '第1集',
    '场 1-1 夜',
    `张三：${'我'.repeat(36)}。`,
    '场 1-1 夜',
    '张三：你好。',
    '张三：你好。',
  ].join('\n');
  const r = coach({stage: 'review', text, band: 'none'});
  assert.equal(r.stage, 'review');
  assert.equal(r.ok, false, '重复场号 B2 阻断');
  assert.ok(r.issues.some((i) => i.rule === 'B2' && i.level === 'blocking'));
  assert.ok(r.issues.some((i) => i.rule === 'W6'));
  assert.ok(r.issues.some((i) => i.rule === 'W2'));
  assert.equal(r.checklist.length, 5);
  const ck = r.checklist.join('\n');
  assert.match(ck, /逐句念台词/);
  assert.match(ck, /前 10 集每 2-3 集做一次情绪自测/);
  assert.match(ck, /换一个没读过的人读前 10 集/);
  assert.match(ck, /长期记忆与固定规则文件/);
  assert.match(ck, /开新窗口/);
  assert.ok(r.hints.some((h) => h.includes('提醒项需人工通读判断')));
  assert.ok(r.changes.some((c) => c.rule === 'W2'), '审稿阶段同样自动删除重复台词');
  assert.ok(r.changes.some((c) => c.rule === 'W6'), '审稿阶段同样自动拆长台词');
  assertIssueShape(r);
  assertChangesCorrespond(r, text);

  // 带口音的审稿清单/提示词证据：台词病例句出现在清单里
  assert.match(ck, /这附近游荡的丧尸不少/);
});

// ============ auto ============
test('auto：按结构推断阶段（长文本→draft；短条目→outline；三要素→plan；否则→review）', () => {
  const draftText = [draftBody(900, {ep: 1}).text, draftBody(900, {ep: 2}).text].join('\n');
  const rd = coach({stage: 'auto', text: draftText});
  assert.equal(rd.stage, 'draft');
  assert.ok(rd.hints[0].includes('自动判断阶段') && rd.hints[0].includes('正文'));

  const outlineText = [outlineEp(1, 150), outlineEp(2, 150), outlineEp(3, 150)].join('\n');
  const ro = coach({stage: 'auto', text: outlineText, targetEpisodes: 3});
  assert.equal(ro.stage, 'outline');
  assert.equal(ro.issues.filter((i) => i.rule === 'O1').length, 0);
  assert.ok(ro.hints[0].includes('集纲'));

  const rp = coach({stage: 'auto', text: planFull});
  assert.equal(rp.stage, 'plan');
  assert.ok(rp.hints[0].includes('策划'));

  const rr = coach({stage: 'auto', text: '这是一段没有分集标题的审稿文本，台词写得像书面报告。'});
  assert.equal(rr.stage, 'review');
  assert.equal(rr.checklist.length, 5);

  // 单集长文本 → draft；单集短条目 → outline
  assert.equal(coach({stage: 'auto', text: draftBody(900, {ep: 1}).text}).stage, 'draft');
  assert.equal(coach({stage: 'auto', text: outlineEp(1, 150)}).stage, 'outline');

  // 结构线索：短文本但带场头/多说话人对白 → 正文（不误判为集纲）
  const shortDraft = '第1集\n场 1-1 夜\n张三：你好。\n李四：再见。';
  const rs = coach({stage: 'auto', text: shortDraft});
  assert.equal(rs.stage, 'draft');
  assert.ok(rs.hints[0].includes('场头') || rs.hints[0].includes('正文'));

  // 多集但每集只有单说话人短条目（如“主角：……”式提纲）仍判为集纲
  const outlineSpeakerStyle = ['第1集', '主角：被赶出家门。', '第2集', '主角：觉醒金手指。', '第3集', '主角：打脸反派。'].join('\n');
  const ros = coach({stage: 'auto', text: outlineSpeakerStyle, targetEpisodes: 3});
  assert.equal(ros.stage, 'outline');

  // 自动判断结果可被显式 stage 覆盖
  const explicit = coach({stage: 'plan', text: draftText});
  assert.equal(explicit.stage, 'plan');
});

// ============ 自动纠正 ============
test('纠正：拆长台词（逗号/句号按标点，超长句硬切），保留「说话人：」前缀，续行每句 ≤30 字', () => {
  const spoken1 = '今天天气很好，我们去公园玩吧，然后再去吃火锅，最后一起看电影，你觉得这个安排怎么样？';
  assert.ok(cp(spoken1) > 30);
  const raw = `第1集\n场 1-1 白天\n张三：${spoken1}`;
  const r = coach({stage: 'draft', text: raw, band: 'none'});
  assert.ok(r.issues.some((i) => i.rule === 'W6'));
  const lines = r.corrected.split('\n');
  const dialogueLines = lines.filter((l) => l.startsWith('张三：'));
  assert.ok(dialogueLines.length >= 2, '应拆成多行');
  for (const l of dialogueLines) {
    assert.ok(l.startsWith('张三：'), '续行保留说话人前缀');
    const spoken = l.slice('张三：'.length);
    assert.ok(cp(spoken) <= 30, `每句 ≤30 字：${spoken} (${cp(spoken)})`);
  }
  assert.equal(dialogueLines.map((l) => l.slice('张三：'.length)).join(''), spoken1, '拆分不丢字、不改字');
  const w6 = r.changes.filter((c) => c.rule === 'W6');
  assert.equal(w6.length, 1);
  assert.equal(w6[0].line, 3);
  assert.equal(w6[0].before, `张三：${spoken1}`);
  assert.equal(w6[0].after, dialogueLines.join('\n'));
  assert.ok(w6[0].note.includes('保留「张三：」前缀'));
  assertChangesCorrespond(r, raw);

  // 无标点超长句：硬切，仍 ≤30 字，不出现只有标点的碎句
  const spoken2 = '我'.repeat(40) + '。';
  const chunks = splitLongSpoken(spoken2, 30);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((c) => cp(c) <= 30));
  assert.equal(chunks.join(''), spoken2);
  assert.ok(chunks.every((c) => c !== '。' && c !== ''));
  assert.equal(chunks.at(-1), '我'.repeat(10) + '。');

  // 30 字整不拆
  assert.deepEqual(splitLongSpoken('我'.repeat(30), 30), ['我'.repeat(30)]);

  // 动作行与时间码行不自动拆（保守），也不会破坏格式
  const action = `【动作／叙述】${'甲'.repeat(45)}。`;
  const t2 = `第1集\n场 1-1 白天\n张三：好。\n${action}`;
  const r2 = coach({stage: 'draft', text: t2, band: 'none'});
  assert.equal(r2.corrected, t2);
  assert.deepEqual(r2.changes, []);
});

test('纠正：书面腔词表替换仅作用于台词行，每处记 change；动作行不动', () => {
  const text = [
    '第1集',
    '场 1-1 白天',
    '张三：然而此时我们必须进行反击，因此十分危险，是否明白？',
    '张三：为何还不行动，尚未准备好？',
    '张三：随后立即出发，随即顿时明白，使得大家非常紧张。',
    '【动作／叙述】他随后进行观察，十分谨慎，非常规操作。',
  ].join('\n');
  const r = coach({stage: 'draft', text, band: 'none'});
  const corrected = r.corrected.split('\n');
  assert.equal(corrected[2], '张三：可这时我们必须反击，所以很危险，是不是明白？');
  assert.equal(corrected[3], '张三：为什么还不行动，还没准备好？');
  assert.equal(corrected[4], '张三：然后马上出发，接着一下子明白，让大家特别紧张。');
  assert.equal(corrected[5], '【动作／叙述】他随后进行观察，十分谨慎，非常规操作。', '动作行不改');
  const w8 = r.changes.filter((c) => c.rule === 'W8');
  for (const [word, repl] of BOOKISH_MAP) {
    assert.ok(w8.some((c) => c.before === word), `应有「${word}」的 change`);
    if (repl) assert.ok(w8.some((c) => c.before === word && c.after === repl), `「${word}」→「${repl}」`);
    else assert.ok(w8.some((c) => c.before === word && c.after === ''), `「${word}」应删除`);
  }
  assert.equal(w8.length, 14, '每处替换各一条 change');
  assert.ok(w8.every((c) => c.note.includes('书面腔') || c.note.includes('删去书面腔')));
  assert.equal(r.issues.filter((i) => i.rule === 'W8').length, 14);
  assert.equal(r.issues.filter((i) => i.rule === 'W6').length, 0, '替换后均 ≤30 字，不应拆行');
  assert.equal(r.corrected.includes('然而'), false);
  assert.equal(r.corrected.includes('是否'), false);
  assertChangesCorrespond(r, text);
});

test('纠正：删除相邻完全重复台词（保留第一条；动作行不打断相邻；跨场/跨集不自动删）', () => {
  // 连续重复三条 → 保留第一条
  const t1 = ['第1集', '张三：你好。', '张三：你好。', '张三：你好。', '李四：再见。'].join('\n');
  const r1 = coach({stage: 'draft', text: t1, band: 'none'});
  assert.equal(r1.corrected, ['第1集', '张三：你好。', '李四：再见。'].join('\n'));
  const w2 = r1.changes.filter((c) => c.rule === 'W2');
  assert.equal(w2.length, 2);
  assert.deepEqual(w2.map((c) => c.line), [3, 4]);
  assert.ok(w2.every((c) => c.after === '' && c.before === '张三：你好。' && c.note.includes('保留第一条')));
  assertChangesCorrespond(r1, t1);

  // 中间隔动作行：仍按 checkScript 的“相邻对白”删除后一条重复台词
  const t2 = ['第1集', '张三：你好。', '【动作／叙述】他点头。', '张三：你好。', '李四：再见。'].join('\n');
  const r2 = coach({stage: 'draft', text: t2, band: 'none'});
  assert.equal(r2.corrected, ['第1集', '张三：你好。', '【动作／叙述】他点头。', '李四：再见。'].join('\n'));
  assert.equal(r2.changes.filter((c) => c.rule === 'W2').length, 1);
  assert.equal(r2.changes.find((c) => c.rule === 'W2').line, 4);
  assertChangesCorrespond(r2, t2);

  // 不同说话人相同台词：不自动删（保守；checkScript 仍会 W2 提示）
  const t3 = ['第1集', '张三：你好。', '李四：你好。'].join('\n');
  const r3 = coach({stage: 'draft', text: t3, band: 'none'});
  assert.equal(r3.corrected, t3);
  assert.deepEqual(r3.changes, []);
  assert.ok(r3.issues.some((i) => i.rule === 'W2'), '仅提示，不自动删');

  // 跨场：结构行重置相邻对白，不自动删
  const t4 = ['第1集', '场 1-1 夜', '张三：你好。', '场 1-2 夜', '张三：你好。'].join('\n');
  const r4 = coach({stage: 'draft', text: t4, band: 'none'});
  assert.equal(r4.corrected, t4);
  assert.deepEqual(r4.changes, []);
});

test('纠正：统一错名（多数决；次数相同取首次出现名；动作行一并替换；不改正常不同名）', () => {
  const t1 = ['第1集', '张三：第一句。', '张三：第二句。', '张三：第三句。', '张山：第四句。', '张山推门进来。'].join('\n');
  const r1 = coach({stage: 'draft', text: t1, band: 'none'});
  assert.equal(r1.corrected, ['第1集', '张三：第一句。', '张三：第二句。', '张三：第三句。', '张三：第四句。', '张三推门进来。'].join('\n'));
  assert.equal(r1.corrected.includes('张山'), false);
  const w1 = r1.changes.filter((c) => c.rule === 'W1');
  assert.equal(w1.length, 2, '两行各一条 change');
  assert.ok(w1.every((c) => c.before === '张山' && c.after === '张三'));
  assert.ok(w1.some((c) => c.line === 5) && w1.some((c) => c.line === 6), '行号指向原文（说话人行 5、动作行 6）');
  assert.ok(w1.every((c) => c.note.includes('全文') && c.note.includes('3 次') && c.note.includes('2 次')));
  assert.ok(r1.issues.some((i) => i.rule === 'W1'));
  assertChangesCorrespond(r1, t1);

  // 次数相同：取首次出现名
  const t2 = ['第1集', '张三：第一句。', '张山：第二句。'].join('\n');
  const r2 = coach({stage: 'draft', text: t2, band: 'none'});
  assert.equal(r2.corrected, ['第1集', '张三：第一句。', '张三：第二句。'].join('\n'));
  const c2 = r2.changes.find((c) => c.rule === 'W1');
  assert.equal(c2.before, '张山');
  assert.equal(c2.after, '张三');
  assert.ok(c2.note.includes('次数相同取首次出现名'));

  // 少量名在前也一样按次数取多数：张山 3 次 vs 张三 1 次 → 张三改张山
  const t3 = ['第1集', '张三：唯一一句。', '张山：一。', '张山：二。', '张山：三。'].join('\n');
  const r3 = coach({stage: 'draft', text: t3, band: 'none'});
  assert.equal(r3.corrected.includes('张三'), false);
  assert.ok(r3.changes.some((c) => c.rule === 'W1' && c.before === '张三' && c.after === '张山'));

  // 非编辑距离 1 的不同人物不合并
  const t4 = ['第1集', '张三：第一句。', '李四：第二句。'].join('\n');
  const r4 = coach({stage: 'draft', text: t4, band: 'none'});
  assert.equal(r4.corrected, t4);
  assert.deepEqual(r4.changes, []);
});

test('纠正：空格规范（全角空格→半角、合并连续空格、去行尾）；无变化时 corrected === 原文', () => {
  const raw = '第1集\n张三：你好。\u3000\u3000我们走吧。  \n\n李四：  好。';
  const r = coach({stage: 'draft', text: raw, band: 'none'});
  assert.equal(r.corrected, '第1集\n张三：你好。 我们走吧。\n\n李四： 好。');
  const s1 = r.changes.filter((c) => c.rule === 'S1');
  assert.equal(s1.length, 2);
  assert.deepEqual(s1.map((c) => c.line), [2, 4]);
  assert.equal(s1[0].before, '张三：你好。\u3000\u3000我们走吧。  ');
  assert.equal(s1[0].after, '张三：你好。 我们走吧。');
  assert.ok(s1[0].note.includes('全角空格'));
  assertChangesCorrespond(r, raw);

  // 干净文本：无 change，corrected 严格等于原文
  const clean = ['第1集', '场 1-1 白天', '张三：你好。', '李四：再见。'].join('\n');
  const rc = coach({stage: 'draft', text: clean, band: 'none'});
  assert.deepEqual(rc.changes, []);
  assert.equal(rc.corrected, clean);
  assert.equal(rc.issues.filter((i) => ['W1', 'W2', 'W6', 'W8'].includes(i.rule)).length, 0);

  // 无任何可纠正项但仍有提醒（如字数不足）：changes 为空时 corrected === 原文
  const short = ['第1集', '张三：你好。'].join('\n');
  const rs = coach({stage: 'draft', text: short});
  assert.ok(rs.issues.some((i) => i.rule === 'W7'));
  assert.deepEqual(rs.changes, []);
  assert.equal(rs.corrected, short);
});

test('combined：错名 + 重复 + 长台词 + 书面腔 + 空格同时出现，changes 全部可对应、行号用原文行号', () => {
  const longSpoken = '然而今天天气很好，我们去公园玩吧，然后再去吃火锅，最后一起看电影，你觉得这个安排怎么样？';
  const text = [
    '第1集', // 1
    '张三：你好。', // 2
    '张三：你好。 ', // 3（行尾空格）
    '张山：' + longSpoken, // 4（错名 + 书面腔 + 长台词）
    '李四：  我明白了。', // 5（双空格）
  ].join('\n');
  const r = coach({stage: 'draft', text, band: 'none'});
  assertIssueShape(r);
  assertChangesCorrespond(r, text);
  assert.equal(r.corrected.includes('张山'), false, '错名统一');
  assert.equal(r.corrected.includes('然而'), false, '书面腔替换');
  assert.ok(r.corrected.includes('张三：可今天天气很好'), '续行保留纠正后的说话人前缀');
  assert.equal(r.corrected.includes('张三：你好。 \n'), false, '行尾空格被清理');
  const rules = new Set(r.changes.map((c) => c.rule));
  for (const rule of ['W1', 'W2', 'W6', 'W8', 'S1']) assert.ok(rules.has(rule), `应包含 ${rule} change`);
  // 行号都指向原文（重复删除行=3、错名/拆分行=4、空格行=3/4）
  const w2 = r.changes.filter((c) => c.rule === 'W2');
  assert.equal(w2.length, 1);
  assert.equal(w2[0].line, 3);
  assert.equal(w2[0].before, '张三：你好。 ');
  const w6 = r.changes.filter((c) => c.rule === 'W6');
  assert.equal(w6.length, 1);
  assert.equal(w6[0].line, 4);
  assert.equal(w6[0].before, '张山：' + longSpoken, '拆分行 change 的 before 是原文整行（含错名）');
  assert.ok(w6[0].after.startsWith('张三：可今天天气很好'), 'after 是完成错名/书面腔/拆分后的整块');
  const s1 = r.changes.filter((c) => c.rule === 'S1');
  assert.equal(s1.length, 1);
  assert.equal(s1[0].line, 5);
  assert.equal(s1[0].before, '李四：  我明白了。');
  assert.equal(s1[0].after, '李四： 我明白了。');
  assert.ok(r.corrected.includes('李四： 我明白了。'));
  const splitLinesOut = r.corrected.split('\n').filter((l) => l.includes('今天天气很好') || l.includes('最后一起看电影'));
  assert.equal(splitLinesOut.length, 2, '长台词拆成两行（续行保留纠正后的错名与口语替换）');
  assert.ok(splitLinesOut[0].startsWith('张三：可今天天气很好'));
  assert.ok(splitLinesOut[1].startsWith('张三：最后一起看电影'));
  assert.equal(r.corrected.split('\n').length, 5, '删 1 行重复 + 长台词拆 1 行 → 总行数与原文相同');
  // 所有台词行 ≤30 字、前缀完整
  for (const l of r.corrected.split('\n')) {
    if (/^[\u4e00-\u9fff]{2,6}：/.test(l)) {
      const spoken = l.slice(l.indexOf('：') + 1);
      assert.ok(cp(spoken) <= 30, `台词应 ≤30 字：${l}`);
    }
  }
});

// ============ 路由 & AI ============
function fakeStore() {
  const data = new Map();
  return {
    data,
    get(kind, key) {
      const k = `${kind}:${key}`;
      return data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) : null;
    },
    put(kind, key, value) {
      data.set(`${kind}:${key}`, JSON.parse(JSON.stringify(value)));
    },
  };
}

function makeHarness(s) {
  const svc = createCoach({s});
  return async function call({method = 'GET', p = '/api/coach', body = {}} = {}) {
    const sent = [];
    const failed = [];
    await svc.handle({
      req: {method},
      res: {},
      p,
      q: new URLSearchParams(),
      body: async (max) => {
        const buf = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
        if (buf.length > max) throw Error('文件超出大小限制');
        return buf;
      },
      send: (value) => sent.push(value),
      fail: (msg, status = 400) => failed.push({msg, status}),
    });
    return {sent, failed};
  };
}

test('createCoach 路由：/api/coach/rules、/api/coach（校验与结果）、方法/未知路径', async () => {
  const s = fakeStore();
  const call = makeHarness(s);

  let r = await call({method: 'GET', p: '/api/coach/rules'});
  assert.equal(r.failed.length, 0);
  assert.equal(r.sent[0].modelConfigured, false);
  assert.deepEqual(r.sent[0].stages.map((x) => x.id), ['plan', 'outline', 'draft', 'review', 'auto']);
  for (const st of r.sent[0].stages) {
    assert.ok(st.name && st.desc && Array.isArray(st.checks) && st.checks.length);
    for (const c of st.checks) assert.ok(c.rule && c.name && c.level && c.desc);
  }
  assert.equal(STAGE_IDS.length, 5);
  assert.equal(COACH_RULES.length, 5);

  // 有效检查
  const text = '第1集\n张三：你好。\n张三：你好。';
  r = await call({method: 'POST', p: '/api/coach', body: {stage: 'draft', text, targetEpisodes: 70, band: 'none'}});
  assert.equal(r.failed.length, 0);
  const expected = coach({stage: 'draft', text, targetEpisodes: 70, band: 'none'});
  assert.deepEqual(r.sent[0], expected);
  assert.ok(r.sent[0].changes.length >= 1);

  // 空稿件
  r = await call({method: 'POST', p: '/api/coach', body: {stage: 'draft', text: '   '}});
  assert.equal(r.failed[0].status, 400);
  assert.equal(r.failed[0].msg, '请先粘贴稿件');

  // 缺少 text
  r = await call({method: 'POST', p: '/api/coach', body: {stage: 'draft'}});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /粘贴稿件|text/);

  // 非法阶段
  r = await call({method: 'POST', p: '/api/coach', body: {stage: 'nope', text: '你好'}});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /阶段参数无效/);

  // 非法 JSON
  r = await call({method: 'POST', p: '/api/coach', body: 'not-json'});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /请求格式错误/);

  // 超过 2MB（text 本身）
  const huge = 'a'.repeat(2 * 1024 * 1024 + 1);
  r = await call({method: 'POST', p: '/api/coach', body: {stage: 'draft', text: huge}});
  assert.equal(r.failed[0].status, 413);
  assert.match(r.failed[0].msg, /2MB/);

  // 方法不匹配 / 未知路由
  r = await call({method: 'POST', p: '/api/coach/rules'});
  assert.equal(r.failed[0].status, 405);
  r = await call({method: 'POST', p: '/api/coach/nope'});
  assert.equal(r.failed[0].status, 404);

  // 配置模型后 rules 返回 modelConfigured=true
  saveConfig(s, {baseUrl: 'http://localhost:11434/v1', model: 'qwen', apiKey: 'sk-test-1234-abcd'});
  r = await call({method: 'GET', p: '/api/coach/rules'});
  assert.equal(r.sent[0].modelConfigured, true);
});

test('createCoach /api/coach/ai：未配置 400「请先配置平台模型」；成功返回 rewritten/model/note；空输出与超长报错', async () => {
  const s = fakeStore();
  const call = makeHarness(s);

  // 未配置
  let r = await call({method: 'POST', p: '/api/coach/ai', body: {stage: 'draft', text: '第1集\n张三：你好。'}});
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].status, 400);
  assert.equal(r.failed[0].msg, '请先配置平台模型');

  // 空文本
  r = await call({method: 'POST', p: '/api/coach/ai', body: {stage: 'draft', text: '   '}});
  assert.equal(r.failed[0].status, 400);
  assert.equal(r.failed[0].msg, '请先粘贴稿件');

  // 配置模型
  saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat', apiKey: 'sk-test-1234-abcd'});

  // 超长输入（>20000 字）
  r = await call({method: 'POST', p: '/api/coach/ai', body: {stage: 'draft', text: '字'.repeat(MAX_AI_INPUT + 1)}});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /20000/);

  // 成功：校验请求体（temperature 0.3、system 含纪要阶段方法、user 含稿件与检查结果），剥掉代码围栏
  const text = ['第1集', `张三：${'我'.repeat(36)}。`, '张三：你好。', '张三：你好。'].join('\n');
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = {url, headers: init.headers, body: JSON.parse(init.body)};
    return {ok: true, status: 200, json: async () => ({choices: [{message: {content: '```text\n第1集\n张三：你好。\n```'}}]})};
  };
  r = await call({method: 'POST', p: '/api/coach/ai', body: {stage: 'draft', text, targetEpisodes: 70}});
  assert.equal(r.failed.length, 0);
  const out = r.sent[0];
  assert.equal(out.rewritten, '第1集\n张三：你好。');
  assert.equal(out.model, 'deepseek-chat');
  assert.match(out.note, /deepseek-chat/);
  assert.match(out.note, /人工通读/);
  assert.match(out.note, /代码块围栏/);
  assert.equal(captured.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(captured.headers.Authorization, 'Bearer sk-test-1234-abcd');
  assert.equal(captured.body.model, 'deepseek-chat');
  assert.equal(captured.body.temperature, 0.3);
  assert.ok(captured.body.max_tokens >= 2000 && captured.body.max_tokens <= 8000);
  assert.equal(captured.body.messages[0].role, 'system');
  assert.ok(captured.body.messages[0].content.includes('台词从源头掐短'));
  assert.ok(captured.body.messages[0].content.includes('1000-1200'));
  assert.ok(captured.body.messages[0].content.includes('第 N 集'));
  assert.equal(captured.body.messages[1].role, 'user');
  assert.ok(captured.body.messages[1].content.includes('检查结果'));
  assert.ok(captured.body.messages[1].content.includes('W6'));
  assert.ok(captured.body.messages[1].content.includes(text), 'user 提示词应包含原稿件');
  assert.ok(captured.body.messages[1].content.includes('只输出改写后的完整文本'));

  // 复用前端传来的 targetResult.issues（不重新把 targetResult 当指令）
  globalThis.fetch = async (url, init) => {
    captured = JSON.parse(init.body);
    return {ok: true, status: 200, json: async () => ({choices: [{message: {content: '第1集\n张三：改好了。'}}]})};
  };
  r = await call({
    method: 'POST',
    p: '/api/coach/ai',
    body: {
      stage: 'auto',
      text: '第1集\n张三：你好。',
      targetResult: {stage: 'draft', band: 'none', issues: [{rule: 'W1', level: 'warning', line: 2, message: '自定义检查信息', suggestion: '自定义建议'}]},
    },
  });
  assert.equal(r.failed.length, 0);
  assert.equal(r.sent[0].rewritten, '第1集\n张三：改好了。');
  assert.ok(captured.messages[1].content.includes('自定义检查信息'));
  assert.ok(captured.messages[1].content.includes('正文'), 'targetResult.stage=draft 时按正文提示词改写');

  // 模型返回空内容 → 错误
  globalThis.fetch = async () => ({ok: true, status: 200, json: async () => ({choices: [{message: {content: '   '}}]})});
  r = await call({method: 'POST', p: '/api/coach/ai', body: {stage: 'draft', text: '第1集\n张三：你好。'}});
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].status, 502);
  assert.match(r.failed[0].msg, /未返回改写内容|空/);

  // 模型 HTTP 失败 → 502 中文错误，不泄露 key
  globalThis.fetch = async () => ({ok: false, status: 401, json: async () => ({error: 'bad key sk-test-1234-abcd'})});
  r = await call({method: 'POST', p: '/api/coach/ai', body: {stage: 'draft', text: '第1集\n张三：你好。'}});
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].status, 502);
  assert.match(r.failed[0].msg, /HTTP 401/);
  assert.equal(r.failed[0].msg.includes('sk-test-1234-abcd'), false);
});

test('所有阶段的 issue/change 字段完整；plan/outline 不做自动改写；空内容统一 B1', () => {
  const inputs = [
    ['plan', planFull],
    ['outline', [outlineEp(1, 150), outlineEp(2, 60), outlineEp(3, 30) + '…'].join('\n')],
    ['draft', `第1集\n张三：TBD 然而我们走吧。\n张三：TBD 然而我们走吧。`],
    ['review', `第1集\n场 1-1 夜\n张三：${'我'.repeat(35)}。\n张三：你好。\n张三：你好。`],
    ['auto', '没有结构的一段审稿文字。'],
  ];
  for (const [stage, text] of inputs) {
    const r = coach({stage, text});
    assertIssueShape(r);
    if (r.stage === 'plan' || r.stage === 'outline') {
      assert.equal(r.corrected, text, `${stage} 不应自动改写`);
      assert.deepEqual(r.changes, []);
    } else {
      assertChangesCorrespond(r, text);
    }
  }
  for (const stage of ['plan', 'outline', 'draft', 'review', 'auto']) {
    const e = coach({stage, text: ''});
    assert.equal(e.ok, false);
    assert.equal(e.issues[0].rule, 'B1');
    assert.equal(e.issues[0].level, 'blocking');
    assert.equal(e.corrected, '');
    assertIssueShape(e);
    assert.ok(e.checklist.length > 0);
  }
});

test('correctScript 导出可独立使用（CRLF 保留换行风格）', () => {
  const raw = '第1集\r\n张三：你好。\r\n张三：你好。\r\n';
  const {corrected, changes} = correctScript(raw);
  assert.equal(corrected, '第1集\r\n张三：你好。\r\n');
  assert.equal(changes.length, 1);
  assert.equal(changes[0].rule, 'W2');
  assert.equal(changes[0].before, '张三：你好。', 'CRLF 下 before 不含 \\r');
  assert.throws(() => coach({stage: 'draft', text: 123}), /text must be a string/);
});
