// ui-breakdown.js — 「拆爆款」前端：边看边拆（AI 爆款拆解）+ 上传视频后拆（新的一步式上传）。
// 经典脚本（IIFE），加载于 ui-shell.js 之后；等 Shell.ready / shell:ready / DOM 就绪后挂载。
// 依赖 index.html 的 #breakWatch（含 #theater）与 #breakUpload（含 #studio）；旧布局下兜底挂到 #theater / #studio 内。
// 安全口径：只使用 DOM API / textContent 渲染 Markdown（标题/列表/表格/粗体/段落/引用），绝不使用 innerHTML 注入外部文本或模型输出。
(function () {
 'use strict';

 var SHELL_EVENT = 'shell:ready';
 var DISCLAIMER = 'AI 辅助拆解，需人工复核；转写为 ASR/字幕，可能有错字/漏句；弹幕/评论为样本、非全量';
 var CONFIG_HINT = '请先在「我的 → 检查纠正与模型」配置平台模型';
 var MISSING_MODEL_TEXT = '未配置平台模型：' + CONFIG_HINT + '后再生成爆款拆解。仍可在下方记录观看笔记；配置后回来再点生成。';
 var CONSENT_TEXT = '我有权使用此素材，仅本机转写，不上传音频给外部转写服务；转写稿+备注会发送给我配置的模型做拆解';
 var ACCEPT = '.srt,.vtt,.mp4,.mov,.m4v,.mkv,.webm,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.avi';
 var SUBTITLE_EXT = ['srt', 'vtt'];
 var VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi'];
 var AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'];
 var MEDIA_EXT = VIDEO_EXT.concat(AUDIO_EXT);
 var MAX_MEDIA_BYTES = 250 * 1024 * 1024;
 var MAX_SUB_BYTES = 8 * 1024 * 1024;

 var state = {
  mounted: false,
  legacy: false,
  health: null,
  healthError: '',
  reports: [],
  ctx: null,
  ctxKey: '',
  watch: {loading: false, selectedId: '', result: null, error: ''},
  upload: {loading: false, file: null, autoTitle: '', titleTouched: false, result: null, error: ''},
  els: {},
  timers: [],
  poll: null,
 };

 // ==================== 基础工具 ====================
 function $(id) { return document.getElementById(id); }
 function el(tag, cls, text) {
  var node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
 }
 function btn(text, cls, id) {
  var b = el('button', cls || '', text);
  b.type = 'button';
  if (id) b.id = id;
  return b;
 }
 function offlineNow() {
  var o = $('offline');
  if (o) return !!o.checked;
  try { if (typeof window.offline === 'function') return !!window.offline(); } catch (e) {}
  return false;
 }
 function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
 function pad(n, w) { n = Math.abs(Math.floor(Number(n) || 0)); return String(n).padStart(w || 2, '0'); }
 function fmtDuration(ms) {
  var t = Math.max(0, Math.round(Number(ms) || 0));
  return pad(t / 3600000) + ':' + pad((t / 60000) % 60) + ':' + pad((t / 1000) % 60);
 }
 function fmtBytes(n) {
  var v = Number(n) || 0;
  if (v >= 1048576) return (v / 1048576).toFixed(v >= 10485760 ? 0 : 1) + ' MB';
  if (v >= 1024) return Math.round(v / 1024) + ' KB';
  return v + ' B';
 }
 function fmtDate(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
 }
 function extOf(name) {
  var m = /\.([A-Za-z0-9]{2,5})$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
 }
 function baseName(name) {
  return String(name || '').replace(/\.[A-Za-z0-9]{2,5}$/, '').trim();
 }
 function typeOfExt(ext) {
  if (SUBTITLE_EXT.indexOf(ext) >= 0) return 'subtitle';
  if (VIDEO_EXT.indexOf(ext) >= 0) return 'video';
  if (AUDIO_EXT.indexOf(ext) >= 0) return 'audio';
  return '';
 }
 function isBreakdownReport(r) {
  return /^爆款拆解[：:]/.test(r && r.title || '') || /AI 爆款拆解/.test(r && r.source || '');
 }
 function isTheaterReport(r) {
  if (!r || isBreakdownReport(r)) return false;
  return String(r.source || '').indexOf('红果剧场') >= 0 || String(r.title || '').indexOf('红果剧场') >= 0;
 }

 // ==================== 网络 ====================
 async function apiGet(path) {
  var res;
  try { res = await fetch(path, {cache: 'no-store'}); }
  catch (e) { throw Error('无法连接本机服务，请确认研究台正在运行后重试。'); }
  var data = null;
  try { data = await res.json(); } catch (e) { throw Error('未收到有效数据，请确认本机服务正在运行。'); }
  if (!res.ok || (data && data.error)) throw Error((data && data.error) || ('请求失败（HTTP ' + res.status + '）'));
  return data;
 }
 async function apiPostJson(path, payload) {
  var res;
  try {
   res = await fetch(path, {method: 'POST', cache: 'no-store', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)});
  } catch (e) { throw Error('无法连接本机服务，请确认研究台正在运行后重试。'); }
  var data = null;
  try { data = await res.json(); } catch (e) { throw Error('未收到有效数据，请确认本机服务正在运行。'); }
  if (!res.ok || (data && data.error)) throw Error((data && data.error) || ('请求失败（HTTP ' + res.status + '）'));
  return data;
 }
 function errText(e, fallback) {
  var m = e && e.message ? String(e.message) : '';
  if (/[\u4e00-\u9fff]/.test(m)) return m;
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '无法连接本机服务，请确认研究台正在运行后重试。';
  return fallback || '操作失败，请稍后重试。';
 }

 // ==================== 安全 Markdown 渲染（只用 DOM API / textContent） ====================
 function inlineInto(parent, text) {
  var parts = String(text == null ? '' : text).split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  for (var i = 0; i < parts.length; i++) {
   var part = parts[i];
   if (!part) continue;
   if (part.length > 4 && part.slice(0, 2) === '**' && part.slice(-2) === '**') {
    var s = document.createElement('strong');
    s.textContent = part.slice(2, -2);
    parent.append(s);
   } else if (part.length > 2 && part.charAt(0) === '`' && part.charAt(part.length - 1) === '`') {
    var c = document.createElement('code');
    c.textContent = part.slice(1, -1);
    parent.append(c);
   } else {
    parent.append(document.createTextNode(part));
   }
  }
 }
 function isTableRow(l) { return /^\s*\|.*\|\s*$/.test(l); }
 function isTableSep(l) { return /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l); }
 function splitRow(line) {
  var s = String(line || '').trim();
  if (s.charAt(0) === '|') s = s.slice(1);
  if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
  return s.split('|').map(function (c) { return c.trim(); });
 }
 function isListLine(l) { return /^\s*[-*•]\s+/.test(l); }
 function isOrderedLine(l) { return /^\s*\d+[.、)]\s+/.test(l); }
 function isHr(l) { return /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(l); }
 function isHeading(l) { return /^#{1,6}\s+/.test(l); }
 function isQuote(l) { return /^>\s?/.test(l); }
 function isFence(l) { return /^```/.test(l); }

 /** 安全渲染 Markdown 到 root（清空后重建）；支持标题/列表/表格/粗体/行内代码/引用/分隔线/段落/代码块。 */
 function renderMarkdown(md, root) {
  root.replaceChildren();
  var lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
  var i = 0;
  while (i < lines.length) {
   var line = lines[i];
   if (!line.trim()) { i++; continue; }
   if (isFence(line)) {
    i++;
    var buf = [];
    while (i < lines.length && !isFence(lines[i])) { buf.push(lines[i]); i++; }
    if (i < lines.length) i++;
    var pre = document.createElement('pre');
    pre.textContent = buf.join('\n');
    root.append(pre);
    continue;
   }
   if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
    var header = splitRow(line);
    i += 2;
    var rows = [];
    while (i < lines.length && isTableRow(lines[i])) { rows.push(splitRow(lines[i])); i++; }
    var table = document.createElement('table');
    var thead = document.createElement('thead');
    var htr = document.createElement('tr');
    for (var h = 0; h < header.length; h++) {
     var th = document.createElement('th');
     inlineInto(th, header[h]);
     htr.append(th);
    }
    thead.append(htr);
    table.append(thead);
    var tbody = document.createElement('tbody');
    for (var r = 0; r < rows.length; r++) {
     var tr = document.createElement('tr');
     for (var c = 0; c < header.length; c++) {
      var td = document.createElement('td');
      inlineInto(td, rows[r][c] == null ? '' : rows[r][c]);
      tr.append(td);
     }
     tbody.append(tr);
    }
    table.append(tbody);
    root.append(table);
    continue;
   }
   var hm = /^(#{1,6})\s+(.*)$/.exec(line);
   if (hm) {
    var lvl = hm[1].length;
    var hn = document.createElement(lvl <= 2 ? 'h2' : lvl === 3 ? 'h3' : 'h4');
    inlineInto(hn, hm[2].replace(/\s+#+\s*$/, ''));
    root.append(hn);
    i++;
    continue;
   }
   if (isHr(line)) { root.append(document.createElement('hr')); i++; continue; }
   if (isQuote(line)) {
    var bq = document.createElement('blockquote');
    while (i < lines.length && isQuote(lines[i])) {
     inlineInto(bq, lines[i].replace(/^>\s?/, ''));
     if (i + 1 < lines.length && isQuote(lines[i + 1])) bq.append(document.createElement('br'));
     i++;
    }
    if (/^AI 辅助拆解/.test(bq.textContent || '')) bq.className = 'bk-disclaimer';
    root.append(bq);
    continue;
   }
   if (isListLine(line)) {
    var ul = document.createElement('ul');
    while (i < lines.length && isListLine(lines[i])) {
     var li = document.createElement('li');
     inlineInto(li, lines[i].replace(/^\s*[-*•]\s+/, ''));
     ul.append(li);
     i++;
    }
    root.append(ul);
    continue;
   }
   if (isOrderedLine(line)) {
    var ol = document.createElement('ol');
    while (i < lines.length && isOrderedLine(lines[i])) {
     var oli = document.createElement('li');
     inlineInto(oli, lines[i].replace(/^\s*\d+[.、)]\s+/, ''));
     ol.append(oli);
     i++;
    }
    root.append(ol);
    continue;
   }
   // 段落：连续普通行合并，行间用 <br>（保留“数据事实/原因假设”等分行的可读性）
   var p = document.createElement('p');
   var first = true;
   while (i < lines.length && lines[i].trim() && !isFence(lines[i]) && !isHeading(lines[i]) && !isHr(lines[i]) && !isQuote(lines[i]) && !isListLine(lines[i]) && !isOrderedLine(lines[i]) && !(isTableRow(lines[i]) && i + 1 < lines.length && isTableSep(lines[i + 1]))) {
    if (!first) p.append(document.createElement('br'));
    inlineInto(p, lines[i].trim());
    first = false;
    i++;
   }
   if (/^AI 辅助拆解，需人工复核/.test(p.textContent || '')) p.className = 'bk-disclaimer';
   root.append(p);
  }
 }

 // ==================== 提示 / 步骤 / 结果渲染 ====================
 function setNotice(node, text, type) {
  if (!node) return;
  node.textContent = text || '';
  node.className = 'notice bk-msg' + (type ? ' ' + type : '');
 }
 function setBanner(node, text, action) {
  if (!node) return;
  node.replaceChildren();
  if (!text) { node.hidden = true; return; }
  node.hidden = false;
  var span = el('span', '', text);
  node.append(span);
  if (action) {
   var b = btn(action.label, 'primary bk-mini');
   b.addEventListener('click', action.onClick);
   node.append(b);
  }
 }
 function renderSteps(container, names, states) {
  if (!container) return;
  container.replaceChildren();
  for (var i = 0; i < names.length; i++) {
   var st = states[i] || {};
   var li = document.createElement('li');
   li.dataset.state = st.state || 'pending';
   var mark = el('span', 'bk-mark', st.state === 'done' ? '✓' : st.state === 'running' ? '…' : st.state === 'error' ? '✗' : '○');
   var body = el('span', 'bk-step-body', names[i] + (st.detail ? ' · ' + st.detail : ''));
   li.append(mark, body);
   container.append(li);
  }
  container.hidden = false;
 }
 function chip(label, value) {
  var s = el('span', 'bk-chip');
  var b = document.createElement('b');
  b.textContent = label + ' ';
  s.append(b, document.createTextNode(String(value)));
  return s;
 }
 function statsChips(stats, kind) {
  var out = [];
  if (!stats) return out;
  out.push(chip('时长', stats.durationMs > 0 ? fmtDuration(stats.durationMs) + '（估）' : '—'));
  out.push(chip('汉字', stats.han));
  out.push(chip('段数', stats.segments));
  out.push(chip('对白/其他', stats.dialogueLines + ' / ' + stats.actionLines));
  if (stats.danmaku) {
   out.push(chip('弹幕样本', (stats.danmaku.samples == null ? '—' : stats.danmaku.samples) + ' 条' + (stats.danmaku.partial ? '（不完整）' : '')));
   if (stats.danmaku.comments != null) out.push(chip('评论数', stats.danmaku.comments + ' 条'));
   if (stats.danmaku.peakCount) out.push(chip('弹幕峰值', stats.danmaku.peakCount + ' 个'));
  } else {
   out.push(chip('弹幕样本', '未提供'));
  }
  if (stats.frames) out.push(chip('抽帧', stats.frames.failed ? '失败（已跳过）' : stats.frames.count + ' 张'));
  if (kind === 'upload' && stats.notesChars) out.push(chip('笔记', stats.notesChars + ' 字'));
  return out;
 }
 function splitReport(md) {
  var text = String(md == null ? '' : md);
  var idx = text.search(/\n## 附：转写\/字幕时间轴/);
  if (idx < 0) return {main: text, hasAppendix: false};
  return {main: text.slice(0, idx), hasAppendix: true};
 }
 function renderWarnings(container, warnings) {
  if (!container) return;
  container.replaceChildren();
  if (!warnings || !warnings.length) { container.hidden = true; return; }
  container.hidden = false;
  var title = el('div', 'bk-warn-title', '处理提示（请核对）');
  container.append(title);
  var ul = document.createElement('ul');
  for (var i = 0; i < warnings.length; i++) {
   var li = document.createElement('li');
   li.textContent = warnings[i];
   ul.append(li);
  }
  container.append(ul);
 }

 // ==================== 打开报告 / 去配置 ====================
 async function openReport(id) {
  if (!id) return;
  if (window.Shell && typeof window.Shell.openReport === 'function') {
   try { await window.Shell.openReport(id); return; } catch (e) { /* 兜底走旧入口 */ }
  }
  try {
   var data = await apiGet('/api/report?id=' + encodeURIComponent(id));
   if (typeof window.showReport === 'function') {
    window.showReport(data);
   } else {
    var pre = $('report');
    if (pre) pre.textContent = data.markdown || '（报告内容为空）';
   }
   var rep = $('reports');
   if (rep) rep.scrollIntoView({block: 'start'});
  } catch (e) {
   var msg = $('reportMsg');
   if (msg && typeof window.msg === 'function') window.msg('reportMsg', errText(e, '读取报告失败'), 'error');
   else if (rep) rep.scrollIntoView({block: 'start'});
  }
 }
 function goCoach() {
  if (window.Shell && typeof window.Shell.go === 'function') {
   try { window.Shell.go('me', 'coach'); return; } catch (e) {}
  }
  var tab = $('tabCoach');
  if (tab) { tab.click(); return; }
  var coach = $('coach');
  if (coach) {
   var pages = document.querySelectorAll('.page');
   for (var i = 0; i < pages.length; i++) pages[i].hidden = pages[i] !== coach;
   coach.hidden = false;
  }
 }

 // ==================== 上下文 / 报告列表 ====================
 function readDomCtx() {
  var pc = $('playerCard');
  if (pc && pc.hidden) return null;
  var t = $('tgNowTitle');
  var text = t && t.textContent ? String(t.textContent).trim() : '';
  var m = /^(.*?)\s*·\s*第\s*(\d+)\s*集\s*$/.exec(text);
  if (!m) return null;
  return {seriesId: '', seriesTitle: m[1].trim(), episodeIndex: Number(m[2]), episodeTitle: '', episodeVid: '', reportIds: [], parsedAt: null};
 }
 function ctxKeyOf(ctx) {
  if (!ctx) return '';
  return [ctx.seriesId || '', ctx.seriesTitle || '', ctx.episodeIndex == null ? '' : ctx.episodeIndex, (ctx.reportIds || []).join(','), ctx.parsedAt || ''].join('|');
 }
 function matchCtxReport(ctx) {
  if (!ctx) return null;
  var reports = state.reports;
  var ids = ctx.reportIds || [];
  for (var i = 0; i < ids.length; i++) {
   for (var j = 0; j < reports.length; j++) if (reports[j].id === ids[i]) return reports[j];
  }
  if (ctx.seriesTitle && ctx.episodeIndex != null) {
   var needle = '红果剧场：' + ctx.seriesTitle;
   var epNeedle = '第' + ctx.episodeIndex + '集';
   for (var k = 0; k < reports.length; k++) {
    var t = String(reports[k].title || '');
    if (t.indexOf(needle) >= 0 && t.indexOf(epNeedle) >= 0 && !isBreakdownReport(reports[k])) return reports[k];
   }
  }
  // 刚解析完、列表还没刷新时，用钩子里的 reportId 兜底
  if (ids.length && ctx.seriesTitle) {
   return {id: ids[0], title: '红果剧场：' + ctx.seriesTitle + (ctx.episodeIndex != null ? ' 第' + ctx.episodeIndex + '集' : ''), source: '红果剧场（公开播放下载）· 本机转写', at: ctx.parsedAt || ''};
  }
  return null;
 }
 /** 「解析剧本」按钮当前在卡片上方还是下方（卡片会移动：#tgPlayerCard 之后、#tgJobsCard 之前 → 按钮在下方）。 */
 function parseDir() {
  var p = $('tgParseBtn'), c = $('bkWatchCard');
  if (p && c) {
   try {
    if (p.compareDocumentPosition(c) & 4) return '上方'; // p 在 c 之前
    if (c.compareDocumentPosition(p) & 4) return '下方'; // p 在 c 之后
   } catch (e) {}
  }
  return '上方';
 }
 function updateGuide() {
  var dir = parseDir();
  var ctx = state.ctx;
  var matched = ctx ? matchCtxReport(ctx) : null;
  if (state.els.wGuideText) {
   state.els.wGuideText.textContent = '先点' + dir + '「解析剧本」转写本集 → 在本卡记录观看笔记（钩子/爽点/疑问）→ 点「生成爆款拆解」。解析完成后会自动带入本集剧场转写报告；未解析时也可直接选择下方任意已解析报告。';
  }
  if (state.els.wJump) state.els.wJump.hidden = !(ctx && ctx.seriesTitle && ctx.episodeIndex != null && !matched && $('tgParseBtn'));
 }
 function updateCtxBox() {
  var box = state.els.wCtx;
  if (!box) return;
  var ctx = state.ctx;
  box.replaceChildren();
  box.className = 'bk-ctx';
  if (!ctx || !ctx.seriesTitle) {
   box.append(el('b', '', '当前剧场：未选择剧集'), el('div', 'bk-ctx-line', '请先在上方「红果剧场」搜索并选择剧集，点「解析剧本」完成本集转写；也可以直接在下方选择一份已解析报告来拆。'));
   return;
  }
  var matched = matchCtxReport(ctx);
  var head = el('b', '', '当前剧场：' + ctx.seriesTitle + (ctx.episodeIndex != null ? ' · 第 ' + ctx.episodeIndex + ' 集' : ''));
  box.append(head);
  if (matched) {
   box.classList.add('ok');
   box.append(el('div', 'bk-ctx-line', '已找到本集转写报告：' + matched.title + (ctx.parsedAt ? '（刚刚解析完成，已自动带入）' : '') + '。可记录观看笔记后生成爆款拆解。'));
  } else if (ctx.episodeIndex == null) {
   box.classList.add('warn');
   box.append(el('div', 'bk-ctx-line', '已选剧集但尚未选择具体集数：请在上方点选一集并点「解析剧本」完成转写；或直接选择下方一份已解析报告。'));
  } else if ((ctx.reportIds || []).length || ctx.parsedAt) {
   box.classList.add('ok');
   box.append(el('div', 'bk-ctx-line', '本集解析完成，正在匹配本集转写报告；若列表未更新，可点「刷新列表」。'));
  } else {
   box.classList.add('warn');
   box.append(el('div', 'bk-ctx-line', '尚未解析本集：请先点' + parseDir() + '「解析剧本」完成本集转写，再生成爆款拆解；也可以选择下方任意已解析报告。'));
  }
  updateGuide();
 }
 function labelOfReport(r) {
  var t = r.title || '未命名报告';
  var d = fmtDate(r.at);
  return t + (d ? ' · ' + d : '');
 }
 function renderReportSelect(opts) {
  var sel = state.els.wReport;
  if (!sel) return;
  var autoPick = !!(opts && opts.autoPick);
  var ctx = state.ctx;
  var matched = matchCtxReport(ctx);
  var all = state.reports;
  var theater = [], others = [];
  for (var i = 0; i < all.length; i++) {
   var r = all[i];
   if (isBreakdownReport(r)) continue;
   if (isTheaterReport(r)) theater.push(r);
   else others.push(r);
  }
  sel.replaceChildren();
  sel.append(new Option('自动：按当前剧集查找剧场转写', ''));
  if (matched) sel.append(new Option('本集转写：' + matched.title, matched.id));
  var tTheater = theater.filter(function (r) { return !matched || r.id !== matched.id; });
  if (tTheater.length) {
   var g1 = document.createElement('optgroup');
   g1.label = '红果剧场转写报告（' + tTheater.length + '）';
   for (var a = 0; a < tTheater.length; a++) g1.append(new Option(labelOfReport(tTheater[a]), tTheater[a].id));
   sel.append(g1);
  }
  if (others.length) {
   var g2 = document.createElement('optgroup');
   g2.label = '其他已解析报告（旧拆剧 / 研究笔记）';
   for (var b = 0; b < others.length; b++) g2.append(new Option(labelOfReport(others[b]), others[b].id));
   sel.append(g2);
  }
  var values = Array.prototype.map.call(sel.options, function (o) { return o.value; });
  var want;
  if (autoPick) {
   want = matched ? matched.id : '';
  } else {
   want = state.watch.selectedId || '';
   if (values.indexOf(want) < 0) want = matched ? matched.id : '';
  }
  sel.value = want;
  state.watch.selectedId = sel.value;
 }
 function renderRecent() {
  var list = state.reports.filter(isBreakdownReport).slice(0, 8);
  var hosts = document.querySelectorAll('[data-bk-recent]');
  for (var h = 0; h < hosts.length; h++) {
   var host = hosts[h];
   var wrap = host.parentElement;
   host.replaceChildren();
   if (!list.length) { if (wrap) wrap.hidden = true; continue; }
   if (wrap) wrap.hidden = false;
   for (var i = 0; i < list.length; i++) {
    (function (r) {
     var row = document.createElement('button');
     row.type = 'button';
     row.className = 'bk-recent-item';
     row.title = '在拆解报告中查看：' + (r.title || '');
     var t = el('span', '', r.title || '爆款拆解');
     var d = el('small', '', fmtDate(r.at));
     row.append(t, d);
     row.addEventListener('click', function () { openReport(r.id); });
     host.append(row);
    })(list[i]);
   }
  }
 }
 async function refreshReports(opts) {
  try {
   var data = await apiGet('/api/library');
   var items = data && Array.isArray(data.items) ? data.items : [];
   state.reports = items.filter(function (x) { return x && x.kind === 'report'; });
   renderReportSelect(opts);
   renderRecent();
   updateCtxBox();
   return true;
  } catch (e) {
   if (!opts || !opts.silent) {
    var msg = state.els.wMsg;
    if (msg && !state.watch.loading) setNotice(msg, '报告列表刷新失败：' + errText(e, '请稍后重试'), 'error');
   }
   return false;
  }
 }
 function syncCtx(force) {
  var ctx = null;
  try { ctx = window.__theaterCtx || null; } catch (e) {}
  if (!ctx) ctx = readDomCtx();
  var key = ctxKeyOf(ctx);
  if (!force && key === state.ctxKey) return;
  state.ctxKey = key;
  state.ctx = ctx;
  state.watch.selectedId = '';
  renderReportSelect({autoPick: true});
  updateCtxBox();
  refreshReports({autoPick: true, silent: true});
 }

 // ==================== 健康检查 / 横幅 ====================
 async function refreshHealth() {
  try {
   var h = await apiGet('/api/breakdown/health');
   state.health = h && typeof h === 'object' ? h : null;
   state.healthError = '';
  } catch (e) {
   state.health = null;
   state.healthError = errText(e, '');
  }
  renderHealth();
  return state.health;
 }
 function envProblemText() {
  var h = state.health;
  var p = h && h.extractProblem ? String(h.extractProblem) : '';
  return p || '本机识别环境未配置：请检查 ffmpeg、语音识别 Python 与中文识别模型（可设置 RADAR_FFMPEG / RADAR_SPEECH_PYTHON / RADAR_SPEECH_MODEL）';
 }
 function renderHealth() {
  var h = state.health;
  var noModel = !!(h && h.modelConfigured === false);
  var modelBannerText = noModel ? MISSING_MODEL_TEXT : '';
  var goAction = {label: '去配置模型', onClick: goCoach};
  if (state.els.wBanner) setBanner(state.els.wBanner, modelBannerText, modelBannerText ? goAction : null);
  if (state.els.uBanner) setBanner(state.els.uBanner, modelBannerText, modelBannerText ? goAction : null);
  if (state.els.uEnv) {
   if (h && h.extractReady === false) {
    setBanner(state.els.uEnv, envProblemText() + '。视频/音频暂不可本机转写；仍可上传 SRT/VTT 字幕。', null);
   } else if (h && h.extractReady === true && h.framesReady === false) {
    setBanner(state.els.uEnv, 'ffmpeg 未就绪：抽帧不可用（不影响转写与拆解，将自动跳过）。', null);
   } else {
    setBanner(state.els.uEnv, '', null);
   }
  }
  var info = '';
  if (h) {
   info = '本机状态：模型' + (h.modelConfigured ? '已配置' : '未配置') + ' · 本机识别环境' + (h.extractReady ? '就绪' : '未就绪') + (h.framesReady ? ' · 抽帧就绪' : ' · 抽帧不可用');
  } else {
   info = '本机状态：暂时无法读取（提交时会再次检查）；不影响记录笔记。';
  }
  if (state.els.wHealth) state.els.wHealth.textContent = info;
  if (state.els.uHealth) state.els.uHealth.textContent = info;
 }
 async function ensureModel(msgNode, bannerNode) {
  await refreshHealth();
  if (state.health && state.health.modelConfigured === false) {
   setNotice(msgNode, CONFIG_HINT + '后再生成爆款拆解。仍可在下方记录笔记。', 'error');
   if (bannerNode) setBanner(bannerNode, MISSING_MODEL_TEXT, {label: '去配置模型', onClick: goCoach});
   return false;
  }
  return true;
 }

 // ==================== 边看边拆 ====================
 function buildWatchCard() {
  var card = el('section', 'card bk-card');
  card.id = 'bkWatchCard';
  var head = el('div', 'bk-head');
  head.append(el('h2', '', 'AI 爆款拆解'), el('span', 'bk-badge', '边看边拆'));
  card.append(head);
  var guide = el('div', 'bk-guide');
  var guideText = el('span', 'bk-guide-text');
  var jump = btn('去解析本集', 'quiet bk-mini');
  jump.id = 'bkWJump';
  jump.hidden = true;
  jump.addEventListener('click', function () {
   var pbtn = $('tgParseBtn');
   if (!pbtn) return;
   var jc = $('tgJobsCard') || pbtn;
   try { jc.scrollIntoView({block: 'center'}); } catch (e) {}
   setTimeout(function () { try { pbtn.focus({preventScroll: true}); } catch (e) {} }, 60);
  });
  guide.append(guideText, jump);
  card.append(guide);
  state.els.wGuideText = guideText;
  state.els.wJump = jump;
  card.append(el('p', 'bk-intro', '在红果剧场边看边记：把本集「解析剧本」得到的本机转写，连同原报告的弹幕/评论样本和你记下的钩子、爽点、疑问，一起交给平台模型，生成可复用的爆款拆解报告（约 1500–2500 字，含确定性指标、9 个维度和练习作业）。只依据给定材料，不编造剧情或数据；AI 拆解需人工复核。'));

  var ctx = el('div', 'bk-ctx');
  ctx.id = 'bkCtx';
  ctx.append(el('b', '', '当前剧场：读取中…'));
  card.append(ctx);
  state.els.wCtx = ctx;

  var banner = el('div', 'bk-banner');
  banner.id = 'bkWarn';
  banner.hidden = true;
  card.append(banner);
  state.els.wBanner = banner;

  var health = el('div', 'bk-health');
  health.id = 'bkWHealth';
  card.append(health);
  state.els.wHealth = health;

  var fieldSel = el('label', 'bk-field');
  fieldSel.append(el('span', '', '拆解素材（当前剧集转写，或任意已解析报告）'));
  var sel = document.createElement('select');
  sel.id = 'bkReportSelect';
  sel.setAttribute('aria-label', '选择拆解素材报告');
  fieldSel.append(sel);
  card.append(fieldSel);
  state.els.wReport = sel;

  var fieldNotes = el('label', 'bk-field');
  fieldNotes.append(el('span', '', '观看笔记：钩子 / 爽点 / 疑问（会进入提示词，必须纳入分析）'));
  var notes = document.createElement('textarea');
  notes.id = 'bkWNotes';
  notes.rows = 4;
  notes.maxLength = 4000;
  notes.placeholder = '例：00:12 男主亮出合同的反转很爽；第 3 段女主台词偏长；我怀疑第 5 段弹幕峰值来自当众打脸；集尾留白是否够钩人？';
  notes.setAttribute('aria-label', '观看笔记');
  fieldNotes.append(notes);
  card.append(fieldNotes);
  state.els.wNotes = notes;
  var noteHint = el('div', 'bk-hint', '最多 4000 字；观看时随手记，生成时会原样发给模型并写入报告文末。未配置模型/离线时也可以先写在这里。');
  card.append(noteHint);

  var actions = el('div', 'bk-actions');
  var go = btn('生成爆款拆解', 'primary', 'bkWGo');
  var refresh = btn('刷新列表', 'quiet', 'bkWRefresh');
  actions.append(go, refresh);
  card.append(actions);
  state.els.wGo = go;
  state.els.wRefresh = refresh;

  var msg = el('p', 'notice bk-msg');
  msg.id = 'bkWMsg';
  msg.setAttribute('role', 'status');
  card.append(msg);
  state.els.wMsg = msg;

  var steps = el('ol', 'bk-steps');
  steps.id = 'bkWSteps';
  steps.hidden = true;
  card.append(steps);
  state.els.wSteps = steps;

  // 结果区
  var result = el('div', 'bk-result');
  result.id = 'bkWResult';
  result.hidden = true;
  var rhead = el('div', 'bk-result-head');
  var rtitle = el('h3', '', '拆解结果');
  var ractions = el('div', 'bk-result-actions');
  var openBtn = btn('在拆解报告中查看', 'primary', 'bkWOpen');
  var regenBtn = btn('重新生成', 'quiet', 'bkWRegen');
  ractions.append(openBtn, regenBtn);
  rhead.append(rtitle, ractions);
  result.append(rhead);
  var chips = el('div', 'bk-chips');
  chips.id = 'bkWStats';
  result.append(chips);
  var warns = el('div', 'bk-warns');
  warns.id = 'bkWResultWarns';
  warns.hidden = true;
  result.append(warns);
  var md = el('div', 'bk-md');
  md.id = 'bkWMarkdown';
  result.append(md);
  var appNote = el('p', 'bk-hint');
  appNote.id = 'bkWAppendixNote';
  appNote.hidden = true;
  result.append(appNote);
  card.append(result);
  state.els.wResult = result;
  state.els.wStats = chips;
  state.els.wResultWarns = warns;
  state.els.wMarkdown = md;
  state.els.wAppendixNote = appNote;

  var recent = el('div', 'bk-recent');
  recent.append(el('h3', '', '最近的爆款拆解'));
  var recentList = el('div', 'bk-recent-list');
  recentList.setAttribute('data-bk-recent', '');
  recent.append(recentList);
  card.append(recent);

  go.addEventListener('click', generateWatch);
  refresh.addEventListener('click', async function () {
   setNotice(msg, '正在刷新报告列表…');
   await refreshHealth();
   var ok = await refreshReports();
   if (ok) setNotice(msg, '报告列表已刷新。', 'ok');
  });
  openBtn.addEventListener('click', function () { if (state.watch.result) openReport(state.watch.result.reportId); });
  regenBtn.addEventListener('click', function () { if (!state.watch.loading) generateWatch(); });
  sel.addEventListener('change', function () { state.watch.selectedId = sel.value; updateCtxBox(); });
  notes.addEventListener('input', function () {
   var len = notes.value.length;
   noteHint.textContent = (len ? '已记录 ' + len + ' 字（最多 4000 字）' : '最多 4000 字') + '；观看时随手记，生成时会原样发给模型并写入报告文末。未配置模型/离线时也可以先写在这里。';
  });
  return card;
 }

 async function generateWatch() {
  if (state.watch.loading) return;
  var msg = state.els.wMsg;
  var go = state.els.wGo;
  var notes = state.els.wNotes ? state.els.wNotes.value.trim() : '';
  var sel = state.els.wReport ? state.els.wReport.value : '';
  var ctx = state.ctx;
  if (offlineNow()) {
   setNotice(msg, '请先关闭页面离线（AI 拆解需要调用模型，离线时无法生成）。笔记可继续记录，关闭「页面离线」后再点生成。', 'error');
   return;
  }
  var payload;
  if (sel) {
   payload = {reportId: sel};
   var matched = ctx ? matchCtxReport(ctx) : null;
   if (ctx && matched && matched.id === sel) {
    payload.seriesId = ctx.seriesId || '';
    payload.seriesTitle = ctx.seriesTitle || '';
    payload.episodeIndex = ctx.episodeIndex;
   }
  } else if (ctx && ctx.seriesTitle && ctx.episodeIndex != null) {
   payload = {seriesId: ctx.seriesId || '', seriesTitle: ctx.seriesTitle, episodeIndex: ctx.episodeIndex};
  } else {
   setNotice(msg, ctx && ctx.seriesTitle ? '请先在红果剧场选择具体一集并点「解析剧本」，或在下拉框中选择一份已解析报告。' : '请先在上方红果剧场选择剧集并解析剧本，或在下方选择一份已解析报告。', 'error');
   return;
  }
  if (notes) payload.notes = notes;
  var okModel = await ensureModel(msg, state.els.wBanner);
  if (!okModel) return;

  state.watch.loading = true;
  state.watch.error = '';
  if (go) { go.disabled = true; go.textContent = '正在拆解…'; }
  setNotice(msg, '正在把本集转写、弹幕样本与你的笔记交给模型拆解，请稍候（通常 20–90 秒）…');
  var names = ['读取本集转写与弹幕样本', 'AI 爆款拆解（约 1500–2500 字）', '保存到拆解报告'];
  var sts = [{state: 'running'}, {state: 'pending'}, {state: 'pending'}];
  renderSteps(state.els.wSteps, names, sts);
  var advance = setTimeout(function () {
   if (!state.watch.loading) return;
   sts[0] = {state: 'done'};
   sts[1] = {state: 'running', detail: '只依据所给材料，区分事实与推断'};
   renderSteps(state.els.wSteps, names, sts);
  }, 900);
  try {
   var data = await apiPostJson('/api/breakdown/watch', payload);
   clearTimeout(advance);
   sts = [{state: 'done'}, {state: 'done', detail: '自检通过'}, {state: 'done', detail: '已存入拆解报告列表'}];
   renderSteps(state.els.wSteps, names, sts);
   state.watch.result = data;
   showResult('watch', data);
   setNotice(msg, '爆款拆解已生成并保存到拆解报告列表。可点「在拆解报告中查看」看完整报告（含导出/检查）。', 'ok');
   await refreshReports({silent: true});
   try { window.dispatchEvent(new CustomEvent('breakdown:report', {detail: {reportId: data.reportId, title: data.title}})); } catch (e) {}
  } catch (e) {
   clearTimeout(advance);
   var m = errText(e, '生成爆款拆解失败，请稍后重试。');
   sts = [{state: 'done'}, {state: 'error', detail: '未完成'}, {state: 'pending'}];
   renderSteps(state.els.wSteps, names, sts);
   setNotice(msg, m, 'error');
   if (/配置平台模型|检查纠正与模型/.test(m)) {
    await refreshHealth();
    setBanner(state.els.wBanner, MISSING_MODEL_TEXT, {label: '去配置模型', onClick: goCoach});
   }
  } finally {
   state.watch.loading = false;
   if (go) { go.disabled = false; go.textContent = '生成爆款拆解'; }
  }
 }

 // ==================== 上传视频后拆 ====================
 function buildUploadCard() {
  var card = el('section', 'card bk-card');
  card.id = 'bkUploadCard';
  var head = el('div', 'bk-head');
  head.append(el('h2', '', '上传视频后拆'), el('span', 'bk-badge', '一步式上传'));
  card.append(head);
  card.append(el('p', 'bk-intro', '上传视频/音频/SRT/VTT → 本机转写或解析字幕 → 可选抽帧（只记时间点）→ AI 爆款拆解 → 存入拆解报告。音频不上传外部转写服务；转写稿/字幕文本 + 备注会发送给你配置的模型做拆解。'));

  var banner = el('div', 'bk-banner');
  banner.id = 'bkUWarn';
  banner.hidden = true;
  card.append(banner);
  state.els.uBanner = banner;
  var envWarn = el('div', 'bk-banner bk-env');
  envWarn.id = 'bkUEnv';
  envWarn.hidden = true;
  card.append(envWarn);
  state.els.uEnv = envWarn;
  var health = el('div', 'bk-health');
  health.id = 'bkUHealth';
  card.append(health);
  state.els.uHealth = health;

  var fileField = el('label', 'bk-field');
  fileField.append(el('span', '', '选择素材（视频 / 音频 / SRT / VTT）'));
  var file = document.createElement('input');
  file.type = 'file';
  file.id = 'bkFile';
  file.accept = ACCEPT;
  file.setAttribute('aria-label', '选择要拆解的素材');
  fileField.append(file);
  var fileInfo = el('small', 'bk-fileinfo', '未选择文件。支持：' + ACCEPT + '（大小写不敏感）。');
  fileField.append(fileInfo);
  card.append(fileField);
  state.els.uFile = file;
  state.els.uFileInfo = fileInfo;

  var titleField = el('label', 'bk-field');
  titleField.append(el('span', '', '拆解标题（默认文件名；报告标题为「爆款拆解：<标题>」）'));
  var title = document.createElement('input');
  title.type = 'text';
  title.id = 'bkTitle';
  title.maxLength = 80;
  title.placeholder = '例：退婚千金 第2集';
  title.setAttribute('aria-label', '拆解标题');
  titleField.append(title);
  card.append(titleField);
  state.els.uTitle = title;

  var notesField = el('label', 'bk-field');
  notesField.append(el('span', '', 'notes / 改编关注点（会进入提示词）'));
  var notes = document.createElement('textarea');
  notes.id = 'bkUNotes';
  notes.rows = 3;
  notes.maxLength = 1000;
  notes.placeholder = '例：想复用开场 3 秒冲突 + 亮合同反转；关注女主台词是否够短；抽帧只记时间点，别编画面。';
  notes.setAttribute('aria-label', '上传拆解备注');
  notesField.append(notes);
  card.append(notesField);
  state.els.uNotes = notes;
  var notesHint = el('div', 'bk-hint', '最多 1000 字（随上传地址传递，避免 URL 过长）。');
  card.append(notesHint);
  notes.addEventListener('input', function () {
   notesHint.textContent = (notes.value.length ? '已记录 ' + notes.value.length + ' 字' : '最多 1000 字') + '（随上传地址传递，避免 URL 过长）。';
  });

  var opts = el('div', 'bk-opts');
  var framesLabel = document.createElement('label');
  var frames = document.createElement('input');
  frames.type = 'checkbox';
  frames.id = 'bkFrames';
  frames.checked = true;
  framesLabel.append(frames, document.createTextNode('抽帧（仅视频；只记时间点，图片不写入报告、不发给模型）'));
  opts.append(framesLabel);
  var everyLabel = document.createElement('label');
  everyLabel.append(document.createTextNode('每'));
  var every = document.createElement('input');
  every.type = 'number';
  every.id = 'bkEvery';
  every.min = '2';
  every.max = '60';
  every.value = '10';
  every.setAttribute('aria-label', '抽帧间隔秒数');
  everyLabel.append(every, document.createTextNode('秒抽 1 帧（最多 24 张）'));
  opts.append(everyLabel);
  card.append(opts);
  state.els.uFrames = frames;
  state.els.uEvery = every;

  var consentWrap = el('label', 'bk-check');
  consentWrap.id = 'bkConsentWrap';
  var consent = document.createElement('input');
  consent.type = 'checkbox';
  consent.id = 'bkConsent';
  consentWrap.append(consent, document.createTextNode(CONSENT_TEXT));
  consentWrap.hidden = true;
  card.append(consentWrap);
  state.els.uConsentWrap = consentWrap;
  state.els.uConsent = consent;
  var consentNote = el('div', 'bk-consent-note', '仅音视频需勾选授权；SRT/VTT 字幕无需授权。');
  consentNote.id = 'bkConsentNote';
  card.append(consentNote);
  state.els.uConsentNote = consentNote;

  var limits = el('div', 'bk-limits');
  limits.append(el('div', '', '限制与口径：音视频 ≤ 250MB、字幕 ≤ 8MB；本机 ASR 需 ffmpeg + 语音识别 Python + 中文识别模型（未就绪时没有抽帧/转写，仍可上传 SRT/VTT）；建议单次 ≤ 10 分钟，超长约 60 分钟会被本机转写拒绝；抽帧最多 24 张且只记时间点；转写为 ASR，可能有错字/漏句；仅用于你有权使用的素材。'));
  card.append(limits);

  var actions = el('div', 'bk-actions');
  var go = btn('开始拆解', 'primary', 'bkUGo');
  actions.append(go);
  card.append(actions);
  state.els.uGo = go;

  var msg = el('p', 'notice bk-msg');
  msg.id = 'bkUMsg';
  msg.setAttribute('role', 'status');
  card.append(msg);
  state.els.uMsg = msg;

  var steps = el('ol', 'bk-steps');
  steps.id = 'bkUSteps';
  steps.hidden = true;
  card.append(steps);
  state.els.uSteps = steps;

  var result = el('div', 'bk-result');
  result.id = 'bkUResult';
  result.hidden = true;
  var rhead = el('div', 'bk-result-head');
  var rtitle = el('h3', '', '拆解结果');
  var ractions = el('div', 'bk-result-actions');
  var openBtn = btn('在拆解报告中查看', 'primary', 'bkUOpen');
  var nextBtn = btn('继续拆下一个', 'quiet', 'bkUNext');
  ractions.append(openBtn, nextBtn);
  rhead.append(rtitle, ractions);
  result.append(rhead);
  var chips = el('div', 'bk-chips');
  chips.id = 'bkUStats';
  result.append(chips);
  var warns = el('div', 'bk-warns');
  warns.id = 'bkUResultWarns';
  warns.hidden = true;
  result.append(warns);
  var md = el('div', 'bk-md');
  md.id = 'bkUMarkdown';
  result.append(md);
  var appNote = el('p', 'bk-hint');
  appNote.id = 'bkUAppendixNote';
  appNote.hidden = true;
  result.append(appNote);
  card.append(result);
  state.els.uResult = result;
  state.els.uStats = chips;
  state.els.uResultWarns = warns;
  state.els.uMarkdown = md;
  state.els.uAppendixNote = appNote;

  var recent = el('div', 'bk-recent');
  recent.append(el('h3', '', '最近的爆款拆解'));
  var recentList = el('div', 'bk-recent-list');
  recentList.setAttribute('data-bk-recent', '');
  recent.append(recentList);
  card.append(recent);

  file.addEventListener('change', onFileChange);
  title.addEventListener('input', function () { state.upload.titleTouched = true; });
  frames.addEventListener('change', updateUploadMode);
  every.addEventListener('change', function () {
   var v = Math.round(Number(every.value) || 10);
   every.value = String(Math.max(2, Math.min(60, v)));
  });
  go.addEventListener('click', uploadAndBreak);
  openBtn.addEventListener('click', function () { if (state.upload.result) openReport(state.upload.result.reportId); });
  nextBtn.addEventListener('click', resetUploadForm);
  return card;
 }

 function onFileChange() {
  var file = state.els.uFile && state.els.uFile.files ? state.els.uFile.files[0] : null;
  var msg = state.els.uMsg;
  setNotice(msg, '');
  if (!file) {
   state.upload.file = null;
   state.els.uFileInfo.textContent = '未选择文件。支持：' + ACCEPT + '（大小写不敏感）。';
   updateUploadMode();
   return;
  }
  var ext = extOf(file.name);
  var type = typeOfExt(ext);
  if (!type) {
   state.upload.file = null;
   state.els.uFileInfo.textContent = '已选：' + file.name + ' · 不支持此格式。';
   setNotice(msg, '不支持此格式：请选择 SRT、VTT 或常见音视频文件（mp4/mov/m4v/mkv/webm/mp3/wav/m4a/aac/flac/ogg/opus/avi）。', 'error');
   updateUploadMode();
   return;
  }
  state.upload.file = file;
  var max = type === 'subtitle' ? MAX_SUB_BYTES : MAX_MEDIA_BYTES;
  var tooBig = file.size > max;
  state.els.uFileInfo.textContent = '已选：' + file.name + ' · ' + fmtBytes(file.size) + ' · ' + (type === 'subtitle' ? '字幕（本地解析）' : type === 'video' ? '视频（本机转写 + 可选抽帧）' : '音频（本机转写）') + (tooBig ? ' · 超出大小限制' : '');
  // 标题默认文件名（用户没手动改过时跟随）
  if (!state.upload.titleTouched || state.els.uTitle.value === state.upload.autoTitle || !state.els.uTitle.value.trim()) {
   var auto = baseName(file.name).slice(0, 80);
   state.upload.autoTitle = auto;
   state.els.uTitle.value = auto;
   state.upload.titleTouched = false;
  }
  if (tooBig) setNotice(msg, type === 'subtitle' ? '字幕文件超过 8MB，请拆分或截取后再上传。' : '音视频文件超过 250MB，请截取后再上传。', 'error');
  state.els.uConsent.checked = false;
  updateUploadMode();
 }
 function updateUploadMode() {
  var file = state.upload.file;
  var ext = file ? extOf(file.name) : '';
  var type = typeOfExt(ext);
  var isMedia = type === 'video' || type === 'audio';
  var isVideo = type === 'video';
  var isSub = type === 'subtitle';
  if (state.els.uConsentWrap) state.els.uConsentWrap.hidden = !isMedia;
  var note = state.els.uConsentNote;
  if (note) {
   note.hidden = isMedia;
   note.textContent = isSub
    ? 'SRT/VTT 字幕在本地解析，不上传原文件；字幕文本 + 备注会发送给你配置的模型做拆解。'
    : '仅音视频需勾选授权；SRT/VTT 字幕无需授权。';
  }
  if (state.els.uFrames) state.els.uFrames.disabled = !isVideo;
  if (state.els.uEvery) state.els.uEvery.disabled = !isVideo || !(state.els.uFrames && state.els.uFrames.checked);
 }
 function resetUploadForm() {
  if (state.upload.loading) return;
  var els = state.els;
  if (els.uFile) els.uFile.value = '';
  if (els.uTitle) els.uTitle.value = '';
  if (els.uNotes) els.uNotes.value = '';
  if (els.uConsent) els.uConsent.checked = false;
  if (els.uFrames) els.uFrames.checked = true;
  if (els.uEvery) els.uEvery.value = '10';
  if (els.uResult) els.uResult.hidden = true;
  if (els.uSteps) { els.uSteps.replaceChildren(); els.uSteps.hidden = true; }
  state.upload.file = null;
  state.upload.result = null;
  state.upload.autoTitle = '';
  state.upload.titleTouched = false;
  if (els.uFileInfo) els.uFileInfo.textContent = '未选择文件。支持：' + ACCEPT + '（大小写不敏感）。';
  if (els.uNotes) els.uNotes.dispatchEvent(new Event('input'));
  setNotice(els.uMsg, '');
  updateUploadMode();
  if (els.uFile) els.uFile.focus();
 }

 function postUpload(url, file, onProgress) {
  return new Promise(function (resolve, reject) {
   var xhr = new XMLHttpRequest();
   xhr.open('POST', url, true);
   xhr.responseType = 'text';
   xhr.timeout = 15 * 60 * 1000;
   var finished = false;
   xhr.upload.onprogress = function (e) {
    if (finished) return;
    if (e.lengthComputable && e.total > 0) onProgress(Math.min(100, Math.round(e.loaded / e.total * 100)), e.loaded, e.total);
   };
   xhr.upload.onload = function () { if (!finished) onProgress(100, file.size, file.size); };
   xhr.onerror = function () {
    if (finished) return; finished = true;
    reject(Error('上传失败：无法连接本机服务，请确认研究台正在运行、文件未超过大小限制，并重试。'));
   };
   xhr.ontimeout = function () {
    if (finished) return; finished = true;
    reject(Error('上传或拆解超时：素材较长时本机转写 + AI 拆解可能超过 15 分钟，请截短素材或稍后重试。'));
   };
   xhr.onload = function () {
    if (finished) return; finished = true;
    var data = null;
    try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
    if (xhr.status >= 200 && xhr.status < 300 && data && !data.error) resolve(data);
    else reject(Error((data && data.error) || ('上传或拆解失败（HTTP ' + xhr.status + '），请检查素材、模型与本机识别环境后重试。')));
   };
   xhr.send(file);
  });
 }

 async function uploadAndBreak() {
  if (state.upload.loading) return;
  var els = state.els;
  var msg = els.uMsg;
  var go = els.uGo;
  var file = state.upload.file;
  if (!file) { setNotice(msg, '请先选择视频、音频或 SRT/VTT 字幕文件。', 'error'); if (els.uFile) els.uFile.focus(); return; }
  var ext = extOf(file.name);
  var type = typeOfExt(ext);
  if (!type) { setNotice(msg, '不支持此格式，请选择 SRT、VTT 或常见音视频文件。', 'error'); return; }
  var isMedia = type === 'video' || type === 'audio';
  var isVideo = type === 'video';
  var isSub = type === 'subtitle';
  if (isMedia && !(els.uConsent && els.uConsent.checked)) {
   setNotice(msg, '请先勾选授权：' + CONSENT_TEXT + '。', 'error');
   if (els.uConsent) els.uConsent.focus();
   return;
  }
  var max = isSub ? MAX_SUB_BYTES : MAX_MEDIA_BYTES;
  if (!file.size) { setNotice(msg, '文件为空，请重新选择素材。', 'error'); return; }
  if (file.size > max) { setNotice(msg, isSub ? '字幕文件超过 8MB，请拆分或截取后再上传。' : '音视频文件超过 250MB，请截取后再上传。', 'error'); return; }
  if (offlineNow()) { setNotice(msg, '请先关闭页面离线（上传、本机转写与 AI 拆解都需要关闭离线模式）。', 'error'); return; }
  var title = (els.uTitle.value || '').trim(); if (!title) title = baseName(file.name) || '未命名素材';
  title = title.slice(0, 80);
  var notes = (els.uNotes.value || '').trim().slice(0, 1000);
  var wantFrames = isVideo && !!(els.uFrames && els.uFrames.checked);
  var every = Math.max(2, Math.min(60, Math.round(Number(els.uEvery && els.uEvery.value) || 10)));
  var okModel = await ensureModel(msg, els.uBanner);
  if (!okModel) return;
  if (isMedia && state.health && state.health.extractReady === false) {
   setNotice(msg, envProblemText() + '。视频/音频暂不可本机转写；仍可上传 SRT/VTT 字幕。', 'error');
   return;
  }
  var qs = new URLSearchParams();
  qs.set('name', file.name);
  qs.set('title', title);
  if (notes) qs.set('notes', notes);
  qs.set('every', String(every));
  qs.set('frames', wantFrames ? '1' : '0');
  if (isMedia) qs.set('consent', '1');
  var url = '/api/breakdown/upload?' + qs.toString();

  state.upload.loading = true;
  state.upload.error = '';
  if (go) { go.disabled = true; go.textContent = '正在拆解…'; }
  setNotice(msg, '正在上传并按「' + (isSub ? '解析字幕' : '本机转写 → 抽帧（可选）') + ' → AI 爆款拆解 → 入库」处理；单次请求内连续执行，通常需数十秒至数分钟，请勿关闭页面…');
  var names = isSub ? ['上传字幕', '解析字幕', 'AI 爆款拆解', '入库'] : ['上传素材', '本机转写（ASR）', '抽帧（可选）', 'AI 爆款拆解', '入库'];
  var sts = names.map(function () { return {state: 'pending'}; });
  sts[0] = {state: 'running', detail: '准备上传…'};
  renderSteps(els.uSteps, names, sts);
  var uploadDone = false;
  var onProgress = function (pct) {
   if (uploadDone || !state.upload.loading) return;
   if (pct >= 100) {
    uploadDone = true;
    sts[0] = {state: 'done', detail: '上传完成'};
    sts[1] = {state: 'running', detail: isSub ? '本地解析字幕并在服务端生成拆解…' : '本机转写 / 抽帧 / AI 拆解进行中（服务端单次请求内完成）…'};
   } else {
    sts[0] = {state: 'running', detail: '上传中 ' + pct + '%'};
   }
   renderSteps(els.uSteps, names, sts);
  };
  try {
   var data = await postUpload(url, file, onProgress);
   var st = data.stats || {};
   if (isSub) {
    sts = [
     {state: 'done', detail: '上传完成'},
     {state: 'done', detail: (st.segments || 0) + ' 段'},
     {state: 'done', detail: st.han != null ? st.han + ' 汉字' : ''},
     {state: 'done', detail: '已存入拆解报告列表'},
    ];
   } else {
    sts = [
     {state: 'done', detail: '上传完成'},
     {state: 'done', detail: (st.segments || 0) + ' 段'},
     {state: 'done', detail: st.frames ? (st.frames.failed ? '失败（已跳过）' : st.frames.count + ' 张') : '未抽帧'},
     {state: 'done', detail: st.han != null ? st.han + ' 汉字' : ''},
     {state: 'done', detail: '已存入拆解报告列表'},
    ];
   }
   renderSteps(els.uSteps, names, sts);
   state.upload.result = data;
   showResult('upload', data);
   setNotice(msg, '拆解完成并已保存到拆解报告列表。' + (data.frames && data.frames.length ? ' 抽帧仅记录时间点（' + data.frames.length + ' 张），图片未写入报告。' : ''), 'ok');
   await refreshReports({silent: true});
   try { window.dispatchEvent(new CustomEvent('breakdown:report', {detail: {reportId: data.reportId, title: data.title}})); } catch (e) {}
   if (els.uResult) els.uResult.scrollIntoView({block: 'nearest'});
  } catch (e) {
   var m = errText(e, '上传拆解失败，请稍后重试。');
   var runningIdx = 1;
   for (var i = 0; i < sts.length; i++) if (sts[i].state === 'running') { runningIdx = i; break; }
   for (var j = 0; j < sts.length; j++) {
    if (j < runningIdx) sts[j] = {state: 'done', detail: sts[j].detail || '完成'};
    else if (j === runningIdx) sts[j] = {state: 'error', detail: '未完成'};
    else sts[j] = {state: 'pending'};
   }
   renderSteps(els.uSteps, names, sts);
   setNotice(msg, m, 'error');
   if (/配置平台模型|检查纠正与模型/.test(m)) {
    await refreshHealth();
    setBanner(els.uBanner, MISSING_MODEL_TEXT, {label: '去配置模型', onClick: goCoach});
   } else if (/本机识别环境未配置/.test(m)) {
    await refreshHealth();
   }
  } finally {
   state.upload.loading = false;
   if (go) { go.disabled = false; go.textContent = '开始拆解'; }
  }
 }

 // ==================== 结果渲染（共用） ====================
 function showResult(kind, data) {
  var els = state.els;
  var box = kind === 'watch' ? els.wResult : els.uResult;
  var chips = kind === 'watch' ? els.wStats : els.uStats;
  var warns = kind === 'watch' ? els.wResultWarns : els.uResultWarns;
  var md = kind === 'watch' ? els.wMarkdown : els.uMarkdown;
  var appNote = kind === 'watch' ? els.wAppendixNote : els.uAppendixNote;
  if (!box) return;
  box.hidden = false;
  if (chips) {
   chips.replaceChildren();
   var list = statsChips(data.stats || {}, kind);
   for (var i = 0; i < list.length; i++) chips.append(list[i]);
  }
  renderWarnings(warns, data.warnings || []);
  var parts = splitReport(data.markdown || '');
  renderMarkdown(parts.main, md);
  // 完整报告把免责声明放在附录之后；inline 不渲染附录，因此把文末声明补回 inline 末尾（不让用户漏看口径）。
  if (parts.hasAppendix && !/AI 辅助拆解，需人工复核/.test(md.textContent || '')) {
   md.append(el('p', 'bk-disclaimer', 'AI 辅助拆解，需人工复核；转写为 ASR/字幕，可能有错字/漏句；弹幕/评论为样本、非全量'));
  }
  if (appNote) {
   if (parts.hasAppendix) {
    appNote.hidden = false;
    var st = data.stats || {};
    appNote.textContent = kind === 'upload'
     ? '转写/字幕时间轴附录已随报告保存（' + (st.truncation && st.truncation.truncated ? '超长已截断并注明省略区间' : '完整保留') + '）；点「在拆解报告中查看」可看完整报告、导出或检查。'
     : '完整报告已保存到拆解报告列表；点「在拆解报告中查看」可查看、导出或检查。';
   } else {
    appNote.hidden = false;
    appNote.textContent = '完整报告已保存到拆解报告列表；点「在拆解报告中查看」可查看、导出或检查。';
   }
  }
 }

 // ==================== 样式 ====================
 function injectStyle() {
  if ($('bkStyle')) return;
  var css = [
   '.bk-card{margin-bottom:18px}',
   '.bk-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
   '.bk-head h2{font-size:18px}',
   '.bk-badge{font-size:11px;background:#111;color:#fff;padding:2px 8px;border-radius:3px;line-height:1.7;white-space:nowrap}',
   '.bk-guide{background:#fafafa;border-left:3px solid #111;border-radius:3px;padding:8px 11px;margin:8px 0 4px;font-size:13px;line-height:1.75}',
   '.bk-guide b{font-weight:700}',
   '.bk-intro{font-size:13px;line-height:1.75;margin:8px 0 4px}',
   '.bk-ctx{border:1px solid var(--line);background:#fafafa;border-radius:4px;padding:10px 12px;font-size:13px;margin:10px 0;line-height:1.65}',
   '.bk-ctx.ok{border-left:3px solid #111}',
   '.bk-ctx.warn{border-left:3px solid #999}',
   '.bk-ctx-line{color:var(--sub);margin-top:3px;overflow-wrap:anywhere}',
   '.bk-banner{display:flex;flex-wrap:wrap;align-items:center;gap:8px;background:#111;color:#fff;border-radius:4px;padding:9px 12px;font-size:13px;line-height:1.6;margin:10px 0}',
   '.bk-banner .primary{background:#fff;color:#111;border-color:#fff;min-height:34px;padding:5px 12px}',
   '.bk-banner.bk-env{background:#f5f5f5;color:#111;border:1px solid var(--line);border-left:3px solid #888}',
   '.bk-mini{min-height:34px;padding:5px 12px;font-size:13px}',
   '.bk-health{font-size:12px;color:var(--sub);margin:6px 0 2px;line-height:1.6}',
   '.bk-field{display:flex;flex-direction:column;gap:6px;margin-top:12px;font-size:13px;font-weight:600}',
   '.bk-field>span{line-height:1.5}',
   '.bk-field input[type=text],.bk-field select,.bk-field textarea{width:100%;padding:9px 10px;border:1px solid #aaa;border-radius:3px;background:#fff;min-height:40px;font:inherit;font-weight:400;color:var(--ink)}',
   '.bk-field textarea{resize:vertical;line-height:1.65}',
   '.bk-field input[type=file]{width:100%;padding:6px;border:1px dashed #aaa;border-radius:3px;background:#fafafa;font-size:13px;font-weight:400}',
   '.bk-fileinfo{display:block;font-weight:400;color:var(--sub);font-size:12px;margin-top:4px;overflow-wrap:anywhere}',
   '.bk-hint{font-size:12px;color:var(--sub);margin-top:5px;line-height:1.6}',
   '.bk-opts{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;font-size:13px;margin-top:12px}',
   '.bk-opts label{display:inline-flex;align-items:center;gap:6px;font-weight:500}',
   '.bk-opts input[type=checkbox]{width:16px;height:16px;margin:0}',
   '.bk-opts input[type=number]{width:70px;min-height:34px;padding:4px 8px;border:1px solid #aaa;border-radius:3px}',
   '.bk-check{display:flex;align-items:flex-start;gap:8px;font-size:13px;line-height:1.65;margin-top:12px;background:#fafafa;border:1px solid var(--line);padding:10px 12px;border-radius:3px}',
   '.bk-check input{width:16px;height:16px;margin:3px 0 0;flex:0 0 auto}',
   '.bk-consent-note{font-size:12px;color:var(--sub);margin-top:8px;line-height:1.6}',
   '.bk-limits{background:#fafafa;border:1px dashed var(--line);border-radius:3px;padding:8px 10px;font-size:12px;color:var(--sub);line-height:1.7;margin-top:12px}',
   '.bk-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}',
   '.bk-msg{margin:10px 0 0}',
   '.bk-steps{list-style:none;margin:10px 0 0;padding:0;font-size:13px}',
   '.bk-steps li{display:flex;gap:8px;align-items:baseline;padding:3px 0;color:var(--sub);line-height:1.55}',
   '.bk-steps li[data-state=running]{color:#111;font-weight:650}',
   '.bk-steps li[data-state=done]{color:#111}',
   '.bk-steps li[data-state=error]{color:#111;font-weight:750}',
   '.bk-steps .bk-mark{flex:0 0 1.2em;text-align:center;font-weight:700}',
   '.bk-step-body{min-width:0;overflow-wrap:anywhere}',
   '.bk-result{margin-top:14px;border-top:2px solid var(--ink);padding-top:12px}',
   '.bk-result-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}',
   '.bk-result-head h3{font-size:16px}',
   '.bk-result-actions{display:flex;flex-wrap:wrap;gap:6px}',
   '.bk-result-actions button{min-height:34px;padding:5px 12px;font-size:13px}',
   '.bk-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}',
   '.bk-chip{background:#f5f5f5;border:1px solid var(--line);border-radius:3px;padding:3px 8px;font-size:12px;line-height:1.7;white-space:nowrap}',
   '.bk-chip b{font-weight:650}',
   '.bk-warns{margin:8px 0;padding:8px 10px 8px 12px;background:#fafafa;border:1px solid var(--line);border-left:3px solid #888;border-radius:3px;font-size:12.5px;color:#333}',
   '.bk-warn-title{font-weight:650;margin-bottom:3px}',
   '.bk-warns ul{margin:0;padding-left:18px}',
   '.bk-warns li{margin:2px 0;line-height:1.6}',
   '.bk-md{font-size:14px;line-height:1.85;overflow-wrap:anywhere;border-top:1px solid var(--line);padding-top:10px;margin-top:8px}',
   '.bk-md h2{font-size:17px;margin:18px 0 6px;line-height:1.5}',
   '.bk-md h3{font-size:15px;margin:14px 0 5px;line-height:1.5}',
   '.bk-md h4{font-size:14px;margin:12px 0 4px;line-height:1.5}',
   '.bk-md p{margin:7px 0;color:#222;font-size:14px;line-height:1.85}',
   '.bk-md ul,.bk-md ol{margin:6px 0;padding-left:22px}',
   '.bk-md li{margin:3px 0;line-height:1.75}',
   '.bk-md table{border-collapse:collapse;width:100%;font-size:12.5px;text-align:left;margin:8px 0;display:block;overflow-x:auto;white-space:normal}',
   '.bk-md th,.bk-md td{border:1px solid #e2e2e2;padding:6px 8px;vertical-align:top;text-align:left;white-space:normal;overflow-wrap:anywhere}',
   '.bk-md th{background:#f5f5f5;font-weight:650}',
   '.bk-md blockquote{margin:8px 0;padding:6px 12px;border-left:3px solid #111;background:#fafafa;color:#333;font-size:13.5px;line-height:1.8}',
   '.bk-md code{background:#f2f2f2;padding:1px 4px;border-radius:2px;font-size:.92em;overflow-wrap:anywhere}',
   '.bk-md pre{white-space:pre-wrap;background:#f7f7f7;padding:10px;border-radius:3px;overflow:auto;font-size:13px;line-height:1.7}',
   '.bk-md hr{border:0;border-top:1px solid var(--line);margin:14px 0}',
   '.bk-md .bk-disclaimer{font-size:12px;color:var(--sub);border-top:1px dashed var(--line);margin-top:12px;padding-top:8px;line-height:1.7}',
   '.bk-recent{margin-top:14px;border-top:1px solid var(--line);padding-top:10px}',
   '.bk-recent h3{font-size:13px;margin-bottom:6px;color:var(--sub);font-weight:600}',
   '.bk-recent-list{display:flex;flex-direction:column;gap:5px}',
   '.bk-recent-item{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;text-align:left;border:1px solid var(--line);background:#fff;padding:6px 10px;min-height:34px;font-size:13px;font-weight:500;transition:background .15s}',
   '.bk-recent-item:hover{background:#f5f5f5}',
   '.bk-recent-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
   '.bk-recent-item small{flex:0 0 auto;color:var(--sub);font-size:11px;font-weight:400}',
   // 上传视频后拆：新卡片排在第一位；旧 #studio 收进「高级」折叠区，隐藏重复的「查找短剧」列并改为两列。
   '#breakUpload #studio{background:transparent;border:0;padding:0;margin-bottom:18px}',
   '#breakUpload #studio .heading{display:none}',
   '#breakUpload #studio .grid > section:first-child{display:none!important}',
   '#breakUpload #studio .grid{grid-template-columns:1fr 1fr;margin-bottom:0}',
   '#breakUpload #studio .bk-advanced{margin:0;border:1px solid var(--line);border-top:2px solid var(--ink);padding:14px 18px;background:#fff}',
   '#breakUpload #studio .bk-advanced > summary{cursor:pointer;font-size:14px;font-weight:650;color:var(--ink);line-height:1.6}',
   '#breakUpload #studio .bk-advanced[open] > summary{margin-bottom:12px}',
   '#breakUpload #studio .bk-adv-body > .grid{margin-bottom:0}',
   '@media(max-width:900px){#breakUpload #studio .grid{grid-template-columns:1fr}}',
   '@media(max-width:620px){.bk-card{padding:16px 12px}.bk-actions button{flex:1 1 auto}.bk-result-actions{width:100%}.bk-result-actions button{flex:1 1 auto}.bk-chip{white-space:normal}.bk-opts{gap:8px 12px}.bk-recent-item{align-items:flex-start;flex-direction:column;gap:2px}.bk-recent-item span{white-space:normal;overflow:visible}.bk-md table{font-size:12px}.bk-md th,.bk-md td{padding:5px 6px}.bk-banner{font-size:12.5px}}',
  ].join('\n');
  var style = document.createElement('style');
  style.id = 'bkStyle';
  style.textContent = css;
  (document.head || document.documentElement).append(style);
 }

 // ==================== 挂载 ====================
 function resolveHosts() {
  var bw = $('breakWatch'), bu = $('breakUpload');
  if (bw && bu) return {watch: bw, upload: bu, legacy: false};
  var th = $('theater'), st = $('studio');
  if (th && st) return {watch: th.parentElement || th, upload: st.parentElement || st, watchAnchor: th, uploadAnchor: st, legacy: true};
  return null;
 }

 /** 旧 #studio 收进默认收起的「高级」折叠区：首屏只留「上传视频后拆」新卡片。 */
 function wrapAdvancedStudio() {
  var studio = $('studio');
  if (!studio || studio.getAttribute('data-bk-wrapped') === '1') return;
  var details = document.createElement('details');
  details.className = 'bk-advanced';
  details.id = 'bkAdvancedStudio';
  var summary = document.createElement('summary');
  summary.textContent = '高级：转写、抽帧与字幕工具（旧版：搜剧拆剧 / 导入素材 / 抽帧）';
  var body = el('div', 'bk-adv-body');
  while (studio.firstChild) body.append(studio.firstChild);
  details.append(summary, body);
  studio.append(details);
  studio.setAttribute('data-bk-wrapped', '1');
 }

 /** 边看边拆卡片尽量放在 #tgPlayerCard 之后（选剧后播放器下方立即可见）；找不到先放到 #breakWatch 末尾，等剧场 DOM 建好再移过去。 */
 function placeWatchCard(card) {
  var place = function () {
   var pc = $('tgPlayerCard');
   if (!pc || !pc.parentElement) return false;
   if (card.parentElement !== pc.parentElement || card.previousElementSibling !== pc) {
    pc.parentElement.insertBefore(card, pc.nextSibling);
   }
   try { updateGuide(); } catch (e) {}
   return true;
  };
  state.placeWatch = place;
  if (place()) return;
  var bw = $('breakWatch');
  if (bw) bw.append(card);
  else {
   var th = $('theater');
   if (th && th.parentElement) th.parentElement.insertBefore(card, th.nextSibling);
   else document.body.append(card);
  }
  // 剧场在进入「边看边拆」时才 init 并建 #tgPlayerCard；监听 DOM 变化，一出现就移到播放器下方。
  if (typeof MutationObserver !== 'undefined') {
   var host = bw || $('breakWatch') || $('theater') || document.body;
   try {
    var mo = new MutationObserver(function () {
     try { if (place()) mo.disconnect(); } catch (e) {}
    });
    mo.observe(host, {childList: true, subtree: true});
    state.placementObserver = mo;
   } catch (e) {}
  }
 }

 function mount() {
  if (state.mounted) return true;
  if ($('bkWatchCard') && $('bkUploadCard')) { state.mounted = true; return true; }
  var hosts = resolveHosts();
  if (!hosts) return false;
  injectStyle();
  state.legacy = hosts.legacy;
  var watchCard = buildWatchCard();
  var uploadCard = buildUploadCard();
  if (hosts.legacy) {
   // 旧布局兜底：不把卡片放进 #theater / #studio 内部（ui-theater init 会 replaceChildren）
   if (hosts.watchAnchor && hosts.watchAnchor.parentElement) hosts.watchAnchor.parentElement.insertBefore(watchCard, hosts.watchAnchor.nextSibling);
   else hosts.watch.append(watchCard);
   if (hosts.uploadAnchor && hosts.uploadAnchor.parentElement) hosts.uploadAnchor.parentElement.insertBefore(uploadCard, hosts.uploadAnchor);
   else hosts.upload.append(uploadCard);
  } else {
   // 上传视频后拆：新卡片排第一（#breakUpload 内、旧 #studio 之前）；旧 #studio 收进「高级」折叠区。
   var studioEl = $('studio');
   wrapAdvancedStudio();
   if (studioEl && studioEl.parentElement === hosts.upload) hosts.upload.insertBefore(uploadCard, studioEl);
   else hosts.upload.prepend(uploadCard);
   placeWatchCard(watchCard);
  }
  state.mounted = true;
  // 初始数据
  refreshHealth();
  syncCtx(true);
  refreshReports({silent: true});
  updateUploadMode();
  // 上下文同步：钩子事件 + DOM 轮询兜底
  window.addEventListener('theater:ctx', function () { syncCtx(true); if (state.placeWatch) { try { state.placeWatch(); } catch (e) {} } });
  if (state.poll) clearInterval(state.poll);
  state.poll = setInterval(function () {
   if (!state.mounted) return;
   try { if (state.placeWatch) state.placeWatch(); } catch (e) {}
   try { syncCtx(false); } catch (e) {}
  }, 1200);
  // 健康状态轻量刷新（模型/环境可能刚在「检查纠正与模型」里改过）
  document.addEventListener('visibilitychange', function () {
   if (!document.hidden && state.mounted) refreshHealth();
  });
  return true;
 }

 function scheduleMount() {
  if (mount()) return;
  var tries = 0;
  var timer = setInterval(function () {
   tries++;
   if (mount() || tries >= 80) clearInterval(timer);
  }, 250);
  state.timers.push(timer);
 }
 function whenReady() {
  if (window.Shell && window.Shell.ready && typeof window.Shell.ready.then === 'function') {
   window.Shell.ready.then(function () { scheduleMount(); }, function () { scheduleMount(); });
  } else {
   scheduleMount();
  }
  window.addEventListener(SHELL_EVENT, function () { scheduleMount(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scheduleMount, {once: true});
  else scheduleMount();
 }

 // 对外暴露少量调试/联调入口（只读/触发刷新）
 window.BreakdownUI = {
  refreshReports: function () { return refreshReports(); },
  refreshHealth: function () { return refreshHealth(); },
  state: state,
  renderMarkdown: renderMarkdown,
 };

 whenReady();
})();
