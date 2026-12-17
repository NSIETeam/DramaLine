import test from 'node:test';
import assert from 'node:assert/strict';
import { splitBook, adaptChapter } from './book.mjs';

test('recognizes independent headings, not prose, retaining front matter', () => {
  const text = '\ufeff书名\r\n## 序章\r\n往事\r\n　第一章 归来\r\n第一章里有信。\r\n第１２回：相遇\n重逢\n尾声\n结束';
  assert.deepEqual(splitBook(text), [
    { title: '章前文字', text: '书名' }, { title: '序章', text: '往事' },
    { title: '第一章 归来', text: '第一章里有信。' },
    { title: '第１２回：相遇', text: '重逢' }, { title: '尾声', text: '结束' },
  ]);
});

test('handles blank, heading-only, and unstructured input', () => {
  assert.deepEqual(splitBook(' \n\t'), []);
  assert.deepEqual(splitBook('第一章\n第二章'), []);
  assert.deepEqual(splitBook('第3章 他，回来了！\n雨。'), [{ title: '第3章 他，回来了！', text: '雨。' }]);
  assert.deepEqual(splitBook('她读到第一章。'), [{ title: '正文', text: '她读到第一章。' }]);
});

test('bounds oversized chapters and blocks without losing evidence or breaking pairs', () => {
  for (const text of ['甲' + '🌙'.repeat(17000), '风停了。“走吧。”'.repeat(4000)]) {
    const parts = splitBook('第1章 路\n' + text);
    assert.ok(parts.length >= 3);
    assert.equal(new Set(parts.map(p => p.title)).size, parts.length);
    assert.equal(parts.map(p => p.text).join(''), text);
    for (const [i, part] of parts.entries()) {
      assert.ok(part.text.length <= 12000 && part.text.isWellFormed());
      const { blocks } = adaptChapter(part, i);
      assert.ok(blocks.every(b => b.source.length <= 800 && b.source.isWellFormed()));
      assert.equal(blocks.map(b => b.source).join(''), part.text);
    }
  }
});

test('keeps actions, speech, ambiguity and scene cues tied to their source', () => {
  const text = '林夏推开门。林夏低声问：“在吗？”\n“在。”沈青答道。\n她说：「好。」\n次日，雨停了。\n***\n灯灭了。';
  const chapter = Object.freeze({ title: '归来', text });
  const { blocks, markdown } = adaptChapter(chapter, 1);
  assert.deepEqual(blocks.map(b => b.source), text.split('\n'));
  assert.match(blocks[0].script, /动作.*林夏推开门。/);
  assert.match(blocks[0].script, /【对白】林夏（.*推断.*：“在吗？”/);
  assert.match(blocks[1].script, /【对白】沈青（.*推断/);
  assert.match(blocks[2].script, /说话人未知：「好。」/);
  assert.match(blocks[3].script, /场 2-2.*次日/);
  assert.match(blocks[5].script, /场 2-3/);
  assert.match(markdown, /离线规则/);
  assert.deepEqual(adaptChapter(chapter, 1), { blocks, markdown });
});

test('does not assign quoted thoughts, signs or indirect attributions to a character', () => {
  const { blocks } = adaptChapter({ title: '正文', text: '他心想：“糟了。”\n门上写着“请勿打扰”。\n林夏对沈青说：“再见。”\n“未完' });
  assert.match(blocks[0].script, /引文／心声/);
  assert.match(blocks[1].script, /引文／心声/);
  assert.match(blocks[2].script, /说话人未知/);
  assert.match(blocks[3].script, /“未完/);
});
