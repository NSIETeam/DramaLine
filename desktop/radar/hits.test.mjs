// 爆款短剧库（hits.mjs / hits-import.mjs）离线单测：临时 fixture，不联网、不 skip。
import test from 'node:test';
import assert from 'node:assert/strict';
import {cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {createHits, buildIndex, scanLibrary, listHits, KIND_ORDER, buildLogic} from './hits.mjs';
import {importLibrary} from './hits-import.mjs';

// ---------------------------------------------------------------------------
// Fixture：18 条可索引条目（4 拆解 + 2 试读 + 5 方法论 + 1 榜单 + 3 开源 + 3 索引）
// ---------------------------------------------------------------------------
const FIXTURE = {
  '01-爆款拆解/study-a.md': `# 《测试爆款甲》短剧剧情拆解与人物关系

本站资料收录 80 集 · 前三集分场拉片

- 来源站点：测试
- 题材与母题标签：穿越 / 系统 / 都市逆袭
- 资料收录：80 集
- 观测期最高热度：3000 万（数据来源：红果，记录于 2026/11/01 10:00）
- 最近采集热度：2900 万（数据来源：红果，记录于 2026/11/02 10:00）

## 剧情简介

龙傲天带着 Dragon 系统穿越回都市，从被轻视的小人物开始反击。他先被当众羞辱，随后在第一次公开冲突里拿出证据，逼对手当场认错；接着又用系统奖励解决资金危机，收拢第一批盟友。UNIQUE_A_EXCERPT 这一段故意写得很长，用来验证摘要会在 120 到 200 字之间截断而不是整段照抄，所以后面继续补充一些内容，直到明显超过两百个字符为止。为了确保标记落在两百字之后，这里再补上一段背景说明：主角的对手并不肯善罢甘休，暗中联合外部势力继续施压，主角只能把证据链补齐，并在下一场公开对峙里让对方无法抵赖。TAIL_A_MARKER 不应出现在摘要里。

## 剧情速览

《测试爆款甲》是一部穿越、系统、都市逆袭题材短剧，本页拆解数据：资料收录 80 集，观测期最高热度 3000 万。

## 主要看点

- 带着系统穿越回都市
- 当众拿出证据反击
`,
  '01-爆款拆解/study-b.md': `# 《测试爆款乙》短剧剧情拆解与人物关系

- 题材与母题标签：穿越 / 系统
- 资料收录：60 集
- 观测期最高热度：5000 万

## 剧情简介

独家摘要词 出现在这里：主角与搭档在末日倒计时中搭建安全屋，靠系统兑换物资，第一集就完成第一次兑现。
`,
  '01-爆款拆解/study-c.md': `# 《测试甜宠丙》短剧剧情拆解与人物关系

- 题材与母题标签：甜宠虐恋 / 先婚后爱
- 资料收录：24 集
- 最近采集热度：1200 万

## 剧情简介

先婚后爱的两个人从契约婚姻开始，在一次次家庭危机里确认彼此立场，最终并肩解决问题。
`,
  '01-爆款拆解/note-d.md': `# 测试往期笔记 · 剧情拆解与拉片研究（非视频播放）

- 档案整理核验：2026-11-18
- 说明：本页为剧情拆解与拉片研究笔记（非视频播放），仅供编剧研读。

主角在旧城改造里守住祖传铺面，靠一场公开听证会翻盘。
`,
  '02-剧本试读前3集/d1.md': `# 《测试甜宠》短剧成品剧本试读

- 题材：甜宠虐恋
- 全剧集数：60 集
- 免费试读：前 3 集

## 故事梗概

女主被家族安排联姻，却在婚礼当天发现新郎的秘密，决定当场重新谈条件。两人从互相试探到并肩应对家族压力。
`,
  '02-剧本试读前3集/d2.md': `# 《测试逆袭》短剧成品剧本试读

- 题材：都市逆袭
- 全剧集数：80 集
- 免费试读：前 3 集

## 故事梗概

小镇青年进入大公司，被上司抢功后当众拿出原始记录反击，随后带着团队拿下关键项目。
`,
  '03-写法方法论/opening-conflict.md': `# 短剧开篇怎么建立人物处境与冲突？

- 来源站点：测试
- 选题复核日期：2026-11-13
- 统计范围：按测试样本统计

## 专题核心摘要

先看人物当下想得到什么、什么挡住了他们，再看他们采取了什么行动。开篇设定的价值，要回到具体剧情中核对。

## 阅读时核对的三个问题

1. 人物此刻遇到什么具体困难？
2. 阻碍来自谁、什么规则或什么信息差？
3. 设定有没有变成看得见的事件？
`,
  '03-写法方法论/paywall-design.md': `# 短剧付费卡点怎么分析？从公开拆解看高潮与悬念节点

- 来源站点：测试

## 专题核心摘要

对照危机升级、身份将亮未亮或关键行动被打断的节点，观察情绪积累与断章位置的关系。

## 阅读时核对的三个问题

1. 卡点前是否已经把情绪推到高点？
2. 断章后下一集有没有及时兑现？
`,
  '03-写法方法论/ai-script-writing-stages-and-pitfalls.md': `# AI 辅助剧本创作：各阶段正确写法与常见坑

- 来源：团队内部分享会转写稿
- 整理日期：2026-12-17
- 转写稿状态：测试样例

---

## 一、总原则（先立规矩再干活）

1. **AI 只负责提效，人负责定夺**。核心是让 AI 听你的，不要它出什么就直接用。
2. **每个环节都有人工审核**。AI 产出的策划、提纲、正文，一律先审再改定稿。

## 二、路线 A：单对话三段式

### 阶段 1：创意 → 策划

- 给一个创意，但**规格一个字都不能少**：写明时长、集数、受众、题材。
`,
  '03-写法方法论/script-sample-16495b28.md': `# 萌宝团宠短剧剧本范文：第1集标准台本样章

- 来源站点：测试

## 核心摘要

汇总已发布的萌宝团宠成品剧本开篇样章，逐场对照第 1 集场头格式、可见动作描写与人物交锋台词，支持免费试读。

## 样章节选

萌宝在宴会上当众揭穿假千金，父亲当场护短，反派自食其果。
`,
  '03-写法方法论/custom-unknown.md': `# 自定义方法：如何安排分集节奏

## 摘要

把每一集当作一个独立的小目标，结尾留下未解决的问题，下一集开头先兑现上集钩子。
`,
  '04-榜单与数据/hot.md': `# 测试热播总榜（2026年12月） | 我爱剧本

- 网页地址：https://example.com/hot/
- 当前上榜部数：2 部
- 最高公开热度：5000万
- 说明：汇总测试榜单样本的公开热度、集数与题材分布，仅供剧本结构与节奏研读。

## 热播榜明细

| 名次 | 剧名 | 热度 |
| --- | --- | --- |
| 1 | 《测试爆款乙》 | 5000万 |
`,
  '05-开源剧本库/SKILL.md': `---
name: test-skill
description: >
  将小说改编为标准短剧剧本，产出故事梗概、人物小传、分集大纲与逐集正文。
---

# 测试开源剧本 Skill

> 开源短剧写作工作流说明，含格式规范与卡点标注。

## 用法

按阶段生成策划、集纲与正文，并逐阶段人工复核。
`,
  '05-开源剧本库/references/formulas.md': `# 测试编剧公式

## 全局节奏

适用于 12 集标准短剧，可按比例缩放：前 3 集建立人设，中 5 集升级矛盾，后 3 集收束。
`,
  '05-开源剧本库/assets/template.md': `《标题》
类型： 类型1/类型2
集数： X 集
单集时长： X秒
画幅： 横屏/竖屏

主题： 一句话概括核心主题
`,
  '00-索引/llms.txt': `# 我爱剧本（52juben.com）

> 测试索引说明：汇总全部拆解、试读、写法专题与榜单数据，本页为站点总索引；下面继续补充一些说明文字以便摘要长度达到要求，同时不会把全量正文塞入摘要。这里再补一句让引用长度超过两百个字符，确保摘要会截断而不是照抄整段说明文字。为了把标记推到两百字之后，这里继续补充站点导航说明：成品剧本、题材专页、写法专题、统计页、栏目总览与合作说明均提供纯文本镜像，方便按目录逐项核对；引用时请保留样本数与口径。LLMS_TAIL_MARKER

## 品牌实体

- 测试
`,
  '00-索引/llms-full.txt': `# 我爱剧本（52juben.com）

> 全量作品结构化索引：含全部在架拆解剧梗概、角色与热度。本页仅索引标题与说明，不把全量正文塞入摘要。

## 全量列表

${Array.from({length: 2200}, (_, i) => `- 测试条目 ${i}：这是用于撑大文件体积的全量索引填充内容，不应进入摘要。`).join('\n')}

LLMS_FULL_TAIL_MARKER
`,
  '清单.md': `# 爆款短剧学习库 · 文件清单

> 共 18 个文件。爬虫脚本见 crawler.py。

## 00-索引

- 测试
`,
};

async function writeFixture(root) {
  for (const [rel, text] of Object.entries(FIXTURE)) {
    const file = join(root, rel);
    await mkdir(dirname(file), {recursive: true});
    await writeFile(file, text, 'utf8');
  }
  // 非 Markdown 资产不应进入索引
  const docx = join(root, '05-开源剧本库/references/database/示例.docx');
  await mkdir(dirname(docx), {recursive: true});
  await writeFile(docx, 'not-indexed-binary', 'utf8');
  await writeFile(join(root, '05-开源剧本库/.DS_Store'), 'junk', 'utf8');
}

// ==== 共享临时 fixture（顶层只建一次；写测试各自复制/另建） ====
const TMP = await mkdtemp(join(tmpdir(), 'hits-test-'));
const SRC = join(TMP, 'src'); // 资料目录内容（与 ../短剧学习库/资料 同构）
const DATA = join(TMP, 'data'); // hits-data：资料/ + index.json
await writeFixture(SRC);
const imported = await importLibrary({sourceDir: SRC, outDir: DATA});

function fakeStore() {
  const puts = [];
  return {
    puts,
    put(kind, id, value) {
      puts.push({kind, id, value});
    },
    get() {
      return null;
    },
  };
}

function fakeModel({configured = true, reply = '# 爆款逻辑学习笔记\n\n测试内容', onChat} = {}) {
  const state = {calls: []};
  return {
    state,
    model: {
      isConfigured() {
        return configured;
      },
      async chat(store, messages, opts) {
        state.calls.push({store, messages, opts});
        if (onChat) return onChat({store, messages, opts});
        return reply;
      },
    },
  };
}

function harness(handle) {
  return async function call({p = '/api/hits/list', method = 'GET', query = {}, payload, body, offline = false} = {}) {
    const out = {handled: null, status: 200, value: null, error: null};
    const send = value => {
      out.value = value;
    };
    const fail = (msg, status = 400) => {
      out.error = msg;
      out.status = status;
    };
    const q = new URLSearchParams(query);
    const reqBody = body !== undefined ? body : payload !== undefined ? async () => Buffer.from(JSON.stringify(payload), 'utf8') : undefined;
    out.handled = await handle({req: {method}, res: {}, p, q, body: reqBody, send, fail, offline});
    return out;
  };
}

const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

// ---------------------------------------------------------------------------
// 1. 构建索引：覆盖解析、kind 分类、excerpt 截断
// ---------------------------------------------------------------------------
test('构建 index：kind 分类、字段解析、excerpt 120–200 字与截断', async () => {
  const idx = await buildIndex(DATA);
  assert.equal(idx.length, 18);
  assert.equal(new Set(idx.map(e => e.id)).size, 18);
  const byId = new Map(idx.map(e => [e.id, e]));
  const kinds = {};
  for (const e of idx) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
  assert.deepEqual(kinds, {breakdown: 4, script: 2, method: 5, rank: 1, opensource: 3, index: 3});
  for (const e of idx) {
    assert.ok(KIND_ORDER.includes(e.kind), `未知 kind: ${e.kind}`);
    assert.ok(e.excerpt.length >= 120 && e.excerpt.length <= 200, `${e.id} 摘要长度 ${e.excerpt.length}`);
    assert.ok(e.file.startsWith('资料/'), `file 应相对 hits-data：${e.file}`);
    assert.ok((await stat(join(DATA, e.file))).isFile(), `索引指向的文件不存在：${e.file}`);
    assert.ok(!e.file.endsWith('.docx') && !e.file.includes('.DS_Store'));
  }

  // 拆解：标签、观测期最高热度、集数、来源剧名、摘要截断
  const a = byId.get('breakdown:study-a');
  assert.equal(a.kind, 'breakdown');
  assert.equal(a.title, '《测试爆款甲》短剧剧情拆解与人物关系');
  assert.equal(a.sourceTitle, '测试爆款甲');
  assert.equal(a.file, '资料/01-爆款拆解/study-a.md');
  assert.deepEqual(a.tags, ['穿越', '系统', '都市逆袭']);
  assert.equal(a.genre, '穿越');
  assert.equal(a.heat, 30000000);
  assert.equal(a.episodes, 80);
  assert.ok(a.excerpt.startsWith('龙傲天带着 Dragon 系统穿越回都市'));
  assert.ok(!a.excerpt.includes('TAIL_A_MARKER'), '摘要应截断，不应包含 200 字之后的标记');
  assert.ok(a.excerpt.length <= 200);

  // 最近采集热度兜底
  const c = byId.get('breakdown:study-c');
  assert.equal(c.heat, 12000000);
  assert.equal(c.episodes, 24);
  assert.deepEqual(c.tags, ['甜宠虐恋', '先婚后爱']);

  // 往期笔记：无标签/热度/集数，摘要被补足到 120 字以上且不把「说明：」当摘要
  const note = byId.get('breakdown:note-d');
  assert.deepEqual(note.tags, []);
  assert.equal(note.heat, null);
  assert.equal(note.episodes, null);
  assert.equal(note.sourceTitle, '测试往期笔记');
  assert.ok(note.excerpt.length >= 120 && note.excerpt.length <= 200);
  assert.ok(!note.excerpt.startsWith('说明：'), '头部说明不应进入摘要');
  assert.ok(note.excerpt.includes('旧城改造'));

  // 剧本试读
  const d1 = byId.get('script:d1');
  assert.equal(d1.sourceTitle, '测试甜宠');
  assert.deepEqual(d1.tags, ['甜宠虐恋']);
  assert.equal(d1.episodes, 60);
  assert.equal(d1.heat, null);
  assert.ok(d1.excerpt.length >= 120 && d1.excerpt.length <= 200);

  // 方法论：标题/标签/无原剧名；头部元信息不进入摘要
  const opening = byId.get('method:opening-conflict');
  assert.equal(opening.sourceTitle, null);
  assert.deepEqual(opening.tags, ['开篇冲突', '写法']);
  assert.ok(opening.excerpt.includes('先看人物当下想得到什么'));
  assert.ok(!opening.excerpt.includes('来源站点'));
  const stages = byId.get('method:ai-script-writing-stages-and-pitfalls');
  assert.ok(stages.excerpt.startsWith('AI 只负责提效，人负责定夺'), `阶段方法摘要应以总原则开头：${stages.excerpt.slice(0, 40)}`);
  assert.deepEqual(stages.tags, ['AI创作', '工作流', '阶段方法']);
  const sample = byId.get('method:script-sample-16495b28');
  assert.deepEqual(sample.tags, ['萌宝团宠', '范文样章']);
  assert.ok(sample.excerpt.length >= 120 && sample.excerpt.length <= 200);

  // 榜单：去掉「| 我爱剧本」后缀，不把榜单平均集数当单剧集数
  const hot = byId.get('rank:hot');
  assert.equal(hot.title, '测试热播总榜（2026年12月）');
  assert.deepEqual(hot.tags, ['榜单', '热播总榜']);
  assert.equal(hot.sourceTitle, null);
  assert.equal(hot.heat, null);
  assert.equal(hot.episodes, null);
  assert.ok(hot.excerpt.includes('汇总测试榜单样本'));
  assert.ok(hot.excerpt.length >= 120 && hot.excerpt.length <= 200);

  // 开源剧本：frontmatter / 模板特例 / 引用
  const skill = byId.get('opensource:SKILL');
  assert.equal(skill.title, '测试开源剧本 Skill');
  assert.deepEqual(skill.tags, ['开源剧本', '格式规范']);
  assert.ok(skill.excerpt.includes('将小说改编为标准短剧剧本'));
  const template = byId.get('opensource:assets/template');
  assert.equal(template.title, '短剧/AI漫剧标准台本空白模板');
  assert.deepEqual(template.tags, ['开源剧本', '空白模板']);
  assert.ok(template.excerpt.startsWith('短剧与 AI 漫剧标准文字台本空白模板'));
  assert.ok(template.excerpt.length >= 120 && template.excerpt.length <= 200);

  // 索引：只索引标题与说明，不把巨型 llms-full.txt 正文塞入摘要
  const llms = byId.get('index:00-索引/llms');
  assert.equal(llms.title, '我爱剧本 · 站点索引（llms.txt）');
  assert.deepEqual(llms.tags, ['索引', '站点索引']);
  assert.ok(llms.excerpt.length >= 120 && llms.excerpt.length <= 200);
  assert.ok(!llms.excerpt.includes('LLMS_TAIL_MARKER'));
  const full = byId.get('index:00-索引/llms-full');
  assert.equal(full.title, '我爱剧本 · 全量结构化索引（llms-full.txt）');
  assert.deepEqual(full.tags, ['索引', '全量索引']);
  assert.ok(full.excerpt.length >= 120 && full.excerpt.length <= 200);
  assert.ok(!full.excerpt.includes('LLMS_FULL_TAIL_MARKER'), 'llms-full 只索引标题/说明，不塞全量正文');
  assert.ok((await stat(join(DATA, full.file))).size > 131072, 'fixture 的 llms-full 应超过 128KB 以覆盖只读头部');
  const list = byId.get('index:清单');
  assert.equal(list.title, '爆款短剧学习库 · 文件清单');
  assert.deepEqual(list.tags, ['索引', '文件清单']);
  assert.ok(list.excerpt.includes('共 18 条可索引条目'));
  assert.ok(list.excerpt.length >= 120 && list.excerpt.length <= 200);

  // 重复构建结果稳定
  assert.deepEqual(await buildIndex(DATA), idx);
  assert.deepEqual(await scanLibrary(DATA), idx);
});

// ---------------------------------------------------------------------------
// 2. 导入脚本：可重复运行、复制文件、清理旧文件
// ---------------------------------------------------------------------------
test('hits-import 可重复运行：复制资料、清理旧文件、写入 index.json', async () => {
  const out = join(TMP, 'import-out');
  const first = await importLibrary({sourceDir: SRC, outDir: out});
  assert.equal(first.count, 18);
  assert.deepEqual(first.counts, {breakdown: 4, script: 2, method: 5, rank: 1, opensource: 3, index: 3});
  assert.equal(first.indexBytes > 0, true);
  const indexFile = join(out, 'index.json');
  const index1 = await readJson(indexFile);
  assert.ok(Array.isArray(index1));
  assert.equal(index1.length, 18);
  const copiedA = await readFile(join(out, '资料', '01-爆款拆解', 'study-a.md'), 'utf8');
  assert.ok(copiedA.includes('龙傲天'));
  assert.equal(await readFile(join(out, '资料', '05-开源剧本库/references/database/示例.docx'), 'utf8'), 'not-indexed-binary');
  assert.ok((await stat(join(out, '资料', '00-索引', 'llms-full.txt'))).size > 131072, '大文件应完整复制');

  // 第二次运行：清掉上次遗留文件，资料与源一致，索引不变
  await writeFile(join(out, '资料', 'stale.md'), '旧文件', 'utf8');
  await writeFile(join(out, '资料', '01-爆款拆解', 'study-a.md'), '被改坏的内容', 'utf8');
  const second = await importLibrary({sourceDir: SRC, outDir: out});
  assert.equal(second.count, 18);
  const index2 = await readJson(indexFile);
  assert.deepEqual(index2, index1);
  await assert.rejects(stat(join(out, '资料', 'stale.md')));
  assert.equal(await readFile(join(out, '资料', '01-爆款拆解', 'study-a.md'), 'utf8'), FIXTURE['01-爆款拆解/study-a.md']);
  assert.ok(!index2.some(e => e.file.includes('stale')));

  // 源目录不存在：中文报错
  await assert.rejects(importLibrary({sourceDir: join(TMP, 'no-such-dir'), outDir: join(TMP, 'import-out-2')}), /未找到短剧学习库资料目录/);
});

// ---------------------------------------------------------------------------
// 3. list：搜索、类型/标签筛选、排序与分页
// ---------------------------------------------------------------------------
test('list：搜索、类型/标签筛选、排序与分页', async () => {
  const hits = createHits({s: fakeStore(), dir: DATA, model: fakeModel({configured: false}).model});
  const call = harness(hits.handle);

  const base = await call({p: '/api/hits/list'});
  assert.equal(base.handled, true);
  assert.equal(base.status, 200);
  assert.equal(base.value.total, 18);
  assert.deepEqual(base.value.counts, {breakdown: 4, script: 2, method: 5, rank: 1, opensource: 3, index: 3});
  assert.equal(base.value.items.length, 18);
  assert.equal(base.value.items[0].id, 'breakdown:study-b'); // 5000 万
  assert.equal(base.value.items[1].id, 'breakdown:study-a'); // 3000 万
  assert.equal(base.value.items[2].id, 'breakdown:study-c'); // 1200 万（最近采集兜底）
  assert.equal(base.value.items[3].id, 'breakdown:note-d'); // 无热度排最后
  assert.deepEqual(base.value.items.slice(0, 4).map(x => x.heat), [50000000, 30000000, 12000000, null]);
  // kind 顺序 breakdown → script → method → rank → opensource → index
  assert.deepEqual(base.value.items.map(x => x.kind), [
    ...Array(4).fill('breakdown'), ...Array(2).fill('script'), ...Array(5).fill('method'),
    'rank', ...Array(3).fill('opensource'), ...Array(3).fill('index'),
  ]);
  // 列表项脱敏：不带 file；字段与约定一致
  assert.deepEqual(Object.keys(base.value.items[0]).sort(), ['episodes', 'excerpt', 'heat', 'id', 'kind', 'sourceTitle', 'tags', 'title'].sort());
  // 热门标签
  assert.ok(Array.isArray(base.value.tags));
  assert.ok(base.value.tags.length <= 30);
  for (const t of ['穿越', '系统', '甜宠虐恋']) assert.ok(base.value.tags.includes(t), `tags 缺少 ${t}`);

  // q：title / sourceTitle / tags / excerpt，小写包含
  const qDragon = await call({p: '/api/hits/list', query: {q: 'dragon'}});
  assert.equal(qDragon.value.total, 1);
  assert.equal(qDragon.value.items[0].id, 'breakdown:study-a');
  const qExcerpt = await call({p: '/api/hits/list', query: {q: '独家摘要词'}});
  assert.equal(qExcerpt.value.total, 1);
  assert.equal(qExcerpt.value.items[0].id, 'breakdown:study-b');
  const qTitle = await call({p: '/api/hits/list', query: {q: '测试爆款甲'}});
  assert.equal(qTitle.value.total, 1);
  assert.equal(qTitle.value.items[0].id, 'breakdown:study-a');
  const qTag = await call({p: '/api/hits/list', query: {q: '开篇冲突'}});
  assert.equal(qTag.value.total, 1);
  assert.equal(qTag.value.items[0].id, 'method:opening-conflict');
  const qTag2 = await call({p: '/api/hits/list', query: {q: '穿越'}});
  assert.deepEqual(qTag2.value.items.map(x => x.id), ['breakdown:study-b', 'breakdown:study-a']);
  const qNone = await call({p: '/api/hits/list', query: {q: '不存在的关键词zzz'}});
  assert.equal(qNone.value.total, 0);
  assert.deepEqual(qNone.value.items, []);
  assert.deepEqual(qNone.value.counts, base.value.counts, 'counts 不随筛选变化');

  // kind 筛选
  for (const [kind, n] of [['script', 2], ['breakdown', 4], ['method', 5], ['opensource', 3], ['index', 3], ['rank', 1]]) {
    const r = await call({p: '/api/hits/list', query: {kind}});
    assert.equal(r.value.total, n, kind);
    assert.ok(r.value.items.every(x => x.kind === kind));
  }
  const bogus = await call({p: '/api/hits/list', query: {kind: 'bogus'}});
  assert.equal(bogus.value.total, 0);

  // tag 筛选
  const tagA = await call({p: '/api/hits/list', query: {tag: '穿越'}});
  assert.deepEqual(tagA.value.items.map(x => x.id), ['breakdown:study-b', 'breakdown:study-a']);
  const tagB = await call({p: '/api/hits/list', query: {tag: '甜宠虐恋'}});
  assert.equal(tagB.value.total, 2);
  assert.deepEqual(tagB.value.items.map(x => x.kind), ['breakdown', 'script']);
  assert.equal((await call({p: '/api/hits/list', query: {tag: '不存在的标签'}})).value.total, 0);

  // 组合筛选
  const combo = await call({p: '/api/hits/list', query: {q: '测试', kind: 'script'}});
  assert.equal(combo.value.total, 2);
  const combo2 = await call({p: '/api/hits/list', query: {q: '测试', kind: 'script', tag: '甜宠虐恋'}});
  assert.equal(combo2.value.total, 1);
  assert.equal(combo2.value.items[0].id, 'script:d1');

  // 分页
  const p1 = await call({p: '/api/hits/list', query: {limit: 2}});
  assert.equal(p1.value.total, 18);
  assert.deepEqual(p1.value.items.map(x => x.id), ['breakdown:study-b', 'breakdown:study-a']);
  const p2 = await call({p: '/api/hits/list', query: {limit: 2, offset: 2}});
  assert.deepEqual(p2.value.items.map(x => x.id), ['breakdown:study-c', 'breakdown:note-d']);
  const pScripts = await call({p: '/api/hits/list', query: {limit: 2, offset: 4}});
  assert.ok(pScripts.value.items.every(x => x.kind === 'script'));
  const pEnd = await call({p: '/api/hits/list', query: {offset: 18}});
  assert.equal(pEnd.value.total, 18);
  assert.deepEqual(pEnd.value.items, []);
  const pNeg = await call({p: '/api/hits/list', query: {offset: -5, limit: 1}});
  assert.equal(pNeg.value.items[0].id, 'breakdown:study-b');
  const pBig = await call({p: '/api/hits/list', query: {limit: 1000}});
  assert.equal(pBig.value.items.length, 18);
  const pZero = await call({p: '/api/hits/list', query: {limit: 0}});
  assert.equal(pZero.value.items.length, 18);
});

// ---------------------------------------------------------------------------
// 4. limit 默认 20、上限 100（纯函数，用 120 条合成数据）
// ---------------------------------------------------------------------------
test('listHits：limit 默认 20、上限 100、offset 边界与排序', () => {
  const many = Array.from({length: 120}, (_, i) => ({
    id: `breakdown:x${String(i).padStart(3, '0')}`,
    kind: 'breakdown',
    title: `样本 ${i}`,
    file: `资料/x${i}.md`,
    tags: i % 2 ? ['穿越'] : [],
    heat: i,
    episodes: 60,
    sourceTitle: null,
    excerpt: '摘要',
  }));
  const def = listHits(many, {});
  assert.equal(def.total, 120);
  assert.equal(def.items.length, 20);
  assert.equal(def.items[0].id, 'breakdown:x119');
  assert.equal(def.items[19].id, 'breakdown:x100');
  assert.equal(listHits(many, {limit: 500}).items.length, 100);
  assert.equal(listHits(many, {limit: '0'}).items.length, 20);
  assert.equal(listHits(many, {limit: '-3'}).items.length, 20);
  assert.equal(listHits(many, {offset: 119}).items.length, 1);
  assert.equal(listHits(many, {offset: 500}).items.length, 0);
  assert.deepEqual(listHits(many, {}).tags, ['穿越']);
});

// ---------------------------------------------------------------------------
// 5. item：正常读取、404、路径穿越与符号链接拒绝
// ---------------------------------------------------------------------------
test('item：读取全文；未知 id/缺文件 404；路径穿越与符号链接拒绝', async () => {
  const hits = createHits({s: fakeStore(), dir: DATA, model: fakeModel({configured: false}).model});
  const call = harness(hits.handle);

  const ok = await call({p: '/api/hits/item', query: {id: 'breakdown:study-a'}});
  assert.equal(ok.handled, true);
  assert.equal(ok.status, 200);
  assert.equal(ok.value.item.id, 'breakdown:study-a');
  assert.equal(ok.value.item.title, '《测试爆款甲》短剧剧情拆解与人物关系');
  assert.equal(ok.value.item.file, '资料/01-爆款拆解/study-a.md');
  assert.ok(ok.value.markdown.includes('TAIL_A_MARKER'), '阅读器要返回完整原文，而不是摘要');
  assert.ok(ok.value.markdown.includes('## 剧情简介'));

  const missingId = await call({p: '/api/hits/item', query: {}});
  assert.equal(missingId.status, 404);
  assert.match(missingId.error, /未找到/);
  const unknown = await call({p: '/api/hits/item', query: {id: 'breakdown:not-exist'}});
  assert.equal(unknown.status, 404);
  const traversalId = await call({p: '/api/hits/item', query: {id: '../../outside.md'}});
  assert.equal(traversalId.status, 404);
  const traversalServer = await call({p: '/api/hits/item', query: {id: '../../server.mjs'}});
  assert.equal(traversalServer.status, 404);
  assert.ok(!JSON.stringify(traversalServer).includes('createHits'), '不得泄露 server.mjs 内容');

  // 构造恶意索引：相对穿越、绝对路径、符号链接、缺文件
  const evilDir = join(TMP, 'evil-data');
  await cp(DATA, evilDir, {recursive: true});
  const outside = join(TMP, 'outside.md');
  await writeFile(outside, 'SECRET_OUTSIDE_CONTENT', 'utf8');
  await symlink(outside, join(evilDir, '资料', '01-爆款拆解', 'link.md'));
  const idx = await readJson(join(evilDir, 'index.json'));
  const evilBase = {kind: 'breakdown', title: 'evil', tags: [], heat: null, episodes: null, excerpt: '', sourceTitle: null};
  idx.push(
    {...evilBase, id: 'evil:rel', file: '../../outside.md'},
    {...evilBase, id: 'evil:server', file: '../../server.mjs'},
    {...evilBase, id: 'evil:abs', file: '/etc/hosts'},
    {...evilBase, id: 'evil:mid', file: '资料/01-爆款拆解/../../outside.md'},
    {...evilBase, id: 'evil:link', file: '资料/01-爆款拆解/link.md'},
    {...evilBase, id: 'evil:missing', file: '资料/01-爆款拆解/missing.md'},
  );
  await writeFile(join(evilDir, 'index.json'), JSON.stringify(idx), 'utf8');
  const evilHits = createHits({s: fakeStore(), dir: evilDir, model: fakeModel({configured: false}).model});
  const evilCall = harness(evilHits.handle);

  for (const [id, status, pattern] of [
    ['evil:rel', 400, /路径无效/],
    ['evil:server', 400, /路径无效/],
    ['evil:abs', 400, /路径无效/],
    ['evil:mid', 400, /路径无效/],
    ['evil:link', 400, /路径无效/],
    ['evil:missing', 404, /未找到/],
  ]) {
    const r = await evilCall({p: '/api/hits/item', query: {id}});
    assert.equal(r.status, status, id);
    assert.match(r.error, pattern, id);
    assert.equal(r.value, null, `${id} 不应返回内容`);
    assert.ok(!JSON.stringify(r).includes('SECRET_OUTSIDE_CONTENT'), `${id} 疑似泄露 hits-data 之外文件`);
  }
  // 合法条目仍可读
  const stillOk = await evilCall({p: '/api/hits/item', query: {id: 'script:d1'}});
  assert.equal(stillOk.status, 200);
  assert.ok(stillOk.value.markdown.includes('故事梗概'));
});

// ---------------------------------------------------------------------------
// 6. logic：方法论目录、统计样本数、10 条检查清单
// ---------------------------------------------------------------------------
test('logic：方法论目录、样本统计与 10 条检查清单', async () => {
  const hits = createHits({s: fakeStore(), dir: DATA, model: fakeModel({configured: false}).model});
  const call = harness(hits.handle);
  const r = await call({p: '/api/hits/logic'});
  assert.equal(r.handled, true);
  assert.equal(r.status, 200);
  const {markdown, stats} = r.value;
  assert.equal(typeof markdown, 'string');
  assert.ok(markdown.length > 2000);

  // 样本数与口径
  assert.equal(stats.total, 18);
  assert.deepEqual(stats.counts, {breakdown: 4, script: 2, method: 5, rank: 1, opensource: 3, index: 3});
  assert.equal(stats.breakdowns, 4);
  assert.equal(stats.breakdownsWithTags, 3);
  assert.equal(stats.breakdownsWithHeat, 3);
  assert.equal(stats.breakdownsWithEpisodes, 3);
  assert.equal(stats.methods, 5);
  assert.equal(stats.scripts, 2);

  // 高频标签 Top 15 与共现
  assert.equal(stats.topTags.length <= 15, true);
  const tagCounts = Object.fromEntries(stats.topTags.map(t => [t.tag, t]));
  assert.equal(tagCounts['穿越'].count, 2);
  assert.equal(tagCounts['穿越'].share, 2 / 3);
  assert.equal(tagCounts['系统'].count, 2);
  assert.equal(tagCounts['都市逆袭'].count, 1);
  const pair = stats.tagPairs.find(p => p.tags.includes('穿越') && p.tags.includes('系统'));
  assert.ok(pair, '应统计出 穿越 + 系统 共现');
  assert.equal(pair.count, 2);
  assert.equal(pair.share, 2 / 3);

  // 集数分布：24 / 60 / 80 集
  assert.equal(stats.episodes.count, 3);
  assert.equal(stats.episodes.min, 24);
  assert.equal(stats.episodes.max, 80);
  assert.equal(stats.episodes.median, 60);
  const ep = Object.fromEntries(stats.episodes.buckets.map(b => [b.label, b.count]));
  assert.deepEqual(ep, {'≤39 集': 1, '40–59 集': 0, '60–79 集': 1, '80–99 集': 1, '100–149 集': 0, '150–199 集': 0, '≥200 集': 0});

  // 热度分布：1200 / 3000 / 5000 万
  assert.equal(stats.heat.count, 3);
  assert.equal(stats.heat.unit, '万');
  assert.equal(stats.heat.min, 1200);
  assert.equal(stats.heat.max, 5000);
  assert.equal(stats.heat.median, 3000);
  const hb = Object.fromEntries(stats.heat.buckets.map(b => [b.label, b.count]));
  assert.deepEqual(hb, {'1000 万以下': 0, '1000–1999 万': 1, '2000–2999 万': 0, '3000–3999 万': 1, '4000–4999 万': 0, '5000–5999 万': 1, '6000 万及以上': 0});

  // 方法论目录：按主题分组，5 篇一个不少；未映射的归「其他方法」
  const flat = stats.methodGroups.flatMap(g => g.items);
  assert.equal(flat.length, 5);
  assert.equal(new Set(flat.map(x => x.id)).size, 5);
  assert.ok(stats.methodGroups.some(g => g.name === '开篇、冲突与钩子'));
  assert.ok(stats.methodGroups.some(g => g.name === '分题材第 1 集范文样章'));
  assert.ok(stats.methodGroups.some(g => g.name === '其他方法'));
  const titles = flat.map(x => x.title);
  for (const title of [
    '短剧开篇怎么建立人物处境与冲突？',
    '短剧付费卡点怎么分析？从公开拆解看高潮与悬念节点',
    'AI 辅助剧本创作：各阶段正确写法与常见坑',
    '萌宝团宠短剧剧本范文：第1集标准台本样章',
    '自定义方法：如何安排分集节奏',
  ]) {
    assert.ok(titles.includes(title), `方法论目录缺少：${title}`);
    assert.ok(markdown.includes(title), `markdown 缺少：${title}`);
  }
  assert.ok(flat.every(x => x.point && x.point.length > 4));
  assert.ok(flat.find(x => x.id === 'method:opening-conflict').point.includes('先看人物当下想得到什么'));

  // 样本口径写进 markdown，数字与 stats 一致
  assert.ok(markdown.includes('索引条目合计 **18** 条'));
  assert.ok(markdown.includes('爆款拆解：**4** 篇'));
  assert.ok(markdown.includes('带题材/母题标签 3 篇'));
  assert.ok(markdown.includes('可解析「资料收录」集数 3 篇'));
  assert.ok(markdown.includes('可解析热度 3 篇'));
  assert.ok(markdown.includes('写法方法论：**5** 篇'));
  assert.ok(markdown.includes('共 5 篇'));
  assert.ok(markdown.includes('| 60–79 集 | 1 |'));
  assert.ok(markdown.includes('中位数 **60** 集'));
  assert.ok(markdown.includes('中位数 **3000 万**'));
  assert.ok(markdown.includes('穿越 + 系统'));
  assert.ok(markdown.includes('样本'));
  assert.ok(markdown.includes('不代表'));

  // 10 条可执行检查清单，覆盖任务指定的 10 个主题
  const checklist = markdown.match(/^- \[ \] .+$/gm) ?? [];
  assert.equal(checklist.length, 10, `应有 10 条检查清单，实际 ${checklist.length}`);
  const joined = checklist.join('\n');
  for (const kw of ['规格', '开篇冲突', '集纲字数', '正文 800–1200', '续写带上集全文', '短台词', '口头语', '付费点', '反转', '换人读']) {
    assert.ok(joined.includes(kw), `检查清单缺少关键词：${kw}`);
  }
  assert.ok(checklist[0].includes('规格'));
  assert.ok(checklist[9].includes('换人读'));

  // 纯函数与 HTTP 输出一致
  const idx = await buildIndex(DATA);
  assert.deepEqual(buildLogic(idx).stats, stats);
});

// ---------------------------------------------------------------------------
// 7. 缺失 index.json 时现场扫描（以及坏索引回退）
// ---------------------------------------------------------------------------
test('index.json 缺失或损坏时现场扫描资料目录', async () => {
  const scanDir = join(TMP, 'scan-data');
  await cp(join(DATA, '资料'), join(scanDir, '资料'), {recursive: true});
  const hits = createHits({s: fakeStore(), dir: scanDir, model: fakeModel({configured: false}).model});
  const call = harness(hits.handle);

  const list = await call({p: '/api/hits/list'});
  assert.equal(list.status, 200);
  assert.equal(list.value.total, 18);
  assert.equal(list.value.items[0].id, 'breakdown:study-b');

  const item = await call({p: '/api/hits/item', query: {id: 'breakdown:study-a'}});
  assert.equal(item.status, 200);
  assert.ok(item.value.markdown.includes('TAIL_A_MARKER'));

  const logic = await call({p: '/api/hits/logic'});
  assert.equal(logic.status, 200);
  assert.equal(logic.value.stats.methods, 5);
  assert.equal(logic.value.stats.breakdowns, 4);

  // 损坏的 index.json 同样回退扫描
  await writeFile(join(scanDir, 'index.json'), '{broken json', 'utf8');
  const again = await call({p: '/api/hits/list'});
  assert.equal(again.status, 200);
  assert.equal(again.value.total, 18);
});

// ---------------------------------------------------------------------------
// 8. learn：未配置模型 / 离线 / 模型失败的中文提示（不联网）
// ---------------------------------------------------------------------------
test('learn：未配置模型给中文错误；离线与模型失败给中文提示（不联网）', async () => {
  // 未配置模型：应直接 400，不得调用 chat
  const unconf = fakeModel({configured: false});
  const h1 = createHits({s: fakeStore(), dir: DATA, model: unconf.model});
  const r1 = await harness(h1.handle)({p: '/api/hits/learn', method: 'POST', payload: {topic: '开篇冲突', limit: 3}});
  assert.equal(r1.handled, true);
  assert.equal(r1.status, 400);
  assert.equal(r1.error, '请先在「检查纠正」页配置模型');
  assert.equal(unconf.state.calls.length, 0);
  assert.equal(r1.value, null);

  // isConfigured 抛错时也按未配置处理
  const throwing = {isConfigured() { throw new Error('bad config'); }, chat() { throw new Error('SHOULD_NOT_CALL'); }};
  const hThrow = createHits({s: fakeStore(), dir: DATA, model: throwing});
  const rThrow = await harness(hThrow.handle)({p: '/api/hits/learn', method: 'POST', payload: {}});
  assert.equal(rThrow.status, 400);
  assert.equal(rThrow.error, '请先在「检查纠正」页配置模型');

  // 离线模式：即使已配置模型也不调用
  const conf = fakeModel({configured: true});
  const h2 = createHits({s: fakeStore(), dir: DATA, model: conf.model});
  const r2 = await harness(h2.handle)({p: '/api/hits/learn', method: 'POST', payload: {}, offline: true});
  assert.equal(r2.status, 400);
  assert.match(r2.error, /页面离线/);
  assert.equal(conf.state.calls.length, 0);

  // 模型调用失败：中文提示，不落库
  const store3 = fakeStore();
  const failing = fakeModel({configured: true, onChat: () => { throw new Error('network down'); }});
  const h3 = createHits({s: store3, dir: DATA, model: failing.model});
  const r3 = await harness(h3.handle)({p: '/api/hits/learn', method: 'POST', payload: {topic: '开篇冲突'}});
  assert.equal(r3.status, 502);
  assert.match(r3.error, /^模型生成学习笔记失败/);
  assert.equal(store3.puts.length, 0);

  // 请求体不是 JSON：中文报错
  const h4 = createHits({s: fakeStore(), dir: DATA, model: conf.model});
  const r4 = await harness(h4.handle)({p: '/api/hits/learn', method: 'POST', body: async () => Buffer.from('{bad', 'utf8')});
  assert.equal(r4.status, 400);
  assert.equal(r4.error, '请求格式错误');
  assert.equal(conf.state.calls.length, 0);
});

// ---------------------------------------------------------------------------
// 9. learn：配置模型后生成笔记并存入共享剧本库（注入假模型，不联网）
// ---------------------------------------------------------------------------
test('learn：配置模型后生成学习笔记、拼 prompt 并存入剧本库', async () => {
  const store = fakeStore();
  const fm = fakeModel({
    configured: true,
    reply: '```markdown\n# 爆款逻辑学习笔记\n\n## 学习目标\n\n围绕甜宠虐恋练习开篇冲突。\n\n- [ ] 规格写全\n```',
  });
  const hits = createHits({s: store, dir: DATA, model: fm.model});
  const call = harness(hits.handle);
  const r = await call({p: '/api/hits/learn', method: 'POST', payload: {topic: '甜宠虐恋', limit: 2}});
  assert.equal(r.handled, true);
  assert.equal(r.status, 200);
  const {reportId, markdown} = r.value;
  assert.match(reportId, /^[0-9a-f-]{36}$/);
  assert.ok(markdown.startsWith('# 爆款逻辑学习笔记'));
  assert.ok(markdown.includes('围绕甜宠虐恋练习开篇冲突'));
  assert.ok(markdown.includes('生成说明：'));
  assert.equal(markdown.includes('```'), false, '代码围栏应被剥掉');

  // 落库：report 记录符合约定
  assert.equal(store.puts.length, 1);
  const put = store.puts[0];
  assert.equal(put.kind, 'report');
  assert.equal(put.id, reportId);
  assert.deepEqual(put.value, {id: reportId, title: '爆款逻辑学习笔记', jobLog: [], markdown, srt: ''});

  // prompt：方法论要点 + Top 拆解摘要 + 统计，限制长度
  assert.equal(fm.state.calls.length, 1);
  const {messages, opts} = fm.state.calls[0];
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
  const prompt = messages[1].content;
  assert.ok(prompt.length <= 12000, `prompt 超长：${prompt.length}`);
  assert.ok(prompt.includes('学习主题：甜宠虐恋'));
  assert.ok(prompt.includes('短剧开篇怎么建立人物处境与冲突？'), '应包含方法论要点');
  assert.ok(prompt.includes('AI 辅助剧本创作：各阶段正确写法与常见坑'));
  assert.ok(prompt.includes('库内样本统计'));
  assert.ok(prompt.includes('带标签 3 篇'));
  assert.ok(prompt.includes('Top 拆解摘要（2 篇'));
  // 主题「甜宠虐恋」匹配 study-c 优先，其次按热度取 study-b；限 2 篇，不应出现测试爆款甲
  assert.ok(prompt.includes('《测试甜宠丙》'));
  assert.ok(prompt.includes('《测试爆款乙》'));
  assert.ok(!prompt.includes('《测试爆款甲》'), 'limit=2 时不应塞入第 3 篇拆解');
  assert.equal(opts.temperature, 0.4);
  assert.equal(opts.maxTokens, 2600);
  assert.equal(opts.timeoutMs, 120000);

  // 默认 limit=8（仅 4 篇拆解）且模型输出无标题时自动补标题
  const store2 = fakeStore();
  const fm2 = fakeModel({configured: true, reply: '正文没有标题'});
  const h2 = createHits({s: store2, dir: DATA, model: fm2.model});
  const r2 = await harness(h2.handle)({p: '/api/hits/learn', method: 'POST', payload: {}});
  assert.equal(r2.status, 200);
  assert.ok(r2.value.markdown.startsWith('# 爆款逻辑学习笔记\n\n正文没有标题'));
  const prompt2 = fm2.state.calls[0].messages[1].content;
  assert.ok(prompt2.length <= 12000);
  assert.ok(prompt2.includes('Top 拆解摘要（4 篇'));
  assert.ok(prompt2.includes('学习主题：通用爆款逻辑'));
});

// ---------------------------------------------------------------------------
// 10. 路由：前缀兼容、未知路径、方法不匹配
// ---------------------------------------------------------------------------
test('路由：/api/hits 前缀与无前缀兼容；未知路径与方法不匹配', async () => {
  const hits = createHits({s: fakeStore(), dir: DATA, model: fakeModel({configured: false}).model});
  const call = harness(hits.handle);

  for (const p of ['/api/hits/list', '/hits/list', '/list', '/api/hits', '/api/hits/']) {
    const r = await call({p});
    assert.equal(r.handled, true, p);
    assert.equal(r.status, 200, p);
    assert.equal(r.value.total, 18, p);
  }
  for (const p of ['/api/hits/nope', '/hits/nope']) {
    const r = await call({p});
    assert.equal(r.handled, true, p);
    assert.equal(r.status, 404, p);
    assert.match(r.error, /未找到/);
  }
  const other = await call({p: '/api/other'});
  assert.equal(other.handled, false);
  const other2 = await call({p: '/nonsense'});
  assert.equal(other2.handled, false);

  const wrongList = await call({p: '/api/hits/list', method: 'POST'});
  assert.equal(wrongList.handled, true);
  assert.equal(wrongList.status, 405);
  const wrongLearn = await call({p: '/api/hits/learn', method: 'GET'});
  assert.equal(wrongLearn.handled, true);
  assert.equal(wrongLearn.status, 405);
  const wrongItem = await call({p: '/api/hits/item', method: 'POST', query: {id: 'breakdown:study-a'}});
  assert.equal(wrongItem.status, 405);
});

// 清理临时目录（测试进程结束时）
test.after(async () => {
  await rm(TMP, {recursive: true, force: true});
});
