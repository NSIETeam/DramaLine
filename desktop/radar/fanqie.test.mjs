import test from 'node:test';
import assert from 'node:assert/strict';
import { getBook, getBookMeta, safeJson } from './fanqie.mjs';

const id = '7143038691944959011';
const source = `https://fanqienovel.com/page/${id}`;
const book = { bookId: id, bookName: '十日终焉', author: '杀虫队队员' };
function fixture(page) {
  const state = JSON.stringify({page}).replaceAll('<','\\u003c');
  return new Response(`window.__INITIAL_STATE__=${state};\n</script>`);
}

test('保留长 ID 和官网原值，不把 readCount 当作在读', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, source);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return fixture({...book, readCount: 1679077});
  });
  assert.deepEqual(await getBook(id), {
    id, title: book.bookName, author: book.author, readers: null,
    metric: '阅读数（readCount）', value: 1679077, source,
  });
});

test('缺失或非法读数不能补零，实际零值保留', async t => {
  for (const readCount of [undefined, null, -1, 0.5, '123', 0]) {
    const mock = t.mock.method(globalThis, 'fetch', async () => fixture({...book, readCount, wordNumber: 123}));
    assert.equal((await getBook(id)).value, readCount === 0 ? 0 : null);
    mock.mock.restore();
  }
});

test('拒绝错误 ID、错书、非公开书页及 HTTP 错误', async t => {
  const responses = [fixture({...book, bookId: '123'}), new Response('<html></html>'), new Response('', {status: 403})];
  const request = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (const input of [123, '', '1/2', ' 1', '1?x']) await assert.rejects(getBook(input), /纯数字/);
  assert.equal(request.mock.callCount(), 0);
  await assert.rejects(getBook(id), /未找到/);
  await assert.rejects(getBook(id), /格式/);
  await assert.rejects(getBook(id), /HTTP 403/);
});

test('safeJson 只替换字符串外的裸 undefined，不改动字符串内容', () => {
  assert.equal(safeJson('{"a":undefined,"b":"undefined","c":1}'), '{"a":null,"b":"undefined","c":1}');
  assert.equal(safeJson('{"a":"xundefinedy","b":undefined,"c":"esc\\"undefined"}'), '{"a":"xundefinedy","b":null,"c":"esc\\"undefined"}');
  assert.equal(safeJson('{"a":"vueundefinedx"}'), '{"a":"vueundefinedx"}');
});

test('书页状态含裸 undefined 时仍能解析出目录与简介（真实失败书号回归）', async t => {
  const failId = '7613718162839718937';
  const page = {
    bookId: failId, bookName: '不是疯批反派吗？怎么红眼要抱抱', author: '赵小爻',
    readCount: 296169, abstract: '【疯批阴湿反派×娇软小怂包】\n【穿书+1V1甜宠】\n正文',
    chapterListWithVolume: [[
      {itemId: '7613718363860107801', title: '第1章 真穿书了？！', realChapterOrder: '1', needPay: 0, isChapterLock: false},
      {itemId: '7613718363860107802', title: '第2章 锁章', realChapterOrder: '2', needPay: 1, isChapterLock: true},
    ]],
  };
  // 与该真实页面一致：字符串里出现裸 `"description":undefined`。
  const raw = JSON.stringify({page}).replace('"readCount":', '"description":undefined,"readCount":');
  t.mock.method(globalThis, 'fetch', async () => new Response(`window.__INITIAL_STATE__=${raw};\n</script>`));
  const meta = await getBookMeta(failId);
  assert.equal(meta.title, '不是疯批反派吗？怎么红眼要抱抱');
  assert.equal(meta.author, '赵小爻');
  assert.equal(meta.value, 296169);
  assert.equal(meta.abstract, '【疯批阴湿反派×娇软小怂包】\n【穿书+1V1甜宠】\n正文');
  assert.deepEqual(meta.chapters, [
    {itemId: '7613718363860107801', title: '第1章 真穿书了？！', order: 1, locked: false},
    {itemId: '7613718363860107802', title: '第2章 锁章', order: 2, locked: true},
  ]);
  // 仍保留严格校验：状态里没有 bookId 或 bookName 时失败关闭。
  t.mock.method(globalThis, 'fetch', async () => new Response(`window.__INITIAL_STATE__=${JSON.stringify({page: {bookId: '1'}})};\n</script>`));
  await assert.rejects(getBookMeta(failId), /未找到/);
});
