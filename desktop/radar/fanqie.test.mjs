import test from 'node:test';
import assert from 'node:assert/strict';
import { getBook } from './fanqie.mjs';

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
