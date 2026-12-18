// 爆款短剧库与爆款逻辑：数据扫描、索引查询、逻辑页生成、模型学习笔记。
// 数据目录约定：<dataDir>/资料/**.md|txt；索引文件 <dataDir>/index.json（数组）。
// createHits({s, dir}) 中 dir 可为应用目录、hits-data 目录或包含 index.json/资料 的任意目录；
// 若 dir 是 Application Support 之类的数据目录（不含 hits-data），则回退到本模块同目录的 hits-data
// （打包后即 runtime/hits-data），因此 server.mjs 直接传 dir 即可。
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {open, readFile, readdir, realpath, stat} from 'node:fs/promises';
import {basename, dirname, isAbsolute, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = join(HERE, 'hits-data');
const MAX_PROMPT_CHARS = 12000;
const EXCERPT_MIN = 120;
const EXCERPT_MAX = 200;

export const KIND_ORDER = ['breakdown', 'script', 'method', 'rank', 'opensource', 'index'];
export const KIND_LABELS = {breakdown: '爆款拆解', script: '剧本试读', method: '写法方法论', rank: '榜单数据', opensource: '开源剧本', index: '索引'};

const KIND_BY_DIR = {
  '00-索引': 'index',
  '01-爆款拆解': 'breakdown',
  '02-剧本试读前3集': 'script',
  '03-写法方法论': 'method',
  '04-榜单与数据': 'rank',
  '05-开源剧本库': 'opensource',
};
const KIND_BY_INDEX = ['index', 'breakdown', 'script', 'method', 'rank', 'opensource'];

const TITLE_OVERRIDES = {
  '00-索引/llms.txt': '我爱剧本 · 站点索引（llms.txt）',
  '00-索引/llms-full.txt': '我爱剧本 · 全量结构化索引（llms-full.txt）',
  '05-开源剧本库/assets/template.md': '短剧/AI漫剧标准台本空白模板',
};

const META_LINE = /^(来源站点|来源|网页原文|网页地址|Markdown 镜像|所属总榜|版权归属与异议处理|版权归属|商务合作说明|商务合作|合作说明与定制开发|数据许可|资料整理更新|资料收录|收录范围|人物资料|公开分场拉片|观测期最高热度|最近采集热度|选题复核日期|核验更新日期|最近更新日期|资料核验更新|整理日期|档案整理核验|数据核验日期|数据来源|数据说明|阅读范围|统计口径|说明|转写稿状态|收录更新|目录核验更新|收录成品剧本|统计范围)[：:]/;

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------
const round1 = n => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const pctText = (n, d) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '—');
const fmtWan = n => {
  if (!Number.isFinite(n)) return '—';
  const v = round1(n / 1e4);
  return `${v} 万`;
};
const fmtInt = n => (Number.isFinite(n) ? n.toLocaleString('en-US') : '—');
const firstSentence = (text, max = 58) => {
  const source = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!source) return '';
  const m = /^(.{6,}?[。！？!?；;])/.exec(source);
  let s = m ? m[1] : source;
  if (s.length > max) {
    const cut = s.slice(0, max);
    const idx = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('、'), cut.lastIndexOf(','));
    s = (idx >= 16 ? cut.slice(0, idx) : cut) + '…';
  }
  return s;
};

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function kindForRel(rel) {
  const top = String(rel).split('/')[0];
  if (KIND_BY_DIR[top]) return KIND_BY_DIR[top];
  const m = /^0(\d)-/.exec(top);
  if (m) return KIND_BY_INDEX[Number(m[1])] ?? null;
  return String(rel).includes('/') ? null : 'index';
}

function makeId(kind, rel) {
  let p = String(rel).replace(/\.(md|txt)$/i, '');
  const prefix = {
    breakdown: '01-爆款拆解/',
    script: '02-剧本试读前3集/',
    method: '03-写法方法论/',
    rank: '04-榜单与数据/',
    opensource: '05-开源剧本库/',
  }[kind];
  if (prefix && p.startsWith(prefix)) p = p.slice(prefix.length);
  return `${kind}:${p}`;
}

async function readHead(file, maxBytes = 16384) {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const {bytesRead} = await fh.read(buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

async function walk(root) {
  const out = [];
  async function rec(dir, rel) {
    let entries;
    try {
      entries = await readdir(dir, {withFileTypes: true});
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await rec(join(dir, e.name), r);
      else if (e.isFile() && /\.(md|txt)$/i.test(e.name)) out.push(r);
    }
  }
  await rec(root, '');
  return out;
}

// ---------------------------------------------------------------------------
// Markdown 头部与摘要解析
// ---------------------------------------------------------------------------
function headerField(text, name) {
  const re = new RegExp(`^[ \\t]*-[ \\t]*${escapeRe(name)}[：:][ \\t]*(.+?)[ \\t]*$`, 'm');
  const m = re.exec(text);
  return m ? m[1].trim() : '';
}

function stripInline(s) {
  return String(s)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<https?:\/\/[^>]+>/g, ' ')
    .replace(/https?:\/\/[^\s，。；）)】]+/g, ' ')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/\u00a0/g, ' ');
}

function cleanBlock(line) {
  let s = String(line ?? '').trim();
  if (!s) return '';
  s = s
    .replace(/^>\s?/, '')
    .replace(/^[-*+•]\s+/, '')
    .replace(/^\d+[.、)]\s+/, '')
    .replace(/^\[[ xX]\]\s+/, '');
  s = stripInline(s);
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[：:，,、；;]+/, '').trim();
  return s;
}

function sectionLines(text, name) {
  const lines = text.split(/\r?\n/);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = /^##\s+(.+?)\s*$/.exec(lines[i]);
    if (m && m[1].replace(/[：:]/g, '').trim() === name) {
      start = i + 1;
      continue;
    }
    if (start >= 0 && /^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return start < 0 ? [] : lines.slice(start, end);
}

function blocksFromLines(lines, {min = 6, skipMeta = true} = {}) {
  const out = [];
  let fence = false;
  for (const raw of lines) {
    const t = String(raw).trim();
    if (/^```/.test(t)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (!t || /^#{1,6}\s/.test(t) || /^\|/.test(t)) continue;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t) || /^<!--/.test(t)) continue;
    if (/^\[[^\]]+\]\([^)]*\)\s*$/.test(t)) continue; // 纯链接行
    const c = cleanBlock(t);
    if (!c || c.length < min) continue;
    if (skipMeta && META_LINE.test(c)) continue;
    if (/^https?:\/\//.test(c)) continue;
    if (/^[^，。；：]{0,14}→$/.test(c)) continue;
    out.push(c);
  }
  return out;
}

function plainParagraphs(lines) {
  const out = [];
  let fence = false;
  for (const raw of lines) {
    const t = String(raw).trim();
    if (/^```/.test(t)) {
      fence = !fence;
      continue;
    }
    if (fence || !t) continue;
    if (/^#{1,6}\s/.test(t) || /^[-*+•]\s/.test(t) || /^\d+[.、)]\s/.test(t) || /^>/.test(t) || /^\|/.test(t)) continue;
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t) || /^<!--/.test(t)) continue;
    const c = cleanBlock(t);
    if (!c || c.length < 8) continue;
    if (META_LINE.test(c) || /^https?:\/\//.test(c)) continue;
    out.push(c);
  }
  return out;
}

function rankHeaderProse(text) {
  const preferred = [];
  const rest = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*-\s+/.test(line)) continue;
    if (/https?:\/\//.test(line)) continue;
    const c = cleanBlock(line);
    if (!c || c.length < 8) continue;
    if (META_LINE.test(c) && !/^(说明|统计口径|数据说明|数据来源|阅读范围)/.test(c)) continue;
    if (/^(网页|Markdown|所属总榜|合作说明|商务合作|版权)/.test(c)) continue;
    if (/^(说明|统计口径|数据说明|数据来源|阅读范围)/.test(c)) preferred.push(c);
    else rest.push(c);
  }
  return [...preferred, ...rest];
}

function readFrontmatter(text) {
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n/.exec(text);
  if (!m) return {};
  const body = m[1];
  const out = {};
  for (const key of ['name', 'description']) {
    const r = new RegExp(`^${key}:[ \\t]*([\\s\\S]*?)(?=^[A-Za-z_][\\w-]*:|(?![\\s\\S]))`, 'm').exec(body);
    if (r) {
      out[key] = r[1]
        .replace(/^>\s?/gm, '')
        .replace(/^["']|["']$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
  return out;
}

function blockquoteBlocks(lines) {
  const out = [];
  for (const raw of lines) {
    if (!/^\s*>/.test(raw)) continue;
    const c = cleanBlock(raw);
    if (c && c.length >= 6 && !META_LINE.test(c)) out.push(c);
  }
  return out;
}

function extractExcerptBlocks(kind, text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  const seen = new Set();
  const push = arr => {
    for (const b of arr) {
      if (!b) continue;
      const key = b.slice(0, 48);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(b);
    }
  };
  const section = name => blocksFromLines(sectionLines(text, name), {min: 6});

  if (kind === 'breakdown') {
    for (const name of ['剧情简介', '剧情速览', '主要看点']) push(section(name));
    push(blocksFromLines(lines));
  } else if (kind === 'script') {
    for (const name of ['故事梗概', '剧情简介', '核心看点']) push(section(name));
    push(blocksFromLines(lines));
  } else if (kind === 'method') {
    for (const name of ['专题核心摘要', '核心摘要', '摘要', '内容摘要']) {
      const b = section(name);
      if (b.length) {
        push(b);
        break;
      }
    }
    push(blocksFromLines(lines));
  } else if (kind === 'rank') {
    const hp = rankHeaderProse(text);
    push(hp.filter(c => /^(说明|统计口径|数据说明|数据来源|阅读范围)/.test(c)));
    push(plainParagraphs(lines));
    push(hp.filter(c => !/^(说明|统计口径|数据说明|数据来源|阅读范围)/.test(c)));
    if (out.join('').length < 40) push(blocksFromLines(lines));
  } else if (kind === 'opensource') {
    const fm = readFrontmatter(text);
    if (fm.description) {
      const c = cleanBlock(fm.description);
      if (c.length >= 12) push([c]);
    }
    push(blockquoteBlocks(lines));
    push(blocksFromLines(lines));
  } else {
    push(blockquoteBlocks(lines));
    push(blocksFromLines(lines));
  }
  return out;
}

function libSummary(ctx) {
  const c = ctx.counts ?? {};
  return `学习库当前共 ${fmtInt(ctx.total ?? 0)} 条索引：爆款拆解 ${c.breakdown ?? 0}、剧本试读 ${c.script ?? 0}、写法方法论 ${c.method ?? 0}、榜单数据 ${c.rank ?? 0}、开源剧本 ${c.opensource ?? 0}、索引 ${c.index ?? 0}。`;
}

function paddingFor(kind, meta, ctx) {
  const lib = libSummary(ctx);
  const tail = '内容来自「短剧学习库」资料整理，仅供剧本结构与节奏研读；打开条目可阅读完整原文。';
  if (kind === 'breakdown') {
    const bits = [`本条为爆款拆解${meta.sourceTitle ? `《${meta.sourceTitle}》` : `《${meta.title}》`}`];
    if (Number.isFinite(meta.episodes)) bits.push(`资料收录 ${meta.episodes} 集`);
    if (Number.isFinite(meta.heat)) bits.push(`观测期最高热度 ${fmtWan(meta.heat)}`);
    if (meta.tags?.length) bits.push(`题材标签：${meta.tags.join('、')}`);
    return `${bits.join('，')}。${lib}${tail}`;
  }
  if (kind === 'script') {
    const bits = [`本条为剧本试读${meta.sourceTitle ? `《${meta.sourceTitle}》` : `《${meta.title}》`}`];
    if (Number.isFinite(meta.episodes)) bits.push(`全剧 ${meta.episodes} 集`);
    if (meta.tags?.length) bits.push(`题材：${meta.tags.join('、')}`);
    bits.push('可免费试读前 3 集');
    return `${bits.join('，')}。${lib}${tail}`;
  }
  if (kind === 'method') {
    return `本条为写法方法论《${meta.title}》${meta.tags?.length ? `（${meta.tags.join('、')}）` : ''}，可结合「爆款逻辑」页的样本统计与 10 条检查清单对照阅读。${lib}`;
  }
  if (kind === 'rank') {
    return `本条为榜单与数据《${meta.title}》，可点开阅读完整榜单、统计口径与明细。${lib}`;
  }
  if (kind === 'opensource') {
    return `本条为开源剧本库资料《${meta.title}》，可点开阅读完整原文。${lib}`;
  }
  return `本条为资料库索引《${meta.title}》，只索引标题与说明，不把全量正文塞入摘要。${lib}`;
}

function fitExcerpt(text) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length > EXCERPT_MAX) {
    const cut = s.slice(0, EXCERPT_MAX);
    let idx = -1;
    for (let i = cut.length - 1; i >= EXCERPT_MIN; i--) {
      if ('。！？!?；;'.includes(cut[i])) {
        idx = i;
        break;
      }
    }
    if (idx >= EXCERPT_MIN) s = cut.slice(0, idx + 1);
    else {
      let cidx = -1;
      for (let i = cut.length - 2; i >= 130; i--) {
        if ('，,、'.includes(cut[i])) {
          cidx = i;
          break;
        }
      }
      s = cidx >= 130 ? `${cut.slice(0, cidx)}…` : `${cut.slice(0, EXCERPT_MAX - 1)}…`;
    }
  }
  return s;
}

function buildExcerpt(kind, text, meta, ctx, rel) {
  if (kind === 'opensource' && rel === '05-开源剧本库/assets/template.md') {
    return fitExcerpt('短剧与 AI 漫剧标准文字台本空白模板：含类型、集数、单集时长、画幅、主题、故事梗概、人物小传、分集大纲与逐集正文（含场头、动作、对白、内心独白与卡点）等填写位；可复制后按题材与集数填写，配套格式规范见开源剧本库 references/format-spec.md。');
  }
  if (kind === 'index') {
    const lines = text.split(/\r?\n/);
    const quote = cleanBlock(lines.find(l => /^\s*>/.test(l)) ?? '');
    let base = '';
    if (rel.endsWith('llms-full.txt')) {
      base = `我爱剧本全量作品结构化索引（llms-full.txt）：含全部在架拆解剧梗概、角色与热度；本页只索引标题与说明，不把全量正文塞入摘要，需要时点开条目读取完整原文。${libSummary(ctx)}`;
    } else if (rel.endsWith('llms.txt')) {
      base = quote || '我爱剧本站点索引：汇总成品剧本、写法专题、题材专页、统计页与栏目导航。';
    } else {
      const c = ctx.counts ?? {};
      base = `${quote || '爆款短剧学习库 · 文件清单。'}学习库当前共 ${fmtInt(ctx.total ?? 0)} 条可索引条目：爆款拆解 ${c.breakdown ?? 0}、剧本试读 ${c.script ?? 0}、写法方法论 ${c.method ?? 0}、榜单数据 ${c.rank ?? 0}、开源剧本 ${c.opensource ?? 0}、索引 ${c.index ?? 0}；按 00-索引、01-爆款拆解、02-剧本试读前3集、03-写法方法论、04-榜单与数据、05-开源剧本库 组织。`;
    }
    const fit = fitExcerpt(base);
    if (fit.length >= EXCERPT_MIN) return fit;
    return fitExcerpt(`${fit}${paddingFor(kind, meta, ctx)}`);
  }

  const blocks = extractExcerptBlocks(kind, text);
  let base = '';
  for (const b of blocks) {
    if (!b) continue;
    if (base) {
      if (!/[。！？!?；;：:，,、…]$/.test(base)) base += '。';
      base += b;
    } else base = b;
    if (base.length >= 150) break;
  }
  base = base.replace(/\s+/g, ' ').trim();
  if (base.length < EXCERPT_MIN) {
    const pad = paddingFor(kind, meta, ctx);
    base = `${base}${base && !/[。！？!?；;]$/.test(base) ? '。' : ''}${pad}`;
  }
  let out = fitExcerpt(base);
  if (out.length < EXCERPT_MIN) out = fitExcerpt(`${out}${paddingFor(kind, meta, ctx)}`);
  return out;
}

// ---------------------------------------------------------------------------
// 字段解析
// ---------------------------------------------------------------------------
function parseHeatValue(raw) {
  if (!raw) return null;
  const m = /([\d,]+(?:\.\d+)?)\s*(亿|万)?/.exec(String(raw));
  if (!m) return null;
  let v = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(v)) return null;
  if (m[2] === '亿') v *= 1e8;
  else if (m[2] === '万') v *= 1e4;
  return Math.round(v);
}

function splitTags(raw) {
  return [...new Set(
    String(raw ?? '')
      .split(/\s*[\/／、,，|｜]\s*/)
      .map(s => s.replace(/^[《「【（(\s]+|[》」】）)\s]+$/g, '').trim())
      .filter(s => s && s.length <= 24),
  )];
}

const METHOD_GENRE_TAGS = {
  'ancient-court-intrigue': ['古装权谋', '写法'],
  'apocalypse-hoarding': ['末世求生', '写法'],
  'book-transmigration-mindreading': ['穿书', '读心', '写法'],
  'ceo-marriage-first': ['先婚后爱', '甜宠虐恋', '写法'],
  'cute-kid-family': ['萌宝团宠', '写法'],
  'era-70s-80s': ['年代逆袭', '写法'],
  'family-comedy': ['家庭伦理', '家庭群像', '写法'],
  'family-ethics': ['家庭伦理', '写法'],
  'female-lead-revenge': ['女强复仇', '写法'],
  'rebirth-revenge': ['重生', '复仇', '写法'],
  'rural-entrepreneurship': ['乡村种田', '创业致富', '写法'],
  'superpower-fantasy': ['奇幻脑洞', '异能', '写法'],
  'sweet-romance-workplace': ['甜宠虐恋', '都市爱情', '写法'],
  'system-goldfinger': ['系统', '神豪', '写法'],
  'transmigration-conflict': ['穿越', '古装穿越', '写法'],
  'urban-comeback': ['都市逆袭', '写法'],
  'urban-metaphysics-mystery': ['都市玄学', '悬疑', '写法'],
  'war-god-male-lead': ['大男主', '战神', '写法'],
  'wealthy-family-feud': ['豪门', '写法'],
  'xianxia-cultivation': ['仙侠修仙', '写法'],
};
const METHOD_SAMPLE_GENRE = {
  'script-sample-16495b28': '萌宝团宠',
  'script-sample-27624004': '古装权谋',
  'script-sample-350c35bd': '仙侠修仙',
  'script-sample-3698f350': '创业致富',
  'script-sample-5bd71a47': '乡村种田',
  'script-sample-6f3d62d6': '悬疑复仇',
  'script-sample-7b3165f1': '奇幻脑洞',
  'script-sample-9070a529': '女强复仇',
  'script-sample-b314b3da': '家庭逆袭',
  'script-sample-bf20a7da': '甜宠虐恋',
  'script-sample-e9966e82': '末世求生',
  'script-sample-eb08f1ca': '年代逆袭',
  'script-sample-f35b1b47': '古装穿越',
  'script-sample-fc901ce3': '都市逆袭',
};
const METHOD_TOPIC_TAGS = {
  'opening-conflict': ['开篇冲突', '写法'],
  'conflict-escalation': ['冲突升级', '写法'],
  'episode-hooks': ['集末钩子', '写法'],
  'paywall-design': ['付费点', '写法'],
  'reversal-payoff': ['反转', '写法'],
  'reveal-timing': ['亮底时机', '写法'],
  'character-arcs': ['人物弧光', '写法'],
  'relationship-engine': ['关系引擎', '写法'],
  'hongguo-fanqie-script-standard': ['剧本规格', '红果', '番茄'],
  'qimao-adaptation-script-standard': ['剧本规格', '七猫'],
  'manju-script-spec': ['剧本规格', '漫剧'],
  'manju-vs-live-action-script': ['剧本规格', '漫剧'],
  'script-format-template': ['剧本规格', '格式模板'],
  'novel-adaptation-selection': ['选本改编', '小说改编'],
  'finished-script-selection': ['选本改编'],
  'ready-to-shoot-scripts': ['选本改编', '完本剧本'],
  'ai-manju-ready-scripts': ['选本改编', 'AI漫剧'],
  'ai-manju-script-workflow-guide': ['AI创作', '漫剧'],
  'script-cooperation-modes': ['选本改编', '合作模式'],
  'ai-script-writing-stages-and-pitfalls': ['AI创作', '工作流', '阶段方法'],
};

const RANK_TAGS = {
  hot: ['榜单', '热播总榜'],
  live: ['榜单', '真人剧'],
  manju: ['榜单', '漫剧'],
  'ai-manju': ['榜单', 'AI漫剧'],
  new: ['榜单', '新剧'],
  trending: ['榜单', '热搜'],
  charts: ['榜单', '榜单导航'],
  trends: ['榜单', '题材风向'],
  genre: ['数据', '题材分布'],
  paywall: ['数据', '付费点'],
  dialogue: ['数据', '台词'],
  wind: ['数据', '热度'],
  stats: ['数据', '总览'],
  qa: ['数据', '问答'],
  studies: ['目录', '拆解'],
  all: ['目录', '拆解'],
  sale: ['目录', '成品剧本'],
  samples: ['目录', '范文模板'],
  topics: ['专题', '人设爽点'],
};
const OPENSOURCE_TAGS = {
  'README': ['开源剧本', '说明'],
  'SKILL': ['开源剧本', '格式规范'],
  'CORE-SKILL': ['开源剧本', '核心工作流'],
  'assets/template': ['开源剧本', '空白模板'],
  'references/formulas': ['开源剧本', '编剧公式'],
  'references/format-spec': ['开源剧本', '格式规范'],
  'references/script-database': ['开源剧本', '标杆剧本库'],
  'references/workflow-novel-to-script': ['开源剧本', '工作流'],
};

function tagsFor(kind, rel, text) {
  const slug = rel.replace(/\.(md|txt)$/i, '');
  const base = basename(rel).replace(/\.(md|txt)$/i, '');
  if (kind === 'breakdown') return splitTags(headerField(text, '题材与母题标签'));
  if (kind === 'script') return splitTags(headerField(text, '题材'));
  if (kind === 'method') {
    if (METHOD_SAMPLE_GENRE[base]) return [METHOD_SAMPLE_GENRE[base], '范文样章'];
    if (METHOD_GENRE_TAGS[base]) return [...METHOD_GENRE_TAGS[base]];
    if (METHOD_TOPIC_TAGS[base]) return [...METHOD_TOPIC_TAGS[base]];
    return [];
  }
  if (kind === 'rank') return RANK_TAGS[base] ? [...RANK_TAGS[base]] : ['榜单数据'];
  if (kind === 'opensource') {
    const key = slug.replace(/^05-开源剧本库\//, '');
    if (OPENSOURCE_TAGS[key]) return [...OPENSOURCE_TAGS[key]];
    if (key.startsWith('references/')) return ['开源剧本', '参考文档'];
    return ['开源剧本'];
  }
  if (kind === 'index') {
    if (rel.endsWith('llms-full.txt')) return ['索引', '全量索引'];
    if (rel.endsWith('llms.txt')) return ['索引', '站点索引'];
    return ['索引', '文件清单'];
  }
  return [];
}

function sourceTitleFor(kind, title) {
  if (kind !== 'breakdown' && kind !== 'script') return null;
  const m = /《([^》]+)》/.exec(title);
  if (m) return m[1].trim();
  if (kind === 'breakdown') {
    const first = title.split(/\s*[·|｜]\s*/)[0].replace(/短剧剧情拆解.*$/, '').trim();
    if (first && first !== title) return first;
  }
  return null;
}

function parseEntry({rel, kind, text, ctx, truncated = false}) {
  let title = TITLE_OVERRIDES[rel] ?? '';
  if (!title) {
    const m = /^#\s+(.+?)\s*$/m.exec(text);
    title = (m?.[1] ?? '').replace(/\s*\|\s*我爱剧本\s*$/, '').trim();
  }
  if (!title) title = basename(rel).replace(/\.(md|txt)$/i, '');
  const sourceTitle = sourceTitleFor(kind, title);
  const tags = tagsFor(kind, rel, text);
  let heat = null;
  let episodes = null;
  if (kind === 'breakdown') {
    heat = parseHeatValue(headerField(text, '观测期最高热度')) ?? parseHeatValue(headerField(text, '最近采集热度'));
    const m = /资料收录[：:]\s*(\d+)\s*集/.exec(text) || /本站资料收录\s*(\d+)\s*集/.exec(text) || /收录范围[：:]\s*第\s*\d+\s*[–\-~至]\s*(\d+)\s*集/.exec(text);
    if (m) episodes = Number(m[1]);
  } else if (kind === 'script') {
    const m = /全剧集数[：:]\s*(\d+)\s*集/.exec(text) || /共\s*(\d+)\s*集/.exec(text);
    if (m) episodes = Number(m[1]);
  }
  if (Number.isFinite(episodes) && (!Number.isInteger(episodes) || episodes <= 0)) episodes = null;
  if (Number.isFinite(heat) && heat <= 0) heat = null;
  const base = {
    id: makeId(kind, rel),
    kind,
    title,
    file: `${ctx.prefix ?? ''}${rel}`,
    tags,
    genre: tags[0] ?? null,
    heat,
    episodes,
    sourceTitle,
  };
  const excerpt = buildExcerpt(kind, text, base, ctx, rel);
  return {...base, excerpt};
}

// ---------------------------------------------------------------------------
// 扫描与索引
// ---------------------------------------------------------------------------
export async function scanLibrary(dataDir) {
  const root = resolve(String(dataDir));
  const dataRoot = join(root, '资料');
  const st = await stat(dataRoot).catch(() => null);
  let scanRoot;
  let prefix;
  if (st?.isDirectory()) {
    scanRoot = dataRoot;
    prefix = '资料/';
  } else {
    const names = await readdir(root).catch(() => []);
    const looksLikeLibrary = names.some(n => /^0\d-/.test(n)) || names.includes('清单.md');
    if (!looksLikeLibrary) return [];
    scanRoot = root;
    prefix = '';
  }
  const files = await walk(scanRoot);
  const kinds = new Map();
  const counts = Object.fromEntries(KIND_ORDER.map(k => [k, 0]));
  for (const rel of files) {
    const kind = kindForRel(rel);
    if (!kind) continue;
    kinds.set(rel, kind);
    counts[kind]++;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const ctx = {counts, total, prefix};
  const entries = [];
  for (const rel of files) {
    const kind = kinds.get(rel);
    if (!kind) continue;
    const abs = join(scanRoot, rel);
    const info = await stat(abs);
    const truncated = info.size > 131072;
    const text = truncated ? await readHead(abs, 16384) : await readFile(abs, 'utf8');
    const entry = parseEntry({rel, kind, text, ctx, truncated});
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) => {
    const d = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
    if (d) return d;
    return a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
  });
  return entries;
}

export async function buildIndex(dataDir) {
  return scanLibrary(dataDir);
}

// ---------------------------------------------------------------------------
// 列表查询
// ---------------------------------------------------------------------------
function normalizeEntry(e) {
  const tags = Array.isArray(e.tags) ? e.tags.map(String) : [];
  return {
    id: String(e.id ?? ''),
    kind: KIND_ORDER.includes(e.kind) ? e.kind : String(e.kind ?? ''),
    title: String(e.title ?? ''),
    file: String(e.file ?? ''),
    tags,
    genre: e.genre ?? tags[0] ?? null,
    heat: Number.isFinite(e.heat) ? e.heat : null,
    episodes: Number.isFinite(e.episodes) ? e.episodes : null,
    sourceTitle: e.sourceTitle ?? null,
    excerpt: String(e.excerpt ?? ''),
  };
}

function publicItem(e) {
  return {
    id: e.id,
    kind: e.kind,
    title: e.title,
    sourceTitle: e.sourceTitle ?? null,
    tags: Array.isArray(e.tags) ? e.tags : [],
    heat: Number.isFinite(e.heat) ? e.heat : null,
    episodes: Number.isFinite(e.episodes) ? e.episodes : null,
    excerpt: e.excerpt ?? '',
  };
}

function tagRanking(items, max = 30) {
  const freq = new Map();
  for (const e of items) for (const t of e.tags ?? []) freq.set(t, (freq.get(t) ?? 0) + 1);
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, max)
    .map(([tag]) => tag);
}

export function listHits(entries, params = {}) {
  const index = (Array.isArray(entries) ? entries : []).map(normalizeEntry);
  const counts = Object.fromEntries(KIND_ORDER.map(k => [k, 0]));
  for (const e of index) if (counts[e.kind] != null) counts[e.kind]++;
  const tags = tagRanking(index, 30);
  const q = String(params.q ?? '').trim().toLowerCase().slice(0, 80);
  const kind = String(params.kind ?? '').trim();
  const tag = String(params.tag ?? '').trim();
  const offRaw = Number(params.offset);
  const offset = Number.isFinite(offRaw) && offRaw > 0 ? Math.floor(offRaw) : 0;
  const limRaw = Number(params.limit);
  const limit = Number.isFinite(limRaw) && limRaw > 0 ? Math.min(100, Math.floor(limRaw)) : 20;
  const hay = e => `${e.title}\n${e.sourceTitle ?? ''}\n${e.tags.join(' ')}\n${e.excerpt}`.toLowerCase();
  const filtered = index.filter(e => {
    if (kind && e.kind !== kind) return false;
    if (tag && !e.tags.includes(tag)) return false;
    if (q && !hay(e).includes(q)) return false;
    return true;
  });
  const kindPos = e => {
    const i = KIND_ORDER.indexOf(e.kind);
    return i < 0 ? KIND_ORDER.length : i;
  };
  const sorted = filtered.slice().sort((a, b) => {
    const ka = kindPos(a);
    const kb = kindPos(b);
    if (ka !== kb) return ka - kb;
    const ha = Number.isFinite(a.heat) ? a.heat : -Infinity;
    const hb = Number.isFinite(b.heat) ? b.heat : -Infinity;
    if (ha !== hb) return hb - ha;
    return a.title.localeCompare(b.title, 'zh-CN') || a.id.localeCompare(b.id);
  });
  return {
    total: sorted.length,
    counts,
    tags,
    items: sorted.slice(offset, offset + limit).map(publicItem),
  };
}

// ---------------------------------------------------------------------------
// 爆款逻辑：统计 + 方法论目录 + 检查清单
// ---------------------------------------------------------------------------
const EPISODE_BUCKETS = [
  {label: '≤39 集', test: v => v < 40},
  {label: '40–59 集', test: v => v >= 40 && v < 60},
  {label: '60–79 集', test: v => v >= 60 && v < 80},
  {label: '80–99 集', test: v => v >= 80 && v < 100},
  {label: '100–149 集', test: v => v >= 100 && v < 150},
  {label: '150–199 集', test: v => v >= 150 && v < 200},
  {label: '≥200 集', test: v => v >= 200},
];
const HEAT_BUCKETS = [
  {label: '1000 万以下', test: v => v < 1000},
  {label: '1000–1999 万', test: v => v >= 1000 && v < 2000},
  {label: '2000–2999 万', test: v => v >= 2000 && v < 3000},
  {label: '3000–3999 万', test: v => v >= 3000 && v < 4000},
  {label: '4000–4999 万', test: v => v >= 4000 && v < 5000},
  {label: '5000–5999 万', test: v => v >= 5000 && v < 6000},
  {label: '6000 万及以上', test: v => v >= 6000},
];

const METHOD_GROUPS = [
  {
    name: '开篇、冲突与钩子',
    slugs: ['opening-conflict', 'conflict-escalation', 'episode-hooks', 'paywall-design', 'reversal-payoff', 'reveal-timing', 'character-arcs', 'relationship-engine'],
  },
  {
    name: '分题材写法',
    slugs: [
      'ancient-court-intrigue', 'apocalypse-hoarding', 'book-transmigration-mindreading', 'ceo-marriage-first',
      'cute-kid-family', 'era-70s-80s', 'family-comedy', 'family-ethics', 'female-lead-revenge', 'rebirth-revenge',
      'rural-entrepreneurship', 'superpower-fantasy', 'sweet-romance-workplace', 'system-goldfinger',
      'transmigration-conflict', 'urban-comeback', 'urban-metaphysics-mystery', 'war-god-male-lead',
      'wealthy-family-feud', 'xianxia-cultivation',
    ],
  },
  {
    name: '剧本规格与平台标准',
    slugs: ['hongguo-fanqie-script-standard', 'qimao-adaptation-script-standard', 'manju-script-spec', 'manju-vs-live-action-script', 'script-format-template'],
  },
  {
    name: '选本、合作与 AI 工作流',
    slugs: ['novel-adaptation-selection', 'finished-script-selection', 'ready-to-shoot-scripts', 'ai-manju-ready-scripts', 'ai-manju-script-workflow-guide', 'script-cooperation-modes', 'ai-script-writing-stages-and-pitfalls'],
  },
  {
    name: '分题材第 1 集范文样章',
    match: slug => slug.startsWith('script-sample-'),
  },
];

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function methodSlug(entry) {
  return basename(String(entry.file ?? '')).replace(/\.(md|txt)$/i, '');
}

export function buildMethodGroups(methodEntries) {
  const buckets = METHOD_GROUPS.map(g => ({name: g.name, order: g.slugs ?? null, items: []}));
  const other = {name: '其他方法', order: null, items: []};
  for (const raw of methodEntries) {
    const e = normalizeEntry(raw);
    const slug = methodSlug(e);
    let gi = METHOD_GROUPS.findIndex(g => (g.match ? g.match(slug) : g.slugs.includes(slug)));
    const item = {id: e.id, title: e.title, file: e.file, tags: e.tags, point: firstSentence(e.excerpt)};
    if (gi >= 0) buckets[gi].items.push({...item, _slug: slug});
    else other.items.push({...item, _slug: slug});
  }
  const out = [];
  for (const b of buckets) {
    if (!b.items.length) continue;
    if (b.order) b.items.sort((x, y) => b.order.indexOf(x._slug) - b.order.indexOf(y._slug));
    else b.items.sort((x, y) => x._slug.localeCompare(y._slug));
    out.push({name: b.name, items: b.items.map(({_slug, ...rest}) => rest)});
  }
  if (other.items.length) {
    other.items.sort((x, y) => x._slug.localeCompare(y._slug));
    out.push({name: other.name, items: other.items.map(({_slug, ...rest}) => rest)});
  }
  return out;
}

export function summarizeHits(entries) {
  const index = (Array.isArray(entries) ? entries : []).map(normalizeEntry);
  const counts = Object.fromEntries(KIND_ORDER.map(k => [k, 0]));
  for (const e of index) if (counts[e.kind] != null) counts[e.kind]++;
  const total = index.length;
  const bd = index.filter(e => e.kind === 'breakdown');
  const withTags = bd.filter(e => e.tags.length > 0);
  const withHeat = bd.filter(e => Number.isFinite(e.heat));
  const withEpisodes = bd.filter(e => Number.isFinite(e.episodes));

  const tagFreq = new Map();
  const pairFreq = new Map();
  for (const e of withTags) {
    const ts = [...new Set(e.tags)];
    for (const t of ts) tagFreq.set(t, (tagFreq.get(t) ?? 0) + 1);
    for (let i = 0; i < ts.length; i++) {
      for (let j = i + 1; j < ts.length; j++) {
        const pair = [ts[i], ts[j]].sort((a, b) => a.localeCompare(b, 'zh-CN'));
        const key = pair.join(' + ');
        const cur = pairFreq.get(key) ?? {tags: pair, count: 0};
        cur.count++;
        pairFreq.set(key, cur);
      }
    }
  }
  const topTags = [...tagFreq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, 15)
    .map(([tag, count]) => ({tag, count, share: withTags.length ? count / withTags.length : 0}));
  const tagPairs = [...pairFreq.values()]
    .sort((a, b) => b.count - a.count || a.tags.join('+').localeCompare(b.tags.join('+'), 'zh-CN'))
    .slice(0, 10)
    .map(p => ({tags: p.tags, count: p.count, share: withTags.length ? p.count / withTags.length : 0}));

  const eps = withEpisodes.map(e => e.episodes).sort((a, b) => a - b);
  const heatWan = withHeat.map(e => e.heat / 1e4).sort((a, b) => a - b);
  const bucket = (values, defs) => defs.map(def => {
    const count = values.filter(def.test).length;
    return {label: def.label, count, share: values.length ? count / values.length : 0};
  });

  const methodEntries = index.filter(e => e.kind === 'method');
  const methodGroups = buildMethodGroups(methodEntries);
  const scripts = index.filter(e => e.kind === 'script');

  return {
    total,
    counts,
    breakdowns: bd.length,
    breakdownsWithTags: withTags.length,
    breakdownsWithHeat: withHeat.length,
    breakdownsWithEpisodes: withEpisodes.length,
    methods: methodEntries.length,
    scripts: scripts.length,
    topTags,
    tagPairs,
    episodes: {
      count: eps.length,
      min: eps.length ? eps[0] : null,
      max: eps.length ? eps.at(-1) : null,
      q25: round1(quantile(eps, 0.25)),
      median: round1(quantile(eps, 0.5)),
      q75: round1(quantile(eps, 0.75)),
      buckets: bucket(eps, EPISODE_BUCKETS),
    },
    heat: {
      count: heatWan.length,
      unit: '万',
      min: round1(heatWan[0] ?? null),
      max: round1(heatWan.at(-1) ?? null),
      q25: round1(quantile(heatWan, 0.25)),
      median: round1(quantile(heatWan, 0.5)),
      q75: round1(quantile(heatWan, 0.75)),
      buckets: bucket(heatWan, HEAT_BUCKETS),
    },
    methodGroups,
  };
}

function renderLogicMarkdown(stats) {
  const s = stats;
  const c = s.counts;
  const samples = s.methodGroups.find(g => /范文样章/.test(g.name));
  const sampleMethods = samples?.items.length ?? 0;
  const p = (n, d) => pctText(n, d);
  const lines = [];
  lines.push('# 爆款逻辑学习页');
  lines.push('');
  lines.push('> 本页由「爆款短剧学习库」的本机索引自动汇总：方法论目录来自 `03-写法方法论`，数据洞察只统计 `01-爆款拆解` 的题材标签、集数与热度。统计只描述库内样本，不做因果推断，不代表全行业或成功率；各节均标注样本数与口径。');
  lines.push('');
  lines.push('## 样本与口径');
  lines.push('');
  lines.push(`- 索引条目合计 **${fmtInt(s.total)}** 条：爆款拆解 ${c.breakdown}、剧本试读 ${c.script}、写法方法论 ${c.method}、榜单数据 ${c.rank}、开源剧本 ${c.opensource}、索引 ${c.index}。`);
  lines.push(`- 爆款拆解：**${s.breakdowns}** 篇，其中带题材/母题标签 ${s.breakdownsWithTags} 篇、可解析「资料收录」集数 ${s.breakdownsWithEpisodes} 篇、可解析热度 ${s.breakdownsWithHeat} 篇；其余 ${s.breakdowns - s.breakdownsWithTags} 篇为往期笔记，无标签、集数与热度字段。热度优先取「观测期最高热度」，缺失时取「最近采集热度」，统一换算为原始数值（1 万 = 10,000），区间按「万」展示。`);
  lines.push(`- 写法方法论：**${s.methods}** 篇（${sampleMethods} 篇为分题材第 1 集范文样章，其余 ${s.methods - sampleMethods} 篇为写法/流程/选本指南；以「03-写法方法论」实际扫描的 Markdown 文件数为准）。`);
  lines.push(`- 剧本试读：${s.scripts} 篇；榜单与数据、开源剧本与索引条目不参与下方样本统计。`);
  lines.push('');
  lines.push(`## 一、方法论目录（共 ${s.methods} 篇）`);
  lines.push('');
  lines.push('> 按主题分组，每条一句话要点取自该篇摘要首句；点开「爆款库」可读原文。目录以实际扫描到的文件为准，不把不同题材的范文样章混入写法统计。');
  lines.push('');
  if (!s.methodGroups.length) {
    lines.push('当前索引中没有 `03-写法方法论` 条目。');
    lines.push('');
  }
  for (const g of s.methodGroups) {
    lines.push(`### ${g.name}（${g.items.length} 篇）`);
    lines.push('');
    for (const it of g.items) lines.push(`- 《${it.title}》—— ${it.point}`);
    lines.push('');
  }

  lines.push(`## 二、数据洞察（样本：${s.breakdowns} 篇爆款拆解）`);
  lines.push('');
  lines.push('### 1. 高频题材标签 Top 15');
  lines.push('');
  lines.push(`> 样本：${s.breakdownsWithTags} 篇带「题材与母题标签」的拆解（占 ${s.breakdowns} 篇拆解的 ${p(s.breakdownsWithTags, s.breakdowns)}）。同一篇通常有多个标签，因此占比之和大于 100%；标签按原文拆分，未合并近义词。`);
  lines.push('');
  if (s.topTags.length) {
    lines.push('| 排名 | 标签 | 篇数 | 占带标签样本 |');
    lines.push('| --- | --- | ---: | ---: |');
    s.topTags.forEach((t, i) => lines.push(`| ${i + 1} | ${t.tag} | ${t.count} | ${p(t.count, s.breakdownsWithTags)} |`));
  } else {
    lines.push('当前样本文本中没有可解析的题材标签，暂无法统计。');
  }
  lines.push('');

  lines.push('### 2. 集数分布');
  lines.push('');
  lines.push(`> 样本：${s.breakdownsWithEpisodes} 篇可解析「资料收录：N 集」的拆解；区间按「下限含、上限不含」划分（≤39 集与 ≥200 集为两端开口）。往期笔记与未标集数的条目不参与。`);
  lines.push('');
  lines.push('| 集数区间 | 篇数 | 占比 |');
  lines.push('| --- | ---: | ---: |');
  for (const b of s.episodes.buckets) lines.push(`| ${b.label} | ${b.count} | ${p(b.count, s.episodes.count)} |`);
  if (s.episodes.count) {
    lines.push('');
    lines.push(`中位数 **${s.episodes.median}** 集，25% 分位 ${s.episodes.q25} 集，75% 分位 ${s.episodes.q75} 集；最小 ${s.episodes.min} 集，最大 ${s.episodes.max} 集。`);
  }
  lines.push('');

  lines.push('### 3. 热度区间');
  lines.push('');
  lines.push(`> 样本：${s.breakdownsWithHeat} 篇可解析热度的拆解（占 ${s.breakdowns} 篇拆解的 ${p(s.breakdownsWithHeat, s.breakdowns)}）；单位：万。口径：优先「观测期最高热度」，缺失时取「最近采集热度」；两类记录的观测日期不统一，仅用于描述库内样本的区间分布，不能当作同一时点的横向排名。`);
  lines.push('');
  lines.push('| 热度区间（万） | 篇数 | 占比 |');
  lines.push('| --- | ---: | ---: |');
  for (const b of s.heat.buckets) lines.push(`| ${b.label} | ${b.count} | ${p(b.count, s.heat.count)} |`);
  if (s.heat.count) {
    lines.push('');
    lines.push(`中位数 **${s.heat.median} 万**，25% 分位 ${s.heat.q25} 万，75% 分位 ${s.heat.q75} 万；最低 ${s.heat.min} 万，最高 ${s.heat.max} 万。`);
  }
  lines.push('');

  lines.push('### 4. 常见题材/母题组合（同剧标签共现）');
  lines.push('');
  lines.push(`> 样本：${s.breakdownsWithTags} 篇带标签拆解；同一篇里同时出现的任意两个标签计一次共现，按共现篇数排序取前 10。`);
  lines.push('');
  if (s.tagPairs.length) {
    lines.push('| 排名 | 标签组合 | 共现篇数 | 占带标签样本 |');
    lines.push('| --- | --- | ---: | ---: |');
    s.tagPairs.forEach((t, i) => lines.push(`| ${i + 1} | ${t.tags.join(' + ')} | ${t.count} | ${p(t.count, s.breakdownsWithTags)} |`));
  } else {
    lines.push('当前没有可统计的标签共现组合。');
  }
  lines.push('');
  lines.push('> 口径说明：共现只表示这些标签在库内经常被一起标注，不等于「组合必爆」，也不能推出因果关系。本页能给出的是库内标签共现；逐篇开篇动作如何落地，请对照「一、方法论目录」中的开篇、冲突与钩子专题及对应题材写法。');
  lines.push('');

  const topTag = s.topTags[0];
  const topPair = s.tagPairs[0];
  const tagEvidence = topTag
    ? `库内 ${s.breakdownsWithTags} 篇带标签拆解中，最高频标签是「${topTag.tag}」（${topTag.count} 篇，${p(topTag.count, s.breakdownsWithTags)}）`
    : '当前样本没有可解析的题材标签';
  const pairEvidence = topPair
    ? `同剧标签共现最多的是「${topPair.tags.join(' + ')}」（${topPair.count} 篇，${p(topPair.count, s.breakdownsWithTags)}）`
    : '';

  lines.push('## 三、10 条可执行创作检查清单');
  lines.push('');
  lines.push('> 每条给出一条可勾选动作与依据。依据来自本库方法论目录；样本统计只描述库内构成，不是成功率承诺。');
  lines.push('');
  lines.push('- [ ] **1. 规格先写全**：开写前把「时长 + 集数 + 受众 + 题材」写全（如「120 分钟 70 集男频漫剧」），并明确「要策划，不要提纲」；走红果/番茄直投时，另按「第零集（6–9 名核心角色小传 + 完整大纲）+ 前 30 集正文一次性盲测、完稿 ≥70 集且全剧 ≥7 万字」核对规格。（依据：《AI 辅助剧本创作：各阶段正确写法与常见坑》《红果短剧与番茄改编剧本标准：30集盲测与7万字规范》）');
  lines.push(`- [ ] **2. 开篇冲突**：前 3 集逐集核对「人物当下想要什么、谁/什么规则挡住、他采取了什么行动」，每条设定都要落成看得见的事件，不停留在身份或背景介绍；选母题时先看库内构成：${tagEvidence}${pairEvidence ? `，${pairEvidence}` : ''}。统计只描述库内样本，不代表市场成功率。（依据：《短剧开篇怎么建立人物处境与冲突？》；库内 ${s.breakdownsWithTags} 篇带标签拆解统计）`);
  lines.push('- [ ] **3. 集纲字数**：集纲要写满目标集数（如 70 集），每集不少于 100 字；写到 30–40 集就截断的，整体重来，不在残稿上续。（依据：《AI 辅助剧本创作：各阶段正确写法与常见坑》）');
  lines.push('- [ ] **4. 正文 800–1200**：生成时锁 1000–1200 字，人工压到 800–900 字；平台正文口径按每集 800–1200 字检查；红果/番茄纯台本实操建议 800–1100 字、每集 2–3 场。（依据：《AI 辅助剧本创作：各阶段正确写法与常见坑》《红果短剧与番茄改编剧本标准：30集盲测与7万字规范》；可用「检查纠正」页的单集字数口径复核）');
  lines.push('- [ ] **5. 续写带上集全文**：第 N 集（N≥2）必须把上一集全部正文 + 本集提纲一起给模型；只给提纲或摘要会让人设、细节、伏笔断裂。（依据：《AI 辅助剧本创作：各阶段正确写法与常见坑》）');
  lines.push('- [ ] **6. 短台词**：台词从源头掐短，一句一口气说完；成稿逐句念一遍，用「检查」的 W6「台词单句超 30 字」做初筛，过长就拆句或删信息。（依据：《AI 辅助剧本创作：各阶段正确写法与常见坑》）');
  lines.push('- [ ] **7. 口头语**：把书面腔改成当面口语（例：「这附近游荡的丧尸不少，别的势力的斥候也常有」→「这附近都是丧尸，别的势力也虎视眈眈」）；检查里的 W8「疑似书面腔／AI 腔」只做初筛，仍需人通读。（依据：《AI 辅助剧本创作：各阶段正确写法与常见坑》）');
  lines.push('- [ ] **8. 付费点**：把卡点放在「信息刚确认」「打脸已见效但惩罚没落完」「关键行动被打断」这类情绪节点，刚抛出最大风险就断集，不拍后续商量对策；红果免费漫剧上传前剥除「付费卡点」标记。（依据：《短剧付费卡点怎么分析？从公开拆解看高潮与悬念节点》《红果短剧与番茄改编剧本标准：30集盲测与7万字规范》）');
  lines.push('- [ ] **9. 反转**：按「受压 → 铺垫信息差 → 当众亮底」检查场次顺序，让反转由前文动作自然导出；身份反差、打脸反转、底牌揭晓都要能回指前面埋过的筹码，不能靠临时新设定硬翻。（依据：《短剧身份反差与打脸反转怎么写？从隐忍蓄力到当众亮底》《短剧底牌与真相什么时候揭晓？从公开拆解看信息差与亮底时机》）；可结合上面的母题共现表挑选组合，但反转是否成立取决于前文铺垫。');
  lines.push('- [ ] **10. 换人读**：前 10 集每写完 2–3 集做一次情绪自测（爽感／烧心感）；自己看多了会麻木，换一个没读过的人读前 10 集，最快暴露问题；改完再进入下一阶段或定稿。（依据：《AI 辅助剧本创作：各阶段正确写法与常见坑》）');
  lines.push('');
  lines.push('## 四、怎么用这一页');
  lines.push('');
  lines.push('- 在「爆款短剧库」按关键词、类型、标签检索拆解与剧本试读，点开条目阅读原文；本页只做方法论索引与样本统计，不替代读原文。');
  lines.push('- 点「用模型生成学习笔记」：把方法论要点、Top 拆解摘要与上述样本统计拼成提示词（输入上限 12,000 字），生成后自动存入「剧本库」；离线模式只能浏览本地库，不能调用模型。');
  lines.push('- 数据来自本机 `hits-data`（资料源：短剧学习库）；样本数随导入资料变化，引用时请连同口径一起引用。');
  lines.push('');
  return lines.join('\n');
}

export function buildLogic(entries) {
  const stats = summarizeHits(entries);
  return {markdown: renderLogicMarkdown(stats), stats};
}

// ---------------------------------------------------------------------------
// 模型学习笔记
// ---------------------------------------------------------------------------
const LEARN_SYSTEM = '你是短剧编剧教练。只依据提供的「爆款短剧学习库」材料写学习笔记：不编造数据、不虚构剧情细节、不承诺爆款或成功率；样本统计必须带样本数与口径。';

export function buildLearnPrompt(entries, {topic = '', limit = 8} = {}) {
  const cleanTopic = String(topic ?? '').trim().slice(0, 60);
  const safeLimit = Number.isFinite(Number(limit)) ? Math.min(20, Math.max(1, Math.floor(Number(limit)))) : 8;
  const logic = buildLogic(entries);
  const s = logic.stats;
  const topicNorm = cleanTopic.toLowerCase();
  const matchesTopic = text => Boolean(topicNorm) && String(text ?? '').toLowerCase().includes(topicNorm);

  const methods = [];
  for (const g of s.methodGroups) for (const it of g.items) methods.push({...it, group: g.name});
  let orderedMethods = methods;
  if (topicNorm) {
    const hit = methods.filter(m => matchesTopic(`${m.title} ${m.tags.join(' ')} ${m.point}`));
    const rest = methods.filter(m => !hit.includes(m));
    orderedMethods = [...hit, ...rest];
  }

  const breakdowns = (Array.isArray(entries) ? entries : []).map(normalizeEntry).filter(e => e.kind === 'breakdown');
  const byHeat = breakdowns.slice().sort((a, b) => (Number.isFinite(b.heat) ? b.heat : -1) - (Number.isFinite(a.heat) ? a.heat : -1));
  let orderedSamples = byHeat;
  if (topicNorm) {
    const hit = byHeat.filter(e => matchesTopic(`${e.title} ${e.sourceTitle ?? ''} ${e.tags.join(' ')} ${e.excerpt}`));
    const rest = byHeat.filter(e => !hit.includes(e));
    orderedSamples = [...hit, ...rest];
  }
  const pickedSamples = orderedSamples.slice(0, safeLimit);

  const tagLine = s.topTags.slice(0, 10).map(t => `${t.tag} ${t.count} 篇（${pctText(t.count, s.breakdownsWithTags)}）`).join('、') || '无';
  const pairLine = s.tagPairs.slice(0, 8).map(t => `${t.tags.join(' + ')} ${t.count} 篇`).join('、') || '无';
  const epLine = s.episodes.count
    ? `中位 ${s.episodes.median} 集（25%–75% 分位 ${s.episodes.q25}–${s.episodes.q75} 集；最小 ${s.episodes.min}、最大 ${s.episodes.max}）`
    : '无可解析样本';
  const heatLine = s.heat.count
    ? `中位 ${s.heat.median} 万（25%–75% 分位 ${s.heat.q25}–${s.heat.q75} 万；最低 ${s.heat.min}、最高 ${s.heat.max}）`
    : '无可解析样本';

  const head = [
    '你是短剧编剧教练。请基于下面提供的「爆款短剧学习库」材料，写一份可执行的「爆款逻辑学习笔记」。',
    `学习主题：${cleanTopic || '通用爆款逻辑（题材选择、开篇冲突、钩子、付费点、反转与审稿）'}`,
    '',
    '硬性要求：',
    '1. 只使用下方材料能支持的结论；引用样本统计时写清样本数与口径，不编造数据、不承诺爆款或成功率。',
    '2. 把方法论要点转成可执行动作，至少覆盖：规格、开篇冲突、集纲、正文、续写、短台词、口头语、付费点、反转、换人读；材料未覆盖的不要硬编。',
    '3. 结合拆解摘要举例时注明剧名，不要虚构剧情细节；不要大段复述原文。',
    '4. 输出 markdown（标题、分节、清单/表格均可），结构建议：学习目标 → 方法论要点 → 样本证据 → 10 条创作检查清单 → 常见坑与练习。',
    '5. 篇幅 1200–2500 字；开头用 `# 爆款逻辑学习笔记` 作标题。',
  ].join('\n');

  const statsSec = [
    '## 库内样本统计（口径：只统计 01-爆款拆解的标签、集数与热度）',
    `- 拆解 ${s.breakdowns} 篇；带标签 ${s.breakdownsWithTags} 篇；可解析热度 ${s.breakdownsWithHeat} 篇；可解析集数 ${s.breakdownsWithEpisodes} 篇；写法方法论 ${s.methods} 篇（含范文样章）。`,
    `- 高频题材标签 Top 10（多标签，占比之和大于 100%）：${tagLine}`,
    `- 同剧标签共现 Top 8：${pairLine}`,
    `- 集数分布：${epLine}。`,
    `- 热度分布（万）：${heatLine}。`,
  ].join('\n');

  const footer = [
    `## 输出要求`,
    `- 开头：\`# 爆款逻辑学习笔记\`${cleanTopic ? `（围绕「${cleanTopic}」）` : ''}。`,
    '- 方法论部分要落到动作（写什么、怎么写、怎么查），不要只抄标题。',
    '- 10 条检查清单请用 `- [ ]` 勾选格式，覆盖：规格、开篇冲突、集纲字数、正文 800–1200、续写带上集全文、短台词、口头语、付费点、反转、换人读。',
    '- 引用样本统计时保留样本数与口径；样本只描述库内构成，不做因果或成功率承诺。',
    '- 最后给一段「常见坑」与「今日练习」。',
  ].join('\n');

  const methodLines = orderedMethods.map(m => `- 《${m.title}》（${m.group}）：${m.point}`);
  const sampleLines = pickedSamples.map(e => {
    const bits = [];
    if (e.tags.length) bits.push(`题材：${e.tags.join('、')}`);
    if (Number.isFinite(e.heat)) bits.push(`热度 ${fmtWan(e.heat)}`);
    if (Number.isFinite(e.episodes)) bits.push(`收录 ${e.episodes} 集`);
    return `- ${e.sourceTitle ? `《${e.sourceTitle}》` : `《${e.title}》`}${bits.length ? `（${bits.join('；')}）` : ''}：${e.excerpt}`;
  });

  let chosenMethods = methodLines.slice();
  let chosenSamples = sampleLines.slice();
  const assemble = () => {
    const parts = [head, statsSec];
    if (chosenMethods.length) parts.push(`## 方法论要点（${chosenMethods.length} 篇）\n${chosenMethods.join('\n')}`);
    if (chosenSamples.length) parts.push(`## Top 拆解摘要（${chosenSamples.length} 篇${cleanTopic ? '，优先匹配主题，其次按热度' : '，按可解析热度降序'}）\n${chosenSamples.join('\n')}`);
    parts.push(footer);
    return parts.join('\n\n');
  };
  let prompt = assemble();
  while (prompt.length > MAX_PROMPT_CHARS && chosenSamples.length > 1) {
    chosenSamples.pop();
    prompt = assemble();
  }
  while (prompt.length > MAX_PROMPT_CHARS && chosenMethods.length > 8) {
    chosenMethods.pop();
    prompt = assemble();
  }
  if (prompt.length > MAX_PROMPT_CHARS) prompt = prompt.slice(0, MAX_PROMPT_CHARS);
  return {
    prompt,
    topic: cleanTopic,
    limit: safeLimit,
    methodCount: chosenMethods.length,
    sampleCount: chosenSamples.length,
    stats: s,
  };
}

function normalizeModelMarkdown(out, topic) {
  let value = out;
  if (Array.isArray(value)) value = value.map(x => (typeof x === 'string' ? x : x?.text ?? '')).join('');
  if (value && typeof value === 'object') value = value.markdown ?? value.content ?? value.text ?? value.message?.content ?? '';
  let md = String(value ?? '').trim();
  if (!md) return '';
  const fence = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i.exec(md);
  if (fence) md = fence[1].trim();
  if (!/^#\s+/.test(md)) md = `# 爆款逻辑学习笔记${topic ? `：${topic}` : ''}\n\n${md}`;
  return md;
}

// ---------------------------------------------------------------------------
// 索引读取与路径安全
// ---------------------------------------------------------------------------
function resolveDataDir(dir) {
  const candidates = [];
  if (process.env.HITS_DATA) candidates.push(resolve(process.env.HITS_DATA));
  if (dir) {
    const abs = resolve(String(dir));
    candidates.push(abs, join(abs, 'hits-data'));
  }
  candidates.push(DEFAULT_DATA_DIR);
  for (const c of candidates) {
    if (existsSync(join(c, 'index.json')) || existsSync(join(c, '资料'))) return c;
  }
  return dir ? resolve(String(dir)) : DEFAULT_DATA_DIR;
}

async function loadIndex(dataDir) {
  try {
    const raw = await readFile(join(dataDir, 'index.json'), 'utf8');
    const data = JSON.parse(raw);
    if (Array.isArray(data) && data.every(e => e && typeof e === 'object' && typeof e.id === 'string' && typeof e.file === 'string' && typeof e.kind === 'string')) return data;
  } catch {
    // 索引缺失或损坏：回退到现场扫描
  }
  const scanned = await scanLibrary(dataDir);
  if (!scanned.length) {
    const err = new Error('hits-data 尚未导入');
    err.code = 'HITS_MISSING';
    throw err;
  }
  return scanned;
}

function unsafePath() {
  const err = new Error('条目路径无效');
  err.code = 'HITS_BAD_PATH';
  return err;
}

async function resolveItemFile(dataDir, file) {
  const relFile = String(file ?? '').replace(/\\/g, '/');
  if (!relFile || relFile.includes('\0') || relFile.startsWith('/') || /^[A-Za-z]:/.test(relFile) || relFile.includes('..')) throw unsafePath();
  if (!/\.(md|txt)$/i.test(relFile)) throw unsafePath();
  const root = resolve(dataDir);
  const abs = resolve(root, relFile);
  const rel = relative(root, abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw unsafePath();
  const realRoot = await realpath(root).catch(() => root);
  const realFile = await realpath(abs).catch(() => null);
  if (!realFile) return null;
  const realRel = relative(realRoot, realFile);
  if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) throw unsafePath();
  return realFile;
}

// ---------------------------------------------------------------------------
// HTTP 服务
// ---------------------------------------------------------------------------
async function readRequestBody(body, max = 32768) {
  if (typeof body === 'function') {
    const raw = await body(max);
    if (raw == null) return '';
    return Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  }
  if (body == null) return '';
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  if (typeof body === 'string') return body;
  return JSON.stringify(body);
}

export function createHits({s, dir, model} = {}) {
  async function loadModel() {
    if (model) return model;
    try {
      const mod = await import('./model.mjs');
      return mod;
    } catch {
      return null;
    }
  }

  async function handle({req, res, p, q, body, send, fail, offline} = {}) {
    const raw = String(p ?? '');
    let path = raw;
    let prefixed = false;
    for (const pre of ['/api/hits', '/hits']) {
      if (raw === pre || raw.startsWith(`${pre}/`)) {
        prefixed = true;
        path = raw.slice(pre.length) || '/';
        break;
      }
    }
    if (path.includes('?')) path = path.slice(0, path.indexOf('?'));
    if (path === '/') path = '/list';
    const known = ['/list', '/item', '/logic', '/learn'];
    if (!known.includes(path)) {
      if (prefixed) {
        fail('未找到', 404);
        return true;
      }
      return false;
    }
    const method = String(req?.method ?? 'GET').toUpperCase();
    const want = path === '/learn' ? 'POST' : 'GET';
    if (method !== want) {
      fail('方法不匹配', 405);
      return true;
    }
    try {
      const dataDir = resolveDataDir(dir);
      if (path === '/list') {
        const entries = await loadIndex(dataDir);
        const result = listHits(entries, {
          q: q?.get?.('q') ?? '',
          kind: q?.get?.('kind') ?? '',
          tag: q?.get?.('tag') ?? '',
          offset: q?.get?.('offset') ?? '',
          limit: q?.get?.('limit') ?? '',
        });
        send(result);
        return true;
      }
      if (path === '/item') {
        const id = String(q?.get?.('id') ?? '');
        if (!id) {
          fail('未找到该条目', 404);
          return true;
        }
        const entries = await loadIndex(dataDir);
        const found = entries.find(e => e.id === id);
        if (!found) {
          fail('未找到该条目', 404);
          return true;
        }
        let file;
        try {
          file = await resolveItemFile(dataDir, found.file);
        } catch (e) {
          if (e?.code === 'HITS_BAD_PATH') {
            fail('条目路径无效，已拒绝读取', 400);
            return true;
          }
          throw e;
        }
        if (!file) {
          fail('未找到该条目原文', 404);
          return true;
        }
        let markdown;
        try {
          markdown = await readFile(file, 'utf8');
        } catch {
          fail('未找到该条目原文', 404);
          return true;
        }
        send({item: found, markdown});
        return true;
      }
      if (path === '/logic') {
        const entries = await loadIndex(dataDir);
        send(buildLogic(entries));
        return true;
      }
      if (path === '/learn') {
        let payload;
        try {
          const rawBody = await readRequestBody(body, 32768);
          payload = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          fail('请求格式错误', 400);
          return true;
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          fail('请求格式错误', 400);
          return true;
        }
        const topic = String(payload.topic ?? '').trim().slice(0, 60);
        const limitRaw = Number(payload.limit);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(20, Math.max(1, Math.floor(limitRaw))) : 8;
        const entries = await loadIndex(dataDir);
        if (!entries.some(e => e.kind === 'method') && !entries.some(e => e.kind === 'breakdown')) {
          fail('爆款库暂无可用于学习的样本，请先运行 hits-import.mjs 导入资料', 400);
          return true;
        }
        const mod = await loadModel();
        const api = mod?.default && typeof mod.default === 'object' ? {...mod.default, ...mod} : mod;
        let configured = false;
        try {
          configured = Boolean(api && typeof api.isConfigured === 'function' && api.isConfigured(s));
        } catch {
          configured = false;
        }
        if (!configured || typeof api?.chat !== 'function') {
          fail('请先在「检查纠正」页配置模型', 400);
          return true;
        }
        if (offline) {
          fail('请先关闭「页面离线」再生成学习笔记', 400);
          return true;
        }
        const crafted = buildLearnPrompt(entries, {topic, limit});
        let markdown;
        try {
          const out = await api.chat(s, [
            {role: 'system', content: LEARN_SYSTEM},
            {role: 'user', content: crafted.prompt},
          ], {temperature: 0.4, maxTokens: 2600, timeoutMs: 120000});
          markdown = normalizeModelMarkdown(out, topic);
        } catch (e) {
          const detail = e && /[\u4e00-\u9fff]/.test(String(e.message ?? '')) ? String(e.message).slice(0, 120) : '';
          fail(`模型生成学习笔记失败${detail ? `：${detail}` : '，请检查模型配置或稍后重试'}`, 502);
          return true;
        }
        if (!markdown) {
          fail('模型没有返回学习笔记内容，请稍后重试或检查模型配置', 502);
          return true;
        }
        const reportId = randomUUID();
        const provenance = `\n\n> 生成说明：本笔记由模型基于「爆款短剧学习库」的 ${crafted.methodCount} 篇方法论要点、库内样本统计与前 ${crafted.sampleCount} 篇拆解摘要生成；统计只描述库内样本，结论需人工复核。\n`;
        const fullMarkdown = markdown.includes('生成说明：') ? markdown : `${markdown}${provenance}`;
        const report = {id: reportId, title: '爆款逻辑学习笔记', jobLog: [], markdown: fullMarkdown, srt: ''};
        try {
          if (!s || typeof s.put !== 'function') throw new Error('store unavailable');
          s.put('report', reportId, report);
        } catch {
          fail('学习笔记已生成，但保存到共享剧本库失败，请稍后重试', 503);
          return true;
        }
        send({reportId, markdown: fullMarkdown});
        return true;
      }
      return false;
    } catch (e) {
      if (e?.code === 'HITS_MISSING') {
        fail('爆款学习库尚未导入，请先在终端运行 hits-import.mjs', 503);
      } else if (e?.code === 'HITS_BAD_PATH') {
        fail('条目路径无效，已拒绝读取', 400);
      } else {
        fail('爆款库读取失败，请检查 hits-data 是否完整后重试', 503);
      }
      return true;
    }
  }

  return {handle};
}

export default {createHits, listHits, buildLogic, summarizeHits, buildLearnPrompt, scanLibrary, buildIndex, KIND_ORDER};
