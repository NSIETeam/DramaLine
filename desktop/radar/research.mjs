import {getBookMeta,getChapterHtml} from './fanqie.mjs';
import {readPublicText} from './public-text.mjs';
import {adaptChapter} from './book.mjs';
import {checkScript} from './check.mjs';

// 敏感度可调：30 秒窗内弹幕条数超过均值的倍数。
const BUCKET_MS = 30000;
export function danmakuResonance(comments, minLift = 1.8) {
  const buckets = new Map();
  for (const c of comments ?? []) {
    if (!Number.isFinite(c.offset_ms) || c.offset_ms < 0) continue;
    const key = Math.floor(c.offset_ms / BUCKET_MS) * BUCKET_MS;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(c.text);
  }
  const rows = [...buckets.entries()].sort((a, b) => a[0] - b[0]);
  const mean = rows.length ? rows.reduce((n, r) => n + r[1].length, 0) / rows.length : 0;
  return rows.filter(([, list]) => list.length >= 3 && list.length >= mean * minLift)
    .map(([startMs, list]) => ({startMs, endMs: startMs + BUCKET_MS, count: list.length, samples: list.slice(0, 4)}));
}

export function buildNote({series, novel, chapter, draft, resonance, heat, note}) {
  const lines = [`# 选题研究：${series?.title ?? '未命名'}`, '',
    `生成时间：${new Date().toISOString()}`, '',
    '## 一、热榜与原著', ''];
  lines.push(`- 剧目题材：${series?.topic ?? '未分类'}；榜内热度：${series?.heat ?? '—'}`);
  if (heat?.length) {
    const first = heat[0], last = heat.at(-1);
    lines.push(`- 公开历史：${first.date} ${Math.round(first.heat / 10000)}万 → ${last.date} ${Math.round(last.heat / 10000)}万（${heat.length} 个观测点）`);
  }
  if (novel) lines.push(`- 原著：${novel.title}（${novel.author ?? '未知作者'}）· 主分类 ${novel.category ?? '未知'} · readCount ${novel.value ?? '未公开'}（非实时在读）`);
  else lines.push('- 未找到可关联的公开原著书目。');
  lines.push('', '## 二、原著开场拆解', '');
  if (draft) {
    lines.push(`公开首章《${chapter?.title}》共 ${draft.blocks.length} 段，以下是与原文逐段对照的剧本粗稿（说话人和分场需人工复核）：`, '');
    for (const b of draft.blocks.slice(0, 60)) lines.push(b.script.replaceAll('\n【', '  \n【'), '');
    if (draft.blocks.length > 60) lines.push(`（其余 ${draft.blocks.length - 60} 段见小说拆本）`);
    const check = checkScript(draft.markdown);
    lines.push('', `结构初筛：${check.stats.scenes} 个分场 · 对白 ${check.stats.dialogueChars} 字 · 估算口播 ${Math.round(check.stats.estimatedSeconds)} 秒。`);
  } else lines.push('本剧暂无可核验的公开原著章节，跳过开场拆解。');
  lines.push('', '## 三、弹幕共振点', '');
  if (resonance?.length) {
    for (const r of resonance) {
      const fmt = ms => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
      lines.push(`- ${fmt(r.startMs)}–${fmt(r.endMs)}：${r.count} 条弹幕。示例：${r.samples.map(x => `「${x}」`).join(' ')}`);
    }
    lines.push('', '> 共振点是弹幕密度显著高于均值的时段，反映观众反应集中处，不等同于剧情好坏。');
  } else lines.push('暂无足够弹幕样本，可先在「搜剧拆剧」采集弹幕。');
  lines.push('', '## 四、人工结论', '', note || '（待编剧填写：这个开场钩子、人设或冲突哪些值得借鉴？哪些不适合本司？）', '');
  lines.push('---', '口径：热榜数值取平台显示值；readCount 不代表实时在读；弹幕为平台精选样本，非全量评论。本报告是资料整理，不是 AI 判断，不构成爆款承诺。');
  return lines.join('\n');
}

export async function gather(s, seriesId, {episodes = 2} = {}) {
  const {getSeriesDetail} = await import('./source.mjs');
  const detail = await getSeriesDetail(s, seriesId);
  const novelId = detail?.novel?.book_id ?? detail?.related_novel_book_id ?? null;
  let novel = null, chapter = null, draft = null;
  if (novelId && /^\d{8,22}$/.test(String(novelId))) {
    try {
      novel = await getBookMeta(String(novelId));
      const first = novel.chapters.find(c => !c.locked);
      if (first) {
        const text = await readPublicText(await getChapterHtml(first.itemId));
        chapter = {title: first.title};
        draft = adaptChapter({title: first.title, text}, 0);
      }
    } catch { /* 原著不可读时保留剧目部分。 */ }
  }
  const resonance = [];
  const list = s.get('episodes', seriesId) ?? [];
  for (const ep of list.slice(0, episodes)) {
    const c = s.get('comments', `${seriesId}:${ep.id}`)?.comments;
    if (c) resonance.push(...danmakuResonance(c).map(r => ({...r, episode: ep.number})));
  }
  resonance.sort((a, b) => b.count - a.count);
  const row = s.state().rows.find(r => r.id === seriesId);
  return {series: {title: detail?.title, topic: row?.topic, heat: detail?.heat}, novel: novel && {title: novel.title, author: novel.author, category: novel.category, value: novel.value}, chapter, draft, resonance: resonance.slice(0, 10), heat: row?.archive ?? []};
}
