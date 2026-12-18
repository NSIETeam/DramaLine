import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { analyze } from './episode.mjs';

const subtitle = (text, options) => analyze({ name: '第一集.srt', bytes: Buffer.from(text), ...options });

test('离线 SRT：多行、重叠、半开区间、未对齐弹幕及峰值', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  const result = await subtitle('\uFEFF1\r\n00:00:00,000 --> 00:00:09,000\r\n你好\r\n第二行\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\n插话', {
    consent: true, comments: [null, 10000, 9000, 3000, 2000, 0].map((offset_ms, id) => ({ id, offset_ms, text: `评论${id}` })),
  });
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(result.alignedComments.map(c => c.segmentIndex), [0,1,0,null,null,null]);
  assert.deepEqual(result.peaks, [{ startMs: 0, endMs: 10000, count: 4 }, { startMs: 10000, endMs: 20000, count: 1 }]);
  assert.match(result.markdown, /未匹配片段的弹幕[\s\S]*评论0/);
  assert.match(result.srt, /你好\n第二行/);
  assert.deepEqual((await subtitle(result.srt)).segments, result.segments);
});

test('VTT 忽略注释块、识别标识符和定位设置', async () => {
  const result = await subtitle('WEBVTT\n\nNOTE 测试\n不显示\n\ncue1\n01:00.001 --> 01:01.234 align:start\n对白', { name: '字幕.VTT' });
  assert.equal(result.srt, '1\n00:01:00,001 --> 00:01:01,234\n对白\n');
  assert.deepEqual(result.peaks, []);
});

test('过程上报让工作人员可跟随每一步', async () => {
  const steps = [];
  await subtitle('1\n00:00:00,000 --> 00:00:01,000\n你好', { onStep: (name, detail) => steps.push([name, detail]) });
  assert.deepEqual(steps.map(s => s[0]), ['解析字幕', '弹幕时间对齐', '峰值统计']);
  assert.match(steps[0][1], /1 段带时间码/);
});

test('拒绝错误时间、未知格式及未明确授权的媒体', async () => {
  await assert.rejects(subtitle('00:01.000 --> 00:00.000\n错误'), /时间码/);
  await assert.rejects(subtitle('abc', { name: 'a.m3u8', consent: true }), /不支持/);
  for (const consent of [false, undefined, 1, 'true'])
    await assert.rejects(subtitle('abc', { name: 'a.mp4', consent }), /同意/);
});

test('真实本机提取 WAV，模拟转写服务，不联网、不透传错误', {
  skip: !existsSync(join(homedir(), '.local/bin/ffmpeg')),
}, async t => {
  for (const key of ['HONGGUO_ASR_API_KEY', 'HONGGUO_ASR_BASE_URL']) {
    const old = process.env[key];
    t.after(() => { if (old == null) delete process.env[key]; else process.env[key] = old; });
    delete process.env[key];
  }
  const bytes = Buffer.alloc(16044);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(16000, 40);
  const run = () => analyze({ name: '私人录音.wav', bytes, consent: true });
  await assert.rejects(run(), /配置/);
  process.env.HONGGUO_ASR_API_KEY = 'mock-secret';
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ segments: [{ start: 0.123, end: 1, text: ' 测试 ' }] }));
  assert.deepEqual((await run()).segments, [{ startMs: 123, endMs: 1000, text: '测试' }]);
  const [url, options] = mock.mock.calls[0].arguments;
  assert.equal(String(url), 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, 'Bearer mock-secret');
  assert.equal(options.body.get('file').name, 'audio.mp3');
  assert.equal(options.body.get('file').type, 'audio/mpeg');
  assert.equal(options.body.get('model'), 'whisper-1');
  assert.equal(options.body.get('response_format'), 'verbose_json');
  process.env.HONGGUO_ASR_BASE_URL = 'https://example.org/v1/';
  mock.mock.mockImplementation(() => { throw new Error('mock-secret'); });
  await assert.rejects(run(), /^Error: 转写请求失败，请检查服务地址、密钥和网络。$/);
  assert.equal(String(mock.mock.calls[1].arguments[0]), 'https://example.org/v1/audio/transcriptions');
});
