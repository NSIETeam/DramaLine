import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readPublicText} from './public-text.mjs';

const font = 'https://lf3-awef.bytetos.com/obj/awesome-font/c/abc012.otf';
function page(content, overrides = {}, visible = content) {
  const chapterData = {itemId:'123456789', status:'1', needPay:0, isChapterLock:false,
    isPaidPublication:false, isPaidStory:false, content, ...overrides};
  const state = JSON.stringify({reader:{chapterData}}).replaceAll('/', '\\u002F').replaceAll('<', '\\u003C');
  return `<link rel="canonical" href="https://fanqienovel.com/reader/123456789" />
    <style>@font-face{font-family:Demo;src:url(${font});font-weight:400;}</style>
    <div class="muye-reader-box font-Demo" style="font-family:Demo, sans-serif"><p>菜单</p>
    <div class="muye-reader-content noselect"><div>${visible}</div><p></p></div></div>
    <script>window.__INITIAL_STATE__ = ${state};</script>`;
}

test('only visible plain paragraphs, decoding entities once', async () => {
  const html = page('<p> 甲&amp;乙 </p><p>&nbsp;</p><p>&#x4e19;&#19969;&amp;lt;</p>');
  assert.equal(await readPublicText(html), '甲&乙\n丙丁&lt;');
});

test('allow only trailing tt-novel-speak promo paragraphs; never return them', async () => {
  // Fanqie's reader strips `tt-novel-speak` paragraphs from chapterData.content before rendering.
  const visible = '<p>正文甲</p><p>正文乙</p>';
  assert.equal(await readPublicText(page(`${visible}<p class="tt-novel-speak">首发，欢迎支持。</p>`, {}, visible)), '正文甲\n正文乙');
  assert.equal(await readPublicText(page(`${visible}<p class="tt-novel-speak">第一段推广</p><p class="tt-novel-speak">第二段推广</p>\n`, {}, visible)), '正文甲\n正文乙');
  // The promo itself never leaks into the returned text.
  const out = await readPublicText(page(`${visible}<p class="tt-novel-speak">推广词</p>`, {}, visible));
  assert.ok(!out.includes('推广词'));
  // Any other suffix, a non-trailing promo, or a body/content mismatch is still rejected.
  for (const [content, shown] of [
    [`${visible}<p class="promo">推广词</p>`, visible],
    [`${visible}<p class="tt-novel-speak-extra">推广词</p>`, visible],
    [`${visible}<p class="tt-novel-speak" id="x">推广词</p><p>夹带正文</p>`, visible],
    [`<p class="tt-novel-speak">前置推广</p>${visible}`, visible],
    [`<p>不同</p><p class="tt-novel-speak">推广词</p>`, visible],
    [`${visible}<p class="tt-novel-speak">推广词</p>`, `${visible}<p>可见多出</p>`],
    [`${visible}<p class="tt-novel-speak">推广词</p>`, `${visible}<span hidden>藏字</span>`],
    [`<p class="tt-novel-speak">只有推广</p>`, '<p>只有推广</p>'],
  ]) await assert.rejects(readPublicText(page(content, {}, shown)), /公开免费/);
});

test('reject missing, restricted, hidden, inconsistent or malformed content', async () => {
  const body = '<p>样例</p>';
  for (const overrides of [{needPay:1},{isChapterLock:true},{isPaidStory:true},{isPaidPublication:true},
    {needPay:undefined},{status:'0'},{itemId:'987654321'},{content:'<p>不同</p>'}]) {
    await assert.rejects(readPublicText(page(body, overrides)), /公开免费/);
  }
  for (const html of ['', page(body).replace('fanqienovel.com','example.org'), page(body).replace(body,''),
    page('<p> </p>'), page('<p><span hidden>样例</span></p>'), page('<p>&#xfffd;</p>')]) {
    await assert.rejects(readPublicText(html), /公开免费/);
  }
});

test('reject unknown glyphs and non-allowlisted URLs before fetch; reject wrong font bytes', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('wrong bytes'));
  const html = page('<p>样例&#xe52e;</p>');
  for (const bad of ['http://lf3-awef.bytetos.com/obj/awesome-font/c/abc012.otf',font.replace('.com','.com.example.org'),font+'?x=1']) {
    await assert.rejects(readPublicText(html.replace(font,bad)), /字体/);
  }
  await assert.rejects(readPublicText(page('<p>样例\u{f0000}</p>')), /字形/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(readPublicText(html), /字体/);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, font);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
});
