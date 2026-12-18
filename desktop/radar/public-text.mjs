import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

// Exact CFF outline matches to Source Han Sans SC Normal, tied to one OTF.
const {sha256, mapping} = JSON.parse(readFileSync(new URL('./public-font.json', import.meta.url), 'utf8'));
const unavailable = () => new Error('无法确认该章节为公开免费、完整可读的番茄正文');
const fontError = () => new Error('公开章节字体或字形未通过验证');
const entities = {amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' '};

// Fanqie's own reader (muye bundle) strips exactly this trailing paragraph from
// chapterData.content before rendering: `/<p class="tt-novel-speak">([\s\S]*?)<\/p>/`.
// It is a promo/author-note tail that is never part of the visible body, so a
// chapter may only differ from the visible paragraphs by trailing paragraphs of
// this exact class. Anything else is still a hard mismatch.
// A promo paragraph must be a leaf paragraph (plain text, no nested tags or
// closing </p>), and must be the last thing in content; nothing after it is
// ever tolerated.
const PROMO_TAIL = /<p class="tt-novel-speak"[^>]*>[^<]*<\/p>\s*$/;

function stripPromo(content) {
  let out = content;
  while (PROMO_TAIL.test(out)) out = out.replace(PROMO_TAIL, '');
  return out;
}

function decode(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (_, key) => {
    if (Object.hasOwn(entities, key)) return entities[key];
    if (!key.startsWith('#')) throw unavailable();
    const code = Number(key.slice(1).replace(/^x/i, '0x'));
    if (!Number.isInteger(code) || code > 0x10ffff) throw unavailable();
    return String.fromCodePoint(code);
  });
}

async function verifyFont(html) {
  const family = html.match(/<div class="muye-reader-box [^"]*" style="font-family:([\w-]+),/)?.[1];
  if (!family) throw fontError();
  const faces = [...html.matchAll(/<style>([^<]*)<\/style>/g)]
    .flatMap(style => [...style[1].matchAll(/@font-face\s*\{([^{}]+)\}/g)])
    .map(m => m[1]).filter(css => css.startsWith(`font-family:${family};`) && css.includes(';font-weight:400;'));
  const urls = faces[0]?.matchAll(/url\((https:\/\/lf3-awef\.bytetos\.com\/obj\/awesome-font\/c\/[a-f0-9]+\.otf)\)/g);
  const matches = Array.from(urls ?? []);
  if (faces.length !== 1 || matches.length !== 1) throw fontError();
  const response = await fetch(matches[0][1], {credentials:'omit', redirect:'error', signal:AbortSignal.timeout(8000)});
  if (!response.ok || response.redirected || !response.body) throw fontError();
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 128 * 1024) throw fontError();
    hash.update(chunk);
  }
  if (hash.digest('hex') !== sha256) throw fontError();
}

// Caller fetches official HTTPS reader HTML without credentials or redirects.
// State is used only to validate the visible paragraphs, never as a fallback.
export async function readPublicText(html) {
  if (typeof html !== 'string') throw unavailable();
  const id = html.match(/<link rel="canonical" href="https:\/\/fanqienovel\.com\/reader\/(\d{8,22})"\s*\/?>/)?.[1];
  const raw = html.match(/window\.__INITIAL_STATE__\s*=\s*([^<]*)<\/script>/)?.[1];
  if (!id || !raw) throw unavailable();
  let c;
  try { c = JSON.parse(raw.slice(0, raw.lastIndexOf('};') + 1)).reader.chapterData; }
  catch { throw unavailable(); }
  if (c?.itemId !== id || c.status !== '1' || c.needPay !== 0 || c.isChapterLock !== false ||
      c.isPaidStory !== false || c.isPaidPublication !== false) throw unavailable();
  if (typeof c.content !== 'string' || !c.content) throw unavailable();
  const body = html.match(/<div class="muye-reader-content noselect"><div>([\s\S]*?)<\/div>/)?.[1];
  // Visible body must be byte-identical to the state content once trailing
  // tt-novel-speak promo paragraphs are removed, and must be plain paragraphs.
  if (!body || body !== stripPromo(c.content) || !/^(?:<p>[^<]*<\/p>\s*)+$/.test(body)) throw unavailable();
  const text = [...body.matchAll(/<p>([^<]*)<\/p>/g)].map(m => decode(m[1]).trim()).filter(Boolean).join('\n');
  if (/[\p{Cs}\p{Cn}\u0000-\u0008\u000b-\u001f\ufffd]/u.test(text)) throw unavailable();
  let custom = false;
  const result = text.replace(/\p{Co}/gu, glyph => {
    if (!Object.hasOwn(mapping, glyph)) throw fontError();
    custom = true;
    return mapping[glyph];
  });
  if (!/[\p{L}\p{N}]/u.test(result)) throw unavailable();
  if (custom) await verifyFont(html);
  return result;
}
