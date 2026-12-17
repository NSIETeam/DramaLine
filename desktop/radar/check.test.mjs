import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkScript } from './check.mjs';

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

test('W7 缺省不启用、无场头不启用、非法 wordBand 忽略；区间内不命中', () => {
  const text = [
    '### 场 1-1（分场推断）｜开篇',
    '【对白】陈然：一句话。',
  ].join('\n');
  assert.deepEqual(rules(checkScript(text).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: {} }).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: { min: 'x', max: -1 } }).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: { min: 200, max: 100 } }).warnings), []);
  assert.deepEqual(rules(checkScript('【对白】陈然：没有场头也查不出集。', { wordBand: { min: 100 } }).warnings), []);
  assert.deepEqual(rules(checkScript(text, { wordBand: { min: 1, max: 1000 } }).warnings), []);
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
