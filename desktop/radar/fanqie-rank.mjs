// Fanqie public rank + public chapter reading for the local workbench.
// - Rank pages: SSR HTML (`window.__INITIAL_STATE__`) is parsed for categories and
//   as a fallback; pagination comes from the site's own `/api/rank/category/list`
//   endpoint (the one the rank page calls when scrolling), which supports
//   offset/limit and can return a whole 100-book ranking in one response.
// - Chapters: only public/free chapters are read; text is decoded and verified by
//   public-text.mjs (canonical id, pay/lock flags, visible body, font sha256).
import {readFileSync} from 'node:fs';
import {getBookMeta, getChapterHtml, safeJson} from './fanqie.mjs';
import {readPublicText} from './public-text.mjs';

const ORIGIN = 'https://fanqienovel.com';
const RANK_API = `${ORIGIN}/api/rank/category/list`;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const HTML_HEADERS = {'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'zh-CN,zh;q=0.9'};
const JSON_HEADERS = {'user-agent': UA, accept: 'application/json, text/plain, */*', 'accept-language': 'zh-CN,zh;q=0.9', referer: `${ORIGIN}/rank`};
const RANK_GENDER = {male: 1, female: 0};
const RANK_MOLDS = {'1': 1, read: 1, '2': 2, new: 2};
const RANK_NAMES = {1: '阅读榜', 2: '新书榜'};
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const CATEGORY_TTL = 7 * 24 * 3600 * 1000;
const META_TTL = 30 * 60 * 1000;
const MAX_CHAPTER_CHARS = 100000;
const {mapping} = JSON.parse(readFileSync(new URL('./public-font.json', import.meta.url), 'utf8'));

class Fail extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const intOf = value => {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^\d{1,12}$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
};

// Decode Fanqie PUA obfuscated glyphs with the verified mapping. Unknown glyphs
// are never invented: they are kept as-is and counted.
export function decodePua(input) {
  if (typeof input !== 'string' || !input) return {text: '', unknown: 0, unknownChars: []};
  let unknown = 0;
  const unknownChars = new Set();
  const text = input.replace(/\p{Co}/gu, glyph => {
    if (Object.hasOwn(mapping, glyph)) return mapping[glyph];
    unknown++;
    unknownChars.add(glyph);
    return glyph;
  });
  return {text, unknown, unknownChars: [...unknownChars]};
}

// safeJson (tolerating bare `undefined` in SSR state) lives in fanqie.mjs so
// both the rank pages and public book pages share the exact same parser.

function stateOf(html) {
  if (typeof html !== 'string') return null;
  const raw = html.match(/window\.__INITIAL_STATE__\s*=\s*([^<]*)<\/script>/)?.[1];
  if (!raw) return null;
  try { return JSON.parse(safeJson(raw.slice(0, raw.lastIndexOf('};') + 1))); } catch { return null; }
}

function normalizeCategories(raw) {
  const pick = list => (Array.isArray(list) ? list : []).map(item => {
    if (!item || typeof item !== 'object') return null;
    const id = String(item.id ?? '').trim();
    const name = decodePua(typeof item.name === 'string' ? item.name : '').text.trim();
    return /^\d{1,6}$/.test(id) && name ? {id, name} : null;
  }).filter(Boolean);
  return {male: pick(raw?.male), female: pick(raw?.female)};
}

// The rank API has no official tag field; many abstracts open with bracketed
// tag lists or author notes such as 【甜宠+爽文】 / 【评分刚出，会慢慢涨哦～】.
// Extraction is heuristic, derived only from `abstract` (never from the site):
//  - scan every bracketed block (【】/［］/[]/「」, up to 14), not just the first;
//  - split on +＋|｜、/／➕ and drop obvious author notes / ratings / votes /
//    group invites / word-count / serialization / copyright notes;
//  - x/X/×/&/vs/and/* joins: short trope chains (≥3) become separate tags;
//    two-person CP descriptions (A×B) go to `cpNote`, never into `tags`;
//  - a length cap only applies to single segments without separators (author
//    notes); parts that came from a separated list may be longer than 14 chars.
// `tags` stays a de-duplicated string array, capped at 8 per book.
const TAG_SEP = /[+＋|｜、/／➕]/;
const CP_SEP = /\s*(?:(?:[xX×&*])|✖\uFE0F?|(?<![A-Za-z])(?:vs|and)(?![A-Za-z]))\s*/i;
const TAG_NOTE_RE = /评分|开分|刚出|会涨|涨哦|求票|月票|推荐票|求收藏|求评论|求打赏|打赏|催更|加更|日更|更新|书友群|读者群|QQ群|微信群|群号|企鹅群|完结|万字|连载|入V|签约|新书|新文|预收|预售|预约|排雷|避雷|慎入|勿入|不喜勿喷|不喜勿入|介意|感谢|谢谢|鞠躬|作者|简介|文案|又名|改编|短剧|漫剧|有声|听书|实体书|出版|版权|已上线|上线|演播|纯属虚构|虚构|灵感|参考|科普|干货|知识|分享|讨论|交流|慎点|慎读|正文完|番外|彩蛋|上架|开文|存稿|弃文|爆更|打卡|指南|小剧场|注：|注:|食用|阅读|作话|作者有话说|题外话|请勿|博君|仅供|纯手搓|手搓|无AI|非AI|入坑|不亏|安利|强推|力荐|推文|书单|同人|漫改|广播剧|影视|预告|已完结/;
const TAG_PUNCT_RE = /[，,。！？!?；;：:]/;
const TAG_SENTENCE_SEP = /[，,。；;]/;
const TAG_PERSONA_RE = /(?:男主|女主|男配|女配|太子爷|太子|王爷|帝王|皇帝|权臣|世子|少爷|小姐|大小姐|千金|小寡妇|寡妇|大佬|总裁|老板|医生|律师|教授|同学|上司|特助|秘书|保镖|军官|首长|将军|首富|美人|小白花|乖乖女|作精|反派|糙汉|妹宝|姐姐|哥哥|弟弟|妹妹|养女|权贵|小狼狗|小奶狗|娇妻|宠妃|王妃|丞相|首辅|督军|厂长|知青|村长|宫女|丫鬟|殿下|公主|皇子|侯爷|夫人|太太|老公|老婆|男友|女友|前夫|前妻|闺蜜|小叔|大叔|竹马|青梅|校草|校花|学霸|学神|影帝|影后|明星|主播|厨师|司机|管家|师父|师尊|徒弟|师兄|师姐|师弟|师妹|魔尊|仙尊|妖王|鬼王|神医|毒医|杀手|刺客|佣兵|兵王|战神|赘婿|女婿|儿媳|婆婆|公公|岳母|岳父|继母|继父|后妈|后爸|奶爸|宝妈|萌宝|崽崽|团子|小包子)/;
const TAG_BRACKET_RE = /【([^】]{1,120})】|［([^］]{1,120})］|\[([^\]]{1,120})\]|「([^」]{1,120})」/g;
const cleanTag = s => s.replace(/^[\s"'“”‘’]+|[\s"'“”‘’。！!～~、，,;；]+$/g, '').trim();
const stripTrailingParen = s => s.replace(/[（(][^）)]{1,40}[）)]\s*$/g, '').trim();
const looksLikeTagNote = s => !s || TAG_NOTE_RE.test(s) || /[《》]/.test(s);
const cpHead = s => {const cleaned = stripTrailingParen(s); return (cleaned.split(TAG_SENTENCE_SEP)[0] || s).trim()};

function collectCp(raw, add, cpNotes) {
  const cp = raw.split(CP_SEP).map(s => cleanTag(s)).filter(Boolean);
  if (cp.length < 2) {
    const one = cp[0] && cleanTag(stripTrailingParen(cp[0]));
    if (one && !looksLikeTagNote(one) && one.length <= 24) add(one);
    return;
  }
  // Trope chains such as 强取豪夺x追妻火葬场x暧昧拉扯 → separate tags.
  if (cp.length >= 3 && cp.every(x => x.length <= 10 && !TAG_PUNCT_RE.test(x) && !looksLikeTagNote(x))) {
    for (const x of cp) add(x);
    return;
  }
  // A×B character pair: keep as CP note, never mislabel it as a genre tag.
  const clean = cp.map(x => cpHead(x)).filter(Boolean);
  if (clean.length >= 2) cpNotes.push(clean.join('×'));
}

export function extractTagInfo(abstract) {
  if (typeof abstract !== 'string' || !abstract) return {tags: [], cpNote: ''};
  const tags = [], cpNotes = [];
  const add = t => { const c = cleanTag(t); if (c && !tags.includes(c)) tags.push(c); };
  let blocks = 0;
  for (const m of abstract.matchAll(TAG_BRACKET_RE)) {
    if (++blocks > 14) break;
    const inner = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (!inner) continue;
    // Long narrative / author paragraphs are not tag lists.
    if (inner.length > 80 && /[。；;]/.test(inner)) continue;
    const rawParts = inner.split(TAG_SEP).map(x => x.trim()).filter(Boolean);
    // Body-text emphasis brackets (【心仪榜】/【小剧场】) usually appear after the
    // leading tag area; only accept grouped tag/CP blocks there.
    if (m.index > 150 && (rawParts.length < 2 || TAG_PUNCT_RE.test(inner) || inner.length > 40)) continue;
    if (rawParts.length === 1) {
      const part = rawParts[0];
      if (CP_SEP.test(part)) { collectCp(part, add, cpNotes); continue; }
      const cleaned = cleanTag(stripTrailingParen(part));
      if (!cleaned || looksLikeTagNote(cleaned) || TAG_PUNCT_RE.test(cleaned) || cleaned.length > 14) continue;
      add(cleaned);
      continue;
    }
    // Two persona phrases joined by + (正（闷）经（骚）男主＋微病娇软萌女主) describe a CP pair.
    if (rawParts.length === 2 && rawParts.every(x => TAG_PERSONA_RE.test(x)) && rawParts.every(x => x.length <= 18) && !rawParts.some(x => looksLikeTagNote(x))) {
      const cp = rawParts.map(x => cpHead(x)).filter(Boolean);
      if (cp.length >= 2) cpNotes.push(cp.join('×'));
      continue;
    }
    for (const raw of rawParts) {
      const part = raw.trim();
      if (!part) continue;
      if (CP_SEP.test(part)) { collectCp(part, add, cpNotes); continue; }
      const cleaned = cleanTag(stripTrailingParen(part));
      if (!cleaned || looksLikeTagNote(cleaned) || TAG_PUNCT_RE.test(cleaned) || cleaned.length > 24) continue;
      add(cleaned);
    }
  }
  return {tags: tags.slice(0, 8), cpNote: [...new Set(cpNotes)].slice(0, 4).join('；')};
}

export function extractTags(abstract) { return extractTagInfo(abstract).tags; }

function normalizeBook(item, index) {
  const id = String(item?.bookId ?? '').trim();
  if (!/^\d{8,22}$/.test(id)) return null;
  const name = decodePua(typeof item.bookName === 'string' ? item.bookName : '');
  const author = decodePua(typeof item.author === 'string' ? item.author : '');
  const abstract = decodePua(typeof item.abstract === 'string' ? item.abstract : '');
  const lastChapterTitle = decodePua(typeof item.lastChapterTitle === 'string' ? item.lastChapterTitle : '');
  const unknownGlyphs = name.unknown + author.unknown + abstract.unknown + lastChapterTitle.unknown;
  const readCount = intOf(item.read_count) ?? intOf(item.readCount);
  const cover = typeof item.thumbUri === 'string' && /^https:\/\//.test(item.thumbUri) ? item.thumbUri : '';
  const tagInfo = extractTagInfo(abstract.text);
  return {
    book: {
      rank: intOf(item.currentPos) ?? index + 1,
      id,
      name: name.text,
      author: author.text,
      abstract: abstract.text,
      tags: tagInfo.tags,
      ...(tagInfo.cpNote ? {cpNote: tagInfo.cpNote} : {}),
      tagsSource: 'abstract',
      readCount,
      wordNumber: intOf(item.wordNumber),
      cover,
      lastChapterTitle: lastChapterTitle.text,
    },
    unknownGlyphs,
  };
}

function buildBooks(list) {
  const books = [];
  let unknownGlyphs = 0;
  for (const [i, item] of (Array.isArray(list) ? list : []).entries()) {
    const built = normalizeBook(item, i);
    if (!built) continue;
    books.push(built.book);
    unknownGlyphs += built.unknownGlyphs;
  }
  return {books, unknownGlyphs};
}

// Pure parser for the rank page HTML (window.__INITIAL_STATE__.rank).
// Used by tests, category loading and as a page-1 fallback when the rank API fails.
export function parseRankState(html) {
  const state = stateOf(html);
  const rank = state?.rank;
  if (!rank || !Array.isArray(rank.book_list)) throw new Error('榜单页面数据缺失或格式已变更');
  const {books, unknownGlyphs} = buildBooks(rank.book_list);
  const categories = normalizeCategories(rank.rankCategoryTypeList);
  return {
    books,
    total: intOf(rank.total_num) ?? books.length,
    page: intOf(rank.defaultPage) ?? 1,
    rankVersion: typeof rank.rankVersion === 'string' ? rank.rankVersion : '',
    rankTypeText: decodePua(typeof rank.rankTypeText === 'string' ? rank.rankTypeText : '').text,
    categories,
    unknownGlyphs,
  };
}

export function createFanqieRank({s, dir} = {}) {
  if (!s || typeof s.get !== 'function' || typeof s.put !== 'function') throw new TypeError('createFanqieRank 需要存储对象 s');
  let queue = Promise.resolve();

  // One public chapter fetch at a time per server; cache hits never queue.
  function serial(task) {
    const run = queue.then(task, task);
    queue = run.then(() => {}, () => {});
    return run;
  }

  async function fetchHtml(url) {
    const response = await fetch(url, {headers: HTML_HEADERS, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  }

  async function fetchRankApi({gender, category, rankMold, page, size}) {
    const url = new URL(RANK_API);
    const params = {
      app_id: '2503', rank_list_type: '3',
      offset: String((page - 1) * size), limit: String(size),
      category_id: category, rank_version: '',
      gender: String(RANK_GENDER[gender]), rankMold: String(rankMold),
    };
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const headers = {...JSON_HEADERS, referer: `${ORIGIN}/rank/${RANK_GENDER[gender]}_${rankMold}_${category}`};
    const response = await fetch(url, {headers, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (payload?.code !== 0 || !payload.data || !Array.isArray(payload.data.book_list)) throw new Error('榜单接口返回异常');
    return payload.data;
  }

  async function fetchRankPage({gender, category, rankMold}) {
    return await fetchHtml(`${ORIGIN}/rank/${RANK_GENDER[gender]}_${rankMold}_${category}`);
  }

  const validCategories = cached => !!cached && Array.isArray(cached.male) && Array.isArray(cached.female) &&
    (cached.male.length + cached.female.length > 0);

  async function loadCategories({offline = false} = {}) {
    const cached = s.get('fqMeta', 'categories');
    const fresh = validCategories(cached) && Date.now() - Date.parse(cached.at ?? 0) < CATEGORY_TTL;
    if (fresh) return cached;
    if (offline) {
      if (validCategories(cached)) return cached;
      throw new Fail('请先关闭页面离线');
    }
    try {
      const parsed = parseRankState(await fetchHtml(`${ORIGIN}/rank`));
      if (!validCategories(parsed.categories)) throw new Error('分类数据为空');
      const value = {male: parsed.categories.male, female: parsed.categories.female, at: new Date().toISOString()};
      s.put('fqMeta', 'categories', value);
      return value;
    } catch (e) {
      if (validCategories(cached)) return cached;
      throw e;
    }
  }

  async function categoriesPayload(offline) {
    try {
      const categories = await loadCategories({offline});
      return {male: categories.male, female: categories.female};
    } catch (e) {
      if (e instanceof Fail) throw e;
      throw new Fail('榜单分类暂时无法读取，请稍后再试');
    }
  }

  async function loadMeta(id, {offline = false} = {}) {
    const cached = s.get('fqMeta', `book:${id}`);
    const fresh = cached?.meta && Date.now() - Date.parse(cached.at ?? 0) < META_TTL;
    if (fresh) return cached.meta;
    if (offline) {
      if (cached?.meta) return cached.meta;
      throw new Fail('请先关闭页面离线');
    }
    try {
      const meta = await getBookMeta(id);
      s.put('fqMeta', `book:${id}`, {meta, at: new Date().toISOString()});
      return meta;
    } catch (e) {
      if (cached?.meta) return cached.meta;
      throw e;
    }
  }

  async function listPayload(q, offline) {
    if (offline) throw new Fail('请先关闭页面离线');
    const gender = (q.get('gender') || 'male').trim();
    if (!Object.hasOwn(RANK_GENDER, gender)) throw new Fail('gender 参数无效，应为 male 或 female');
    const rawRank = (q.get('rank') || '1').trim();
    const rankMold = RANK_MOLDS[rawRank];
    if (!rankMold) throw new Fail('rank 参数无效，应为 1（阅读榜）或 2（新书榜）');
    const pageRaw = (q.get('page') ?? '1').trim();
    if (!/^\d{1,3}$/.test(pageRaw) || Number(pageRaw) < 1) throw new Fail('page 参数无效，应为从 1 开始的整数');
    const page = Number(pageRaw);
    const sizeRaw = (q.get('size') ?? q.get('limit') ?? String(DEFAULT_PAGE_SIZE)).trim();
    if (!/^\d{1,3}$/.test(sizeRaw) || Number(sizeRaw) < 1 || Number(sizeRaw) > MAX_PAGE_SIZE) throw new Fail(`size 参数无效，应为 1–${MAX_PAGE_SIZE}`);
    const size = Number(sizeRaw);

    let categories;
    try { categories = await categoriesPayload(false); }
    catch (e) { throw e instanceof Fail ? e : new Fail('榜单分类暂时无法读取，请稍后再试'); }
    const list = categories[gender];
    if (!list.length) throw new Fail('该性别暂无可用榜单分类');
    let category = (q.get('category') || '').trim();
    if (!category) category = list[0].id;
    if (!/^\d{1,6}$/.test(category)) throw new Fail('category 参数无效');
    const picked = list.find(c => c.id === category);
    if (!picked) throw new Fail('分类不存在或不属于所选性别');

    let books = [], total = 0, unknownGlyphs = 0, pageSize = size, source = 'api';
    let apiData = null;
    try { apiData = await fetchRankApi({gender, category, rankMold, page, size}); } catch { apiData = null; }

    if (apiData) {
      const built = buildBooks(apiData.book_list);
      books = built.books;
      unknownGlyphs = built.unknownGlyphs;
      total = intOf(apiData.total_num) ?? books.length;
      if (total > 0 && page > Math.ceil(total / pageSize)) throw new Fail(`页码超出范围（共 ${Math.ceil(total / pageSize)} 页）`);
    } else {
      // Fallback: SSR page only contains the first 10 books, so it can only answer page 1.
      if (page !== 1) throw new Fail('榜单翻页读取失败，请稍后再试');
      let parsed;
      try { parsed = parseRankState(await fetchRankPage({gender, category, rankMold})); }
      catch { throw new Fail('榜单暂时无法读取，请稍后再试'); }
      books = parsed.books;
      unknownGlyphs = parsed.unknownGlyphs;
      total = parsed.total || books.length;
      // The SSR rank page only renders the first 10 books; its page size is 10.
      pageSize = 10;
      source = 'page';
    }

    return {
      gender, category, categoryName: picked.name,
      rank: rankMold, rankName: RANK_NAMES[rankMold],
      page, pageSize, pages: total > 0 ? Math.ceil(total / pageSize) : 0,
      total, books, unknownGlyphs, source,
      tagsSource: 'abstract', tagsNote: '简介启发式，非官网标签',
    };
  }

  async function bookPayload(q, offline) {
    if (offline) throw new Fail('请先关闭页面离线');
    const id = String(q.get('id') ?? '').trim();
    if (!/^\d{8,22}$/.test(id)) throw new Fail('请提供有效的番茄书号（8–22 位数字）');
    let meta;
    try { meta = await loadMeta(id); }
    catch { throw new Fail('未取得番茄公开书目，请核对书号或稍后再试。'); }
    // Tags are heuristic only: extracted from the public abstract, never the site's official tags.
    // getBookMeta exposes the raw abstract; decode PUA glyphs before extraction so tags stay clean.
    const tagInfo = typeof meta.abstract === 'string' && meta.abstract ? extractTagInfo(decodePua(meta.abstract).text) : {tags: [], cpNote: ''};
    return {
      id: meta.id,
      title: meta.title,
      author: meta.author,
      category: meta.category || '',
      value: meta.value,
      metric: meta.metric,
      chapters: meta.chapters.map((c, i) => ({n: i, itemId: c.itemId, title: c.title, locked: c.locked})),
      tags: tagInfo.tags,
      ...(tagInfo.cpNote ? {cpNote: tagInfo.cpNote} : {}),
      tagsSource: 'abstract',
      tagsNote: '简介启发式，非官网标签',
    };
  }

  function cachedChapter(id, n) {
    const c = s.get('fqChapter', `${id}:${n}`);
    if (!c || typeof c.text !== 'string' || !c.text) return null;
    const meta = s.get('fqMeta', `book:${id}`)?.meta;
    const total = Number.isInteger(c.total) ? c.total : (Array.isArray(meta?.chapters) ? meta.chapters.length : 0);
    if (!total || n >= total) return null;
    const title = typeof c.title === 'string' && c.title ? c.title : (meta?.chapters?.[n]?.title || `第${n + 1}章`);
    return {id, n, total, title, prev: n > 0 ? n - 1 : null, next: n + 1 < total ? n + 1 : null,
      text: c.text, chars: c.text.length, cached: true};
  }

  const unavailable = () => new Fail('该章节不在公开免费范围或字体格式已变化');

  async function chapterPayload(q, offline) {
    const id = String(q.get('id') ?? '').trim();
    if (!/^\d{8,22}$/.test(id)) throw new Fail('请提供有效的番茄书号（8–22 位数字）');
    const nRaw = String(q.get('n') ?? '0').trim();
    if (!/^\d{1,6}$/.test(nRaw)) throw new Fail('章节序号 n 无效，应为从 0 开始的整数');
    const n = Number(nRaw);
    const hit = cachedChapter(id, n);
    if (hit) return hit;
    if (offline) throw new Fail('请先关闭页面离线');
    return await serial(async () => {
      const again = cachedChapter(id, n);
      if (again) return again;
      let meta;
      try { meta = await loadMeta(id); }
      catch { throw new Fail('未取得番茄公开目录，请核对书号或稍后再试。'); }
      const total = meta.chapters.length;
      if (!total || n >= total) throw new Fail(`章节序号超出范围（0–${Math.max(0, total - 1)}）`);
      const c = meta.chapters[n];
      if (c.locked) throw unavailable();
      let text;
      try {
        const html = await getChapterHtml(c.itemId);
        // The fetched page must be the exact chapter listed in the table of contents.
        if (!html.includes(`href="https://fanqienovel.com/reader/${c.itemId}"`)) throw unavailable();
        text = await readPublicText(html);
      } catch { throw unavailable(); }
      if (!text || text.length > MAX_CHAPTER_CHARS) throw unavailable();
      const at = new Date().toISOString();
      s.put('fqChapter', `${id}:${n}`, {title: c.title, text, at, total});
      return {id, n, total, title: c.title, prev: n > 0 ? n - 1 : null,
        next: n + 1 < total ? n + 1 : null, text, chars: text.length};
    });
  }

  return {
    async handle({req, res, p, q, body, send, fail, offline} = {}) {
      if (typeof p !== 'string' || !(p === '/api/fanqieRank' || p.startsWith('/api/fanqieRank/'))) return false;
      const off = offline === true || offline === 1 || (typeof q?.get === 'function' && q.get('offline') === '1');
      try {
        let payload;
        if (p === '/api/fanqieRank/categories') payload = await categoriesPayload(off);
        else if (p === '/api/fanqieRank/list') payload = await listPayload(q, off);
        else if (p === '/api/fanqieRank/book') payload = await bookPayload(q, off);
        else if (p === '/api/fanqieRank/chapter') payload = await chapterPayload(q, off);
        else throw new Fail('未找到', 404);
        send(payload);
        return true;
      } catch (e) {
        if (e instanceof Fail) { fail(e.message, e.status); return true; }
        fail('番茄榜单服务暂不可用，请稍后再试', 503);
        return true;
      }
    },
  };
}
