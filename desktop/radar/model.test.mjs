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
  validateEndpoint,
  validateEndpointSync,
} from './model.mjs';

const ENV_KEYS = ['RADAR_MODEL_BASE_URL', 'RADAR_MODEL_API_KEY', 'RADAR_MODEL_NAME', 'RADAR_ONLINE'];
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
  // 温度校验放在同 origin 上（换 origin 且不带新 key 会先被 Key 保护拒绝，见专门测试）
  assert.throws(() => saveConfig(s, {baseUrl: 'http://127.0.0.1:11434/v1', model: 'm', temperature: 3}), /temperature/);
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

  // 清空后如环境变量仍提供 key（且 env 配置的接口地址与运行时 baseUrl 同 origin），则回退 env；
  // source 标为 env（当前 key 来自环境变量）。
  process.env.RADAR_MODEL_API_KEY = KEY;
  process.env.RADAR_MODEL_BASE_URL = 'https://api.example.com/v1';
  const fallback = getConfig(s);
  assert.equal(fallback.hasKey, true);
  assert.equal(fallback.configured, true);
  assert.equal(fallback.source, 'env');
  assert.equal(fallback.baseUrl, 'https://api.example.com/v1', 'baseUrl 仍优先取运行时配置');
  assert.equal(fallback.model, 'm1');
  assert.equal(fallback.keyTail, 'abcd');
  assert.equal(JSON.stringify(fallback).includes(KEY), false);

  // 若 env 的接口地址与运行时 baseUrl 不同 origin，则 env Key 不会被用于运行时地址（防共享 Key 外送）
  delete process.env.RADAR_MODEL_BASE_URL;
  assert.equal(getConfig(s).hasKey, false);
  process.env.RADAR_MODEL_BASE_URL = 'https://api.example.com/v1';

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

// ---------------------------------------------------------------- P1-2 模型安全：换 origin 不沿用旧 Key
test('baseUrl origin 变化时不得沿用旧 Key：同 origin 保留，换 host/端口/协议必须重填或 __CLEAR__', () => {
  const s = fakeStore();
  saveConfig(s, {baseUrl: 'http://localhost:11434/v1', model: 'm1', apiKey: KEY});
  // 同 origin、仅路径变化 → 保留旧 key
  const kept = saveConfig(s, {baseUrl: 'http://localhost:11434/v2/', model: 'm2'});
  assert.equal(kept.hasKey, true);
  assert.equal(kept.baseUrl, 'http://localhost:11434/v2');
  assert.equal(kept.keyTail, 'abcd');
  assert.equal(s.get('setting', 'model').apiKey, KEY);
  // 换端口（不同 origin）→ 拒绝，旧配置保持不变
  assert.throws(
    () => saveConfig(s, {baseUrl: 'http://localhost:8080/v1', model: 'm2'}),
    (e) => {
      assert.match(e.message, /更换模型接口地址时请重新填写 API Key/);
      assert.match(e.message, /避免把已存 Key 发往新地址/);
      assert.equal(e.message.includes(KEY), false);
      return true;
    },
  );
  assert.equal(s.get('setting', 'model').baseUrl, 'http://localhost:11434/v2');
  assert.equal(s.get('setting', 'model').apiKey, KEY);
  // 换主机 / 换协议（即使主机端口相同）都算不同 origin → 拒绝
  assert.throws(() => saveConfig(s, {baseUrl: 'http://127.0.0.1:11434/v1', model: 'm2'}), /重新填写 API Key/);
  assert.throws(() => saveConfig(s, {baseUrl: 'https://localhost:11434/v1', model: 'm2'}), /重新填写 API Key/);
  // 显式空字符串同样视为未提供新 key → 拒绝
  assert.throws(() => saveConfig(s, {baseUrl: 'http://localhost:8080/v1', model: 'm2', apiKey: ''}), /重新填写 API Key/);
  // 带新 key 可换 host
  const moved = saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm2', apiKey: 'sk-new-key-9999'});
  assert.equal(moved.hasKey, true);
  assert.equal(moved.keyTail, '9999');
  assert.equal(moved.baseUrl, 'https://api.example.com/v1');
  assert.equal(s.get('setting', 'model').apiKey, 'sk-new-key-9999');
  // 换 host + __CLEAR__ 也不得跳过校验（否则 env/旧 Key 可能被发往新地址）
  assert.throws(() => saveConfig(s, {baseUrl: 'https://another.example.com/v1', model: 'm2', apiKey: '__CLEAR__'}), /重新填写 API Key/);
  // 正确流程：先在原地址清空 Key，再换 host（此时已无旧 Key，无需重填）
  const cleared = saveConfig(s, {baseUrl: 'https://api.example.com/v1', model: 'm2', apiKey: '__CLEAR__'});
  assert.equal(cleared.hasKey, false);
  assert.equal(cleared.baseUrl, 'https://api.example.com/v1');
  assert.equal(s.get('setting', 'model').apiKey, '');
  // 旧配置没有 Key 时，换 host 无需重填
  const noKey = saveConfig(s, {baseUrl: 'http://localhost:11435/v1', model: 'm2'});
  assert.equal(noKey.configured, false);
  assert.equal(noKey.baseUrl, 'http://localhost:11435/v1');

  // 旧 Key 来自环境变量时同样保护：换 origin 必须重填；同 origin 可保存
  const s2 = fakeStore();
  process.env.RADAR_MODEL_API_KEY = KEY;
  process.env.RADAR_MODEL_BASE_URL = 'https://api.example.com/v1';
  assert.throws(() => saveConfig(s2, {baseUrl: 'https://other.example.com/v1', model: 'm'}), /重新填写 API Key/);
  assert.throws(() => saveConfig(s2, {baseUrl: 'https://other.example.com/v1', model: 'm', apiKey: '__CLEAR__'}), /重新填写 API Key/);
  const same = saveConfig(s2, {baseUrl: 'https://api.example.com/v2', model: 'm'});
  assert.equal(same.hasKey, true);
  assert.equal(same.source, 'env');
});

test('env Key 只用于 env 配置的 origin：历史遗留的异 host 运行时 baseUrl 不会拿到 env Key', async () => {
  process.env.RADAR_MODEL_API_KEY = KEY;
  process.env.RADAR_MODEL_BASE_URL = 'https://api.example.com/v1';
  // 模拟先有运行时 baseUrl（无 Key），之后运维才配置 env Key 的场景
  const s = fakeStore({model: {baseUrl: 'https://other.example.com/v1', model: 'm', apiKey: ''}});
  const cfg = getConfig(s);
  assert.equal(cfg.baseUrl, 'https://other.example.com/v1');
  assert.equal(cfg.hasKey, false);
  assert.equal(cfg.configured, false);
  let calls = 0;
  globalThis.fetch = async () => { calls++; return successResponse('x'); };
  await assert.rejects(() => chat(s, [{role: 'user', content: 'hi'}]), /未配置|先配置/);
  assert.equal(calls, 0);
  // 同 origin 时 env Key 可用（默认行为不变）
  const s2 = fakeStore({model: {baseUrl: 'https://api.example.com/v2', model: 'm', apiKey: ''}});
  assert.equal(getConfig(s2).hasKey, true);
  assert.equal(getConfig(s2).source, 'env');
  await chat(s2, [{role: 'user', content: 'hi'}]);
  assert.equal(calls, 1);
});

// ---------------------------------------------------------------- P1-2 在线 SSRF 限制
test('RADAR_ONLINE=1：仅允许 https 公网；拒绝 http、回环/私网/链路本地/元数据；桌面版允许 localhost/私网但始终拒绝元数据', async () => {
  process.env.RADAR_ONLINE = '1';
  const s = fakeStore();
  // 允许：公网 https 字面 IP（避免单测依赖真实 DNS）
  const ok = saveConfig(s, {baseUrl: 'https://93.184.216.34/v1', model: 'm', apiKey: KEY});
  assert.equal(ok.baseUrl, 'https://93.184.216.34/v1');
  // http 公网 → 拒绝
  assert.throws(() => saveConfig(s, {baseUrl: 'http://93.184.216.34/v1', model: 'm', apiKey: KEY}), /仅允许 https/);
  const badUrls = [
    'https://localhost/v1',
    'https://localhost:11434/v1',
    'https://127.0.0.1:11434/v1',
    'https://127.1.2.3/v1',
    'https://10.0.0.5:8080/v1',
    'https://172.16.0.9/v1',
    'https://172.31.255.1/v1',
    'https://192.168.1.10/v1',
    'https://169.254.169.254/latest/meta-data/',
    'https://0.0.0.0/v1',
    'https://[::1]:11434/v1',
    'https://[fc00::1]/v1',
    'https://[fe80::1]/v1',
    'https://[::ffff:127.0.0.1]/v1',
    'https://metadata.google.internal/v1',
    'https://100.64.0.1/v1',
  ];
  for (const bad of badUrls) {
    assert.throws(() => saveConfig(s, {baseUrl: bad, model: 'm', apiKey: KEY}), /在线版|云元数据|仅允许 https/, bad);
  }
  // 172.15/172.32 不在 172.16/12 私网段 → 允许
  assert.equal(saveConfig(s, {baseUrl: 'https://172.15.0.1/v1', model: 'm', apiKey: KEY}).baseUrl, 'https://172.15.0.1/v1');
  assert.equal(saveConfig(s, {baseUrl: 'https://172.32.0.1/v1', model: 'm', apiKey: KEY}).baseUrl, 'https://172.32.0.1/v1');

  // DNS 解析后校验（注入 lookup，离线）：解析到内网/元数据 → 拒绝；解析失败 → 拒绝；公网 → 允许
  const priv = async () => [{address: '10.1.2.3', family: 4}];
  await assert.rejects(() => validateEndpoint('https://llm.example.com/v1', {online: true, lookup: priv}), /解析到本机\/内网/);
  const fail = async () => { throw Error('ENOTFOUND'); };
  await assert.rejects(() => validateEndpoint('https://offline.example.com/v1', {online: true, lookup: fail}), /域名解析失败/);
  const pub = async () => [{address: '93.184.216.34', family: 4}];
  const v = await validateEndpoint('https://llm.example.com/v1', {online: true, lookup: pub});
  assert.equal(v.hostname, 'llm.example.com');
  assert.deepEqual(v.addresses, ['93.184.216.34']);
  await assert.rejects(
    () => validateEndpoint('https://llm.example.com/v1', {online: true, lookup: async () => [{address: '169.254.169.254', family: 4}]}),
    /云元数据/,
  );
  // 同步校验：在线拒绝 http/内网（供 saveConfig 与 chat/testModel 第一道校验使用）
  assert.throws(() => validateEndpointSync('http://93.184.216.34/v1', {online: true}), /仅允许 https/);
  assert.throws(() => validateEndpointSync('https://192.168.0.1/v1', {online: true}), /在线版不允许/);
  assert.equal(validateEndpointSync('https://93.184.216.34/v1', {online: true}).hostname, '93.184.216.34');

  // 桌面版（无 RADAR_ONLINE）：允许 localhost/私网与 http；始终拒绝元数据地址/主机名；域名解析到元数据也拒绝
  delete process.env.RADAR_ONLINE;
  const d = fakeStore();
  assert.equal(saveConfig(d, {baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen', apiKey: KEY}).baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(saveConfig(d, {baseUrl: 'http://192.168.1.20:8000/v1', model: 'qwen', apiKey: 'sk-new-key-9999'}).baseUrl, 'http://192.168.1.20:8000/v1');
  assert.equal(saveConfig(d, {baseUrl: 'http://localhost:11434/v1', model: 'qwen', apiKey: 'sk-new-key-8888'}).baseUrl, 'http://localhost:11434/v1');
  for (const bad of [
    'http://169.254.169.254/latest/meta-data/',
    'https://169.254.169.254/v1',
    'http://metadata.google.internal/computeMetadata/v1/',
    'https://metadata.google.internal/v1',
    'http://100.100.100.200/latest/meta-data/',
    'http://[fd00:ec2::254]/latest/meta-data/',
  ]) {
    assert.throws(() => saveConfig(d, {baseUrl: bad, model: 'm', apiKey: KEY}), /云元数据/, bad);
  }
  await assert.rejects(
    () => validateEndpoint('http://foo.example.com/v1', {online: false, lookup: async () => [{address: '169.254.169.254', family: 4}]}),
    /云元数据/,
  );
  // 桌面版：解析为公网或解析失败均放行（本地/内网模型、离线场景）
  const vd = await validateEndpoint('http://foo.example.com/v1', {online: false, lookup: async () => [{address: '93.184.216.34', family: 4}]});
  assert.equal(vd.hostname, 'foo.example.com');
  const vf = await validateEndpoint('http://foo.example.com/v1', {online: false, lookup: async () => { throw Error('ENOTFOUND'); }});
  assert.equal(vf.baseUrl, 'http://foo.example.com/v1');
});

test('chat/testModel 调用时再次校验：在线版拒绝已存的内网/http/元数据地址且不发请求、不泄露 key；桌面版 localhost 可用', async () => {
  const s = fakeStore();
  // 直接用 store 写入不合规配置（模拟旧配置或 env 变化后绕过保存校验的情况）
  s.put('setting', 'model', {baseUrl: 'http://127.0.0.1:11434/v1', model: 'm', apiKey: KEY});
  process.env.RADAR_ONLINE = '1';
  let called = 0;
  globalThis.fetch = async () => { called += 1; return successResponse('x'); };
  await assert.rejects(
    () => chat(s, [{role: 'user', content: 'hi'}]),
    (e) => {
      assert.match(e.message, /在线版|https/);
      assert.equal(e.message.includes(KEY), false);
      return true;
    },
  );
  assert.equal(called, 0, '不合规地址不得发出请求');
  const tm = await testModel(s);
  assert.equal(tm.ok, false);
  assert.match(tm.error, /在线版|https/);
  assert.equal(tm.error.includes(KEY), false);
  assert.equal(called, 0);

  // 元数据地址即使桌面版也拒绝（chat 与 testModel 都不发请求）
  delete process.env.RADAR_ONLINE;
  s.put('setting', 'model', {baseUrl: 'http://169.254.169.254/v1', model: 'm', apiKey: KEY});
  await assert.rejects(() => chat(s, [{role: 'user', content: 'hi'}]), /云元数据/);
  const tm2 = await testModel(s);
  assert.equal(tm2.ok, false);
  assert.match(tm2.error, /云元数据/);
  assert.equal(called, 0);

  // 桌面版 localhost（本地 Ollama 等）允许，正常发请求（不触发真 DNS 依赖：localhost 会解析）
  s.put('setting', 'model', {baseUrl: 'http://127.0.0.1:11434/v1', model: 'm', apiKey: KEY});
  const reply = await chat(s, [{role: 'user', content: 'hi'}]);
  assert.equal(reply, 'x');
  assert.equal(called, 1);
});

test('createModel 路由在线版：http/内网/元数据保存被拒（400），公网 https 通过；换 host 不带 key 被拒', async () => {
  process.env.RADAR_ONLINE = '1';
  const s = fakeStore();
  const svc = createModel({s});
  async function call({method = 'GET', p = '/api/model', body = {}} = {}) {
    const sent = [];
    const failed = [];
    await svc.handle({
      req: {method},
      res: {},
      p,
      q: new URLSearchParams(),
      body: async (max) => {
        const buf = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
        if (buf.length > max) throw Error('文件超出大小限制');
        return buf;
      },
      send: (value) => sent.push(value),
      fail: (msg, status = 400) => failed.push({msg, status}),
    });
    return {sent, failed};
  }
  let r = await call({method: 'POST', body: {baseUrl: 'http://93.184.216.34/v1', model: 'm', apiKey: KEY}});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /仅允许 https/);
  r = await call({method: 'POST', body: {baseUrl: 'https://10.0.0.5/v1', model: 'm', apiKey: KEY}});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /在线版不允许/);
  r = await call({method: 'POST', body: {baseUrl: 'https://169.254.169.254/latest/meta-data/', model: 'm', apiKey: KEY}});
  assert.match(r.failed[0].msg, /云元数据/);
  r = await call({method: 'POST', body: {baseUrl: 'https://93.184.216.34/v1', model: 'm', apiKey: KEY}});
  assert.equal(r.failed.length, 0);
  assert.equal(r.sent[0].baseUrl, 'https://93.184.216.34/v1');
  assert.equal(JSON.stringify(r.sent[0]).includes(KEY), false);
  // 换 host 不带 key → 400
  r = await call({method: 'POST', body: {baseUrl: 'https://93.184.216.35/v1', model: 'm'}});
  assert.equal(r.failed[0].status, 400);
  assert.match(r.failed[0].msg, /重新填写 API Key/);
  // 不改 origin 只改路径/模型 → 保留旧 key
  r = await call({method: 'POST', body: {baseUrl: 'https://93.184.216.34/v2', model: 'm2'}});
  assert.equal(r.failed.length, 0);
  assert.equal(r.sent[0].hasKey, true);
  assert.equal(r.sent[0].keyTail, 'abcd');
  assert.equal(r.sent[0].model, 'm2');
});
