// Fanqie public rank + public chapter reading for the local workbench.
// - Rank pages: SSR HTML (`window.__INITIAL_STATE__`) is parsed for categories and
//   as a fallback; pagination comes from the site's own `/api/rank/category/list`
//   endpoint (the one the rank page calls when scrolling), which supports
//   offset/limit and can return a whole 100-book ranking in one response.
// - Chapters: only public/free chapters are read; text is decoded and verified by
//   public-text.mjs (canonical id, pay/lock flags, visible body, font sha256).
import {readFileSync} from 'node:fs';
import {getBookMeta, getChapterHtml} from './fanqie.mjs';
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

// The SSR state is a JS object literal; a few pages contain bare `undefined`
// values (`"rankVersion":undefined`) that are not valid JSON. Replace only bare
// `undefined` tokens outside strings, then parse as JSON.
function safeJson(raw) {
  let out = '';
  for (let i = 0; i < raw.length;) {
    if (raw[i] === '"') {
      let j = i + 1;
      while (j < raw.length) {
        if (raw[j] === '\\') { j += 2; continue; }
        if (raw[j] === '"') { j++; break; }
        j++;
      }
      out += raw.slice(i, j);
      i = j;
      continue;
    }
    if (raw.startsWith('undefined', i) && !/[A-Za-z0-9_$]/.test(raw[i - 1] ?? '') && !/[A-Za-z0-9_$]/.test(raw[i + 9] ?? '')) {
      out += 'null';
      i += 9;
      continue;
    }
    out += raw[i++];
  }
  return out;
}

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

// The rank API has no tag field; many abstracts open with a bracketed tag list
// such as 【甜宠+爽文+...】. Extract that leading bracket as tags, dropping
// long author notes like 【欢迎投资，评分正在火速上涨中！】 (not real tags).
function extractTags(abstract) {
  const m = abstract.match(/^\s*[【\[]([^】\]]{1,120})[】\]]/);
  if (!m) return [];
  const inner = m[1].trim();
  const parts = inner.split(/[+＋|｜、/／]/).map(t => t.trim()).filter(t => t && t.length <= 14);
  // No tag separator + sentence punctuation means it is an author note, not tags.
  if (parts.length <= 1 && /[，,。！？!?；;]/.test(inner)) return [];
  return [...new Set(parts)].slice(0, 10);
}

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
  return {
    book: {
      rank: intOf(item.currentPos) ?? index + 1,
      id,
      name: name.text,
      author: author.text,
      abstract: abstract.text,
      tags: extractTags(abstract.text),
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
    };
  }

  async function bookPayload(q, offline) {
    if (offline) throw new Fail('请先关闭页面离线');
    const id = String(q.get('id') ?? '').trim();
    if (!/^\d{8,22}$/.test(id)) throw new Fail('请提供有效的番茄书号（8–22 位数字）');
    let meta;
    try { meta = await loadMeta(id); }
    catch { throw new Fail('未取得番茄公开书目，请核对书号或稍后再试。'); }
    return {
      id: meta.id,
      title: meta.title,
      author: meta.author,
      category: meta.category || '',
      value: meta.value,
      metric: meta.metric,
      chapters: meta.chapters.map((c, i) => ({n: i, itemId: c.itemId, title: c.title, locked: c.locked})),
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
