import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
const localFF = join(homedir(), '.local/bin/ffmpeg');
import { mkdtemp, open, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { once } from 'node:events';

const formats = new Map(Object.entries({
  mp4: 'mov', mov: 'mov', m4v: 'mov', m4a: 'mov', mkv: 'matroska', webm: 'matroska',
  mp3: 'mp3', wav: 'wav', aac: 'aac', flac: 'flac', ogg: 'ogg', opus: 'ogg', avi: 'avi',
}));
const limit = 25_000_000;

function timeMs(value) {
  const match = /^(?:(\d{1,6}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value);
  if (!match) throw new Error('字幕时间格式错误，请检查 SRT 或 VTT。');
  const [, h = '0', m, s, ms] = match;
  return (+h * 3600 + +m * 60 + +s) * 1000 + +ms;
}

function stamp(t) {
  const pad = n => String(Math.floor(n)).padStart(2, '0');
  return `${pad(t / 3600000)}:${pad(t / 60000 % 60)}:${pad(t / 1000 % 60)},${String(t % 1000).padStart(3, '0')}`;
}

function subtitles(bytes) {
  let source;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('请将字幕另存为 UTF-8 编码。'); }
  const segments = [];
  for (const block of source.replace(/\r\n?/g, '\n').trim().split(/\n(?:[ \t]*\n)+/)) {
    if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue;
    const lines = block.split('\n');
    const i = lines[0].includes('-->') ? 0 : 1;
    const timing = /^\s*(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/.exec(lines[i] ?? '');
    if (!timing) throw new Error('无法读取字幕，请检查时间码和段落间的空行。');
    const text = lines.slice(i + 1).join('\n').trim();
    if (text) segments.push({ startMs: timeMs(timing[1]), endMs: timeMs(timing[2]), text });
  }
  return segments;
}

async function extract(bytes, format) {
  const dir = await mkdtemp(join(tmpdir(), 'hongguo-'));
  try {
    const file = await open(join(dir, 'input'), 'wx+', 0o600);
    try {
      await file.writeFile(bytes);
    } finally { await file.close(); }
    // A seekable descriptor supports MP4 with a trailing index without granting file: access.
    const input = await open(join(dir, 'input'), 'r');
    try {
      const proc = spawn(existsSync(localFF) ? localFF : 'ffmpeg', [
        '-nostdin', '-v', 'error', '-protocol_whitelist', 'fd', '-format_whitelist',
        'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,aac,flac,ogg,avi',
        '-f', format, '-fd', '3', '-i', 'fd:', '-map', '0:a:0', '-map_metadata', '-1',
        '-map_chapters', '-1', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame',
        '-b:a', '64k', '-fs', String(limit + 1024), '-f', 'mp3', 'pipe:1',
      ], { cwd: dir, env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'ignore', input.fd], timeout: 180000, killSignal: 'SIGKILL' });
      const chunks = [];
      proc.stdout.on('data', chunk => chunks.push(chunk));
      const [code] = await once(proc, 'close');
      if (code !== 0 || !chunks.length) throw new Error();
      return Buffer.concat(chunks);
    } finally { await input.close(); }
  } catch { throw new Error('音频提取失败，请检查本机 ffmpeg、文件格式和音轨。'); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

async function transcribe(bytes, format, onStep=()=>{}) {
  const key = process.env.HONGGUO_ASR_API_KEY?.trim();
  if (!key) throw new Error('请先配置 HONGGUO_ASR_API_KEY，或使用本地字幕。');
  let url;
  try {
    url = new URL(process.env.HONGGUO_ASR_BASE_URL || 'https://api.openai.com/v1');
    if (url.username || url.password || url.search || url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error();
    url.pathname = url.pathname.replace(/\/+$/, '') + '/audio/transcriptions';
  } catch { throw new Error('转写服务地址无效，请配置 HTTPS 或本机地址。'); }
  const mp3 = await extract(bytes, format);
  onStep('提取音频', `${(mp3.length/1048576).toFixed(1)} MB · 16kHz 单声道`);
  if (mp3.length >= limit) throw new Error('提取后音频达到 25 MB，请分段后重试。');
  const body = new FormData();
  body.set('file', new Blob([mp3], { type: 'audio/mpeg' }), 'audio.mp3');
  body.set('model', 'whisper-1');
  body.set('response_format', 'verbose_json');
  onStep('调用转写 API', 'whisper-1 · verbose_json · 仅上传提取的音频');
  let result;
  try {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}` },
      body, redirect: 'error', signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw new Error();
    result = await response.json();
  } catch { throw new Error('转写请求失败，请检查服务地址、密钥和网络。'); }
  if (!Array.isArray(result?.segments)) throw new Error('转写服务未返回带时间码的片段。');
  onStep('转写完成', `${result.segments.length} 段`);
  return result.segments.map(s => ({
    startMs: Number.isFinite(s?.start) ? Math.round(s.start * 1000) : NaN,
    endMs: Number.isFinite(s?.end) ? Math.round(s.end * 1000) : NaN,
    text: typeof s?.text === 'string' ? s.text.trim() : '',
  })).filter(s => s.text);
}

const escape = text => text.replace(/[\\`*_{}\[\]()<>#+.!|~&-]/g, '\\$&').replace(/[\r\n]+/g, ' ');

export async function analyze({ name, bytes, consent, comments = [], onStep = () => {} }) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || typeof name !== 'string') throw new Error('请选择非空字幕或媒体文件。');
  const ext = extname(name).slice(1).toLowerCase();
  let segments;
  if (ext === 'srt' || ext === 'vtt') segments = subtitles(bytes);
  else {
    if (!formats.has(ext)) throw new Error('不支持此格式，请选择 SRT、VTT 或常见音视频文件。');
    if (consent !== true) throw new Error('请先明确同意上传提取的音频进行转写，或选择本地字幕。');
    segments = await transcribe(bytes, formats.get(ext), onStep);
  }
  if (!segments.length) throw new Error('未找到有效的带时间码文本。');
  onStep('解析字幕', `${segments.length} 段带时间码`);
  for (const { startMs, endMs } of segments) {
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs <= startMs)
      throw new Error('片段时间码无效，结束时间必须晚于开始时间。');
  }
  segments.sort((a, b) => a.startMs - b.startMs);
  onStep('弹幕时间对齐', `${comments.length} 条弹幕样本`);
  const alignedComments = comments.map(({ id, text, offset_ms }) => ({ id, text: String(text ?? ''),
    offset_ms: Number.isSafeInteger(offset_ms) && offset_ms >= 0 ? offset_ms : null, segmentIndex: null,
  })).sort((a,b) => (a.offset_ms ?? Infinity) - (b.offset_ms ?? Infinity));
  const buckets = new Map(), groups = new Map(), active = [];
  let next = 0;
  for (const comment of alignedComments) {
    const t = comment.offset_ms;
    if (t !== null) {
      while (next < segments.length && segments[next].startMs <= t) active.push(next++);
      while (active.length && segments[active.at(-1)].endMs <= t) active.pop();
      comment.segmentIndex = active.at(-1) ?? null;
      const start = Math.floor(t / 10000) * 10000;
      buckets.set(start, (buckets.get(start) ?? 0) + 1);
    }
    const index = comment.segmentIndex;
    if (!groups.has(index)) groups.set(index, []);
    groups.get(index).push(`  - 弹幕 ${t === null ? '无时间码' : stamp(t)}：${escape(comment.text)}`);
  }
  const peaks = Array.from(buckets, ([startMs, count]) => ({ startMs, endMs: startMs + 10000, count }))
    .sort((a,b) => b.count - a.count || a.startMs - b.startMs).slice(0, 5);
  onStep('峰值统计', `${peaks.length} 个峰段（10 秒桶）`);
  const range = s => `${stamp(s.startMs)} --> ${stamp(s.endMs)}`;
  const srt = segments.map((s,i) => `${i+1}\n${range(s)}\n${s.text}`).join('\n\n') + '\n';
  const lines = [`# 单集研究：${escape(name)}`, '', '以下为带时间码的字幕或转写及弹幕对照，不是分镜脚本。', '',
    '## 弹幕峰值（每 10 秒计数，前五）', ''];
  if (!peaks.length) lines.push('暂无带时间码的弹幕。');
  for (const p of peaks) lines.push(`- ${range(p)}：${p.count} 条`);
  lines.push('', '## 时间轴', '');
  segments.forEach((s,i) => {
    lines.push(`- ${range(s)}：${escape(s.text)}`);
    for (const line of groups.get(i) ?? []) lines.push(line);
  });
  if (groups.has(null)) {
    lines.push('', '## 未匹配片段的弹幕', '');
    for (const line of groups.get(null)) lines.push(line);
  }
  return { markdown: lines.join('\n') + '\n', srt, segments, alignedComments, peaks };
}
