import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFanqieRank, parseRankState, decodePua, extractTagInfo, extractTags} from './fanqie-rank.mjs';

// Verified PUA glyphs from public-font.json: e52e->0, e42d->1, e403->3, e470->5,
// e515->西, e54b->方, e516->风, e40c->世, e51c->情, e48d->女.
const P0 = '\uE52E', P1 = '\uE42D', P3 = '\uE403', P5 = '\uE470';
const UNKNOWN = '\uE000'; // not in mapping
const BOOK_ID = '7666468801357040665';
const META_AT = new Date().toISOString();

function memStore() {
  const map = new Map();
  return {
    get: (kind, key) => map.get(`${kind}\0${key}`) ?? null,
    put: (kind, key, value) => map.set(`${kind}\0${key}`, value),
    raw: map,
  };
}

function seedCategories(store, {male = [{id: '1141', name: '西方'}], female = [{id: '1015', name: '女频衍生'}, {id: '1139', name: '古风世情'}]} = {}) {
  store.put('fqMeta', 'categories', {male, female, at: META_AT});
}

function apiBook(overrides = {}) {
  return {
    bookId: '7700000000000000001',
    bookName: `综影视：${P0}${P1}`,
    author: `作者${P3}`,
    abstract: `【${P0}+${P1}+甜宠】\n正文`,
    lastChapterTitle: `第${P5}章 尾声`,
    readCount: '0',
    read_count: '158627',
    wordNumber: '174359',
    thumbUri: 'https://example.com/cover.jpg',
    currentPos: 1,
    ...overrides,
  };
}

function rankStateHtml({books = [apiBook()], total = 100, male = [{id: '1141', name: '西\uE54B'}], female = [{id: '1139', name: '古\uE516\uE40C\uE51C'}]} = {}) {
  const rank = {book_list: books, rankCategoryTypeList: {male, female}, defaultPage: 1, total_num: total,
    rankVersion: null, rankTypeText: '\uE52E\uE42D', serverRendered: true};
  // A few real pages contain bare `undefined`; the parser must tolerate it.
  const state = JSON.stringify({rank}).replace('"rankVersion":null', '"rankVersion":undefined');
  return `<!doctype html><html><body><div id="root"></div><script>window.__INITIAL_STATE__=${state};</script></body></html>`;
}

function bookHtml({id = BOOK_ID, title = '备用联系人', author = '绒绒冬眠期', category = '豪门总裁', readCount = 163964, chapters = [], abstract, bareUndefined = false} = {}) {
  const page = {
    bookId: id, bookName: title, author, categoryV2: JSON.stringify([{MainCategory: true, Name: category}]),
    readCount, chapterListWithVolume: [chapters],
  };
  if (abstract !== undefined) page.abstract = abstract;
  let state = JSON.stringify({page});
  if (bareUndefined) state = state.replace('"readCount":', '"description":undefined,"readCount":');
  return `<script>window.__INITIAL_STATE__ = ${state};</script>`;
}

function chapterHtml({itemId, visible, content = visible, overrides = {}}) {
  const chapterData = {itemId, status: '1', needPay: 0, isChapterLock: false, isPaidStory: false,
    isPaidPublication: false, content, ...overrides};
  const state = JSON.stringify({reader: {chapterData}}).replaceAll('/', '\\u002F').replaceAll('<', '\\u003C');
  return `<link rel="canonical" href="https://fanqienovel.com/reader/${itemId}" />
    <div class="muye-reader-content noselect"><div>${visible}</div><p></p></div>
    <script>window.__INITIAL_STATE__ = ${state};</script>`;
}

function chapter(itemId, order, title, locked = false) {
  return {itemId, title, realChapterOrder: order, needPay: locked ? 1 : 0, isChapterLock: locked};
}

function mockFetch(t, routes) {
  return t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = String(url);
    for (const [needle, handler] of routes) if (target.includes(needle)) return await handler(target, options);
    throw new Error(`unexpected fetch: ${target}`);
  });
}

function makeHandler(store = memStore()) {
  const handler = createFanqieRank({s: store, dir: '/tmp'});
  const call = async (p, params = {}, {offline = false} = {}) => {
    let sent = null, failed = null, sends = 0, fails = 0;
    const handled = await handler.handle({req: {}, res: {}, p, q: new URLSearchParams(params),
      body: async () => Buffer.alloc(0),
      send: value => { sends++; sent = value; },
      fail: (message, status = 400) => { fails++; failed = {message, status}; },
      offline});
    return {handled, sent, failed, sends, fails};
  };
  return {handler, call, store};
}

// ---- pure parsing / decoding -------------------------------------------------

test('decodePua decodes verified glyphs and counts unknown glyphs without inventing text', () => {
  const decoded = decodePua(`A${P0}${P1}${UNKNOWN}${P0}`);
  assert.equal(decoded.text, `A01${UNKNOWN}0`);
  assert.equal(decoded.unknown, 1);
  assert.deepEqual(decoded.unknownChars, [UNKNOWN]);
  assert.deepEqual(decodePua(null), {text: '', unknown: 0, unknownChars: []});
});

test('extractTags: scans all bracket blocks, splits lists, drops author notes, keeps CP out of tags', () => {
  // 报告样例：首括号是评分/作者话，后续标签不再漏提。
  assert.deepEqual(extractTagInfo('【评分刚出，会慢慢涨哦～】\n【双洁+豪门甜宠+追妻火葬场】\n正文'), {tags: ['双洁', '豪门甜宠', '追妻火葬场'], cpNote: ''});
  // 前导 (…) 作者话之后的括号块也能扫到；括号内作者注被过滤，短标签保留。
  assert.deepEqual(extractTagInfo('(评分刚出，会涨)【成长系病娇（轻度的不伤害男主)】+【多女主】+【救赎】+【修罗场】\n正文'), {tags: ['成长系病娇', '多女主', '救赎', '修罗场'], cpNote: ''});
  // 报告样例：x 连接的短题材链拆成独立标签，不再因单段 >14 被丢弃。
  assert.deepEqual(extractTagInfo('【强取豪夺x追妻火葬场x暧昧拉扯】\n正文'), {tags: ['强取豪夺', '追妻火葬场', '暧昧拉扯'], cpNote: ''});
  // 报告样例：两段 CP 组合只进 cpNote，不当作题材标签。
  assert.deepEqual(extractTagInfo('【港圈冷欲权贵x卑微坚韧养女】\n正文'), {tags: [], cpNote: '港圈冷欲权贵×卑微坚韧养女'});
  assert.deepEqual(extractTagInfo('【作精大小姐×缄默症高岭之花】\n正文'), {tags: [], cpNote: '作精大小姐×缄默症高岭之花'});
  assert.deepEqual(extractTagInfo('【香软老实小寡妇&傲慢腹黑男大】\n正文'), {tags: [], cpNote: '香软老实小寡妇×傲慢腹黑男大'});
  // 混在标签组里的 CP/身高差整体进 cpNote，其余标签照提。
  assert.deepEqual(extractTagInfo('【双洁+身高差163vs191+甜宠】\n正文'), {tags: ['双洁', '甜宠'], cpNote: '身高差163×191'});
  assert.deepEqual(extractTagInfo('【正（闷）经（骚）男主＋微病娇软萌女主】\n正文'), {tags: [], cpNote: '正（闷）经（骚）男主×微病娇软萌女主'});
  assert.deepEqual(extractTagInfo('【破镜重圆×1V1双洁×不要脸追妻】\n正文'), {tags: ['破镜重圆', '1V1双洁', '不要脸追妻'], cpNote: ''});
  // 作者话/评分/求票/书友群/完结/万字等括号块过滤掉；带逗号的作者注不拆成标签。
  assert.deepEqual(extractTagInfo('【欢迎投资，评分正在火速上涨中！】\n【非传统爽文，多女，搞事业】\n正文'), {tags: [], cpNote: ''});
  assert.deepEqual(extractTagInfo('【连载中+求月票+书友群：123456】\n正文'), {tags: [], cpNote: ''});
  // 含作者话的标签组按段过滤，保留其余真标签。
  assert.deepEqual(extractTagInfo('【评分刚出+病娇+修罗场+爽文多女主+疯狂后悔追夫火葬场】\n正文'), {tags: ['病娇', '修罗场', '爽文多女主', '疯狂后悔追夫火葬场'], cpNote: ''});
  assert.deepEqual(extractTagInfo('【闷骚糙汉+甜妻+已完结】\n正文'), {tags: ['闷骚糙汉', '甜妻'], cpNote: ''});
  // 多括号块、去重、每本上限 8；tags 始终是字符串数组。
  assert.deepEqual(extractTags('【双洁+甜宠】+【双洁+追妻火葬场】'), ['双洁', '甜宠', '追妻火葬场']);
  assert.deepEqual(extractTags('【一+二+三+四+五+六+七+八+九+十】'), ['一', '二', '三', '四', '五', '六', '七', '八']);
  // 正文里的单块强调（如【心仪榜】）不是标签；出现位置靠后的单块也不收。
  const bodyNote = '老实本分实习生VS顶级魅魔总裁老板\n1v1双洁 | 六岁年龄差\n男主：蓄意已久，步步为营，引导型恋人。\n女主：美而自知，低调本分，事业脑，清醒，灵魂自由。\n【开篇是双向起意，情感拉扯，不牵涉不正确价值观引导，不喜勿喷，鞠躬鞠躬。】\n\n-\n姜晚是个老实本分的实习生，她的总裁老板是顶级魅魔。\n身边同事说，霍衍是京市女人【心仪榜】TOP1。\n姜晚也不例外。';
  assert.deepEqual(extractTags(bodyNote), []);
  // 经过榜单解析：tags/cpNote/tagsSource 不影响 readCount 与 unknownGlyphs。
  const parsed = parseRankState(rankStateHtml({books: [apiBook({abstract: '【港圈冷欲权贵x卑微坚韧养女】\n【双洁+甜宠】\n正文', read_count: '88', readCount: '0', currentPos: 1})]}));
  assert.deepEqual(parsed.books[0].tags, ['双洁', '甜宠']);
  assert.equal(parsed.books[0].cpNote, '港圈冷欲权贵×卑微坚韧养女');
  assert.equal(parsed.books[0].tagsSource, 'abstract');
  assert.equal(parsed.books[0].readCount, 88);
  assert.equal(parsed.unknownGlyphs, 0);
});

test('UI 标注：列表/详情标注简介标签来源与 CP 说明，阅读口径与 100 名限制一致', () => {
  const ui = readFileSync(new URL('./ui-fanqie.js', import.meta.url), 'utf8');
  assert.ok(ui.includes('简介标签（自动提取，非官网）'));
  assert.ok(ui.includes('CP / 角色组合（简介）：'));
  assert.ok(ui.includes('简介启发式标签（自动提取，非官网，可能不全或误提）'));
  assert.ok(ui.includes('标签与 CP 说明由简介文本启发式提取（自动提取，非官网标签）'));
  assert.ok(ui.includes('本工具最多展示前 100 名'));
  assert.ok(ui.includes('图文混排、字体变更或未通过校验的章节会失败关闭'));
});

test('parseRankState parses SSR state, tolerates undefined, decodes PUA and extracts tags', () => {
  const html = rankStateHtml({books: [
    apiBook(),
    apiBook({bookId: '7700000000000000002', bookName: `第二本${UNKNOWN}`, author: '作者乙', abstract: '没有标签的简介',
      readCount: '42', read_count: undefined, wordNumber: '', thumbUri: undefined, currentPos: 2}),
    apiBook({bookId: '7700000000000000003', currentPos: 3, abstract: '【欢迎投资，评分正在火速上涨中！】\n作者的话不是标签'}),
  ]});
  const parsed = parseRankState(html);
  assert.equal(parsed.total, 100);
  assert.equal(parsed.page, 1);
  assert.equal(parsed.rankVersion, '');
  assert.equal(parsed.rankTypeText, '01');
  assert.equal(parsed.unknownGlyphs, 1);
  assert.deepEqual(parsed.categories, {
    male: [{id: '1141', name: '西方'}],
    female: [{id: '1139', name: '古风世情'}],
  });
  const [first, second] = parsed.books;
  assert.deepEqual(first, {
    rank: 1, id: '7700000000000000001', name: '综影视：01', author: '作者3',
    abstract: '【0+1+甜宠】\n正文', tags: ['0', '1', '甜宠'], tagsSource: 'abstract',
    readCount: 158627, wordNumber: 174359, cover: 'https://example.com/cover.jpg', lastChapterTitle: '第5章 尾声',
  });
  assert.equal(second.rank, 2);
  assert.equal(second.name, `第二本${UNKNOWN}`);
  assert.equal(second.readCount, 42);
  assert.equal(second.wordNumber, null);
  assert.equal(second.cover, '');
  assert.deepEqual(second.tags, []);
  assert.equal(parsed.books.length, 3);
  // Bracket author notes with sentence punctuation are not treated as tags.
  assert.deepEqual(parsed.books[2].tags, []);
  assert.throws(() => parseRankState('<html><body>no state</body></html>'), /榜单页面数据缺失/);
  assert.throws(() => parseRankState('<script>window.__INITIAL_STATE__={"rank":{}};</script>'), /榜单页面数据缺失/);
});

// ---- categories --------------------------------------------------------------

test('categories: cached response needs no network; offline serves cache, stale-free offline fails', async t => {
  const fetchMock = mockFetch(t, []);
  const store = memStore();
  seedCategories(store);
  const {call} = makeHandler(store);
  const online = await call('/api/fanqieRank/categories');
  assert.equal(online.handled, true);
  assert.equal(online.sends, 1);
  assert.deepEqual(online.sent, {male: [{id: '1141', name: '西方'}], female: [{id: '1015', name: '女频衍生'}, {id: '1139', name: '古风世情'}]});
  assert.equal(fetchMock.mock.callCount(), 0);

  const offline = await call('/api/fanqieRank/categories', {}, {offline: true});
  assert.deepEqual(offline.sent, online.sent);

  const empty = makeHandler(memStore());
  const noCache = await empty.call('/api/fanqieRank/categories', {offline: '1'});
  assert.equal(noCache.sent, null);
  assert.deepEqual(noCache.failed, {message: '请先关闭页面离线', status: 400});
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('categories: fetches /rank SSR, decodes category names and caches them', async t => {
  const fetchMock = mockFetch(t, [['fanqienovel.com/rank', async () => new Response(rankStateHtml(), {status: 200})]]);
  const {call, store} = makeHandler();
  const result = await call('/api/fanqieRank/categories');
  assert.deepEqual(result.sent, {
    male: [{id: '1141', name: '西方'}],
    female: [{id: '1139', name: '古风世情'}],
  });
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(String(fetchMock.mock.calls[0].arguments[0]), 'https://fanqienovel.com/rank');
  assert.deepEqual(store.get('fqMeta', 'categories').female, [{id: '1139', name: '古风世情'}]);
  // Second call is served from the cache.
  await call('/api/fanqieRank/categories');
  assert.equal(fetchMock.mock.callCount(), 1);
});

// ---- rank list ---------------------------------------------------------------

test('list: uses the site rank API with offset/limit, maps fields and decodes glyphs', async t => {
  const calls = [];
  const fetchMock = mockFetch(t, [['fanqienovel.com/api/rank/category/list', async (target, options) => {
    const u = new URL(target);
    calls.push({u, options});
    const offset = Number(u.searchParams.get('offset'));
    const books = [1, 2].map(i => apiBook({
      bookId: `77000000000000000${offset + i}`, currentPos: offset + i,
      bookName: `书${offset + i}：${UNKNOWN}`, read_count: String(1000 * (offset + i)),
    }));
    return new Response(JSON.stringify({code: 0, data: {book_list: books, total_num: 5, rankVersion: 'v', rankTypeText: ''}}), {status: 200});
  }]]);
  const store = memStore();
  seedCategories(store, {male: [{id: '1141', name: '西方'}], female: [{id: '1015', name: '女频衍生'}, {id: '1139', name: '古风世情'}]});
  const {call} = makeHandler(store);

  const result = await call('/api/fanqieRank/list', {gender: 'female', category: '1015', page: '2', size: '2'});
  assert.equal(result.handled, true);
  assert.equal(result.sends, 1);
  assert.equal(result.failed, null);
  assert.equal(fetchMock.mock.callCount(), 1);
  const u = calls[0].u;
  assert.equal(u.origin + u.pathname, 'https://fanqienovel.com/api/rank/category/list');
  assert.equal(u.searchParams.get('offset'), '2');
  assert.equal(u.searchParams.get('limit'), '2');
  assert.equal(u.searchParams.get('category_id'), '1015');
  assert.equal(u.searchParams.get('gender'), '0');
  assert.equal(u.searchParams.get('rankMold'), '1');
  assert.equal(u.searchParams.get('app_id'), '2503');
  assert.equal(u.searchParams.get('rank_list_type'), '3');
  assert.equal(u.searchParams.has('rank_version'), true);
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.redirect, 'error');

  const sent = result.sent;
  assert.equal(sent.gender, 'female');
  assert.equal(sent.category, '1015');
  assert.equal(sent.categoryName, '女频衍生');
  assert.equal(sent.rank, 1);
  assert.equal(sent.rankName, '阅读榜');
  assert.equal(sent.page, 2);
  assert.equal(sent.pageSize, 2);
  assert.equal(sent.pages, 3);
  assert.equal(sent.total, 5);
  assert.equal(sent.source, 'api');
  assert.equal(sent.tagsSource, 'abstract');
  assert.equal(sent.tagsNote, '简介启发式，非官网标签');
  assert.equal(sent.books[0].tagsSource, 'abstract');
  assert.equal(sent.unknownGlyphs, 2);
  assert.deepEqual(sent.books.map(b => b.rank), [3, 4]);
  assert.equal(sent.books[0].name, `书3：${UNKNOWN}`);
  assert.equal(sent.books[0].readCount, 3000);
  assert.equal(sent.books[0].id, '770000000000000003');
  assert.equal(sent.books[0].abstract, '【0+1+甜宠】\n正文');

  // Missing category uses the first category of the chosen gender; rank/new maps to rankMold=2.
  const defaulted = await call('/api/fanqieRank/list', {gender: 'male', rank: 'new'});
  const u2 = calls[1].u;
  assert.equal(u2.searchParams.get('category_id'), '1141');
  assert.equal(u2.searchParams.get('gender'), '1');
  assert.equal(u2.searchParams.get('rankMold'), '2');
  assert.equal(u2.searchParams.get('offset'), '0');
  assert.equal(u2.searchParams.get('limit'), '20');
  assert.equal(defaulted.sent.category, '1141');
  assert.equal(defaulted.sent.categoryName, '西方');
  assert.equal(defaulted.sent.rank, 2);
  assert.equal(defaulted.sent.rankName, '新书榜');
});

test('list: rejects bad parameters before any network call, and rejects out-of-range pages', async t => {
  const fetchMock = mockFetch(t, [['fanqienovel.com/api/rank/category/list', async () =>
    new Response(JSON.stringify({code: 0, data: {book_list: [apiBook()], total_num: 5, rankVersion: 'v', rankTypeText: ''}}), {status: 200})]]);
  const store = memStore();
  seedCategories(store);
  const {call} = makeHandler(store);

  for (const [params, pattern] of [
    [{gender: 'other'}, /gender 参数无效/],
    [{gender: 'male', rank: '9'}, /rank 参数无效/],
    [{gender: 'male', page: '0'}, /page 参数无效/],
    [{gender: 'male', page: 'abc'}, /page 参数无效/],
    [{gender: 'male', size: '0'}, /size 参数无效/],
    [{gender: 'male', size: '101'}, /size 参数无效/],
    [{gender: 'male', category: 'x'}, /category 参数无效/],
    [{gender: 'male', category: '999'}, /分类不存在或不属于所选性别/],
    [{gender: 'male', category: '1015'}, /分类不存在或不属于所选性别/],
  ]) {
    const result = await call('/api/fanqieRank/list', params);
    assert.equal(result.handled, true);
    assert.equal(result.sends, 0, JSON.stringify(params));
    assert.match(result.failed.message, pattern);
    assert.equal(result.failed.status, 400);
  }
  assert.equal(fetchMock.mock.callCount(), 0);

  const offline = await call('/api/fanqieRank/list', {gender: 'male'}, {offline: true});
  assert.deepEqual(offline.failed, {message: '请先关闭页面离线', status: 400});
  assert.equal(fetchMock.mock.callCount(), 0);

  // total 5, size 2 -> 3 pages; page 4 is out of range.
  const tooFar = await call('/api/fanqieRank/list', {gender: 'male', page: '4', size: '2'});
  assert.equal(tooFar.sends, 0);
  assert.match(tooFar.failed.message, /页码超出范围（共 3 页）/);
});

test('list: falls back to SSR page 1 only, reports source=page, and fails closed otherwise', async t => {
  const apiFails = async () => { throw new Error('rank api down'); };
  let mode = 'page';
  const fetchMock = mockFetch(t, [
    ['fanqienovel.com/api/rank/category/list', async () => { if (mode === 'page') throw new Error('rank api down'); return new Response('', {status: 502}); }],
    ['fanqienovel.com/rank/1_1_1141', async () => { if (mode === 'page') return new Response(rankStateHtml({total: 100, books: [apiBook(), apiBook({bookId: '7700000000000000002', currentPos: 2})]}), {status: 200}); throw new Error('rank page down'); }],
  ]);
  const store = memStore();
  seedCategories(store, {male: [{id: '1141', name: '西方'}], female: [{id: '1139', name: '古风世情'}]});
  const {call} = makeHandler(store);

  const fallback = await call('/api/fanqieRank/list', {gender: 'male', category: '1141', page: '1', size: '20'});
  assert.equal(fallback.failed, null);
  assert.equal(fallback.sent.source, 'page');
  assert.equal(fallback.sent.pageSize, 10);
  assert.equal(fallback.sent.pages, 10);
  assert.equal(fallback.sent.total, 100);
  assert.equal(fallback.sent.books.length, 2);
  assert.equal(fallback.sent.books[0].name, '综影视：01');
  assert.equal(fallback.sent.unknownGlyphs, 0);
  assert.ok(fetchMock.mock.calls.some(c => String(c.arguments[0]) === 'https://fanqienovel.com/rank/1_1_1141'));

  // Page 2 cannot be answered by the SSR fallback.
  const page2 = await call('/api/fanqieRank/list', {gender: 'male', category: '1141', page: '2'});
  assert.equal(page2.sends, 0);
  assert.match(page2.failed.message, /榜单翻页读取失败/);

  // Both sources down -> closed failure.
  mode = 'down';
  const both = await call('/api/fanqieRank/list', {gender: 'male', category: '1141'});
  assert.equal(both.sends, 0);
  assert.match(both.failed.message, /榜单暂时无法读取/);
});

// ---- book --------------------------------------------------------------------

test('book: maps getBookMeta into n-based chapter list; invalid id and offline fail', async t => {
  const meta = {
    id: BOOK_ID, title: '备用联系人', author: '绒绒冬眠期', category: '豪门总裁', value: 163964,
    metric: '阅读数（readCount）',
    chapters: [
      {itemId: '7000000000000000011', title: '第1章 她叫池茉，是关奕舟的女朋友', order: 1, locked: false},
      {itemId: '7000000000000000012', title: '第2章 我们不也算朋友吗', order: 2, locked: true},
    ],
  };
  const store = memStore();
  store.put('fqMeta', `book:${BOOK_ID}`, {meta, at: META_AT});
  const fetchMock = mockFetch(t, []);
  const {call} = makeHandler(store);

  const ok = await call('/api/fanqieRank/book', {id: BOOK_ID});
  assert.equal(ok.handled, true);
  assert.deepEqual(ok.sent, {
    id: BOOK_ID, title: '备用联系人', author: '绒绒冬眠期', category: '豪门总裁',
    value: 163964, metric: '阅读数（readCount）',
    chapters: [
      {n: 0, itemId: '7000000000000000011', title: '第1章 她叫池茉，是关奕舟的女朋友', locked: false},
      {n: 1, itemId: '7000000000000000012', title: '第2章 我们不也算朋友吗', locked: true},
    ],
    tags: [], tagsSource: 'abstract', tagsNote: '简介启发式，非官网标签',
  });
  assert.equal(fetchMock.mock.callCount(), 0);

  for (const [params, pattern] of [
    [{id: 'abc'}, /番茄书号/],
    [{}, /番茄书号/],
    [{id: '123456789012345678901234'}, /番茄书号/],
  ]) {
    const bad = await call('/api/fanqieRank/book', params);
    assert.equal(bad.sends, 0);
    assert.match(bad.failed.message, pattern);
  }
  const offline = await call('/api/fanqieRank/book', {id: BOOK_ID}, {offline: true});
  assert.deepEqual(offline.failed, {message: '请先关闭页面离线', status: 400});
  assert.equal(fetchMock.mock.callCount(), 0);

  // Cache miss -> reads the public book page through getBookMeta and caches it.
  const fresh = makeHandler();
  const pageMock = mockFetch(t, [['fanqienovel.com/page/' + BOOK_ID, async () => new Response(bookHtml({
    chapters: [chapter('7000000000000000011', 1, '第1章 她叫池茉，是关奕舟的女朋友'), chapter('7000000000000000012', 2, '第2章 我们不也算朋友吗', true)],
  }), {status: 200})]]);
  const fetched = await fresh.call('/api/fanqieRank/book', {id: BOOK_ID});
  assert.equal(fetched.failed, null);
  assert.equal(fetched.sent.title, '备用联系人');
  assert.equal(fetched.sent.category, '豪门总裁');
  assert.equal(fetched.sent.value, 163964);
  assert.deepEqual(fetched.sent.chapters, [
    {n: 0, itemId: '7000000000000000011', title: '第1章 她叫池茉，是关奕舟的女朋友', locked: false},
    {n: 1, itemId: '7000000000000000012', title: '第2章 我们不也算朋友吗', locked: true},
  ]);
  assert.deepEqual(fetched.sent.tags, []);
  assert.equal(fetched.sent.tagsSource, 'abstract');
  assert.equal(fetched.sent.tagsNote, '简介启发式，非官网标签');
  assert.equal(pageMock.mock.callCount(), 1);
  assert.equal(fresh.store.get('fqMeta', `book:${BOOK_ID}`).meta.title, '备用联系人');
});

// 真实失败样例（女频 宫斗宅斗 新书榜 第3名）：书页 state 含裸 undefined（"description":undefined）。
test('book: 书页含裸 undefined 时仍返回目录/详情，并由简介启发式给出标签与 cpNote', async t => {
  const id = '7613718162839718937';
  const abstract = '【疯批阴湿反派×娇软小怂包】\n【穿书+1V1甜宠+上位者为爱当狗+强性张力占有欲】\n【苏软（江鹿伊）x晏沉】\n江鹿伊穿成了三集必死的恶毒女配苏软。';
  const pageMock = mockFetch(t, [['fanqienovel.com/page/' + id, async () => new Response(bookHtml({
    id, title: '不是疯批反派吗？怎么红眼要抱抱', author: '赵小爻', category: '宫斗宅斗', readCount: 296169,
    bareUndefined: true, abstract,
    chapters: [chapter('7613718363860107801', 1, '第1章 真穿书了？！'), chapter('7613718363860107802', 2, '第2章 锁章', true)],
  }), {status: 200})]]);
  const {call, store} = makeHandler();
  const result = await call('/api/fanqieRank/book', {id});
  assert.equal(result.failed, null);
  assert.equal(result.sent.title, '不是疯批反派吗？怎么红眼要抱抱');
  assert.equal(result.sent.category, '宫斗宅斗');
  assert.equal(result.sent.value, 296169);
  assert.deepEqual(result.sent.chapters, [
    {n: 0, itemId: '7613718363860107801', title: '第1章 真穿书了？！', locked: false},
    {n: 1, itemId: '7613718363860107802', title: '第2章 锁章', locked: true},
  ]);
  assert.deepEqual(result.sent.tags, ['穿书', '1V1甜宠', '上位者为爱当狗', '强性张力占有欲']);
  assert.equal(result.sent.cpNote, '疯批阴湿反派×娇软小怂包；苏软×晏沉');
  assert.equal(result.sent.tagsSource, 'abstract');
  assert.equal(result.sent.tagsNote, '简介启发式，非官网标签');
  assert.equal(pageMock.mock.callCount(), 1);
  // 缓存命中也应能从缓存的 meta.abstract 重新得到同样标签，且不发起网络请求。
  const again = await call('/api/fanqieRank/book', {id});
  assert.deepEqual(again.sent.tags, result.sent.tags);
  assert.equal(again.sent.cpNote, result.sent.cpNote);
  assert.equal(pageMock.mock.callCount(), 1);
  assert.equal(store.get('fqMeta', `book:${id}`).meta.title, '不是疯批反派吗？怎么红眼要抱抱');
});

// ---- chapter -----------------------------------------------------------------

function metaWithChapters(chapters = [
  {itemId: '7000000000000000011', title: '第1章 她叫池茉', order: 1, locked: false},
  {itemId: '7000000000000000012', title: '第2章 我们不也算朋友吗', order: 2, locked: true},
  {itemId: '7000000000000000013', title: '第3章 缓存与解码', order: 3, locked: false},
]) {
  return {id: BOOK_ID, title: '备用联系人', author: '绒绒冬眠期', category: '豪门总裁', value: 163964,
    metric: '阅读数（readCount）', chapters};
}

test('chapter: cache hit is returned directly (even offline), with prev/next and total', async t => {
  const fetchMock = mockFetch(t, []);
  const store = memStore();
  store.put('fqMeta', `book:${BOOK_ID}`, {meta: metaWithChapters(), at: META_AT});
  store.put('fqChapter', `${BOOK_ID}:1`, {title: '第2章 缓存章', text: '缓存正文\n第二段', at: META_AT, total: 3});
  store.put('fqChapter', `${BOOK_ID}:0`, {title: '第1章 缓存章', text: '首章正文', at: META_AT, total: 3});
  const {call} = makeHandler(store);

  const off = await call('/api/fanqieRank/chapter', {id: BOOK_ID, n: '1'}, {offline: true});
  assert.equal(off.handled, true);
  assert.equal(off.failed, null);
  assert.deepEqual(off.sent, {
    id: BOOK_ID, n: 1, total: 3, title: '第2章 缓存章', prev: 0, next: 2,
    text: '缓存正文\n第二段', chars: 8, cached: true,
  });
  assert.equal(fetchMock.mock.callCount(), 0);

  // Missing n defaults to chapter 0; no previous chapter.
  const first = await call('/api/fanqieRank/chapter', {id: BOOK_ID}, {offline: true});
  assert.equal(first.sent.n, 0);
  assert.equal(first.sent.prev, null);
  assert.equal(first.sent.next, 1);
  assert.equal(first.sent.text, '首章正文');
});

test('chapter: validates id/n, rejects locked and out-of-range, offline misses fail closed', async t => {
  const fetchMock = mockFetch(t, []);
  const store = memStore();
  store.put('fqMeta', `book:${BOOK_ID}`, {meta: metaWithChapters(), at: META_AT});
  const {call} = makeHandler(store);

  const badId = await call('/api/fanqieRank/chapter', {id: 'abc', n: '0'});
  assert.equal(badId.sends, 0);
  assert.match(badId.failed.message, /番茄书号/);
  for (const params of [{id: BOOK_ID, n: '9999999'}, {id: BOOK_ID, n: '-1'}, {id: BOOK_ID, n: 'abc'}, {id: BOOK_ID, n: '1.5'}]) {
    const bad = await call('/api/fanqieRank/chapter', params);
    assert.equal(bad.sends, 0, JSON.stringify(params));
    assert.equal(bad.failed.status, 400);
    // 9999999 is a well-formed but huge index: rejected before any meta/fetch work; the rest fail format validation.
    assert.match(bad.failed.message, /章节序号/);
  }

  const offline = await call('/api/fanqieRank/chapter', {id: BOOK_ID, n: '0'}, {offline: true});
  assert.deepEqual(offline.failed, {message: '请先关闭页面离线', status: 400});
  assert.equal(fetchMock.mock.callCount(), 0);

  const locked = await call('/api/fanqieRank/chapter', {id: BOOK_ID, n: '1'});
  assert.equal(locked.sends, 0);
  assert.deepEqual(locked.failed, {message: '该章节不在公开免费范围或字体格式已变化', status: 400});

  const outOfRange = await call('/api/fanqieRank/chapter', {id: BOOK_ID, n: '9'});
  assert.equal(outOfRange.sends, 0);
  assert.match(outOfRange.failed.message, /章节序号超出范围（0–2）/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('chapter: cache miss fetches one chapter, decodes body, strips promo tail and caches it', async t => {
  const itemId = '7000000000000000011';
  const visible = '<p>第一段正文</p><p>第二段正文</p>';
  let readerCalls = 0;
  const fetchMock = mockFetch(t, [['fanqienovel.com/reader/' + itemId, async () => {
    readerCalls++;
    return new Response(chapterHtml({itemId, visible, content: `${visible}<p class="tt-novel-speak">首发推广</p>`}), {status: 200});
  }]]);
  const store = memStore();
  store.put('fqMeta', `book:${BOOK_ID}`, {meta: metaWithChapters(), at: META_AT});
  const {call} = makeHandler(store);

  const first = await call('/api/fanqieRank/chapter', {id: BOOK_ID, n: '0'});
  assert.equal(first.failed, null);
  assert.equal(first.sends, 1);
  assert.deepEqual(first.sent, {
    id: BOOK_ID, n: 0, total: 3, title: '第1章 她叫池茉', prev: null, next: 1,
    text: '第一段正文\n第二段正文', chars: 11,
  });
  assert.ok(!first.sent.text.includes('首发推广'));
  assert.equal(readerCalls, 1);
  const cached = store.get('fqChapter', `${BOOK_ID}:0`);
  assert.equal(cached.title, '第1章 她叫池茉');
  assert.equal(cached.text, '第一段正文\n第二段正文');
  assert.equal(cached.total, 3);
  assert.equal(typeof cached.at, 'string');

  // Second read is a cache hit; even offline it neither fetches nor re-decodes.
  const again = await call('/api/fanqieRank/chapter', {id: BOOK_ID, n: '0'}, {offline: true});
  assert.equal(again.sent.cached, true);
  assert.equal(again.sent.text, first.sent.text);
  assert.equal(readerCalls, 1);
  // The book page was never fetched because the cached meta was fresh.
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('chapter: tampered page, promo-only mismatch and wrong itemId are rejected with a Chinese error', async t => {
  const itemId = '7000000000000000013';
  let mode = 'tamper';
  const fetchMock = mockFetch(t, [['fanqienovel.com/reader/' + itemId, async () => {
    const visible = '<p>可见正文</p>';
    if (mode === 'tamper') return new Response(chapterHtml({itemId, visible, content: '<p>状态里不同的正文</p>'}), {status: 200});
    if (mode === 'promo') return new Response(chapterHtml({itemId, visible, content: `${visible}<p class="tt-novel-speak">推广</p><p>夹带正文</p>`}), {status: 200});
    if (mode === 'pay') return new Response(chapterHtml({itemId, visible, overrides: {needPay: 1}}), {status: 200});
    return new Response(chapterHtml({itemId: '7000000000000000099', visible}), {status: 200});
  }]]);
  const store = memStore();
  store.put('fqMeta', `book:${BOOK_ID}`, {meta: metaWithChapters(), at: META_AT});
  const {call} = makeHandler(store);

  for (const next of ['tamper', 'promo', 'pay', 'wrong-id']) {
    mode = next;
    const result = await call('/api/fanqieRank/chapter', {id: BOOK_ID, n: '2'});
    assert.equal(result.sends, 0, next);
    assert.deepEqual(result.failed, {message: '该章节不在公开免费范围或字体格式已变化', status: 400}, next);
    assert.equal(store.get('fqChapter', `${BOOK_ID}:2`), null, next);
  }
  assert.equal(fetchMock.mock.callCount(), 4);
});

// ---- dispatch ----------------------------------------------------------------

test('handle returns true only for /api/fanqieRank routes and 404s unknown ones', async t => {
  const fetchMock = mockFetch(t, []);
  const {handler, call} = makeHandler(memStore());
  assert.equal(await handler.handle({p: '/api/fanqie', q: new URLSearchParams(), send() {}, fail() {}}), false);
  assert.equal(await handler.handle({p: '/api/fanqieRankX', q: new URLSearchParams(), send() {}, fail() {}}), false);
  const unknown = await call('/api/fanqieRank/nope');
  assert.equal(unknown.handled, true);
  assert.deepEqual(unknown.failed, {message: '未找到', status: 404});
  const root = await call('/api/fanqieRank');
  assert.equal(root.handled, true);
  assert.deepEqual(root.failed, {message: '未找到', status: 404});
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.throws(() => createFanqieRank(), /存储对象 s/);
});
