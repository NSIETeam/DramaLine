// model.mjs — 全平台唯一模型配置与 OpenAI 兼容调用（Node 24，零依赖）
// 配置存储：s.put('setting', 'model', {baseUrl, model, apiKey, temperature?})
// 读取顺序：运行时配置（store）优先，其次环境变量 RADAR_MODEL_BASE_URL / RADAR_MODEL_API_KEY / RADAR_MODEL_NAME。
// 安全口径：
//  - getConfig / 接口响应绝不回显 apiKey；错误信息不携带 key；所有文本只作为数据发送。
//  - 更换模型接口地址（baseUrl 的 origin=协议+主机+端口 变化）时，必须重新填写 API Key（或 __CLEAR__ 清空），
//    否则拒绝保存，避免把已存 Key 发往新地址。
//  - 云元数据地址/主机名（169.254.169.254、metadata.google.internal 等）在桌面版与在线版一律拒绝。
//  - 在线版（RADAR_ONLINE=1）仅允许 https:// 公网地址；拒绝 localhost/回环/私网/链路本地/保留地址，
//    并在保存、chat、testModel 时做 DNS 解析后校验（解析失败拒绝）。桌面版允许 localhost/私网（本地 Ollama 等）。
import {BlockList, isIP} from 'node:net';
import {lookup as dnsLookup} from 'node:dns/promises';

export const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_MODEL = 'deepseek-chat';
export const DEFAULT_TEMPERATURE = 0.7;
export const DEFAULT_MAX_TOKENS = 2000;
export const DEFAULT_TIMEOUT_MS = 120000;
const CLEAR_KEY = '__CLEAR__';
const STORE_KIND = 'setting';
const STORE_KEY = 'model';
const MAX_HEADER_KEY = 500;

const env = (name) => {
  const v = process.env[name];
  return typeof v === 'string' ? v.trim() : '';
};
const nonEmpty = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

// 读取 store 中的配置记录；损坏或缺失都视为无运行时配置
function readRecord(s) {
  if (!s || typeof s.get !== 'function') return null;
  try {
    const rec = s.get(STORE_KIND, STORE_KEY);
    if (rec && typeof rec === 'object' && !Array.isArray(rec)) return rec;
    return null;
  } catch {
    return null;
  }
}

// 运行时配置与 env 合并后的有效配置（含 apiKey，仅模块内部使用）
function effective(s) {
  const rec = readRecord(s);
  const envBase = env('RADAR_MODEL_BASE_URL');
  const envKey = env('RADAR_MODEL_API_KEY');
  const envModel = env('RADAR_MODEL_NAME');
  const storeBase = nonEmpty(rec?.baseUrl);
  const storeModel = nonEmpty(rec?.model);
  const storeKey = nonEmpty(rec?.apiKey);
  // 字段级回退：运行时配置优先，其次 env，最后缺省值。__CLEAR__ 清空的是运行时保存的 key，
  // 若环境变量仍提供 key，则按「其次 env」继续回退（见使用说明 / 测试）。
  const envBaseNorm = (envBase || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const baseUrl = (storeBase || envBaseNorm).replace(/\/+$/, '');
  const model = storeModel || envModel || DEFAULT_MODEL;
  // 环境变量 Key 只用于环境变量配置的接口地址（同 origin）；避免把运维/共享 env Key 发往运行时另填的任意 host。
  const envKeyUsable = !!envKey && originOf(baseUrl) === originOf(envBaseNorm);
  const apiKey = storeKey || (envKeyUsable ? envKey : '') || '';
  const tempRaw = Number(rec?.temperature);
  const temperature = Number.isFinite(tempRaw) && tempRaw >= 0 && tempRaw <= 2 ? tempRaw : DEFAULT_TEMPERATURE;
  // source：有运行时 key → store；否则有 env key → env（清空运行时 key 后回退 env）；
  // 都没有 key 时，按 baseUrl/model 来自 store 还是 env/缺省标注。
  const source = storeKey ? 'store' : envKeyUsable ? 'env' : storeBase || storeModel ? 'store' : 'env';
  return {baseUrl, model, apiKey, temperature, source};
}

// 对外配置视图：不回显 apiKey，只给 hasKey 与（key 足够长时）末 4 位
export function getConfig(s) {
  const eff = effective(s);
  const hasKey = eff.apiKey.length > 0;
  const out = {
    configured: hasKey,
    baseUrl: eff.baseUrl,
    model: eff.model,
    hasKey,
    source: eff.source,
  };
  if (hasKey && eff.apiKey.length >= 8) out.keyTail = eff.apiKey.slice(-4);
  return out;
}

export function isConfigured(s) {
  return getConfig(s).configured;
}

// baseUrl 校验：接受 http/https URL，或本机/内网地址（可省略 http://，如 localhost:11434/v1）
const LOCAL_ADDR_RE = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|::1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?::\d{1,5})?(?:\/.*)?$/i;
export function normalizeBaseUrl(raw) {
  if (typeof raw !== 'string') throw Error('接口地址需为 http/https 地址或本机地址');
  let v = raw.trim();
  if (!v) throw Error('接口地址不能为空，请填写 http/https 地址或本机地址（如 http://127.0.0.1:11434/v1）');
  if (v.length > 500) throw Error('接口地址过长，请控制在 500 字以内');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
    if (!LOCAL_ADDR_RE.test(v)) throw Error('接口地址需为 http/https URL 或本机地址（如 http://127.0.0.1:11434/v1）');
    v = 'http://' + v;
  }
  let u;
  try {
    u = new URL(v);
  } catch {
    throw Error('接口地址格式不正确，请填写 http/https URL 或本机地址');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw Error('接口地址仅支持 http/https（或本机地址）');
  if (!u.hostname) throw Error('接口地址缺少主机名');
  if (u.username || u.password) throw Error('接口地址不要包含用户名或密码，API Key 请单独填写');
  return v.replace(/\/+$/, '');
}

// ---------- 接口地址安全校验（SSRF / Key 外送防护） ----------
const isOnline = () => process.env.RADAR_ONLINE === '1';

// 内网/回环/链路本地/保留地址段（在线版拒绝；桌面版只拒绝云元数据地址，允许 localhost/私网）
const PRIVATE_V4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) {
  try { PRIVATE_V4.addSubnet(net, prefix, 'ipv4'); } catch { /* 忽略非法段 */ }
}
const PRIVATE_V6 = new BlockList();
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
  ['2001:db8::', 32], ['64:ff9b::', 96], ['2002::', 16],
]) {
  try { PRIVATE_V6.addSubnet(net, prefix, 'ipv6'); } catch { /* 忽略非法段 */ }
}
// 云元数据地址/主机名：桌面版与在线版一律拒绝
const METADATA_IPS = ['169.254.169.254', '169.254.169.253', '100.100.100.200', 'fd00:ec2::254'];
const METADATA_HOSTNAMES = ['metadata.google.internal', 'metadata.goog', 'metadata', 'instance-data', 'metadata.azure.internal', 'metadata.tencentyun.com', 'metadata.aws.internal'];
const METADATA_HOST_RE = /^(?:metadata|instance-data)(?:\.|$)/i;
const LOCAL_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback']);
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.lan', '.home.arpa'];

function endpointError(message) {
  const e = new Error(message);
  e.friendly = true;
  return e;
}

function normHostname(h) {
  return String(h ?? '').trim().toLowerCase().replace(/\.+$/, '');
}

// URL.hostname 对 IPv6 带方括号；去掉后再交给 isIP
function stripBrackets(h) {
  const s = String(h ?? '');
  return s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1) : s;
}

// IPv4-mapped IPv6（::ffff:127.0.0.1 / ::ffff:7f00:1）还原成 IPv4 再校验
function unmapV4(ip) {
  const s = String(ip ?? '').toLowerCase();
  let m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (m) return m[1];
  m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
  if (m) {
    const hi = parseInt(m[1], 16);
    const lo = parseInt(m[2], 16);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  return '';
}

function isMetadataIp(ip) {
  let a = String(ip ?? '').toLowerCase();
  const mapped = unmapV4(a);
  if (mapped) a = mapped;
  return METADATA_IPS.includes(a);
}

function isBlockedPrivateIp(ip) {
  let a = String(ip ?? '').trim();
  const mapped = unmapV4(a);
  if (mapped) a = mapped;
  const v = isIP(a);
  if (v === 4) return PRIVATE_V4.check(a, 'ipv4');
  if (v === 6) return PRIVATE_V6.check(a, 'ipv6');
  return false;
}

function isMetadataHostname(host) {
  return METADATA_HOSTNAMES.includes(host) || METADATA_HOST_RE.test(host);
}

function isLocalHostname(host) {
  if (LOCAL_HOSTNAMES.has(host)) return true;
  return LOCAL_SUFFIXES.some((suf) => host.endsWith(suf));
}

function originOf(raw) {
  try {
    const u = new URL(String(raw ?? ''));
    return u.origin && u.origin !== 'null' ? u.origin : '';
  } catch {
    return '';
  }
}

// 同步校验（保存配置时用；也用于 chat/testModel 在 DNS 之前的第一道校验）：
//  - 云元数据地址/主机名始终拒绝；
//  - 在线版（RADAR_ONLINE=1）仅允许 https://，拒绝 localhost/回环/私网/链路本地/保留地址；
//  - 桌面版允许 localhost/私网与 http://（本地 Ollama 等），但元数据地址/主机名仍拒绝。
export function validateEndpointSync(raw, options = {}) {
  const online = options && typeof options === 'object' && options.online !== undefined ? !!options.online : isOnline();
  const baseUrl = normalizeBaseUrl(raw);
  let u;
  try {
    u = new URL(baseUrl);
  } catch {
    throw endpointError('接口地址格式不正确，请填写 http/https URL 或本机地址');
  }
  const host = normHostname(stripBrackets(u.hostname || ''));
  if (!host) throw endpointError('接口地址缺少主机名');
  const ipVersion = isIP(host);
  const isIp = ipVersion !== 0;
  if (isMetadataHostname(host)) throw endpointError(`接口地址指向云元数据主机名（${host}），已拒绝`);
  if (isIp) {
    if (isMetadataIp(host)) throw endpointError(`接口地址指向云元数据地址（${host}），已拒绝`);
    if (online) {
      if (u.protocol !== 'https:') throw endpointError('在线版仅允许 https:// 模型接口地址，请改用 https 地址（如 https://api.deepseek.com/v1）');
      if (isBlockedPrivateIp(host)) throw endpointError(`在线版不允许本机/内网/链路本地地址（${host}），已拒绝`);
    }
  } else if (online) {
    if (u.protocol !== 'https:') throw endpointError('在线版仅允许 https:// 模型接口地址，请改用 https 地址（如 https://api.deepseek.com/v1）');
    if (isLocalHostname(host)) throw endpointError(`在线版不允许本机/内网主机名（${host}），请使用公网 https 地址`);
  }
  return {baseUrl, protocol: u.protocol, hostname: host, isIP: isIp, ipVersion, online};
}

// DNS 结果短期缓存（仅对默认解析器生效；注入 lookup 的测试不走缓存）
const dnsCache = new Map();
const DNS_CACHE_TTL_MS = 30000;
const DNS_TIMEOUT_MS = 1200;

async function resolveHostAddresses(host, lookup) {
  const useCache = lookup === dnsLookup;
  const now = Date.now();
  if (useCache) {
    const hit = dnsCache.get(host);
    if (hit && hit.expires > now) return hit.addrs;
  }
  let raw;
  try {
    raw = await Promise.race([
      Promise.resolve().then(() => lookup(host, {all: true, verbatim: true})),
      new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), DNS_TIMEOUT_MS);
        if (typeof t.unref === 'function') t.unref();
      }),
    ]);
  } catch {
    raw = null;
  }
  const addrs = (Array.isArray(raw) ? raw : raw ? [raw] : [])
    .map((x) => (typeof x === 'string' ? x : String(x?.address ?? '')))
    .filter(Boolean);
  if (useCache && addrs.length) dnsCache.set(host, {expires: now + DNS_CACHE_TTL_MS, addrs});
  return addrs;
}

// 异步校验：先做同步校验，再对域名做 DNS 解析后校验（在线版解析失败拒绝；桌面版解析失败放行但元数据地址仍拒绝）。
// 说明：解析与 fetch 之间仍存在 DNS rebinding 的理论窗口，本实现按「保存/调用前解析校验」降低风险。
export async function validateEndpoint(raw, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const online = opts.online !== undefined ? !!opts.online : isOnline();
  const info = validateEndpointSync(raw, {online});
  if (info.isIP) return {...info, addresses: [info.hostname]};
  const lookup = typeof opts.lookup === 'function' ? opts.lookup : dnsLookup;
  const addrs = await resolveHostAddresses(info.hostname, lookup);
  if (!addrs.length) {
    if (online) throw endpointError(`接口域名解析失败（${info.hostname}），无法确认是否为公网地址，已拒绝`);
    return {...info, addresses: []};
  }
  for (const addr of addrs) {
    if (isMetadataIp(addr)) throw endpointError(`接口域名解析到云元数据地址（${addr}），已拒绝`);
    if (online && isBlockedPrivateIp(addr)) throw endpointError(`接口域名解析到本机/内网地址（${addr}），在线版不允许`);
  }
  return {...info, addresses: addrs};
}

// 保存配置；校验失败抛中文短句。apiKey 为空/省略保留旧值，传 __CLEAR__ 清空。
// 安全：baseUrl 的 origin（协议+主机+端口）变化时，必须提供新 API Key 或 __CLEAR__，否则拒绝沿用旧 Key。
// 返回保存后的 getConfig(s)（不含 apiKey）。
export function saveConfig(s, cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw Error('配置格式错误');
  if (!s || typeof s.put !== 'function') throw Error('本机配置存储不可用');
  const old = readRecord(s) || {};

  if (typeof cfg.baseUrl !== 'string') throw Error('接口地址需为 http/https 地址或本机地址');
  const baseUrl = normalizeBaseUrl(cfg.baseUrl);
  // 静态安全校验：在线版仅 https + 公网；元数据地址/主机名始终拒绝（域名 DNS 解析校验在 POST 路由与 chat/testModel 中做）
  validateEndpointSync(baseUrl);

  if (typeof cfg.model !== 'string' || !cfg.model.trim()) throw Error('模型名称不能为空');
  const model = cfg.model.trim();
  if (model.length > 120) throw Error('模型名称过长，请控制在 120 字以内');

  const next = {baseUrl, model};

  // apiKey：'__CLEAR__' 清空；空/省略沿用旧值（仅允许同 origin）；其余视为新 key
  if (cfg.apiKey !== undefined && cfg.apiKey !== null && typeof cfg.apiKey !== 'string') throw Error('API Key 格式错误');
  const keyIn = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : '';
  const clearing = keyIn === CLEAR_KEY;
  const newKey = keyIn && !clearing ? keyIn : '';
  if (newKey) {
    if (newKey.length > MAX_HEADER_KEY) throw Error('API Key 过长');
    if (/\s/.test(newKey)) throw Error('API Key 不能包含空白字符');
  }
  // 新旧 baseUrl 的 origin（协议+主机+端口）是否相同；旧有效 Key 可能来自运行时配置或环境变量
  const effOld = effective(s);
  const newOrigin = originOf(baseUrl);
  const oldOrigin = originOf(effOld.baseUrl);
  const sameOrigin = newOrigin && oldOrigin ? newOrigin === oldOrigin : effOld.baseUrl === baseUrl;
  // 换 origin 时无论省略 Key 还是 __CLEAR__，只要旧有效 Key（运行时或 env）存在就必须先提供新 Key；
  // 避免「清空运行时 Key + 换 host」让 env Key 被发往新地址，或把旧 Key 留在错误接口上。
  if (!sameOrigin && effOld.apiKey && !newKey) {
    throw Error('更换模型接口地址时请重新填写 API Key，避免把已存 Key 发往新地址（如只想清空旧 Key，请先在同一地址点「清除已存 Key」再更换地址）');
  }
  if (clearing) {
    next.apiKey = '';
  } else if (newKey) {
    next.apiKey = newKey;
  } else {
    next.apiKey = own(old, 'apiKey') ? (typeof old.apiKey === 'string' ? old.apiKey : '') : '';
  }

  // temperature：省略/空保留旧值；0–2 之间有效
  const tempGiven = cfg.temperature !== undefined && cfg.temperature !== null && cfg.temperature !== '';
  if (tempGiven) {
    const t = Number(cfg.temperature);
    if (!Number.isFinite(t) || t < 0 || t > 2) throw Error('temperature 需为 0–2 之间的数字');
    next.temperature = Math.round(t * 100) / 100;
  } else if (own(old, 'temperature') && Number.isFinite(Number(old.temperature))) {
    next.temperature = Number(old.temperature);
  }

  s.put(STORE_KIND, STORE_KEY, next);
  return getConfig(s);
}

// 中文短句错误，便于 UI 直接展示；不携带 key
function friendlyError(message, code) {
  const e = new Error(message);
  e.friendly = true;
  if (code) e.code = code;
  return e;
}

function scrub(text, apiKey) {
  let out = String(text || '');
  if (apiKey && apiKey.length >= 4) out = out.split(apiKey).join('***');
  return out;
}

function httpErrorMessage(status) {
  const code = Number(status);
  let hint = '';
  if (code === 401 || code === 403) hint = '（鉴权失败，请检查 API Key 是否正确、是否有该模型权限）';
  else if (code === 404) hint = '（接口不存在，请检查 baseUrl 是否应包含 /v1）';
  else if (code === 429) hint = '（请求过于频繁或额度不足，请稍后重试）';
  else if (code >= 500) hint = '（模型服务端暂不可用，请稍后重试）';
  else if (code === 400) hint = '（请求参数被拒绝，请检查模型名称与参数）';
  return `模型接口返回 HTTP ${Number.isFinite(code) && code > 0 ? code : '错误'}${hint}，请检查模型配置后重试`;
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) throw friendlyError('消息不能为空，至少提供一条 system/user 消息');
  const out = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') throw friendlyError('消息格式错误：需为 {role, content} 数组');
    const content = m.content;
    if (typeof content !== 'string' || !content.trim()) throw friendlyError('消息内容不能为空');
    const role = m.role === 'system' || m.role === 'assistant' || m.role === 'user' ? m.role : 'user';
    out.push({role, content});
  }
  return out;
}

function extractContent(data) {
  const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
  let content = choice && choice.message ? choice.message.content : undefined;
  if (Array.isArray(content)) {
    // 少数兼容接口把 content 拆成片段数组
    content = content
      .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw friendlyError('模型响应格式异常：未收到有效内容（返回为空或 choices 结构不符）', 'FORMAT');
  }
  return content.trim();
}

// 调用 OpenAI 兼容 /chat/completions；返回 content 字符串，失败抛中文短句。
export async function chat(s, messages, options = {}) {
  const eff = effective(s);
  if (!eff.apiKey) throw friendlyError('未配置平台模型，请先在「模型设置」中填写 API Key', 'NOT_CONFIGURED');
  const msgs = normalizeMessages(messages);
  const opts = options && typeof options === 'object' ? options : {};
  const tempIn = Number(opts.temperature);
  const temperature = Number.isFinite(tempIn) ? Math.min(2, Math.max(0, tempIn)) : eff.temperature;
  const maxIn = Number(opts.maxTokens);
  const maxTokens = Number.isFinite(maxIn) && maxIn > 0 ? Math.min(32000, Math.trunc(maxIn)) : DEFAULT_MAX_TOKENS;
  const timeoutIn = Number(opts.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutIn) && timeoutIn > 0 ? Math.min(600000, Math.trunc(timeoutIn)) : DEFAULT_TIMEOUT_MS;

  const fetchFn = globalThis.fetch;
  if (typeof fetchFn !== 'function') throw friendlyError('当前环境不支持网络请求，无法调用模型', 'NO_FETCH');
  // 每次调用都校验接口地址（在线版 https + 公网 + DNS 解析；元数据/内网/回环按规则拒绝），避免跳过保存直接触发 SSRF/Key 外送
  let endpoint;
  try {
    endpoint = await validateEndpoint(eff.baseUrl);
  } catch (e) {
    throw friendlyError(scrub(e?.message || '模型接口地址不合规，请检查模型配置', eff.apiKey), 'ENDPOINT');
  }
  const url = `${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const payload = {model: eff.model, messages: msgs, temperature, max_tokens: maxTokens};

  const ctrl = new AbortController();
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { ctrl.abort(); } catch {}
      reject(friendlyError('模型响应超时，请稍后重试或检查网络与接口地址', 'TIMEOUT'));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  const request = (async () => {
    let res;
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${eff.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
    } catch (e) {
      if (e && (e.name === 'AbortError' || /abort/i.test(String(e.message || '')))) {
        throw friendlyError('模型响应超时，请稍后重试或检查网络与接口地址', 'TIMEOUT');
      }
      throw friendlyError('模型请求失败，请检查网络或接口地址是否正确', 'NETWORK');
    }
    if (!res || typeof res !== 'object') throw friendlyError('模型响应格式异常：未收到有效响应', 'FORMAT');
    const status = Number(res.status);
    const ok = res.ok !== undefined ? !!res.ok : !Number.isFinite(status) || (status >= 200 && status < 300);
    if (!ok) {
      const err = friendlyError(httpErrorMessage(status));
      err.httpStatus = Number.isFinite(status) ? status : 0;
      throw err;
    }
    let data;
    try {
      if (typeof res.json === 'function') data = await res.json();
      else if (typeof res.text === 'function') data = JSON.parse(await res.text());
      else throw Error('no body reader');
    } catch {
      throw friendlyError('模型响应格式异常，请检查接口地址是否为 OpenAI 兼容接口', 'FORMAT');
    }
    return extractContent(data);
  })();

  try {
    return await Promise.race([request, timeoutPromise]);
  } catch (e) {
    const code = e?.code;
    if (e?.friendly) throw friendlyError(scrub(e.message, eff.apiKey), code);
    if (code === 'ABORT_ERR' || e?.name === 'AbortError') throw friendlyError('模型响应超时，请稍后重试或检查网络与接口地址', 'TIMEOUT');
    throw friendlyError('模型请求失败，请检查网络或接口地址是否正确', 'NETWORK');
  } finally {
    if (timer) clearTimeout(timer);
    try { ctrl.abort(); } catch {}
  }
}

// 发一条极短消息测通；不抛异常，返回 {ok, model, reply, latencyMs} 或 {ok:false, error}
export async function testModel(s, options = {}) {
  const cfg = getConfig(s);
  if (!cfg.configured) return {ok: false, error: '未配置平台模型，请先在「模型设置」中填写 API Key'};
  const timeoutIn = Number(options?.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutIn) && timeoutIn > 0 ? Math.min(120000, Math.trunc(timeoutIn)) : 30000;
  const started = Date.now();
  try {
    const reply = await chat(s, [
      {role: 'system', content: '你是连通性测试助手。只回复「连接正常」四个字，不要解释。'},
      {role: 'user', content: '请回复：连接正常'},
    ], {temperature: 0, maxTokens: 32, timeoutMs});
    const text = typeof reply === 'string' ? reply.trim() : '';
    if (!text) return {ok: false, error: '模型返回内容为空，请检查模型配置或稍后重试'};
    return {ok: true, model: cfg.model, reply: text.length > 80 ? `${text.slice(0, 80)}…` : text, latencyMs: Math.max(0, Date.now() - started)};
  } catch (e) {
    const msg = typeof e?.message === 'string' && /[\u4e00-\u9fff]/.test(e.message) ? e.message : '';
    return {ok: false, error: msg ? msg.slice(0, 180) : '连接测试失败，请检查网络与接口配置'};
  }
}

// 路由处理：GET /api/model · POST /api/model · POST /api/model/test
export function createModel({s} = {}) {
  if (!s || typeof s.get !== 'function' || typeof s.put !== 'function') throw Error('模型服务缺少可用的本机存储');
  async function handle({req, res, p, q, body, send, fail} = {}) {
    const path = String(p || '/').replace(/\/+$/, '') || '/';
    const method = String(req?.method || 'GET').toUpperCase();
    try {
      if (path === '/api/model') {
        if (method === 'GET') return send(getConfig(s));
        if (method === 'POST') {
          let raw;
          try {
            raw = await body(64 * 1024);
          } catch {
            return fail('请求内容超出大小限制', 413);
          }
          let data;
          try {
            data = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? ''));
          } catch {
            return fail('请求格式错误', 400);
          }
          if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('请求格式错误', 400);
          let saved;
          try {
            // 保存前做完整校验：先规范化 URL，再静态 + DNS 解析校验（在线版解析失败/解析到内网即拒绝）
            const normalized = normalizeBaseUrl(data.baseUrl);
            await validateEndpoint(normalized);
            saved = saveConfig(s, {...data, baseUrl: normalized});
          } catch (e) {
            return fail(e?.message || '保存失败，请检查配置', 400);
          }
          return send(saved || getConfig(s));
        }
        return fail('方法不匹配', 405);
      }
      if (path === '/api/model/test') {
        if (method !== 'POST') return fail('方法不匹配', 405);
        if (typeof body === 'function') {
          try { await body(8192); } catch { /* 测试接口不依赖请求体 */ }
        }
        return send(await testModel(s));
      }
      return fail('未找到', 404);
    } catch {
      return fail('模型服务暂不可用，请稍后重试', 500);
    }
  }
  return {handle};
}
