// home.test.mjs — 「首页」（ui-home.js）纯函数与静态回归。
// 全程离线：只把 ui-home.js 放进 node:vm 里取 window.HOME_TEST（纯函数，不触 DOM/网络）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('./ui-home.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

function loadHome() {
  const ctx = {
    window: {},
    document: {readyState: 'loading', addEventListener() {}, getElementById() { return null; }},
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return ctx.window;
}
const win = loadHome();
// vm 新 realm 里的对象/数组原型与宿主不同：把返回值转成同 realm 的普通值再深比较。
const P = {};
for (const [k, fn] of Object.entries(win.HOME_TEST)) {
  P[k] = (...args) => {
    const r = fn(...args);
    return r && typeof r === 'object' ? JSON.parse(JSON.stringify(r)) : r;
  };
}

test('导出契约：window.HOME_TEST 含 25 个纯函数，HomeUI 暴露 init/refresh 与 0.6.0 版本', () => {
  assert.equal(typeof win.HOME_TEST, 'object');
  const names = ['routeSearch', 'fmtHeat', 'fmtSignedHeat', 'fmtDeltaText', 'fmtCount', 'fmtYi', 'fmtShare', 'fmtPp', 'fmtDateShort', 'fmtDateTime', 'rankedRows', 'buildBoardModel', 'pickSeries', 'seriesTitle', 'buildTopicModel', 'archiveNote', 'archiveTitle', 'parseCategories', 'hitKindLabel', 'matchReports', 'stageLabel', 'progressLabel', 'projectFields', 'summarizeSearch', 'normalizeBookDetail'];
  for (const n of names) assert.equal(typeof P[n], 'function', '缺少 ' + n);
  assert.equal(win.HomeUI.version, '0.6.0');
  assert.equal(typeof win.HomeUI.init, 'function');
  assert.equal(typeof win.HomeUI.refresh, 'function');
});

test('routeSearch：纯书号（8–22 位数字）识别为番茄书号并裁剪首尾空白', () => {
  assert.deepEqual(P.routeSearch(' 7666468801357040665 '), {query: '7666468801357040665', bookId: '7666468801357040665', isBook: true});
  assert.deepEqual(P.routeSearch('总裁'), {query: '总裁', bookId: null, isBook: false});
  assert.equal(P.routeSearch('1234567').isBook, false, '7 位不当作书号');
  assert.equal(P.routeSearch('12345678').isBook, true, '8 位起算书号');
  assert.equal(P.routeSearch('书号7666468801357040665').isBook, false, '混入文字不按书号路由');
  assert.equal(P.routeSearch(null).query, '');
  assert.equal(P.routeSearch('  ').isBook, false);
  assert.equal(P.routeSearch('a'.repeat(120)).query.length, 80, '搜索词上限 80 字');
});

test('fmtHeat / fmtSignedHeat：亿、万、千分位与符号', () => {
  assert.equal(P.fmtHeat(123456789), '1.23亿');
  assert.equal(P.fmtHeat(12345678), '1235万');
  assert.equal(P.fmtHeat(1234567), '123.5万');
  assert.equal(P.fmtHeat(12345), '1.2万');
  assert.equal(P.fmtHeat(999), '999');
  assert.equal(P.fmtHeat(0), '0');
  assert.equal(P.fmtHeat(NaN), '—');
  assert.equal(P.fmtHeat(Infinity), '—');
  assert.equal(P.fmtSignedHeat(12345), '+1.2万');
  assert.equal(P.fmtSignedHeat(-123456789), '-1.23亿');
  assert.equal(P.fmtSignedHeat(0), '0');
  assert.equal(P.fmtSignedHeat(NaN), '—');
});

test('fmtDeltaText：无上一观测「首日」、0「持平」、其余带符号', () => {
  assert.equal(P.fmtDeltaText(NaN), '首日');
  assert.equal(P.fmtDeltaText(undefined), '首日');
  assert.equal(P.fmtDeltaText(0), '持平');
  assert.equal(P.fmtDeltaText(12000), '+1.2万');
  assert.equal(P.fmtDeltaText(-12000), '-1.2万');
});

test('fmtCount / fmtYi / fmtShare / fmtPp：阅读数与占比口径', () => {
  assert.equal(P.fmtCount(163964), '16.4万');
  assert.equal(P.fmtCount(345678901), '3.46亿');
  assert.equal(P.fmtCount(876), '876');
  assert.equal(P.fmtCount(NaN), '—');
  assert.equal(P.fmtYi(250000000), '2.50亿');
  assert.equal(P.fmtYi(123456789), '1.23亿');
  assert.equal(P.fmtYi(NaN), '—');
  assert.equal(P.fmtShare(0.1234), '12.3%');
  assert.equal(P.fmtShare(NaN), '—');
  assert.equal(P.fmtPp(0.01234), '+1.2 pp');
  assert.equal(P.fmtPp(-0.01234), '-1.2 pp');
  assert.equal(P.fmtPp(0.0001), '0.0 pp', '绝对值 <0.05pp 归零');
  assert.equal(P.fmtPp(NaN), '—');
});

test('fmtDateShort / fmtDateTime：按北京时间（UTC+8）显示', () => {
  assert.equal(P.fmtDateShort('2026-12-17T18:30:00Z'), '12-18', 'UTC 18:30 已跨到北京次日');
  assert.equal(P.fmtDateTime('2026-12-17T18:30:00Z'), '12-18 02:30');
  assert.equal(P.fmtDateShort('bad'), '—');
  assert.equal(P.fmtDateTime(null), '—');
});

test('rankedRows：只取有标题、在榜且 rank 有限的剧目并按 rank 升序', () => {
  const rows = P.rankedRows({
    rows: [
      {title: 'B', rank: 2, onChart: true},
      {title: '掉榜', rank: 1, onChart: false},
      {title: '无排名', rank: null, onChart: true},
      {title: '', rank: 3, onChart: true},
      {title: 'A', rank: 1},
      {title: 'C', rank: 4, onChart: true},
    ],
  });
  assert.deepEqual(rows.map((r) => r.title), ['A', 'B', 'C']);
  assert.deepEqual(P.rankedRows(null), []);
  assert.deepEqual(P.rankedRows({}), []);
});

test('buildBoardModel：Top3 + 第 4–10 行 + more；题材筛选只作用于在榜列表', () => {
  const state = {
    rows: Array.from({length: 12}, (_, i) => ({title: '剧' + (i + 1), rank: i + 1, topic: i % 2 ? '都市' : '古装', onChart: true})),
    topics: [{name: '都市'}, {name: '古装'}, {name: '悬疑'}],
  };
  const all = P.buildBoardModel(state, '');
  assert.equal(all.total, 12);
  assert.equal(all.filter, '');
  assert.deepEqual(all.filters, ['都市', '古装', '悬疑']);
  assert.deepEqual(all.top3.map((r) => r.title), ['剧1', '剧2', '剧3']);
  assert.deepEqual(all.rest.map((r) => r.title), ['剧4', '剧5', '剧6', '剧7', '剧8', '剧9', '剧10']);
  assert.equal(all.more, 2);
  assert.equal(all.filteredCount, 12);
  const city = P.buildBoardModel(state, '都市');
  assert.equal(city.filter, '都市');
  assert.equal(city.filteredCount, 6);
  assert.deepEqual(city.top3.map((r) => r.title), ['剧2', '剧4', '剧6']);
  assert.equal(city.rest.length, 3);
  assert.equal(city.more, 0);
  const unknown = P.buildBoardModel(state, '科幻');
  assert.equal(unknown.filter, '', '不在可筛选题材内则视为未筛选');
  assert.equal(unknown.total, 12);
  const empty = P.buildBoardModel(null, '都市');
  assert.deepEqual({total: empty.total, filteredCount: empty.filteredCount, top3: empty.top3.length, rest: empty.rest.length, more: empty.more}, {total: 0, filteredCount: 0, top3: 0, rest: 0, more: 0});
});

test('pickSeries / seriesTitle：走势数据源优先级 本机日线 > 公开档案 > 本机日内，均不足 2 点则 none', () => {
  const row = {
    history: [{date: '2026-12-10', heat: 1000}, {date: '2026-12-11', heat: 1200}],
    archive: [{date: '2026-12-01', heat: 9}, {date: '2026-12-02', heat: 8}],
    intraday: [{time: '09:00', heat: 5}, {time: '12:00', heat: 6}],
  };
  const h = P.pickSeries(row);
  assert.equal(h.source, 'history');
  assert.equal(h.label, '本机日线');
  assert.deepEqual(h.points, [{v: 1000, label: '2026-12-10'}, {v: 1200, label: '2026-12-11'}]);
  assert.match(P.seriesTitle(h), /^走势：本机日线 · 2026-12-10 1,000 → 2026-12-11 1,200$/);

  const a = P.pickSeries({history: [{date: 'd', heat: 1}], archive: [{date: '2026-12-01', heat: 9}, {date: '2026-12-02', heat: 8}]});
  assert.equal(a.source, 'archive');
  assert.match(P.seriesTitle(a), /公开档案（非本机热度）/);

  const i = P.pickSeries({intraday: [{time: '09:00', heat: 5}, {time: '12:00', heat: 6}]});
  assert.equal(i.source, 'intraday');
  assert.match(P.seriesTitle(i), /本机日内/);

  const none = P.pickSeries({history: [{date: 'd', heat: 1}]});
  assert.deepEqual(none, {source: 'none', label: '', points: []});
  assert.equal(P.seriesTitle(none), '');
  assert.equal(P.seriesTitle(null), '');

  const filtered = P.pickSeries({intraday: [{time: 'a', heat: 1}, {time: 'b', heat: NaN}, {time: 'c'}, {time: 'd', heat: 3}]});
  assert.deepEqual(filtered.points.map((p) => p.label), ['a', 'd'], '丢弃非有限热度');
});

test('pickSeries：最多保留最近 12 个点', () => {
  const intraday = Array.from({length: 20}, (_, k) => ({time: 't' + k, heat: 100 + k}));
  const s = P.pickSeries({intraday});
  assert.equal(s.points.length, 12);
  assert.equal(s.points[0].label, 't8');
  assert.equal(s.points[11].label, 't19');
});

test('buildTopicModel：本机连续 <2 天走公开档案 avg/n；≥2 天走本机占比', () => {
  const state = {
    rows: [{title: 'A', rank: 1, onChart: true}],
    topics: [{name: '都市', count: 3, share: 0.4, delta: 0.02}, {name: '', count: 1}],
    days: 1,
    archiveTopics: [{name: '古装', history: [{date: '2026-12-16', avg: 2.5e8, n: 3}, {date: '2026-12-17', avg: 3e8, n: 2}]}],
    daySampleRange: [1, 21],
    dramaCount: 30,
    todayDramas: 12,
    topicsWithHistory: 4,
  };
  const m = P.buildTopicModel(state);
  assert.equal(m.useArchive, true);
  assert.equal(m.days, 1);
  assert.equal(m.rows.length, 1, '空名题材被丢弃');
  assert.deepEqual(m.rows[0], {name: '都市', count: 3, share: 0.4, delta: 0.02});
  assert.equal(m.archive.length, 1);
  assert.equal(m.archive[0].avg, 3e8, '取最后一个有值的点');
  assert.equal(m.archive[0].n, 2);
  assert.equal(m.archive[0].days, 2);
  assert.deepEqual(m.coverage, {onChart: 1, dramaCount: 30, todayDramas: 12, dayRange: [1, 21], topicsWithHistory: 4});

  const live = P.buildTopicModel({topics: [], days: 2, archiveTopics: state.archiveTopics});
  assert.equal(live.useArchive, false, '本机连续 ≥2 天后不再用档案口径');
  assert.equal(live.archive.length, 1, '档案数据仍随模型返回，由 UI 决定是否展示');

  const empty = P.buildTopicModel(null);
  assert.equal(empty.useArchive, true);
  assert.equal(empty.days, 0);
  assert.deepEqual(empty.coverage, {onChart: 0, dramaCount: null, todayDramas: null, dayRange: null, topicsWithHistory: null});
});

test('archiveNote / archiveTitle：公开档案只讲「每部平均热度」，不冒充占比或全榜', () => {
  const note = P.archiveNote({coverage: {onChart: 8, dramaCount: 30, todayDramas: 12, dayRange: [1, 21]}});
  assert.match(note, /已补录 30 部/);
  assert.match(note, /当日 12 部有档案/);
  assert.match(note, /每日覆盖 1–21 部（逐日不同）/);
  assert.match(note, /当前在榜 8 部/);
  assert.match(note, /每部已补录剧平均热度/);
  assert.match(note, /不是占比走势/);
  assert.match(note, /不代表全榜/);
  assert.match(P.archiveNote({}), /折线为每部已补录剧平均热度/);

  const title = P.archiveTitle({name: '都市', points: [{date: '2026-12-16', avg: 2.5e8, n: 3}, {date: '2026-12-17', avg: null, n: 0}]});
  assert.match(title, /^都市 · 每部已补录剧平均热度（非全榜、非占比；逐日覆盖部数不同）逐日：/);
  assert.match(title, /12-16 2\.50亿\/部（覆盖 3 部）/);
  assert.match(title, /12-17 无样本（覆盖 0 部）/);
  assert.equal(P.archiveTitle(null), '');
});

test('parseCategories：仅按 male/female 计数；total 兼容 total/bookTotal/booksTotal/totals；全空返回 null', () => {
  assert.deepEqual(P.parseCategories({male: [1, 2], female: [1, 2, 3]}), {male: 2, female: 3, categories: 5, total: null});
  assert.equal(P.parseCategories({male: [1], female: [], total: '37'}).total, 37);
  assert.equal(P.parseCategories({male: [1], female: [], bookTotal: 100}).total, 100);
  assert.equal(P.parseCategories({male: [1], female: [], totals: {male: 20, female: 17}}).total, 37);
  assert.equal(P.parseCategories({male: [1], female: [], totals: {total: 50}}).total, 50);
  assert.equal(P.parseCategories({male: [1], female: [], total: 0}).total, null, 'total 非正数不采用');
  assert.equal(P.parseCategories({male: [], female: []}), null);
  assert.equal(P.parseCategories(null), null);
  assert.equal(P.parseCategories('x'), null);
});

test('hitKindLabel：爆款库类型中文标签与回退', () => {
  assert.equal(P.hitKindLabel('breakdown'), '拆解');
  assert.equal(P.hitKindLabel('script'), '试读');
  assert.equal(P.hitKindLabel('method'), '方法论');
  assert.equal(P.hitKindLabel('rank'), '榜单');
  assert.equal(P.hitKindLabel('opensource'), '开源剧本');
  assert.equal(P.hitKindLabel('index'), '索引');
  assert.equal(P.hitKindLabel('unknown'), 'unknown');
  assert.equal(P.hitKindLabel(''), '条目');
  assert.equal(P.hitKindLabel(null), '条目');
});

test('matchReports：只检索本地报告，按标题/来源不区分大小写包含，受 limit 限制', () => {
  const items = [
    {kind: 'report', title: '红果剧场：退婚千金 第2集', source: '红果剧场本机转写'},
    {kind: 'report', title: 'AI 爆款拆解：总裁的替身新娘', source: '上传字幕'},
    {kind: 'book', title: '总裁的替身新娘', source: ''},
    {kind: 'report', title: '无关报告', source: '含 总裁 二字在来源'},
  ];
  const r = P.matchReports(items, '总裁');
  assert.deepEqual(r.map((x) => x.title), ['AI 爆款拆解：总裁的替身新娘', '无关报告']);
  assert.equal(P.matchReports(items, '总裁', 1).length, 1);
  assert.deepEqual(P.matchReports(items, '   '), []);
  assert.deepEqual(P.matchReports(items, ''), []);
  assert.deepEqual(P.matchReports(null, '总裁'), []);
  assert.equal(P.matchReports([{kind: 'report', title: 'A B', source: ''}], 'a b').length, 1, '大小写不敏感');
});

test('stageLabel / progressLabel：改编工作流阶段与进度文案', () => {
  assert.equal(P.stageLabel('plan'), '策划');
  assert.equal(P.stageLabel('策划'), '策划');
  assert.equal(P.stageLabel('outline'), '集纲');
  assert.equal(P.stageLabel('episodes'), '集纲');
  assert.equal(P.stageLabel('draft'), '正文');
  assert.equal(P.stageLabel('review'), '审稿');
  assert.equal(P.stageLabel('done'), '完成');
  assert.equal(P.stageLabel(''), '');
  assert.equal(P.stageLabel('something-longer-than-12'), 'something-lo');

  assert.equal(P.progressLabel(null), '');
  assert.equal(P.progressLabel(0.5), '50%');
  assert.equal(P.progressLabel(1), '100%');
  assert.equal(P.progressLabel(42), '42%');
  assert.equal(P.progressLabel('第 3/20 集'), '第 3/20 集');
  assert.equal(P.progressLabel({current: 3, total: 20}), '3/20');
  assert.equal(P.progressLabel({done: 2, of: 5}), '2/5');
  assert.equal(P.progressLabel({percent: 66.6}), '67%');
  assert.equal(P.progressLabel({foo: 1}), '');
  assert.equal(P.progressLabel(NaN), '');
});

test('projectFields：兼容多种项目字段名并生成标题/副标题', () => {
  const p = P.projectFields({id: 'p1', bookId: '7143038691944959011', bookTitle: '十日终焉', author: '杀虫队队员', title: '都市悬疑短剧', stage: 'outline', updatedAt: '2026-12-18T01:00:00Z', progress: '3/20'});
  assert.deepEqual(p, {id: 'p1', bookId: '7143038691944959011', bookTitle: '十日终焉', title: '十日终焉', subtitle: '作者：杀虫队队员 · 都市悬疑短剧', stage: '集纲', updatedAt: '2026-12-18T01:00:00Z', progress: '3/20'});
  const alt = P.projectFields({projectId: 'p2', book_id: '12345678', book: {id: '12345678', title: '书'}, phase: 'plan', updated_at: 't0', percent: 10});
  assert.equal(alt.id, 'p2');
  assert.equal(alt.bookId, '12345678');
  assert.equal(alt.title, '书');
  assert.equal(alt.subtitle, '');
  assert.equal(alt.stage, '策划');
  assert.equal(alt.updatedAt, 't0');
  const blank = P.projectFields(null);
  assert.equal(blank.title, '未命名项目');
  assert.equal(blank.subtitle, '');
  assert.equal(blank.id, '');
  assert.equal(blank.bookId, '');
});

test('summarizeSearch：并行加载中 / 命中汇总 / 离线跳过 / 部分失败 / 空结果', () => {
  const ok = (items) => ({status: 'ok', items});
  const loading = P.summarizeSearch({theater: {status: 'loading'}, hits: ok([])}, {query: '总裁'});
  assert.equal(loading.pending, true);
  assert.match(loading.text, /正在搜索「总裁」/);

  const hit = P.summarizeSearch({theater: ok([1, 2]), hits: ok([1, 2, 3]), fanqie: ok([1]), reports: ok([])}, {query: '总裁'});
  assert.equal(hit.pending, false);
  assert.equal(hit.total, 6);
  assert.equal(hit.text, '找到 6 条相关内容：短剧 2 条 · 爆款库 3 条 · 番茄 1 本');

  const offlineHit = P.summarizeSearch({theater: {status: 'skipped'}, hits: ok([1]), fanqie: {status: 'skipped'}, reports: ok([])}, {query: 'x', offline: true});
  assert.equal(offlineHit.total, 1);
  assert.equal(offlineHit.text, '找到 1 条相关内容：爆款库 1 条（页面离线：已跳过短剧与番茄联网搜索）');

  const offlineNone = P.summarizeSearch({hits: ok([]), reports: ok([])}, {query: 'x', offline: true});
  assert.equal(offlineNone.total, 0);
  assert.match(offlineNone.text, /页面离线：已跳过短剧与番茄联网搜索；本地报告与爆款库中没有找到「x」相关内容/);

  const partialErr = P.summarizeSearch({theater: {status: 'error'}, hits: ok([]), reports: ok([])}, {query: 'x'});
  assert.match(partialErr.text, /部分来源读取失败/);

  const none = P.summarizeSearch({theater: ok([]), hits: ok([]), fanqie: ok([]), reports: ok([])}, {query: 'x'});
  assert.match(none.text, /没有找到与「x」相关的内容/);
  assert.match(none.text, /8–22 位书号/);

  const errs = P.summarizeSearch({theater: {status: 'error'}, hits: ok([]), fanqie: {status: 'error'}, reports: ok([])}, {query: 'x'});
  assert.match(errs.text, /部分来源读取失败/);
  assert.equal(errs.pending, false);
});

test('normalizeBookDetail：只保留首页需要的字段；缺标题返回 null', () => {
  const d = P.normalizeBookDetail({id: '7143038691944959011', title: ' 十日终焉 ', author: '杀虫队队员', category: '悬疑', chapters: [1, 2, 3], tags: ['a', 'b', 'c', 'd'], value: '1679077', extra: 'x'}, '99999999');
  assert.deepEqual(d, {id: '7143038691944959011', title: '十日终焉', author: '杀虫队队员', category: '悬疑', chapters: 3, tags: ['a', 'b', 'c'], value: 1679077});
  assert.equal('extra' in d, false);
  const fb = P.normalizeBookDetail({name: '备用名'}, '88888888');
  assert.equal(fb.title, '备用名');
  assert.equal(fb.id, '88888888');
  assert.equal(fb.value, null);
  assert.equal(fb.chapters, 0);
  assert.deepEqual(fb.tags, []);
  assert.equal(P.normalizeBookDetail({}, '1'), null);
  assert.equal(P.normalizeBookDetail(null, '1'), null);
  assert.equal(P.normalizeBookDetail('x', '1'), null);
});

test('静态回归：ui-home.js 不使用 innerHTML/outerHTML/document.write/eval，不把未知数据拼进 HTML', () => {
  assert.doesNotMatch(SRC, /\.innerHTML\b/);
  assert.doesNotMatch(SRC, /\.outerHTML\b/);
  assert.doesNotMatch(SRC, /document\.write\s*\(/);
  assert.doesNotMatch(SRC, /\beval\s*\(/);
  assert.doesNotMatch(SRC, /new Function\s*\(/);
});

test('静态回归：首页容器与脚本加载顺序（ui-shell → ui-home → ui-breakdown → ui-inspire）', () => {
  assert.match(HTML, /<section id="pageHome"[\s\S]*?id="home"/);
  const iShell = HTML.indexOf('<script src="/ui-shell.js">');
  const iHome = HTML.indexOf('<script src="/ui-home.js">');
  const iBreak = HTML.indexOf('<script src="/ui-breakdown.js">');
  const iInspire = HTML.indexOf('<script src="/ui-inspire.js">');
  assert.ok(iShell > 0 && iHome > iShell && iBreak > iHome && iInspire > iBreak, '四个脚本按顺序加载');
  assert.equal(iInspire, HTML.lastIndexOf('<script src="/ui-inspire.js">'), '只加载一次');
});
