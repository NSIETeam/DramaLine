// Public book HTML only. Never execute the site's scripts or reuse cookies.

// The SSR state is a JS object literal; a few pages contain bare `undefined`
// values (`"description":undefined`) that are not valid JSON. Replace only bare
// `undefined` tokens outside strings, then parse as JSON. Used only for
// extracting `window.__INITIAL_STATE__`; chapter text validation stays strict
// in public-text.mjs.
export function safeJson(raw) {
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

export async function getBookMeta(id) {
  if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new TypeError('番茄书籍 ID 必须为纯数字字符串');
  const source = `https://fanqienovel.com/page/${id}`;
  const response = await fetch(source, {credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error(`番茄书页请求失败：HTTP ${response.status}`);
  const html = await response.text();
  const state = html.match(/window\.__INITIAL_STATE__\s*=\s*([^<]*)<\/script>/i)?.[1];
  let page;try {page = JSON.parse(safeJson(state.slice(0, state.lastIndexOf('};') + 1))).page;} catch {
    throw new Error('番茄公开书页数据缺失或格式已变更');
  }
  if (page?.bookId !== id || typeof page.bookName !== 'string' || !page.bookName.trim()) throw new Error('未找到对应的番茄公开书籍');
  let category = '';
  try {const tags = JSON.parse(page.categoryV2);const main = tags.find(t => t.MainCategory === true);if (typeof main?.Name === 'string') category = main.Name.trim().slice(0,50);} catch {}
  const volumes = Array.isArray(page.chapterListWithVolume) ? page.chapterListWithVolume : [];
  const chapters = volumes.flat().map((c,i) => ({
    itemId: String(c.itemId ?? ''), title: String(c.title ?? `第${i+1}章`).slice(0,120),
    order: Number(c.realChapterOrder) || i + 1,
    locked: !!(c.needPay || c.isChapterLock || c.isPaidPublication || c.isPaidStory),
  })).filter(c => /^\d{8,22}$/.test(c.itemId));
  const value = Number.isSafeInteger(page.readCount) && page.readCount >= 0 ? page.readCount : null;
  // Raw abstract (PUA glyphs are decoded by the caller); only exposed when present.
  const abstract = typeof page.abstract === 'string' && page.abstract.trim() ? page.abstract : '';
  return {id, title: page.bookName.trim(), author: typeof page.author === 'string' ? page.author.trim() : '',
    ...(category ? {category} : {}), ...(abstract ? {abstract} : {}), readers: null, metric: '阅读数（readCount）', value, source, chapters};
}
export async function getBook(id) {
  // Keep getBook's historical shape (no chapters/abstract); rank/book UI uses getBookMeta directly.
  const {chapters, abstract, ...rest} = await getBookMeta(id);
  return rest;
}
export async function getChapterHtml(itemId) {
  if (typeof itemId !== 'string' || !/^\d{8,22}$/.test(itemId)) throw new TypeError('章节号无效');
  const r = await fetch(`https://fanqienovel.com/reader/${itemId}`, {credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!r.ok) throw new Error(`章节页请求失败：HTTP ${r.status}`);
  return await r.text();
}
