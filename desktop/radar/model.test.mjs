// model.test.mjs — 全平台单模型配置与调用；全程离线（fetch 全部用桩替换，不联网）
import test, {beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  getConfig,
  saveConfig,
  isConfigured,
  chat,
  testModel,
  createModel,
  normalizeBaseUrl,
} from './model.mjs';

const ENV_KEYS = ['RADAR_MODEL_BASE_URL', 'RADAR_MODEL_API_KEY', 'RADAR_MODEL_NAME'];
const originalFetch = globalThis.fetch;
const originalEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function fakeStore(initial = {}) {
  const data = new Map();
  if (initial.model) data.set('setting:model', JSON.parse(JSON.stringify(initial.model)));
  return {
    data,
    get(kind, key) {
      const k = `${kind}:${key}`;
      return data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) : null;
    },
    put(kind, key, value) {
      data.set(`${kind}:${key}`, JSON.parse(JSON.stringify(value)));
    },
  };
}

const KEY = 'sk-test-1234-abcd';
const jsonResponse = (obj, {status = 200, ok = status >= 200 && status < 300} = {}) => ({
  ok,
  status,
  json: async () => obj,
});
const successResponse = (content) => jsonResponse({choices: [{message: {role: 'assistant', content}}]});

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
});

test('默认未配置：无 store 无 env 时返回缺省地址/模型且不回显 apiKey', () => {
  const cfg = getConfig(fakeStore());
  assert.equal(cfg.configured, false);
  assert.equal(cfg.hasKey, false);
  assert.equal(cfg.baseUrl, DEFAULT_BASE_URL);
  assert.equal(cfg.model, DEFAULT_MODEL);
  assert.equal(cfg.source, 'env');
  assert.equal('apiKey' in cfg, false);
  assert.equal('keyTail' in cfg, false);
  assert.equal(JSON.stringify(cfg).includes('apiKey'), false);
  assert.equal(isConfigured(fakeStore()), false);
});

test('env 回退：RADAR_MODEL_* 生效，只暴露 hasKey 与末 4 位', () => {
  process.env.RADAR_MODEL_BASE_URL = 'https://api.example.com/v1/';
  process.env.RADAR_MODEL_API_KEY = KEY;
  process.env.RADAR_MODEL_NAME = 'qwen-plus';
  const cfg = getConfig(fakeStore());
  assert.equal(cfg.configured, true);
  assert.equal(cfg.hasKey, true);
  assert.equal(cfg.baseUrl, 'https://api.example.com/v1');
  assert.equal(cfg.model, 'qwen-plus');
  assert.equal(cfg.source, 'env');
  assert.equal(cfg.keyTail, 'abcd');
  assert.equal(JSON.stringify(cfg).includes(KEY), false);
  assert.equal(JSON.stringify(cfg).includes('1234-abcd'), false);
});

test('saveConfig 保存/掩码/保留旧 key/校验/本机地址归一', () => {
  const s = fakeStore();
  const saved = saveConfig(s, {baseUrl: 'http://127.0.0.1:11434/v1/', model: 'qwen2.5', apiKey: KEY});
  assert.equal(saved.configured, true);
  assert.equal(saved.baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(saved.model, 'qwen2.5');
  assert.equal(saved.source, 'store');
  assert.equal(saved.hasKey, true);
  assert.equal(saved.keyTail, 'abcd');
  assert.equal(JSON.stringify(saved).includes(KEY), false);

  const raw = s.get('setting', 'model');
  assert.equal(raw.apiKey, KEY);
  assert.equal(raw.baseUrl, 'http://127.0.0.1:11434/v1');

  // apiKey 省略 / 空字符串：保留旧值
  const kept = saveConfig(s, {baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-max', apiKey: ''});
  assert.equal(kept.hasKey, true);
  assert.equal(s.get('setting', 'model').apiKey, KEY);
  assert.equal(kept.model, 'qwen2.5-max');
  saveConfig(s, {baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-max'});
  assert.equal(getConfig(s).hasKey, true);

  // 本机地址可省略 http://
  assert.equal(normalizeBaseUrl('localhost:11434/v1/'), 'http://localhost:11434/v1');
  assert.equal(normalizeBaseUrl('127.0.0.1:8080'), 'http://127.0.0.1:8080');

  // temperature 校验与保留
  const t = saveConfig(s, {baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-max', temperature: 0.4});
  assert.equal(s.get('setting', 'model').temperature, 0.4);
  assert.equal(t.configured, true);
  saveConfig(s, {baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-max'});
  assert.equal(s.get('setting', 'model').temperature, 0.4);

  // 校验失败均为中文短句，且不改动已存配置
  assert.throws(() => saveConfig(s, {baseUrl: 'ftp://example.com/v1', model: 'm'}), /http\/https|本机地址/);
  assert.throws(() => saveConfig(s, {baseUrl: 'javascript:alert(1)', model: 'm'}), /http\/https|本机地址/);
  assert.throws(() => saveConfig(s, {baseUrl: 'not a url', model: 'm'}), /http\/https|本机地址/);
  assert.throws(() => saveConfig(s, {baseUrl: '', model: 'm'}), /不能为空/);
  assert.throws(() => saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: '   '}), /模型名称不能为空/);
  assert.throws(() => saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm', temperature: 3}), /temperature/);
  assert.throws(() => saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'sk a b'}), /空白/);
  assert.equal(s.get('setting', 'model').model, 'qwen2.5-max');
});

test('__CLEAR__ 清空运行时 key；无 env 时未配置，有 env 时按「其次 env」回退', () => {
  const s = fakeStore();
  saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: KEY});
  const cleared = saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: '__CLEAR__'});
  assert.equal(cleared.hasKey, false);
  assert.equal(cleared.configured, false);
  assert.equal(isConfigured(s), false);
  assert.equal(s.get('setting', 'model').apiKey, '');

  // 清空后如环境变量仍提供 key，则回退 env（运行时配置优先，其次 env）；source 标为 env（当前 key 来自环境变量）
  process.env.RADAR_MODEL_API_KEY = KEY;
  const fallback = getConfig(s);
  assert.equal(fallback.hasKey, true);
  assert.equal(fallback.configured, true);
  assert.equal(fallback.source, 'env');
  assert.equal(fallback.baseUrl, 'https://api.example.com/v1', 'baseUrl 仍优先取运行时配置');
  assert.equal(fallback.model, 'm1');
  assert.equal(fallback.keyTail, 'abcd');
  assert.equal(JSON.stringify(fallback).includes(KEY), false);

  // 重新传入新 key 后恢复
  const again = saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: 'sk-new-key-9999'});
  assert.equal(again.hasKey, true);
  assert.equal(again.keyTail, '9999');
});

test('chat 成功：POST /chat/completions，带 Bearer、model/messages/temperature/max_tokens，返回 content', async () => {
  const s = fakeStore();
  saveConfig(s, {baseUrl: 'https://api.example.com/v1/', model: 'deepseek-chat', apiKey: KEY});
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({url, init});
    return successResponse('  你好，这是回复。  ');
  };
  const messages = [{role: 'system', content: '你是助手'}, {role: 'user', content: '你好'}];
  const content = await chat(s, messages);
  assert.equal(content, '你好，这是回复。');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.model, 'deepseek-chat');
  assert.deepEqual(payload.messages, messages);
  assert.equal(payload.temperature, 0.7);
  assert.equal(payload.max_tokens, 2000);
  assert.ok(calls[0].init.signal);

  // 显式 temperature / maxTokens 覆盖；保存的 temperature 作为缺省
  await chat(s, messages, {temperature: 0.2, maxTokens: 77});
  const p2 = JSON.parse(calls[1].init.body);
  assert.equal(p2.temperature, 0.2);
  assert.equal(p2.max_tokens, 77);
  saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat', temperature: 0.35});
  await chat(s, messages);
  assert.equal(JSON.parse(calls[2].init.body).temperature, 0.35);
});

test('chat 失败：未配置/HTTP 状态/响应格式异常/网络错误，均为中文短句且不泄露 key', async () => {
  const empty = fakeStore();
  await assert.rejects(() => chat(empty, [{role: 'user', content: 'hi'}]), /未配置平台模型/);
  // 未配置时不发请求
  let called = 0;
  globalThis.fetch = async () => { called++; return successResponse('x'); };
  await assert.rejects(() => chat(empty, [{role: 'user', content: 'hi'}]), /未配置/);
  assert.equal(called, 0);

  const s = fakeStore();
  saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: KEY});
  const messages = [{role: 'user', content: 'hi'}];

  // HTTP 401
  globalThis.fetch = async () => jsonResponse({error: {message: `bad key ${KEY}`}}, {status: 401, ok: false});
  await assert.rejects(
    () => chat(s, messages),
    (e) => {
      assert.match(e.message, /HTTP 401/);
      assert.match(e.message, /鉴权失败/);
      assert.equal(e.message.includes(KEY), false);
      assert.equal(e.message.includes('sk-test'), false);
      return true;
    },
  );
  // HTTP 500
  globalThis.fetch = async () => jsonResponse({error: 'boom'}, {status: 500, ok: false});
  await assert.rejects(() => chat(s, messages), /HTTP 500/);

  // 响应格式异常：无 choices / content 为空 / 非 JSON
  globalThis.fetch = async () => jsonResponse({foo: 'bar'});
  await assert.rejects(() => chat(s, messages), /响应格式异常/);
  globalThis.fetch = async () => successResponse('   ');
  await assert.rejects(() => chat(s, messages), /响应格式异常|为空/);
  globalThis.fetch = async () => ({ok: true, status: 200, json: async () => { throw Error('bad json'); }});
  await assert.rejects(() => chat(s, messages), /响应格式异常/);

  // 网络错误：不透传原始错误（原始错误里带 key 也不能泄露）
  globalThis.fetch = async () => { throw Error(`connect failed for ${KEY}`); };
  await assert.rejects(
    () => chat(s, messages),
    (e) => {
      assert.match(e.message, /中文|请求失败|网络/);
      assert.equal(e.message.includes(KEY), false);
      assert.equal(e.message.includes('sk-test'), false);
      return true;
    },
  );
});

test('chat 超时：短 timeoutMs 触发中文超时错误，不泄露 key', async () => {
  const s = fakeStore();
  saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: KEY});
  globalThis.fetch = (url, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => {
        const e = new Error('The operation was aborted');
        e.name = 'AbortError';
        reject(e);
      });
    });
  const started = Date.now();
  await assert.rejects(
    () => chat(s, [{role: 'user', content: 'hi'}], {timeoutMs: 40}),
    (e) => {
      assert.match(e.message, /超时/);
      assert.equal(e.message.includes(KEY), false);
      return true;
    },
  );
  assert.ok(Date.now() - started < 2000, '超时应由 timeoutMs 控制');
});

test('testModel：未配置返回 {ok:false}；成功返回 model/reply/latencyMs；HTTP 失败返回中文错误', async () => {
  const empty = fakeStore();
  const notCfg = await testModel(empty);
  assert.equal(notCfg.ok, false);
  assert.match(notCfg.error, /未配置/);
  assert.equal(JSON.stringify(notCfg).includes('apiKey'), false);

  const s = fakeStore();
  saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat', apiKey: KEY});
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return successResponse('连接正常');
  };
  const ok = await testModel(s);
  assert.equal(ok.ok, true);
  assert.equal(ok.model, 'deepseek-chat');
  assert.equal(ok.reply, '连接正常');
  assert.equal(typeof ok.latencyMs, 'number');
  assert.ok(ok.latencyMs >= 0);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].max_tokens <= 64 && calls[0].max_tokens > 0, '测试消息应极短');
  assert.equal(calls[0].temperature, 0);
  assert.equal(JSON.stringify(ok).includes(KEY), false);

  globalThis.fetch = async () => jsonResponse({error: `bad ${KEY}`}, {status: 401, ok: false});
  const bad = await testModel(s);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /HTTP 401/);
  assert.equal(bad.error.includes(KEY), false);
});

test('createModel 路由：GET/POST /api/model、POST /api/model/test、错误分支', async () => {
  const s = fakeStore();
  const svc = createModel({s});
  async function call({method = 'GET', p = '/api/model', body = ''} = {}) {
    const sent = [];
    const failed = [];
    await svc.handle({
      req: {method},
      res: {},
      p,
      q: new URLSearchParams(),
      body: async (max) => {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
        if (buf.length > max) throw Error('文件超出大小限制');
        return buf;
      },
      send: (value, type, name) => sent.push({value, type, name}),
      fail: (msg, status = 400) => failed.push({msg, status}),
    });
    return {sent, failed};
  }

  // GET 初始配置（未配置）
  let r = await call({method: 'GET'});
  assert.equal(r.failed.length, 0);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].value.configured, false);
  assert.equal('apiKey' in r.sent[0].value, false);

  // POST 保存：返回 getConfig，不回显 key；数据落库
  r = await call({method: 'POST', body: {baseUrl: 'http://localhost:11434/v1', model: 'qwen', apiKey: KEY}});
  assert.equal(r.failed.length, 0);
  assert.equal(r.sent[0].value.configured, true);
  assert.equal(r.sent[0].value.model, 'qwen');
  assert.equal(r.sent[0].value.baseUrl, 'http://localhost:11434/v1');
  assert.equal(JSON.stringify(r.sent[0].value).includes(KEY), false);
  assert.equal(s.get('setting', 'model').apiKey, KEY);

  // GET 再读：已配置
  r = await call({method: 'GET'});
  assert.equal(r.sent[0].value.hasKey, true);
  assert.equal(r.sent[0].value.keyTail, 'abcd');

  // POST 校验失败
  r = await call({method: 'POST', body: {baseUrl: 'ftp://x', model: 'qwen'}});
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /http\/https|本机地址/);

  // 非法 JSON
  r = await call({method: 'POST', body: 'not-json'});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /请求格式错误/);

  // 超大请求体
  r = await call({method: 'POST', body: 'x'.repeat(70 * 1024)});
  assert.equal(r.failed[0].status, 413);

  // POST /api/model/test
  globalThis.fetch = async () => successResponse('连接正常');
  r = await call({method: 'POST', p: '/api/model/test', body: {}});
  assert.equal(r.failed.length, 0);
  assert.equal(r.sent[0].value.ok, true);
  assert.equal(r.sent[0].value.reply, '连接正常');
  assert.equal(r.sent[0].value.model, 'qwen');

  // 方法不匹配 / 未知路由
  r = await call({method: 'DELETE'});
  assert.equal(r.failed[0].status, 405);
  r = await call({method: 'GET', p: '/api/model/whatever'});
  assert.equal(r.failed[0].status, 404);
});
