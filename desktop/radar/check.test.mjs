import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkScript,
  episodeTextStats,
  countVisibleHan,
  CHECK_BOOKISH_WORDS,
  CHECK_RULES,
  MAX_W1_NAMES,
  MAX_W1_WARNINGS,
  MAX_WARNINGS_PER_RULE,
  MAX_WARNINGS_TOTAL,
} from './check.mjs';

const rules = (arr) => arr.map((x) => x.rule);
const lines = (arr) => arr.map((x) => x.line);

// ---------------------------------------------------------------- 格式A：拆剧报告 markdown
const REPORT = [
  '# 《千金归来》第 12 集拆剧报告',          // 1
  '',                                        // 2
  '## 概要',                                  // 3
  '本报告基于第 12 集自动拆解生成。',           // 4
  '',                                        // 5
  '## 时间轴',                                // 6
  '### 场 1-1（分场推断）｜重逢',               // 7
  '- 00:00:01,100 --> 00:00:03,000：沈知薇：你回来了', // 8
  '- 00:00:03,100 --> 00:00:05,000：陈然：嗯，回来了', // 9
  '### 场 1-2（分场推断）｜夜谈',               // 10
  '- 00:00:05,100 --> 00:00:07,000：沈知薇：夜深了', // 11
  '- 00:00:07,100 --> 00:00:09,000：沈知薇：夜深了', // 12
].join('\n');

test('格式A拆剧报告全流程：时间码 + 场头 + 统计 + W2 相邻重复台词', () => {
  const r = checkScript(REPORT);
  assert.equal(r.ok, true);
  assert.deepEqual(r.blocking, []);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].rule, 'W2');
  assert.equal(r.warnings[0].level, 'warning');
  assert.equal(r.warnings[0].line, 12);
  assert.equal(r.warnings[0].sample, '- 00:00:07,100 --> 00:00:09,000：沈知薇：夜深了');
  assert.ok(r.warnings[0].message.includes('重复'));
  assert.deepEqual(Object.keys(r.warnings[0]).sort(), ['level', 'line', 'message', 'rule', 'sample']);
  // 对白 4+5+3+3=15 字，动作 0，内容 4 行：15/4.6 + 0 + 0.35*4 = 4.66 秒
  assert.deepEqual(r.stats, { scenes: 2, lines: 4, dialogueChars: 15, actionChars: 0, estimatedSeconds: 4.66 });
});

// ---------------------------------------------------------------- 格式B：小说台本粗稿
const DRAFT = [
  '### 场 1-1（分场推断）｜沈知薇回府',          // 1
  '【动作／叙述】沈知薇推门而入，环顾四周。',       // 2
  '【对白】沈知薇：你回来了',                    // 3
  '【对白】陈然：嗯',                            // 4
  '',                                          // 5
  '### 场 1-2（分场推断）｜夜谈',                 // 6
  '【对白】沈知微：夜深了',                      // 7
].join('\n');

test('格式B小说台本粗稿全流程：场头 + 块行 + 统计 + W1 疑似错名', () => {
  const r = checkScript(DRAFT);
  assert.equal(r.ok, true);
  assert.deepEqual(r.blocking, []);
  assert.deepEqual(rules(r.warnings), ['W1', 'W1']);
  assert.deepEqual(lines(r.warnings), [3, 7]);
  assert.equal(r.warnings[0].level, 'warning');
  assert.equal(r.warnings[0].sample, '【对白】沈知薇：你回来了');
  for (const w of r.warnings) {
    assert.ok(w.message.includes('沈知薇'), w.message);
    assert.ok(w.message.includes('沈知微'), w.message);
  }
  // 对白 4+1+3=8 字，动作 13 字，内容 4 行：8/4.6 + 13/4.2 + 0.35*4 = 6.23 秒
  assert.deepEqual(r.stats, { scenes: 2, lines: 4, dialogueChars: 8, actionChars: 13, estimatedSeconds: 6.23 });
});

// ---------------------------------------------------------------- B1 空内容
test('B1 空内容与空文本：去掉空白后无有效行', () => {
  for (const t of ['', '   ', '\n\n\t \n', undefined]) {
    const r = checkScript(t);
    assert.equal(r.ok, false);
    assert.deepEqual(rules(r.blocking), ['B1']);
    assert.equal(r.blocking[0].level, 'blocking');
    assert.equal(r.blocking[0].line, 1);
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(r.stats, { scenes: 0, lines: 0, dialogueChars: 0, actionChars: 0, estimatedSeconds: 0 });
  }
});

// ---------------------------------------------------------------- B2 重复场号
test('B2 重复场号：同一场 X-Y 出现两次逐条报出', () => {
  const text = [
    '### 场 1-1（分场推断）｜甲', // 1
    '【对白】陈然：甲',            // 2
    '### 场 1-1（分场推断）｜乙', // 3
    '### 场 1-1（分场推断）｜丙', // 4
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, false);
  assert.deepEqual(rules(r.blocking), ['B2', 'B2']);
  assert.deepEqual(lines(r.blocking), [3, 4]);
  assert.ok(r.blocking[0].message.includes('场 1-1'));
  assert.ok(r.blocking[0].message.includes('第 1 行'));
  assert.deepEqual(r.warnings, []);
});

// ---------------------------------------------------------------- B3 场号乱序
test('B3 场号乱序：后一场 (集,场) 小于前一场', () => {
  const text = [
    '### 场 1-2（分场推断）｜甲', // 1
    '### 场 1-1（分场推断）｜乙', // 2  (1,1)<(1,2) 命中
    '### 场 2-1（分场推断）｜丙', // 3  (2,1)>(1,1) 正常
    '### 场 1-9（分场推断）｜丁', // 4  (1,9)<(2,1) 命中
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, false);
  assert.deepEqual(rules(r.blocking), ['B3', 'B3']);
  assert.deepEqual(lines(r.blocking), [2, 4]);
  assert.ok(r.blocking[1].message.includes('场 1-9'));
  assert.equal(r.stats.scenes, 4);
});

// ---------------------------------------------------------------- B4 时间轴乱序
test('B4 时间轴乱序：本行起始早于上一行起始才命中', () => {
  const text = [
    '## 时间轴',                                  // 1
    '- 00:00:10,000 --> 00:00:11,000：甲',        // 2
    '（说明文字）',                                // 3  非时间码行，不参与比较
    '- 00:00:05,000 --> 00:00:06,000：乙',        // 4  5s < 10s 命中
    '- 00:00:05,000 --> 00:00:07,000：丙',        // 5  5s = 5s 不命中
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, false);
  assert.deepEqual(rules(r.blocking), ['B4']);
  assert.deepEqual(lines(r.blocking), [4]);
  assert.ok(r.blocking[0].message.includes('00:00:05,000'));
  assert.deepEqual(rules(r.warnings), []);
});

// ---------------------------------------------------------------- W1 疑似错名
test('W1 疑似错名正例：沈知薇/沈知微 编辑距离 1 各报一条', () => {
  const text = [
    '【对白】沈知薇：你回来了', // 1
    '【对白】沈知微：夜深了',   // 2
    '【对白】沈知薇：再说一遍', // 3  同名只取首现行
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, true);
  assert.deepEqual(rules(r.warnings), ['W1', 'W1']);
  assert.deepEqual(lines(r.warnings), [1, 2]);
  for (const w of r.warnings) {
    assert.ok(w.message.includes('沈知薇'), w.message);
    assert.ok(w.message.includes('沈知微'), w.message);
    assert.ok(w.message.includes('1'), w.message);
  }
  assert.equal(r.warnings[0].sample, '【对白】沈知薇：你回来了');
});

test('W1 行首“名字：”也是说话人（台词行）', () => {
  const text = [
    '沈知薇：你回来了', // 1
    '沈知微：夜深了',   // 2
  ].join('\n');
  const r = checkScript(text);
  assert.deepEqual(rules(r.warnings), ['W1', 'W1']);
  assert.deepEqual(lines(r.warnings), [1, 2]);
  assert.deepEqual(r.stats.lines, 2);
});

test('W1 疑似错名反例：陈然/程曦 编辑距离 2 不命中', () => {
  const text = [
    '【对白】陈然：你回来了', // 1
    '【对白】程曦：夜深了',   // 2
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
});

test('W1 插入型距离 1 同样命中（林晚/林晚晚）', () => {
  const text = [
    '【对白】林晚：你回来了',   // 1
    '【对白】林晚晚：夜深了',   // 2
  ].join('\n');
  const r = checkScript(text);
  assert.deepEqual(rules(r.warnings), ['W1', 'W1']);
  assert.deepEqual(lines(r.warnings), [1, 2]);
});

// ---------------------------------------------------------------- W2 相邻重复台词
test('W2 相邻重复台词：对白序列相邻且内容完全相同才命中', () => {
  const text = [
    '【对白】陈然：你回来了',   // 1
    '【对白】陈然：你回来了',   // 2 与 1 重复
    '【动作／叙述】他转身离开。', // 3 动作行不打断对白序列
    '【对白】陈然：你回来了',   // 4 与 2 重复
    '【对白】陈然：夜深了',     // 5 不同
    '【对白】陈然：你回来了',   // 6 与 5 不同，不命中
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, true);
  assert.deepEqual(rules(r.warnings), ['W2', 'W2']);
  assert.deepEqual(lines(r.warnings), [2, 4]);
  assert.ok(r.warnings[0].message.includes('第 1 行'));
});

// ---------------------------------------------------------------- W3 占位符
test('W3 占位符：TBD/待定/XXX/xxx/？？？/???? 逐行列出，一行多个只报一条', () => {
  const text = [
    '【对白】陈然：这是 TBD 的台词', // 1
    '【对白】陈然：待定',           // 2
    '【对白】陈然：XXX',            // 3
    '【对白】陈然：xxx',            // 4
    '【对白】陈然：？？？',          // 5
    '????',                          // 6
    '【对白】陈然：TBD和XXX',        // 7 两个占位符合并一条
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, true);
  assert.deepEqual(rules(r.warnings), ['W3', 'W3', 'W3', 'W3', 'W3', 'W3', 'W3']);
  assert.deepEqual(lines(r.warnings), [1, 2, 3, 4, 5, 6, 7]);
  assert.ok(r.warnings[6].message.includes('TBD'), r.warnings[6].message);
  assert.ok(r.warnings[6].message.includes('XXX'), r.warnings[6].message);
});

// ---------------------------------------------------------------- W4 单场时长超标
test('W4 单场时长超标：单场估算 > 120 秒报在场头行', () => {
  const long = Array.from({ length: 40 }, (_, i) => `【对白】陈然：${'一'.repeat(28)}${String(i).padStart(2, '0')}`).join('\n');
  const text = `### 场 1-1（分场推断）｜长场\n${long}\n### 场 1-2（分场推断）｜短场\n【对白】陈然：好`;
  const r = checkScript(text);
  assert.equal(r.ok, true);
  assert.deepEqual(r.blocking, []);
  assert.deepEqual(rules(r.warnings), ['W4']);
  assert.equal(r.warnings[0].level, 'warning');
  assert.equal(r.warnings[0].line, 1);
  assert.ok(r.warnings[0].message.includes('场 1-1'), r.warnings[0].message);
  assert.ok(r.warnings[0].message.includes('120'), r.warnings[0].message);
  assert.equal(r.stats.scenes, 2);
});

// ---------------------------------------------------------------- W5 自定义禁用词
test('W5 自定义禁用词：大小写不敏感包含即中，每（行，词）一条', () => {
  const text = [
    '【对白】陈然：这是穿帮的一场',        // 1 穿帮
    '【对白】陈然：这里有个 bad 问题',      // 2 大小写不敏感命中 BAD
    '【对白】陈然：BAD 和 穿帮 同时命中',   // 3 两个词各一条
    '【对白】陈然：干净的一句',            // 4 不命中
  ].join('\n');
  const r = checkScript(text, { banned: ['穿帮', 'BAD'] });
  assert.equal(r.ok, true);
  assert.deepEqual(rules(r.warnings), ['W5', 'W5', 'W5', 'W5']);
  assert.deepEqual(lines(r.warnings), [1, 2, 3, 3]);
  assert.ok(r.warnings[0].message.includes('穿帮'));
  assert.ok(r.warnings[1].message.includes('BAD'));
  assert.ok(r.warnings[2].message.includes('穿帮'));
  assert.ok(r.warnings[3].message.includes('BAD'));
});

// ---------------------------------------------------------------- options 与 sample
test('空 options / 缺省 options / 非数组 banned 合法且结果一致', () => {
  const t = '【对白】陈然：你回来了';
  assert.deepEqual(checkScript(t), checkScript(t, {}));
  assert.deepEqual(checkScript(t, { banned: [] }), checkScript(t, {}));
  assert.deepEqual(checkScript(t, { banned: null }), checkScript(t, {}));
  assert.deepEqual(checkScript(t, { banned: ['穿帮'] }).warnings, []);
});

test('sample 取该行前 60 字（按 Unicode 码点）', () => {
  const raw = `【对白】陈然：${'一'.repeat(100)}TBD`;
  const r = checkScript(raw);
  const w = r.warnings.find((x) => x.rule === 'W3');
  assert.ok(w);
  assert.equal([...w.sample].length, 60);
  assert.equal(w.sample, [...raw].slice(0, 60).join(''));
});

// ---------------------------------------------------------------- 行号正确性
test('行号准确：空行、CRLF 与多条问题逐条列出', () => {
  const text = [
    '# 报告',                                   // 1
    '',                                         // 2
    '## 时间轴',                                 // 3
    '- 00:00:05,000 --> 00:00:06,000：甲',       // 4
    '',                                         // 5
    '- 00:00:03,000 --> 00:00:04,000：TBD乙',    // 6  B4 + W3
    '- 00:00:02,000 --> 00:00:03,000：丙',       // 7  B4
  ].join('\r\n');
  const r = checkScript(text);
  assert.equal(r.ok, false);
  assert.deepEqual(rules(r.blocking), ['B4', 'B4']);
  assert.deepEqual(lines(r.blocking), [6, 7]);
  assert.deepEqual(rules(r.warnings), ['W3']);
  assert.deepEqual(lines(r.warnings), [6]);
  assert.deepEqual(r.stats.lines, 3);
});

// ---------------------------------------------------------------- W6 台词超长
test('W6 台词超长：单句对白超过 30 码点报在该行，恰 30 字不命中', () => {
  const text = [
    `【对白】陈然：${'一'.repeat(30)}`,        // 1 恰 30 字不命中
    `【对白】陈然：${'一'.repeat(31)}`,        // 2 命中
    `【对白】陈然：${'一'.repeat(50)}他说话`,  // 3 命中
    `【动作／叙述】${'一'.repeat(40)}`,        // 4 动作行不查 W6
  ].join('\n');
  const r = checkScript(text);
  assert.equal(r.ok, true);
  assert.deepEqual(rules(r.warnings), ['W6', 'W6']);
  assert.deepEqual(lines(r.warnings), [2, 3]);
  assert.ok(r.warnings[0].message.includes('31 字'), r.warnings[0].message);
  assert.ok(r.warnings[0].message.includes('30'), r.warnings[0].message);
});

test('W6 说话人前缀不计入台词字数', () => {
  const r = checkScript(`【对白】沈知薇：${'一'.repeat(30)}`);
  assert.deepEqual(rules(r.warnings), []);
});

// ---------------------------------------------------------------- W7 单集字数出界
test('W7 单集字数出界：仅在 wordBand 启用时按集聚合，提纲与正文口径各自命中', () => {
  const outline = [
    '### 场 1-1（分场推断）｜开篇',        // 1 第 1 集 22 字（<100）
    '【对白】陈然：这是一句二十来字的提纲内容。',
    '### 场 2-1（分场推断）｜次日',        // 3 第 2 集 150 字
    `【对白】陈然：${'一'.repeat(150)}`,
  ].join('\n');
  const r = checkScript(outline, { wordBand: { min: 100 } });
  assert.deepEqual(rules(r.warnings), ['W7', 'W6']);
  assert.deepEqual(lines(r.warnings), [1, 4]);
  assert.ok(r.warnings[0].message.includes('第 1 集'), r.warnings[0].message);
  assert.ok(r.warnings[0].message.includes('少于 100 字下限'), r.warnings[0].message);

  const draft = [
    '### 场 1-1（分场推断）｜开篇',        // 1 第 1 集 400 字（<800）
    `【对白】陈然：${'一'.repeat(400)}`,   // 2 W6
    '### 场 2-1（分场推断）｜次日',        // 3 第 2 集合计 1302 字（>1200）
    `【对白】陈然：${'一'.repeat(433)}甲`, // 4 W6
    '### 场 2-2（分场推断）｜对峙',        // 5
    `【对白】陈然：${'一'.repeat(433)}乙`, // 6 W6
    '### 场 2-3（分场推断）｜收束',        // 7
    `【对白】陈然：${'一'.repeat(433)}丙`, // 8 W6
  ].join('\n');
  const d = checkScript(draft, { wordBand: { min: 800, max: 1200 } });
  assert.deepEqual(rules(d.warnings), ['W7', 'W6', 'W7', 'W6', 'W6', 'W6']);
  assert.deepEqual(lines(d.warnings), [1, 2, 3, 4, 6, 8]);
  assert.ok(d.warnings[2].message.includes('第 2 集'), d.warnings[2].message);
  assert.ok(d.warnings[2].message.includes('超过 1200 字上限'), d.warnings[2].message);
});

test('W7 缺省不启用、无「第N集」且无场头不启用、非法 wordBand 忽略；区间内不命中', () => {
  const text = [
    '### 场 1-1（分场推断）｜开篇',
    '【对白】陈然：一句话。',
  ].join('\n');
  assert.deepEqual(rules(checkScript(text).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: {} }).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: { min: 'x', max: -1 } }).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: { min: 200, max: 100 } }).warnings), []);
  assert.deepEqual(rules(checkScript('【对白】陈然：没有场头也没有第N集，查不出集。', { wordBand: { min: 100 } }).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: { min: 1, max: 1000 } }).warnings), []);
});

test('W7 仅「第N集」无场头也生效（统一口径后补齐旧缺口）', () => {
  const text = ['第1集', '张三：' + '一'.repeat(50) + '。', '第2集', '李四：' + '二'.repeat(120) + '。'].join('\n');
  const r = checkScript(text, { wordBand: { min: 100 } });
  const w7 = r.warnings.filter((w) => w.rule === 'W7');
  assert.equal(w7.length, 1);
  assert.equal(w7[0].line, 1);
  assert.match(w7[0].message, /第 1 集正文 50 字，少于 100 字下限/);
  assert.equal(r.stats.scenes, 0, '没有场头也应能按第N集统计');
  // 第 2 集 120 字在 ≥100 口径内，不报 W7
  assert.equal(w7.some((w) => w.message.includes('第 2 集')), false);
});

test('W7 字数口径：对白+动作/叙述的可见汉字；场头/集标题/说话人前缀/标记/标点不计入', () => {
  // 标题行「第1集 重生归来」无冒号 → 整行按集标题不计；场头、说话人前缀、标记、标点均不计
  const text = [
    '第1集 重生归来',                 // 1 标题：不计
    '场 1-1 日 内 客厅',              // 2 场头：不计
    `张三：${'一'.repeat(20)}，${'二'.repeat(5)}。`, // 3 对白：20+5=25 个汉字（张三、标点不计）
    `【动作／叙述】${'三'.repeat(10)}。`, // 4 动作：10 个汉字（标记不计）
    '第2集：' + '甲'.repeat(150),      // 5 集纲单行条目：冒号后 150 字计入
  ].join('\n');
  assert.equal(countVisibleHan('张三：一二三，。！？ abc 123'), 5, '张三+一二三=5 个汉字，标点/空格/字母/数字不计');
  const st = episodeTextStats(text);
  assert.equal(st.source, 'episode');
  assert.deepEqual(st.episodes.map((e) => [e.n, e.chars]), [[1, 35], [2, 150]]);
  assert.equal(st.episodes[0].line, 1);
  assert.equal(st.episodes[0].header, '第1集 重生归来');
  assert.equal(st.episodes[1].line, 5);
  const r = checkScript(text, { wordBand: { min: 100 } });
  const w7 = r.warnings.filter((w) => w.rule === 'W7');
  assert.equal(w7.length, 1);
  assert.match(w7[0].message, /第 1 集正文 35 字，少于 100 字下限/);
  assert.equal(w7.some((w) => w.message.includes('第 2 集')), false);
});

test('W7 剧本型集里的「第1集：标题」按标题不计；「场 X-Y」无第N集时按 X 归集', () => {
  // 剧本型（有场头/对白）：冒号后的短标题属于集标题，不计
  const scriptLike = ['第1集：重生归来', '场 1-1 日 内', '张三：' + '一'.repeat(20) + '。'].join('\n');
  assert.deepEqual(episodeTextStats(scriptLike).episodes.map((e) => e.chars), [20]);
  // 无第N集：按场头 X 归集，同集多场累加
  const scenes = [
    '### 场 1-1（分场推断）｜开篇',
    '【对白】陈然：这是一句二十来字的提纲内容。',
    '### 场 1-2（分场推断）｜续',
    '【动作／叙述】他推门而入。',
    '### 场 2-1（分场推断）｜次日',
    '【对白】陈然：好',
  ].join('\n');
  const st = episodeTextStats(scenes);
  assert.equal(st.source, 'scenes');
  // 第1集：「这是一句二十来字的提纲内容」=13 + 「他推门而入」=5 → 18；第2集：好=1
  assert.deepEqual(st.episodes.map((e) => [e.n, e.chars, e.line]), [[1, 18, 1], [2, 1, 5]]);
  const r = checkScript(scenes, { wordBand: { min: 100 } });
  const w7 = r.warnings.filter((w) => w.rule === 'W7');
  assert.deepEqual(w7.map((w) => w.line), [1, 5]);
  assert.match(w7[0].message, /第 1 集正文 18 字/);
  assert.match(w7[1].message, /第 2 集正文 1 字/);
});

test('报告检查不误伤 W7：无「第N集」且无场头（时间轴/弹幕剥离后）不产生 W7', () => {
  // 与 theater.mjs buildEpisodeReport + server.mjs report 分支抽取后的文本一致：只有时间码行
  const reportText = [
    '- 00:00:01,100 --> 00:00:03,000：沈知薇：你回来了',
    '- 00:00:03,100 --> 00:00:05,000：陈然：嗯，回来了',
  ].join('\n');
  const r = checkScript(reportText, { wordBand: { min: 800, max: 1200 } });
  assert.equal(r.stats.scenes, 0);
  assert.equal(r.warnings.filter((w) => w.rule === 'W7').length, 0);
  assert.equal(episodeTextStats(reportText).source, 'none');
});

// ---------------------------------------------------------------- W8 疑似书面腔
test('W8 疑似书面腔：对白与动作正文命中，场头标题与报告散文不查', () => {
  const text = [
    '### 场 1-1（分场推断）｜只见花开',            // 1 场头含「只见」不查
    '【对白】陈然：他缓缓开口，眼中闪过一丝冷意。', // 2 「缓缓」「眼中闪过」各一条
    '【动作／叙述】空气中弥漫着紧张。',            // 3 「空气中弥漫」一条
    '报告散文里的只见不算正文。',                  // 4 散文（无标记、无“名字：”）不查
  ].join('\n');
  const r = checkScript(text);
  assert.deepEqual(rules(r.warnings), ['W8', 'W8', 'W8']);
  assert.deepEqual(lines(r.warnings), [2, 2, 3]);
  assert.ok(r.warnings[0].message.includes('缓缓'));
  assert.ok(r.warnings[1].message.includes('眼中闪过'));
  assert.ok(r.warnings[2].message.includes('空气中弥漫'));
});

// ---------------------------------------------------------------- 数量上限（P1-3）与 W8 词表标注
test('W1 硬上限：8000/4000 假名输入有界、快速、JSON 小，且附截断提示', () => {
  // 每行 40 字节、相邻台词交替不同（避免 W2）；人名两两编辑距离 1
  const makeNames = (n) => {
    const arr = [];
    for (let i = 0; i < n; i++) arr.push(`张${String.fromCharCode(0x4e00 + i)}：这是一句台词内容${i % 2 ? '妙' : '好'}。`);
    return arr.join('\n');
  };
  assert.equal(MAX_W1_NAMES, 120);
  assert.equal(MAX_W1_WARNINGS, 200);
  const rows = [];
  for (const n of [4000, 8000]) {
    const text = makeNames(n);
    const bytes = Buffer.byteLength(text, 'utf8');
    assert.ok(bytes >= 150 * 1024, `样例应约 160KB/320KB（n=${n}，实际 ${bytes}）`);
    const started = performance.now();
    const r = checkScript(text);
    const ms = performance.now() - started;
    const json = JSON.stringify(r);
    const w1 = r.warnings.filter((w) => w.rule === 'W1');
    assert.ok(ms < 2000, `n=${n} 耗时 ${ms.toFixed(0)}ms 应 < 2s`);
    assert.ok(w1.length <= MAX_W1_WARNINGS, `W1 告警 ${w1.length} 应 ≤ ${MAX_W1_WARNINGS}`);
    assert.equal(w1.filter((w) => w.message.includes('已截断')).length, 1, '应有 1 条截断提示');
    const notice = w1.find((w) => w.message.includes('已截断'));
    assert.ok(notice.message.includes('仅比对首次出现的 120 个'), notice.message);
    assert.ok(notice.message.includes('仅列出前 99 对'), notice.message);
    assert.ok(Buffer.byteLength(json, 'utf8') < 10 * 1024 * 1024, `JSON ${json.length} 应 < 10MB`);
    assert.equal(r.warnings.length, w1.length, '该样例只应产生 W1 告警');
    rows.push({n, bytes, ms: Math.round(ms), w1: w1.length, jsonKB: Math.round(Buffer.byteLength(json, 'utf8') / 1024)});
  }
  // 4000/8000 均只比对前 120 个名字：120*119/2=7140 对
  assert.ok(rows[0].ms < 2000 && rows[1].ms < 2000);
});

test('W1 名字数上限：超过 120 个说话人时只比对首次出现的前 120 个', () => {
  // 前 120 个名字两两编辑距离 2（两位各不同），第 121 个与第 1 个编辑距离 1 → 不应被比对
  const names = [];
  for (let i = 0; i < 120; i++) {
    names.push(String.fromCharCode(0x4e00 + i) + String.fromCharCode(0x4e00 + ((i * 7) % 120)));
  }
  const text = [...names, '一二'].map((nm, i) => `${nm}：第${i}句。`).join('\n');
  const r = checkScript(text);
  const w1 = r.warnings.filter((w) => w.rule === 'W1');
  assert.equal(w1.length, 1, '只应有截断提示，不应对第 121 个名字做比对');
  assert.match(w1[0].message, /说话人 121 个，超过 120 个上限，仅比对首次出现的 120 个/);
  assert.equal(w1[0].message.includes('一二'), false);
});

test('提醒/阻断数量上限：每规则 ≤200、总计 ≤1000，超限附 LIMIT 中文提示', () => {
  assert.equal(MAX_WARNINGS_PER_RULE, 200);
  assert.equal(MAX_WARNINGS_TOTAL, 1000);
  // 300 行 TBD：W3 被截到 200 + 1 条 LIMIT
  const manyTbd = Array.from({length: 300}, (_, i) => `【对白】陈然：TBD 第${i}句。`).join('\n');
  const r = checkScript(manyTbd);
  const w3 = r.warnings.filter((w) => w.rule === 'W3');
  const limit = r.warnings.filter((w) => w.rule === 'LIMIT');
  assert.equal(w3.length, 200);
  assert.equal(limit.length, 1);
  assert.match(limit[0].message, /提醒过多，已截断/);
  assert.ok(r.warnings.length <= 300 && r.warnings.length <= MAX_WARNINGS_TOTAL);

  // 300 个重复场头：B2 阻断被截到 200，另有 LIMIT 提醒；ok=false 保持
  const manyScenes = Array.from({length: 300}, (_, i) => `### 场 1-1（分场推断）｜第${i}次`).join('\n');
  const rb = checkScript(manyScenes);
  const b2 = rb.blocking.filter((b) => b.rule === 'B2');
  assert.equal(rb.ok, false);
  assert.equal(b2.length, 200);
  assert.ok(rb.warnings.some((w) => w.rule === 'LIMIT' && w.message.includes('阻断项过多，已截断')));
});

test('W8 检查词表（仅提示）标注、与自动替换词表分离的规则描述', () => {
  assert.deepEqual(CHECK_BOOKISH_WORDS, ['只见', '不禁', '缓缓', '深吸一口气', '眼中闪过', '嘴角勾起', '心中暗道', '话音刚落', '空气中弥漫']);
  const r = checkScript('【对白】陈然：他缓缓开口，眼中闪过一丝冷意。');
  const w8 = r.warnings.filter((w) => w.rule === 'W8');
  assert.equal(w8.length, 2);
  assert.ok(w8.every((w) => w.message.includes('检查词表') && w.message.includes('仅提示，不自动改')));
  const ruleW7 = CHECK_RULES.find((x) => x.rule === 'W7');
  const ruleW8 = CHECK_RULES.find((x) => x.rule === 'W8');
  assert.ok(ruleW7.desc.includes('可见 CJK 汉字'));
  assert.ok(ruleW7.desc.includes('与「检查纠正」W7/O2 同一算法'));
  assert.ok(ruleW8.name.includes('检查词表，仅提示'));
  assert.ok(ruleW8.desc.includes('自动替换词表'));
  assert.ok(ruleW8.desc.includes('不重叠'));
  assert.ok(CHECK_RULES.some((x) => x.rule === 'LIMIT'));
});
