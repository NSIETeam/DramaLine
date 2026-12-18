/* ui-inspire.js — 「番茄灵感」小说改编工作流（经典脚本 IIFE）。
 * 流程：番茄榜单选书 → 人工创意方向 → AI 策划 → 人工修改/检查/确认 → AI 集纲（按批）→ 人工修改/确认
 *       → AI 正文（逐批，自动带上一集全文+对应集纲+人工策划）→ 人工修改/确认 → 存入剧本库 / 下载 Markdown。
 * 约束：
 *  - 渲染 #inspireFlow；DOM/textContent 安全，不把模型输出/书名/项目内容当 HTML（innerHTML 仅用于静态骨架）。
 *  - 人工关卡：未确认不能进下一步；重生成/覆盖/应用纠正前旧稿进 history（≤10 版），可恢复上一版。
 *  - 依赖 window.Shell（go/openReport/openBook）与后端 /api/inspire/*、/api/coach、/api/model、/api/fanqieRank/book；
 *    未就绪时等待 shell:ready / Shell.ready，并兼容独立测试桩（minimal HTML 仅含 #inspireFlow 也可工作）。
 */
(function () {
  'use strict';

  var STAGE_ORDER = ['plan', 'outline', 'draft'];
  var STAGE_LABEL = {plan: '策划', outline: '集纲', draft: '正文'};
  var STAGE_TITLE = {plan: '① 策划', outline: '② 集纲', draft: '③ 正文'};
  var MAX_HISTORY = 10;
  var MAX_INSTRUCTION = 4000;
  var MAX_EPISODES = 120;
  var OUTLINE_BATCH = 20;
  var MAX_DRAFT_BATCH = 3;

  function defaults() {
    return {chaptersStart: 1, chaptersCount: 10, episodes: 70, wordsPerEpisode: 900, audience: '', genre: '', instruction: '', minutes: null};
  }
  function emptyStage() {
    return {text: '', confirmed: false, updatedAt: '', history: []};
  }

  var ui = {
    built: false,
    inited: false,
    book: null,
    bookId: '',
    bookLoading: false,
    bookError: '',
    projects: [],
    project: null,
    stage: 'plan',
    stages: {plan: emptyStage(), outline: emptyStage(), draft: emptyStage()},
    params: defaults(),
    touched: {plan: false, outline: false, draft: false},
    stale: {outline: false, draft: false},
    checks: {plan: null, outline: null, draft: null},
    meta: {plan: null, outline: null, draft: null},
    busy: null,
    busyKind: '',
    saving: false,
    saveTimer: null,
    saveChain: null,
    lastSavedAt: '',
    lastSaveError: '',
    outlineFrom: null,
    outlineMode: 'append',
    draftFrom: null,
    draftCount: 2,
    draftMode: 'append',
    lastReport: null,
    model: null,
    openSeq: 0,
    timer: null,
    ua: '',
  };

  // ---------------- 基础工具（优先复用全局，缺失时兜底） ----------------
  function byId(id) { return document.getElementById(id); }
  function el(tag, text, cls) {
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function cap(k) { return k.charAt(0).toUpperCase() + k.slice(1); }
  function isOffline() {
    if (typeof offline === 'function') {
      try { return !!offline(); } catch (e) {}
    }
    var cb = byId('offline');
    return !!(cb && cb.checked);
  }
  function postOpts(payload) {
    var base = typeof post === 'object' && post ? post : {method: 'POST'};
    return Object.assign({}, base, {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload == null ? {} : payload)});
  }
  async function callApi(path, params, opts) {
    if (typeof api === 'function') return api(path, params || {}, opts || {});
    var q = new URLSearchParams(params || {}).toString();
    var res = await fetch('/api/' + path + (q ? '?' + q : ''), Object.assign({cache: 'no-store'}, opts || {}));
    var data;
    try { data = await res.json(); } catch (e) { throw Error('未收到有效数据，请检查本机服务。'); }
    if (!res.ok || data.error) throw Error(data.error || '请求失败 ' + res.status);
    return data;
  }
  async function postJson(path, payload) { return callApi(path, {}, postOpts(payload)); }
  function fmtNum(n) {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    try { if (typeof num === 'function') return num(Number(n)); } catch (e) {}
    return Number(n).toLocaleString('zh-CN');
  }
  function clampInt(v, lo, hi) {
    var n = parseInt(v, 10);
    if (!Number.isFinite(n)) n = lo;
    return Math.max(lo, Math.min(hi, n));
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function nowIso() { return new Date().toISOString(); }
  function fmtTime(iso) {
    var t = Date.parse(iso);
    if (!Number.isFinite(t)) return '—';
    var d = new Date(t);
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtFullTime(iso) {
    var t = Date.parse(iso);
    if (!Number.isFinite(t)) return '—';
    var d = new Date(t);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  function stg(k) { return ui.stages[k]; }
  function stageText(k) { return (ui.stages[k] && ui.stages[k].text) || ''; }
  function stageConfirmed(k) { return !!(ui.stages[k] && ui.stages[k].confirmed === true && stageText(k).trim()); }
  function stageUnlocked(k) {
    if (k === 'plan') return true;
    if (k === 'outline') return stageConfirmed('plan') || !!stageText('outline').trim();
    if (k === 'draft') return stageConfirmed('outline') || !!stageText('draft').trim();
    return false;
  }
  function stageStatus(k) {
    if (!stageText(k).trim()) return '未开始';
    if (stageConfirmed(k)) return '已确认';
    return ui.touched[k] ? '待修改' : '已生成';
  }
  function statusClass(k) {
    if (!stageText(k).trim()) return '';
    if (stageConfirmed(k)) return 'is-confirmed';
    return ui.touched[k] ? 'is-edited' : 'is-generated';
  }
  function safeStorageGet(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
  function safeStorageSet(key, val) { try { if (val == null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) {} }

  // 与后端 detectEpisodes 对齐的口径（逐行「第N集」；用于分页/已写满/去重提示）。
  function detectEpisodes(text) {
    var lines = String(text || '').split(/\r\n|\r|\n/);
    var re = /^\s*(?:#{1,6}\s*)?(?:[-*•]\s*)?(?:\*\*|__)?\s*第\s*(\d+)\s*集(?=\s|[：:、.．,，\-—–)）】\]*《（(]|$)/;
    var seen = {};
    var list = [];
    for (var i = 0; i < lines.length; i++) {
      var m = re.exec(lines[i]);
      if (!m) continue;
      var n = Number(m[1]);
      if (!Number.isFinite(n) || n < 1) continue;
      list.push(n);
      seen[n] = true;
    }
    var unique = Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
    return {list: list, unique: unique, count: unique.length, max: unique.length ? unique[unique.length - 1] : 0};
  }

  // ---------------- 样式 ----------------
  var CSS = [
    '#inspireFlow{margin-top:18px;display:flex;flex-direction:column;gap:14px;min-width:0}',
    '#inspireFlow *{box-sizing:border-box}',
    '#inspireFlow .insp-card{background:#fff;border:1px solid var(--line,#e4dfd4);border-radius:14px;box-shadow:0 1px 2px rgba(24,22,18,.04),0 10px 28px -22px rgba(24,22,18,.22);padding:20px 22px;min-width:0;overflow-wrap:anywhere}',
    '#inspireFlow .insp-kicker{font-size:11px;font-weight:750;letter-spacing:.14em;color:var(--sub,#5d5a54);margin-bottom:4px}',
    '#inspireFlow h2{font:800 22px/1.35 "Songti SC","STSong","SimSun",serif;letter-spacing:.02em;margin:0 0 6px;overflow-wrap:anywhere}',
    '#inspireFlow h3{font-size:15px;margin:0}',
    '#inspireFlow h4{font-size:12.5px;margin:0}',
    '#inspireFlow p{margin:0}',
    '#inspireFlow .insp-hint{font-size:12px;line-height:1.7;color:var(--sub,#5d5a54);overflow-wrap:anywhere}',
    '#inspireFlow .insp-note{font-size:12.5px;line-height:1.7;margin:8px 0 0;overflow-wrap:anywhere}',
    '#inspireFlow .insp-note:empty{display:none}',
    '#inspireFlow .insp-note.ok{background:#f4f1ea;border:1px solid var(--line,#e4dfd4);border-radius:8px;padding:8px 11px;color:#1c1a16}',
    '#inspireFlow .insp-note.error{background:#111;color:#fff;border-radius:8px;padding:8px 11px}',
    '#inspireFlow .insp-note.warn{background:#fbf4e4;border:1px solid #ecd9a8;border-radius:8px;padding:8px 11px;color:#5a4300}',
    '#inspireFlow .insp-note button{margin-left:8px;min-height:31px;padding:3px 10px;font-size:12px}',
    '#inspireFlow .insp-book-row{display:flex;gap:14px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}',
    '#inspireFlow .insp-book-main{min-width:0;flex:1 1 260px}',
    '#inspireFlow .insp-book-actions{display:flex;gap:8px;flex-wrap:wrap;flex:none}',
    '#inspireFlow .insp-meta{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12.5px;color:var(--sub,#5d5a54)}',
    '#inspireFlow .insp-stats{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:8px;font-size:13px}',
    '#inspireFlow .insp-stats b{font-variant-numeric:tabular-nums}',
    '#inspireFlow .insp-stats span{white-space:nowrap}',
    '#inspireFlow button{min-height:38px;padding:7px 13px;font-size:13px}',
    '#inspireFlow button.primary{background:#111;border-color:#111;color:#fff}',
    '#inspireFlow button.primary:hover:not(:disabled){background:#2a2824}',
    '#inspireFlow .insp-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:10px 0 4px}',
    '#inspireFlow .insp-field{display:flex;flex-direction:column;gap:4px;font-size:12.5px;font-weight:600;min-width:0}',
    '#inspireFlow .insp-field>span em{font-style:normal;font-weight:500;color:var(--sub,#5d5a54);font-size:11.5px}',
    '#inspireFlow .insp-field input,#inspireFlow .insp-field select{width:100%;min-height:38px;padding:6px 9px;font-weight:500;font-size:13px}',
    '#inspireFlow .insp-field small{font-weight:400;font-size:11px;color:var(--sub,#5d5a54);line-height:1.5}',
    '#inspireFlow .insp-field-wide{display:flex;flex-direction:column;gap:5px;margin-top:12px;font-size:12.5px;font-weight:600}',
    '#inspireFlow .insp-field-wide>span em{font-style:normal;font-weight:500;color:var(--sub,#5d5a54);font-size:11.5px}',
    '#inspireFlow .insp-field-wide textarea{width:100%;min-height:86px;padding:10px 12px;font-weight:400;line-height:1.7;border:1px solid #aaa;border-radius:9px;background:#fff;resize:vertical;font-family:inherit;font-size:13px;color:inherit}',
    '#inspireFlow .insp-adv{margin-top:12px;border-top:1px dashed var(--line,#e4dfd4);padding-top:8px}',
    '#inspireFlow .insp-adv summary{cursor:pointer;font-size:12.5px;font-weight:650;color:var(--sub,#5d5a54);padding:4px 0}',
    '#inspireFlow .insp-adv[open] summary{margin-bottom:6px}',
    '#inspireFlow .insp-kv{font-size:12px;color:var(--sub,#5d5a54);line-height:1.7;overflow-wrap:anywhere;padding-top:6px}',
    '#inspireFlow .insp-cardhead{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;justify-content:space-between;margin-bottom:2px}',
    '#inspireFlow .insp-recent-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;justify-content:space-between}',
    '#inspireFlow .insp-recent-main{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1 1 260px}',
    '#inspireFlow #inspProjectSelect{min-height:38px;padding:6px 9px;font-size:12.5px;width:100%;max-width:560px}',
    '#inspireFlow .insp-recent-actions{display:flex;gap:8px;flex-wrap:wrap}',
    '#inspireFlow .insp-danger{color:#8a1f1f;border-color:#d9b3b3}',
    '#inspireFlow .insp-danger:hover:not(:disabled){background:#fbeeee}',
    '#inspireFlow .insp-banners{display:flex;flex-direction:column;gap:8px}',
    '#inspireFlow .insp-banners:empty{display:none}',
    '#inspireFlow .insp-banner{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:10px 13px;border-radius:12px;font-size:12.5px;line-height:1.65;background:#fbf4e4;border:1px solid #ecd9a8;color:#5a4300}',
    '#inspireFlow .insp-banner.is-offline{background:#f4f1ea;border-color:var(--line,#e4dfd4);color:#333}',
    '#inspireFlow .insp-banner button{flex:none;min-height:34px;padding:5px 11px}',
    '#inspireFlow .insp-stepper{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
    '#inspireFlow .insp-step{display:flex;align-items:center;justify-content:flex-start;gap:6px;border:1px solid var(--line,#e4dfd4);border-radius:11px;background:#fbfaf7;padding:10px 12px;min-height:52px;text-align:left;flex-wrap:wrap;font-weight:600;color:#111}',
    '#inspireFlow .insp-step:hover:not(:disabled){background:#f4f1ea}',
    '#inspireFlow .insp-step[aria-pressed="true"]{background:#111;color:#fff;border-color:#111}',
    '#inspireFlow .insp-step[aria-pressed="true"]:hover:not(:disabled){background:#2a2824}',
    '#inspireFlow .insp-step[aria-pressed="true"] .insp-step-state{background:rgba(255,255,255,.18);color:#fff}',
    '#inspireFlow .insp-step.is-locked{opacity:.55;border-style:dashed}',
    '#inspireFlow .insp-step-no{font-size:14px;line-height:1}',
    '#inspireFlow .insp-step-name{font-size:14px;font-weight:750}',
    '#inspireFlow .insp-step-state{margin-left:auto;font-size:11px;font-weight:650;padding:2px 7px;border-radius:999px;background:#eee;color:#444;white-space:nowrap}',
    '#inspireFlow .insp-step.is-done:not([aria-pressed="true"]) .insp-step-state{background:#111;color:#fff}',
    '#inspireFlow .insp-stagehead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}',
    '#inspireFlow .insp-badge{display:inline-flex;align-items:center;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:#eee;color:#333;white-space:nowrap}',
    '#inspireFlow .insp-badge.is-confirmed{background:#111;color:#fff}',
    '#inspireFlow .insp-badge.is-generated{background:#e5e0d4;color:#333}',
    '#inspireFlow .insp-badge.is-edited{background:#fbf4e4;color:#5a4300}',
    '#inspireFlow .insp-desc{font-size:12.5px;line-height:1.75;color:#333;margin:6px 0 10px;padding:9px 11px;background:#fbfaf7;border-left:3px solid #111;border-radius:0 8px 8px 0;overflow-wrap:anywhere}',
    '#inspireFlow .insp-desc b{font-weight:700}',
    '#inspireFlow .insp-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0 8px}',
    '#inspireFlow .insp-actions button{flex:none}',
    '#inspireFlow .insp-editor{width:100%;min-height:340px;padding:12px 14px;border:1px solid #aaa;border-radius:10px;background:#fff;font:13.5px/1.85 ui-monospace,SFMono-Regular,Menlo,Consolas,"PingFang SC","Microsoft YaHei",monospace;resize:vertical;color:inherit;display:block;margin-top:6px}',
    '#inspireFlow .insp-editor:focus{outline:3px solid #111;outline-offset:1px;border-color:#111}',
    '#inspireFlow .insp-editor::placeholder{color:#999}',
    '#inspireFlow .insp-batch{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;margin:8px 0 4px;padding:9px 11px;background:#fbfaf7;border:1px solid var(--line,#e4dfd4);border-radius:10px}',
    '#inspireFlow .insp-batch label{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;font-weight:600;white-space:nowrap}',
    '#inspireFlow .insp-batch input[type=number]{width:70px;min-height:34px;padding:4px 7px;text-align:center;font-size:13px}',
    '#inspireFlow .insp-range{font-size:12px;color:var(--sub,#5d5a54);overflow-wrap:anywhere}',
    '#inspireFlow .insp-mode{display:inline-flex;flex-wrap:wrap;gap:4px 10px;align-items:center;min-width:0}',
    '#inspireFlow .insp-mode[hidden]{display:none}',
    '#inspireFlow .insp-mode-label{font-size:11px;color:var(--sub,#5d5a54);margin-right:2px}',
    '#inspireFlow .insp-mode label{font-weight:500;gap:4px;cursor:pointer}',
    '#inspireFlow .insp-mode input{width:14px;height:14px;min-height:0;padding:0;margin:0;accent-color:#111}',
    '#inspireFlow .insp-meta-box{margin-top:8px;padding:8px 10px;border:1px dashed var(--line,#e4dfd4);border-radius:9px;font-size:11.5px;line-height:1.65;color:var(--sub,#5d5a54);overflow-wrap:anywhere}',
    '#inspireFlow .insp-meta-box[hidden]{display:none}',
    '#inspireFlow .insp-meta-warn{color:#5a4300;margin-top:3px}',
    '#inspireFlow .insp-history{margin-top:8px}',
    '#inspireFlow .insp-history[hidden]{display:none}',
    '#inspireFlow .insp-history-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '#inspireFlow .insp-history-row .insp-hint{flex:1 1 200px}',
    '#inspireFlow .insp-hist-details{margin-top:4px;font-size:12px}',
    '#inspireFlow .insp-hist-details summary{cursor:pointer;color:var(--sub,#5d5a54);font-size:12px;padding:3px 0}',
    '#inspireFlow .insp-hist-item{display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-top:1px dashed var(--line,#e4dfd4)}',
    '#inspireFlow .insp-hist-text{flex:1;min-width:0;overflow-wrap:anywhere;color:#333;white-space:pre-wrap;max-height:48px;overflow:hidden;font-size:11.5px;line-height:1.6}',
    '#inspireFlow .insp-hist-item button{flex:none;min-height:30px;padding:3px 8px;font-size:11.5px}',
    '#inspireFlow .insp-check{margin-top:10px}',
    '#inspireFlow .insp-check:empty{display:none}',
    '#inspireFlow .insp-checkbox{border:1px solid var(--line,#e4dfd4);border-radius:11px;background:#fbfaf7;padding:12px 13px}',
    '#inspireFlow .insp-check-head{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-bottom:2px}',
    '#inspireFlow .insp-check-title{font-size:13px;font-weight:750}',
    '#inspireFlow .insp-check-stats{font-size:11.5px;color:var(--sub,#5d5a54);line-height:1.6}',
    '#inspireFlow .insp-check-group{margin-top:8px}',
    '#inspireFlow .insp-check-group h4{display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;margin:0 0 2px}',
    '#inspireFlow .insp-count{font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;background:#eee;color:#333}',
    '#inspireFlow .insp-issue{padding:8px 0;border-top:1px solid #ece7dc}',
    '#inspireFlow .insp-issue:first-of-type{border-top:0}',
    '#inspireFlow .insp-issue-head{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11px;color:var(--sub,#5d5a54);margin-bottom:2px}',
    '#inspireFlow .insp-rule{font:600 11px/1.5 ui-monospace,Menlo,Consolas,monospace;padding:0 5px;border:1px solid #111;border-radius:4px;color:#111}',
    '#inspireFlow .insp-issue.blocking .insp-rule{background:#111;color:#fff}',
    '#inspireFlow .insp-issue.blocking .insp-issue-msg{font-weight:700}',
    '#inspireFlow .insp-issue-msg{font-size:13px;line-height:1.65;color:#111;overflow-wrap:anywhere}',
    '#inspireFlow .insp-issue-sug{font-size:12px;line-height:1.65;color:#333;margin-top:2px;overflow-wrap:anywhere}',
    '#inspireFlow .insp-issue-sug em{font-style:normal;font-weight:700;color:var(--sub,#5d5a54)}',
    '#inspireFlow .insp-issue-sample{font-size:11.5px;line-height:1.6;color:var(--sub,#5d5a54);background:#fff;border:1px dashed var(--line,#e4dfd4);border-radius:6px;padding:5px 7px;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere}',
    '#inspireFlow .insp-ok{font-size:12.5px;color:#333;line-height:1.7;margin-top:6px}',
    '#inspireFlow .insp-fix{margin-top:10px;border-top:1px dashed var(--line,#e4dfd4);padding-top:9px}',
    '#inspireFlow .insp-fix-head{font-size:12.5px;font-weight:700;margin-bottom:4px}',
    '#inspireFlow .insp-fix-pre{font:12px/1.7 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto;background:#fff;border:1px solid var(--line,#e4dfd4);border-radius:8px;padding:8px 9px;margin:4px 0 8px}',
    '#inspireFlow .insp-fix-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '#inspireFlow .insp-publish-summary{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 10px}',
    '#inspireFlow .insp-pub-chip{font-size:11.5px;font-weight:650;padding:2px 9px;border-radius:999px;background:#eee;color:#333}',
    '#inspireFlow .insp-pub-chip.is-confirmed{background:#111;color:#fff}',
    '#inspireFlow .insp-pub-chip.is-draft{background:#fbf4e4;color:#5a4300}',
    '#inspireFlow #inspPublishLink{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}',
    '#inspireFlow #inspPublishLink:empty{display:none}',
    '#inspireFlow .insp-guide{background:linear-gradient(180deg,#fff,#fbfaf7)}',
    '#inspireFlow .insp-guide h2{max-width:780px}',
    '#inspireFlow .insp-guide-steps{margin:10px 0 8px;padding-left:20px;font-size:13px;line-height:1.85;color:#222}',
    '#inspireFlow .insp-guide-steps li{margin:3px 0;overflow-wrap:anywhere}',
    '#inspireFlow .insp-guide-steps b{font-weight:700}',
    '#inspireFlow .insp-actions .insp-spacer{flex:1 1 auto}',
    '@media(max-width:720px){',
    ' #inspireFlow{margin-top:12px;gap:10px}',
    ' #inspireFlow .insp-card{padding:14px 12px;border-radius:12px}',
    ' #inspireFlow h2{font-size:19px}',
    ' #inspireFlow .insp-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    ' #inspireFlow .insp-actions{gap:6px}',
    ' #inspireFlow .insp-actions button{flex:1 1 auto;font-size:12.5px;padding:7px 9px}',
    ' #inspireFlow .insp-stepper{gap:5px}',
    ' #inspireFlow .insp-step{padding:8px 7px;min-height:60px;gap:3px;flex-direction:column;align-items:flex-start;justify-content:center}',
    ' #inspireFlow .insp-step-state{margin-left:0}',
    ' #inspireFlow .insp-step-no{display:none}',
    ' #inspireFlow .insp-step-name{font-size:12.5px}',
    ' #inspireFlow .insp-editor{min-height:280px;font-size:13px;padding:10px}',
    ' #inspireFlow .insp-batch{gap:6px 8px;padding:8px}',
    ' #inspireFlow .insp-batch input[type=number]{width:62px}',
    ' #inspireFlow .insp-book-actions{width:100%}',
    ' #inspireFlow .insp-book-actions button{flex:1 1 0}',
    ' #inspireFlow .insp-publish-summary{gap:4px}',
    ' #inspireFlow .insp-checkbox{padding:10px}',
    '}',
  ].join('\n');

  // ---------------- 静态骨架（仅静态文案/控件；所有数据用 textContent/value 写入） ----------------
  var SKELETON = [
    '<div id="inspGuide" class="insp-card insp-guide">',
    '  <div class="insp-kicker">番茄灵感 · 小说改编工作流</div>',
    '  <h2>选中一本番茄小说，按「策划 → 集纲 → 正文」走，关键创意由你定</h2>',
    '  <ol class="insp-guide-steps">',
    '    <li><b>选书</b>：在上方番茄榜单挑一本，进入详情或阅读器，点「用这本书做策划 →」。只读公开免费章节，锁定/图文混排/校验失败会跳过并提示。</li>',
    '    <li><b>策划</b>：AI 依据小说节选 + 你的创意方向写策划（规格/立意/人物/走向/取舍/标题/风险）；你人工修改、检查、确认后才能进下一步。</li>',
    '    <li><b>集纲</b>：以你确认的策划为最高依据，按批（默认 20 集）写满目标集数，每集不少于 100 字；你修改、确认。</li>',
    '    <li><b>正文</b>：逐批生成（1–3 集/批），自动带上人工策划、对应集纲与上一集全文；每集 800–1200 字，短台词；你修改、确认。</li>',
    '    <li><b>存入剧本库</b>：只收录已确认的阶段，生成带来源行与口径说明的报告；也可本地下载 Markdown。</li>',
    '  </ol>',
    '  <p class="insp-hint">人工关卡：未确认不能进下一步；修改已确认内容会重置确认，需要重新确认。重新生成/覆盖/应用纠正前的旧稿会进历史版本（最多 10 版），可恢复。AI 只提效，人保留关键创意。</p>',
    '  <div class="insp-actions"><button type="button" class="primary" id="inspGuidePick">去番茄榜选书 ↓</button><span class="insp-hint">也可以从下方「最近项目」继续，或直接点书详情里的「用这本书做策划 →」。</span></div>',
    '  <p id="inspGuideMsg" class="insp-note" role="status"></p>',
    '</div>',

    '<section class="insp-card" id="inspBookCard" hidden>',
    '  <div class="insp-book-row">',
    '    <div class="insp-book-main">',
    '      <div class="insp-kicker">当前改编书籍</div>',
    '      <h2 id="inspBookTitle">—</h2>',
    '      <div id="inspBookMeta" class="insp-meta"></div>',
    '      <div id="inspBookStats" class="insp-stats"></div>',
    '    </div>',
    '    <div class="insp-book-actions">',
    '      <button type="button" id="inspBookRetry" hidden>重试读取</button>',
    '      <button type="button" id="inspChangeBook">换个书</button>',
    '      <button type="button" id="inspGoRank">去番茄榜</button>',
    '    </div>',
    '  </div>',
    '  <p id="inspBookMsg" class="insp-note" role="status"></p>',
    '  <p class="insp-hint" style="margin-top:8px">AI 只读取番茄公开免费章节节选；小说原文仅用于当次生成，不写进项目或报告。阅读数为番茄官网公开书页 readCount，非实时在读。</p>',
    '</section>',

    '<section class="insp-card" id="inspRecentCard" hidden>',
    '  <div class="insp-recent-row">',
    '    <div class="insp-recent-main">',
    '      <div class="insp-kicker">最近项目</div>',
    '      <select id="inspProjectSelect" aria-label="打开最近项目"><option value="">暂无项目</option></select>',
    '      <span id="inspProjectMsg" class="insp-hint" role="status"></span>',
    '    </div>',
    '    <div class="insp-recent-actions">',
    '      <button type="button" id="inspNewProject">新建项目</button>',
    '      <button type="button" id="inspDeleteProject" class="insp-danger" disabled>删除当前项目</button>',
    '    </div>',
    '  </div>',
    '</section>',

    '<div id="inspBanners" class="insp-banners" aria-live="polite"></div>',

    '<section class="insp-card" id="inspParamsCard" hidden>',
    '  <div class="insp-cardhead"><h3>改编参数与人工创意</h3><span class="insp-hint">参数与创意方向会随项目自动保存</span></div>',
    '  <div class="insp-grid">',
    '    <label class="insp-field"><span>起始章</span><input id="inspChStart" type="number" min="1" step="1" value="1" inputmode="numeric"><small>从 1 起，按公开目录顺序读取</small></label>',
    '    <label class="insp-field"><span>改编章数</span><input id="inspChCount" type="number" min="1" max="15" step="1" value="10" inputmode="numeric"><small>只读公开免费章，最多 15 章</small></label>',
    '    <label class="insp-field"><span>目标集数</span><select id="inspEpisodes"><option value="40">40 集</option><option value="70" selected>70 集</option><option value="100">100 集</option><option value="custom">自定义…</option></select><input id="inspEpisodesCustom" type="number" min="1" max="120" step="1" value="70" inputmode="numeric" hidden aria-label="自定义目标集数"><small>40 / 70 / 100 或自定义 1–120 集</small></label>',
    '    <label class="insp-field"><span>受众</span><select id="inspAudience"><option value="">自动判断</option><option value="男频">男频</option><option value="女频">女频</option></select><small>策划规格要求写清受众</small></label>',
    '    <label class="insp-field"><span>题材</span><input id="inspGenre" type="text" maxlength="30" placeholder="留空=自动，如 都市逆袭" autocomplete="off"><small>可填 都市/玄幻/悬疑/言情 等</small></label>',
    '    <label class="insp-field"><span>正文单集字数</span><input id="inspWords" type="number" min="800" max="1200" step="50" value="900" inputmode="numeric"><small>默认 900，可调 800–1200</small></label>',
    '  </div>',
    '  <label class="insp-field-wide"><span>创意方向 / 必须保留或修改的点 <em>（人工创意核心，每次生成都会带上，优先级最高）</em></span><textarea id="inspInstruction" rows="3" maxlength="4000" placeholder="例：保留原著名场面；女主更主动；加一个反派金主；删掉某条支线；爽点前置到前 3 集……"></textarea></label>',
    '  <p class="insp-hint" style="margin-top:6px">每次生成策划 / 集纲 / 正文都会把这里原样传给 AI；与小说节选或默认规则冲突时，以你的创意方向为准（合规底线除外）。</p>',
    '  <details class="insp-adv" id="inspAdvanced"><summary>高级</summary>',
    '    <div class="insp-grid">',
    '      <label class="insp-field"><span>总时长（分钟，留空自动）</span><input id="inspMinutes" type="number" min="1" max="600" step="1" placeholder="自动（约每集 1.7 分钟）" inputmode="numeric"><small>策划规格里的「时长/分钟」</small></label>',
    '      <div class="insp-field"><span>当前项目</span><div id="inspCurrentProject" class="insp-kv">尚未保存；开始编辑或生成后自动创建</div></div>',
    '    </div>',
    '  </details>',
    '  <p id="inspParamsMsg" class="insp-note" role="status"></p>',
    '</section>',

    '<section class="insp-card" id="inspStepperCard" hidden>',
    '  <div class="insp-stepper" role="tablist" aria-label="创作步骤">',
    '    <button type="button" class="insp-step" data-step="plan" id="inspStepPlan" role="tab" aria-pressed="true"><span class="insp-step-no">①</span><span class="insp-step-name">策划</span><span class="insp-step-state" id="inspStepStatePlan">未开始</span></button>',
    '    <button type="button" class="insp-step" data-step="outline" id="inspStepOutline" role="tab" aria-pressed="false"><span class="insp-step-no">②</span><span class="insp-step-name">集纲</span><span class="insp-step-state" id="inspStepStateOutline">未开始</span></button>',
    '    <button type="button" class="insp-step" data-step="draft" id="inspStepDraft" role="tab" aria-pressed="false"><span class="insp-step-no">③</span><span class="insp-step-name">正文</span><span class="insp-step-state" id="inspStepStateDraft">未开始</span></button>',
    '  </div>',
    '  <p id="inspStepMsg" class="insp-note" role="status"></p>',
    '</section>',

    // ① 策划
    '<section class="insp-card insp-stage" id="inspStagePlan" hidden>',
    '  <div class="insp-stagehead"><h3>① 策划</h3><span class="insp-badge" id="inspBadgePlan">未开始</span><span class="insp-hint" id="inspSummaryPlan"></span></div>',
    '  <p class="insp-desc">目标：拿到<b>策划</b>（规格四项、故事立意、人物小传、整体走向、冲突与爽点/反转、改编取舍、标题备选、风险提醒），<b>只要策划，不要分集提纲</b>。规格一个字都不能少；先人工改策划，再进入集纲。</p>',
    '  <div class="insp-actions">',
    '    <button type="button" class="primary" id="inspGenPlan">AI 生成策划</button>',
    '    <button type="button" id="inspCheckPlanBtn">检查</button>',
    '    <button type="button" id="inspCheckFixPlan">检查纠正</button>',
    '    <button type="button" id="inspSavePlan">保存</button>',
    '    <button type="button" class="primary" id="inspConfirmPlan">确认并进入下一步</button>',
    '  </div>',
    '  <p id="inspPlanMsg" class="insp-note" role="status"></p>',
    '  <div id="inspMetaPlan" class="insp-meta-box" hidden></div>',
    '  <textarea id="inspPlan" class="insp-editor" spellcheck="false" placeholder="AI 生成的策划会出现在这里；请直接在此人工修改——保留/删改/人设/爽点由你定稿。"></textarea>',
    '  <div id="inspHistoryPlan" class="insp-history" hidden></div>',
    '  <div id="inspCheckPlan" class="insp-check"></div>',
    '</section>',

    // ② 集纲
    '<section class="insp-card insp-stage" id="inspStageOutline" hidden>',
    '  <div class="insp-stagehead"><h3>② 集纲</h3><span class="insp-badge" id="inspBadgeOutline">未开始</span><span class="insp-hint" id="inspSummaryOutline"></span></div>',
    '  <p class="insp-desc">目标：以<b>人工确认的策划</b>为最高依据，按目标集数写满集纲；每集少于 100 字等于没写。每集写清：本集钩子 / 核心冲突 / 剧情推进 / 反转或爽点 / 集尾卡点 / 涉及人物，并与上一集衔接。AI 常写到 30–40 集就停；写死「必须写满、不许精简」，断了接不回去就重写本批。</p>',
    '  <div class="insp-batch">',
    '    <label>起始集 <input id="inspOutlineFrom" type="number" min="1" step="1" inputmode="numeric" aria-label="集纲起始集"></label>',
    '    <span id="inspOutlineRange" class="insp-range"></span>',
    '    <div class="insp-mode" id="inspOutlineModeWrap" hidden><span class="insp-mode-label">有内容时</span><label><input type="radio" name="inspOutlineMode" value="append" checked> 追加到末尾</label><label><input type="radio" name="inspOutlineMode" value="replace"> 覆盖重写本批</label></div>',
    '  </div>',
    '  <div class="insp-actions">',
    '    <button type="button" class="primary" id="inspGenOutline">AI 生成集纲（第 1–20 集）</button>',
    '    <button type="button" id="inspCheckOutlineBtn">检查</button>',
    '    <button type="button" id="inspCheckFixOutline">检查纠正</button>',
    '    <button type="button" id="inspSaveOutline">保存</button>',
    '    <button type="button" class="primary" id="inspConfirmOutline">确认并进入下一步</button>',
    '  </div>',
    '  <p id="inspOutlineMsg" class="insp-note" role="status"></p>',
    '  <div id="inspMetaOutline" class="insp-meta-box" hidden></div>',
    '  <textarea id="inspOutline" class="insp-editor" spellcheck="false" placeholder="AI 生成的集纲会追加/写入这里；请逐集人工修改：钩子、冲突、推进、反转/爽点、卡点、人物是否到位。"></textarea>',
    '  <div id="inspHistoryOutline" class="insp-history" hidden></div>',
    '  <div id="inspCheckOutline" class="insp-check"></div>',
    '</section>',

    // ③ 正文
    '<section class="insp-card insp-stage" id="inspStageDraft" hidden>',
    '  <div class="insp-stagehead"><h3>③ 正文</h3><span class="insp-badge" id="inspBadgeDraft">未开始</span><span class="insp-hint" id="inspSummaryDraft"></span></div>',
    '  <p class="insp-desc">目标：逐集正文，每集 <b>800–1200 字</b>（目标 900–1100，人工可压到 800–900）；场头写「场 X-Y 日/夜 内/外 地点」、台词写「人物：台词」、动作/叙述单独成行；<b>台词短句</b>（一句一口气，一般 ≤25–30 字）、口语化、少书面腔；集尾留钩子。第 N 集（N≥2）自动带上<b>上一集正文全文</b> + 对应集纲 + 人工策划；建议人工逐集修改后再续写。</p>',
    '  <div class="insp-batch">',
    '    <label>起始集 <input id="inspDraftFrom" type="number" min="1" step="1" inputmode="numeric" aria-label="正文起始集"></label>',
    '    <label>本批集数 <input id="inspDraftCount" type="number" min="1" max="3" step="1" inputmode="numeric" aria-label="正文本批集数"></label>',
    '    <span id="inspDraftRange" class="insp-range"></span>',
    '    <div class="insp-mode" id="inspDraftModeWrap" hidden><span class="insp-mode-label">有内容时</span><label><input type="radio" name="inspDraftMode" value="append" checked> 追加到末尾</label><label><input type="radio" name="inspDraftMode" value="replace"> 替换当前正文</label></div>',
    '  </div>',
    '  <div class="insp-actions">',
    '    <button type="button" class="primary" id="inspGenDraft">AI 生成正文（第 1–2 集）</button>',
    '    <button type="button" id="inspNextDraft">续写下一集</button>',
    '    <button type="button" id="inspCheckDraftBtn">检查</button>',
    '    <button type="button" id="inspCheckFixDraft">检查纠正</button>',
    '    <button type="button" id="inspSaveDraft">保存</button>',
    '    <button type="button" class="primary" id="inspConfirmDraft">确认正文</button>',
    '  </div>',
    '  <p id="inspDraftMsg" class="insp-note" role="status"></p>',
    '  <div id="inspMetaDraft" class="insp-meta-box" hidden></div>',
    '  <textarea id="inspDraft" class="insp-editor" spellcheck="false" placeholder="AI 生成的正文会追加/写入这里；请逐集人工修改：台词念一遍是否一口气、字数是否 800–1200、格式是否沿用上一集。"></textarea>',
    '  <div id="inspHistoryDraft" class="insp-history" hidden></div>',
    '  <div id="inspCheckDraft" class="insp-check"></div>',
    '</section>',

    // 存入剧本库 / 导出
    '<section class="insp-card" id="inspPublishCard" hidden>',
    '  <div class="insp-cardhead"><h3>存入剧本库 / 导出</h3><span class="insp-hint">只收录已确认阶段；不收录小说原文</span></div>',
    '  <div id="inspPublishSummary" class="insp-publish-summary"></div>',
    '  <div class="insp-actions">',
    '    <button type="button" class="primary" id="inspSaveAll">保存项目</button>',
    '    <button type="button" class="primary" id="inspPublish">存入剧本库</button>',
    '    <button type="button" id="inspDownload">下载 Markdown</button>',
    '    <span id="inspPublishLink"></span>',
    '  </div>',
    '  <p id="inspPublishMsg" class="insp-note" role="status"></p>',
    '  <p class="insp-hint" style="margin-top:6px">来源行：番茄公开免费章节 + AI 辅助（人工确认稿）。报告含策划 / 集纲 / 正文已确认内容、版本时间与口径说明；存入后可在「拆爆款 → 报告」或「我的 → 剧本库」查看。</p>',
    '</section>',
  ].join('\n');

  function injectStyle() {
    if (byId('inspireUiStyle')) return;
    var style = document.createElement('style');
    style.id = 'inspireUiStyle';
    style.textContent = CSS;
    document.head.append(style);
  }

  // ---------------- 状态辅助：项目/参数/历史 ----------------
  function trimHistory(list) {
    var out = Array.isArray(list) ? list.slice() : [];
    return out.slice(-MAX_HISTORY);
  }
  function cloneStage(s) {
    var src = s && typeof s === 'object' ? s : {};
    return {
      text: typeof src.text === 'string' ? src.text : '',
      confirmed: src.confirmed === true,
      updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : '',
      history: trimHistory(Array.isArray(src.history) ? src.history.map(function (h) {
        return {text: String((h && h.text) || ''), at: String((h && h.at) || ''), label: String((h && h.label) || '')};
      }).filter(function (h) { return h.text; }) : []),
    };
  }
  function normalizeProject(p) {
    p = p && typeof p === 'object' ? p : {};
    return {
      id: p.id || '',
      bookId: p.bookId || '',
      bookTitle: p.bookTitle || '',
      author: p.author || '',
      category: p.category || '',
      title: p.title || '',
      stage: STAGE_ORDER.indexOf(p.stage) >= 0 ? p.stage : 'plan',
      params: p.params && typeof p.params === 'object' ? p.params : {},
      plan: cloneStage(p.plan),
      outline: cloneStage(p.outline),
      draft: cloneStage(p.draft),
      createdAt: p.createdAt || '',
      updatedAt: p.updatedAt || '',
      reportId: p.reportId || '',
      reportTitle: p.reportTitle || '',
    };
  }
  function paramsFromProject(p) {
    var src = p && p.params && typeof p.params === 'object' ? p.params : {};
    var out = defaults();
    out.chaptersStart = clampInt(src.chaptersStart == null ? 1 : src.chaptersStart, 1, 99999);
    out.chaptersCount = clampInt(src.chaptersCount == null ? 10 : src.chaptersCount, 1, 15);
    out.episodes = clampInt(src.episodes == null ? 70 : src.episodes, 1, MAX_EPISODES);
    out.wordsPerEpisode = clampInt(src.wordsPerEpisode == null ? 900 : src.wordsPerEpisode, 800, 1200);
    out.audience = (src.audience === '男频' || src.audience === '女频') ? src.audience : '';
    out.genre = typeof src.genre === 'string' ? src.genre.slice(0, 30) : '';
    out.instruction = typeof src.instruction === 'string' ? src.instruction.slice(0, MAX_INSTRUCTION) : '';
    if (src.minutes != null && Number.isFinite(Number(src.minutes)) && Number(src.minutes) >= 1) out.minutes = clampInt(src.minutes, 1, 600);
    return out;
  }
  function projectSummary(p) {
    p = p || {};
    return {
      id: p.id || '',
      bookId: p.bookId || '',
      bookTitle: p.bookTitle || '',
      author: p.author || '',
      title: p.title || '',
      stage: STAGE_ORDER.indexOf(p.stage) >= 0 ? p.stage : 'plan',
      updatedAt: p.updatedAt || '',
      progress: {
        planConfirmed: !!(p.plan && p.plan.confirmed === true && p.plan.text && p.plan.text.trim()),
        outlineConfirmed: !!(p.outline && p.outline.confirmed === true && p.outline.text && p.outline.text.trim()),
        draftEpisodes: detectEpisodes(p.draft && p.draft.text).count,
      },
    };
  }
  function upsertProjectSummary(p) {
    var s = projectSummary(p);
    ui.projects = [s].concat((ui.projects || []).filter(function (x) { return x && x.id !== s.id; }));
  }
  function stagePayload(k) {
    var s = ui.stages[k];
    return {
      text: s.text || '',
      confirmed: s.confirmed === true,
      updatedAt: s.updatedAt || '',
      history: trimHistory((s.history || []).map(function (h) { return {text: h.text, at: h.at, label: h.label || ''}; })),
    };
  }
  function currentPayload() {
    var p = ui.params;
    var params = {
      chaptersStart: p.chaptersStart,
      chaptersCount: p.chaptersCount,
      episodes: p.episodes,
      wordsPerEpisode: p.wordsPerEpisode,
      audience: p.audience || '',
      genre: p.genre || '',
      instruction: p.instruction || '',
      band: 'draft',
    };
    if (p.minutes != null) params.minutes = p.minutes;
    var payload = {
      bookId: ui.bookId || (ui.book && ui.book.id) || '',
      bookTitle: (ui.book && ui.book.title) || (ui.project && ui.project.bookTitle) || '',
      author: (ui.book && ui.book.author) || (ui.project && ui.project.author) || '',
      category: (ui.book && ui.book.category) || (ui.project && ui.project.category) || '',
      params: params,
      stage: ui.stage,
      plan: stagePayload('plan'),
      outline: stagePayload('outline'),
      draft: stagePayload('draft'),
    };
    if (ui.project && ui.project.id) payload.id = ui.project.id;
    return payload;
  }
  function normalizeBookInfo(d) {
    var chapters = Array.isArray(d && d.chapters) ? d.chapters : [];
    var free = Number.isInteger(d && d.freeChapters) ? d.freeChapters : chapters.filter(function (c) { return c && !c.locked; }).length;
    return {
      id: String((d && d.id) || ''),
      title: (d && d.title) || '',
      author: (d && d.author) || '',
      category: (d && d.category) || '',
      value: d && d.value != null ? d.value : null,
      freeChapters: free,
      totalChapters: chapters.length,
      chapters: chapters,
    };
  }

  function pushHistory(k, label) {
    var cur = stageText(k);
    if (!cur.trim()) return;
    var h = ui.stages[k].history || [];
    h.push({text: cur, at: nowIso(), label: label || '旧稿'});
    ui.stages[k].history = trimHistory(h);
  }
  // 上游内容被人工修改/重生成后，下游已确认的步骤确认失效（需复核并重新确认），旧稿仍保留在编辑区。
  function invalidateDownstream(k) {
    if (k === 'plan') {
      if (stageConfirmed('outline')) { ui.stages.outline.confirmed = false; ui.touched.outline = true; ui.stale.outline = true; }
      if (stageConfirmed('draft')) { ui.stages.draft.confirmed = false; ui.touched.draft = true; ui.stale.draft = true; }
    } else if (k === 'outline') {
      if (stageConfirmed('draft')) { ui.stages.draft.confirmed = false; ui.touched.draft = true; ui.stale.draft = true; }
    }
  }
  function setStageText(k, text, opts) {
    opts = opts || {};
    var s = ui.stages[k];
    s.text = typeof text === 'string' ? text : '';
    s.confirmed = opts.confirmed === true;
    s.updatedAt = nowIso();
    ui.touched[k] = opts.touched === true;
    if (opts.keepChecks !== true) ui.checks[k] = null;
  }

  // ---------------- 范围计算 ----------------
  function outlineRange() {
    var total = clampInt(ui.params.episodes, 1, MAX_EPISODES);
    var det = detectEpisodes(stageText('outline'));
    var auto = det.count ? Math.min(total, det.max + 1) : 1;
    var manual = ui.outlineFrom != null && Number.isFinite(Number(ui.outlineFrom));
    var from = manual ? clampInt(ui.outlineFrom, 1, total) : auto;
    var to = Math.min(total, from + OUTLINE_BATCH - 1);
    var full = det.count >= total;
    return {from: from, to: to, count: to - from + 1, full: full, manual: manual, auto: auto, detected: det, total: total, blocked: full && !manual};
  }
  function draftRange() {
    var total = clampInt(ui.params.episodes, 1, MAX_EPISODES);
    var det = detectEpisodes(stageText('draft'));
    var auto = det.count ? Math.min(total, det.max + 1) : 1;
    var manual = ui.draftFrom != null && Number.isFinite(Number(ui.draftFrom));
    var from = manual ? clampInt(ui.draftFrom, 1, total) : auto;
    var want = clampInt(ui.draftCount == null ? 2 : ui.draftCount, 1, MAX_DRAFT_BATCH);
    var remain = Math.max(1, total - from + 1);
    var count = Math.min(want, remain);
    var to = from + count - 1;
    var full = det.count >= total;
    var nextStart = det.count ? det.max + 1 : 1;
    return {from: from, to: to, count: count, full: full, manual: manual, auto: auto, detected: det, total: total, blocked: full && !manual, nextStart: nextStart, want: want};
  }

  // ---------------- 消息 / 滚动 ----------------
  function setNote(id, text, type) {
    var e = byId(id);
    if (!e) return;
    e.textContent = text || '';
    e.className = 'insp-note' + (type ? ' ' + type : '');
  }
  function stageMsg(k, text, type, opts) {
    var e = byId('insp' + cap(k) + 'Msg');
    if (!e) return;
    e.replaceChildren();
    e.className = 'insp-note' + (type ? ' ' + type : '');
    if (text) e.append(document.createTextNode(text));
    if (opts && opts.config) {
      var b = el('button', '去配置模型', 'primary insp-go-model');
      b.type = 'button';
      b.onclick = goModel;
      e.append(document.createTextNode(' '), b);
    }
  }
  function sayGuide(text, type) { setNote('inspGuideMsg', text, type); }
  function sayBook(text, type) { setNote('inspBookMsg', text, type); }
  function sayProject(text, type) { setNote('inspProjectMsg', text, type); }
  function sayStep(text, type) { setNote('inspStepMsg', text, type); }
  function sayPublish(text, type) { setNote('inspPublishMsg', text, type); }
  function scrollToFlow() {
    var e = byId('inspireFlow');
    if (!e || typeof e.scrollIntoView !== 'function') return;
    try { e.scrollIntoView({behavior: 'smooth', block: 'start'}); } catch (err) { try { e.scrollIntoView(); } catch (e2) {} }
  }
  function scrollToStage(k) {
    var e = byId('inspStage' + cap(k));
    if (!e || typeof e.scrollIntoView !== 'function') return;
    try { e.scrollIntoView({behavior: 'smooth', block: 'start'}); } catch (err) { try { e.scrollIntoView(); } catch (e2) {} }
  }
  function scrollToFanqie() {
    var e = byId('fanqie');
    if (!e || typeof e.scrollIntoView !== 'function') return;
    try { e.scrollIntoView({behavior: 'smooth', block: 'start'}); } catch (err) { try { e.scrollIntoView(); } catch (e2) {} }
    var card = byId('fqRankCard');
    if (card && !card.hidden) {
      var first = byId('fqRankList') && byId('fqRankList').querySelector('button');
      if (first && typeof first.focus === 'function') { try { first.focus({preventScroll: true}); } catch (e3) {} }
    }
  }
  function goModel() {
    if (window.Shell && typeof window.Shell.go === 'function') window.Shell.go('me', 'coach');
    else { var t = byId('tabCoach'); if (t) t.click(); }
  }
  function goReport(id) {
    if (!id) return;
    if (window.Shell && typeof window.Shell.openReport === 'function') {
      try { window.Shell.openReport(id); return; } catch (e) {}
    }
    if (window.open) { try { window.open('/api/report?id=' + encodeURIComponent(id), '_blank', 'noopener'); } catch (e2) {} }
  }

  // ---------------- 保存 ----------------
  function scheduleSave() {
    if (!ui.book && !ui.project) return;
    if (ui.saveTimer) clearTimeout(ui.saveTimer);
    ui.saveTimer = setTimeout(function () {
      ui.saveTimer = null;
      persist({silent: true});
    }, 1200);
  }
  function clearSaveTimer() {
    if (ui.saveTimer) { clearTimeout(ui.saveTimer); ui.saveTimer = null; }
  }
  async function doPersist(opts) {
    opts = opts || {};
    if (!ui.book && !ui.project) return null;
    var payload = currentPayload();
    ui.saving = true;
    if (!opts.silent) updateSaveButtons();
    try {
      var res = await postJson('inspire/project', payload);
      var saved = normalizeProject(res);
      ui.project = saved;
      ui.lastSavedAt = nowIso();
      ui.lastSaveError = '';
      try { localStorage.setItem('insp.lastProject', saved.id); } catch (e) {}
      if (saved.bookId) try { localStorage.setItem('insp.lastBook', saved.bookId); } catch (e2) {}
      upsertProjectSummary(res);
      renderRecent();
      renderCurrentProject();
      renderPublish();
      if (res && Array.isArray(res.warnings) && res.warnings.length) sayProject('已保存（' + fmtTime(ui.lastSavedAt) + '）。' + res.warnings.slice(0, 2).join('；'), 'warn');
      else if (!opts.silent) sayProject('已保存项目（' + fmtTime(ui.lastSavedAt) + '）', 'ok');
      return res;
    } catch (e) {
      ui.lastSaveError = (e && e.message) || '保存失败';
      sayProject('保存失败：' + ui.lastSaveError + '（内容仍在本页，可重试保存）', 'error');
      return null;
    } finally {
      ui.saving = false;
      updateSaveButtons();
    }
  }
  function persist(opts) {
    clearSaveTimer();
    opts = opts || {};
    var run = function () { return doPersist(opts); };
    ui.saveChain = (ui.saveChain || Promise.resolve()).then(run, run);
    return ui.saveChain;
  }
  function updateSaveButtons() {
    ['inspSavePlan', 'inspSaveOutline', 'inspSaveDraft', 'inspSaveAll'].forEach(function (id) {
      var b = byId(id);
      if (b) b.disabled = !!ui.busy || !!ui.saving;
    });
    var all = byId('inspSaveAll');
    if (all) all.textContent = ui.saving ? '保存中…' : '保存项目';
  }
  async function saveNow() {
    if (ui.busy) return;
    if (!ui.book && !ui.project) { sayProject('请先从番茄榜选择一本书。', 'error'); return; }
    var res = await persist({silent: false});
    if (res) {
      sayPublish('项目已保存（' + fmtTime(ui.lastSavedAt) + '）。', 'ok');
      stageMsg(ui.stage, '已保存当前' + STAGE_LABEL[ui.stage] + '与项目。', 'ok');
    }
  }

  // ---------------- 渲染：书 / 引导 / 最近项目 ----------------
  function renderBook() {
    var ready = !!ui.book;
    var showBook = ready || !!ui.bookLoading || !!ui.bookError;
    var guide = byId('inspGuide');
    if (guide) guide.hidden = showBook;
    var card = byId('inspBookCard');
    if (card) card.hidden = !showBook;
    if (!showBook) return;
    var title = byId('inspBookTitle'), meta = byId('inspBookMeta'), stats = byId('inspBookStats');
    var retry = byId('inspBookRetry');
    if (title) title.textContent = ready ? (ui.book.title || '（未命名书籍）') : (ui.bookLoading ? '正在读取公开书目…' : '未能读取该书公开书目');
    if (meta) {
      meta.replaceChildren();
      if (ready) {
        if (ui.book.author) meta.append(el('span', '作者：' + ui.book.author));
        if (ui.book.category) meta.append(el('span', '分类：' + ui.book.category));
        meta.append(el('span', '书号：' + (ui.bookId || ui.book.id || '—')));
      } else if (ui.bookLoading) {
        meta.append(el('span', '正在从番茄官网公开书页读取目录与阅读数…'));
      }
    }
    if (stats) {
      stats.replaceChildren();
      if (ready) {
        var read = ui.book.value == null ? '—' : fmtNum(ui.book.value);
        var valTitle = ui.book.value == null ? '官网公开书页未提供 readCount' : '番茄官网公开书页 readCount（统计周期未公开，非实时在读）';
        var s1 = el('span', ''); s1.append(document.createTextNode('阅读数 ')); var b1 = el('b', read); b1.title = valTitle; s1.append(b1);
        var s2 = el('span', ''); s2.append(document.createTextNode('公开免费章 ')); var b2 = el('b', ui.book.freeChapters == null ? '—' : String(ui.book.freeChapters) + ' 章'); s2.append(b2);
        var s3 = el('span', ''); s3.append(document.createTextNode('公开目录 ')); var b3 = el('b', ui.book.totalChapters == null ? '—' : String(ui.book.totalChapters) + ' 章'); s3.append(b3);
        stats.append(s1, s2, s3);
      }
    }
    if (retry) retry.hidden = !(ui.bookError && !ui.bookLoading);
    // 书消息：错误/无免费章提示由 openBook/fetchBookInfo 写入；这里只处理无免费章提示（避免覆盖错误）
    if (ready && ui.book.freeChapters === 0) {
      sayBook('该书暂无可读取的公开免费章节（可能为图文混排或已锁定）：AI 生成会失败，请换一本。', 'warn');
    }
  }

  function renderVisibility() {
    var ready = !!ui.book;
    var showBook = ready || !!ui.bookLoading || !!ui.bookError;
    var guide = byId('inspGuide');
    if (guide) guide.hidden = showBook;
    var card = byId('inspBookCard');
    if (card) card.hidden = !showBook;
    ['inspParamsCard', 'inspStepperCard', 'inspPublishCard'].forEach(function (id) {
      var e = byId(id);
      if (e) e.hidden = !ready;
    });
    STAGE_ORDER.forEach(function (k) {
      var e = byId('inspStage' + cap(k));
      if (e) e.hidden = !(ready && ui.stage === k);
    });
  }

  // 顶部快捷跳转：榜单选书 ↔ 改编工作流（页内两个区都很长，避免用户来回滚动找入口）
  function bindJumpBar() {
    var rank = byId('inspJumpRank');
    if (rank) rank.addEventListener('click', function () {
      var t = byId('fanqie');
      if (!t || typeof t.scrollIntoView !== 'function') return;
      try { t.scrollIntoView({behavior: 'smooth', block: 'start'}); } catch (e) { try { t.scrollIntoView(); } catch (e2) {} }
    });
    var flow = byId('inspJumpFlow');
    if (flow) flow.addEventListener('click', function () { scrollToFlow(); });
  }

  function updateJumpHint() {
    var h = byId('inspJumpHint');
    if (!h) return;
    var n = Array.isArray(ui.projects) ? ui.projects.length : 0;
    var bits = [n ? '最近项目 ' + n + ' 个' : '暂无项目'];
    if (ui.project && ui.project.id) bits.push('当前《' + (ui.project.bookTitle || ui.project.title || '未命名') + '》· ' + (STAGE_LABEL[ui.stage] || '策划'));
    else if (ui.book && ui.book.title) bits.push('已选《' + ui.book.title + '》');
    h.textContent = bits.join(' · ');
  }

  function renderRecent() {
    var card = byId('inspRecentCard');
    if (card) card.hidden = !ui.inited;
    var sel = byId('inspProjectSelect');
    if (sel) {
      sel.replaceChildren();
      sel.add(new Option(ui.projects.length ? '最近项目（' + ui.projects.length + '）' : '暂无项目；从上方番茄榜选书开始', ''));
      ui.projects.forEach(function (p) {
        var prog = p.progress || {};
        var bits = ['《' + (p.bookTitle || p.title || '未命名') + '》', STAGE_LABEL[p.stage] || '策划'];
        if (p.updatedAt) bits.push(fmtTime(p.updatedAt));
        if (prog.planConfirmed) bits.push('策划✓');
        if (prog.outlineConfirmed) bits.push('集纲✓');
        if (prog.draftEpisodes) bits.push('正文 ' + prog.draftEpisodes + ' 集');
        sel.add(new Option(bits.join(' · '), p.id));
      });
      var curId = ui.project && ui.project.id ? ui.project.id : '';
      sel.value = curId && ui.projects.some(function (p) { return p.id === curId; }) ? curId : '';
      sel.disabled = !!ui.busy || !ui.projects.length;
    }
    renderCurrentProject();
    updateJumpHint();
  }

  function renderCurrentProject() {
    var del = byId('inspDeleteProject');
    if (del) del.disabled = !!ui.busy || !(ui.project && ui.project.id);
    var nw = byId('inspNewProject');
    if (nw) nw.disabled = !!ui.busy;
    var sel = byId('inspProjectSelect');
    if (sel) sel.disabled = !!ui.busy || !ui.projects.length;
    var box = byId('inspCurrentProject');
    if (box) {
      if (ui.project && ui.project.id) {
        var bits = ['《' + (ui.project.title || ('小说改编：' + (ui.project.bookTitle || '未命名'))) + '》', '项目 ID：' + ui.project.id];
        if (ui.lastSavedAt || ui.project.updatedAt) bits.push('最近保存：' + fmtTime(ui.lastSavedAt || ui.project.updatedAt));
        if (ui.project.reportId) bits.push('已存剧本库');
        box.textContent = bits.join(' · ');
      } else {
        box.textContent = ui.book ? '尚未保存；开始编辑或生成后自动创建项目' : '尚未选择书籍';
      }
    }
  }

  function renderBanners() {
    var box = byId('inspBanners');
    if (!box) return;
    box.replaceChildren();
    if (ui.model && ui.model.configured === false) {
      var b = el('div', null, 'insp-banner');
      b.append(el('span', '尚未配置平台模型：AI 生成不可用（编辑、保存、检查、存入剧本库仍可用）。请到「我的 → 检查纠正与模型」配置平台模型。'));
      var btn = el('button', '去配置模型', 'primary');
      btn.type = 'button';
      btn.id = 'inspGoModelBanner';
      btn.onclick = goModel;
      b.append(btn);
      box.append(b);
    }
    if (isOffline()) {
      var off = el('div', null, 'insp-banner is-offline');
      off.append(el('span', '已开启页面离线：可编辑、保存、检查、存入剧本库；读取番茄公开书目与 AI 生成需先关闭右上角「页面离线」。'));
      box.append(off);
    }
  }

  // ---------------- 渲染：参数输入 ----------------
  function syncParamInputs() {
    var p = ui.params;
    var cs = byId('inspChStart'), cc = byId('inspChCount'), ep = byId('inspEpisodes'), epc = byId('inspEpisodesCustom');
    var au = byId('inspAudience'), ge = byId('inspGenre'), wd = byId('inspWords'), mi = byId('inspMinutes'), ins = byId('inspInstruction');
    if (cs) cs.value = String(p.chaptersStart);
    if (cc) cc.value = String(p.chaptersCount);
    if (ep) {
      if ([40, 70, 100].indexOf(Number(p.episodes)) >= 0) { ep.value = String(p.episodes); if (epc) epc.hidden = true; }
      else { ep.value = 'custom'; if (epc) { epc.hidden = false; epc.value = String(p.episodes); } }
    }
    if (au) au.value = p.audience || '';
    if (ge) ge.value = p.genre || '';
    if (wd) wd.value = String(p.wordsPerEpisode);
    if (mi) mi.value = p.minutes == null ? '' : String(p.minutes);
    if (ins) ins.value = p.instruction || '';
  }
  function syncRangeInputs(force) {
    var o = outlineRange();
    var d = draftRange();
    var oi = byId('inspOutlineFrom'), di = byId('inspDraftFrom'), dc = byId('inspDraftCount');
    if (oi) {
      oi.max = String(o.total);
      if (force || document.activeElement !== oi) oi.value = String(o.from);
    }
    if (di) {
      di.max = String(d.total);
      if (force || document.activeElement !== di) di.value = String(d.from);
    }
    if (dc) {
      dc.max = String(MAX_DRAFT_BATCH);
      if (force || document.activeElement !== dc) dc.value = String(d.count);
    }
    var orEl = byId('inspOutlineRange');
    if (orEl) {
      var otxt;
      if (o.full && !o.manual) {
        otxt = '已写满 ' + o.detected.count + ' 集（目标 ' + o.total + ' 集）' + (o.detected.count > o.total ? '，超出目标集数' : '') + '；如需重写某批，请在「起始集」填 1–' + o.total;
      } else if (o.detected.count) {
        otxt = '当前已写 ' + o.detected.count + ' 集 / 目标 ' + o.total + ' 集；本批第 ' + o.from + '–' + o.to + ' 集（共 ' + o.count + ' 集）';
      } else {
        otxt = '尚未生成；本批第 ' + o.from + '–' + o.to + ' 集（共 ' + o.count + ' 集，目标 ' + o.total + ' 集）';
      }
      orEl.textContent = otxt;
    }
    var drEl = byId('inspDraftRange');
    if (drEl) {
      var dtxt;
      if (d.detected.count) dtxt = '已生成 ' + d.detected.count + ' 集 / 目标 ' + d.total + ' 集' + (d.detected.count >= d.total ? '（已写满）' : '') + '；本批第 ' + d.from + '–' + d.to + ' 集（共 ' + d.count + ' 集）';
      else dtxt = '尚未生成；本批第 ' + d.from + '–' + d.to + ' 集（共 ' + d.count + ' 集，目标 ' + d.total + ' 集）';
      drEl.textContent = dtxt;
    }
  }
  function updateModeRadios() {
    var oMode = byId('inspOutlineModeWrap') || null;
    if (oMode) {
      var oWrap = oMode;
      oWrap.hidden = !stageText('outline').trim();
      var rs = oWrap.querySelectorAll('input[type=radio]');
      for (var i = 0; i < rs.length; i++) rs[i].checked = rs[i].value === ui.outlineMode;
    }
    var dWrap = byId('inspDraftModeWrap');
    if (dWrap) {
      dWrap.hidden = !stageText('draft').trim();
      var ds = dWrap.querySelectorAll('input[type=radio]');
      for (var j = 0; j < ds.length; j++) ds[j].checked = ds[j].value === ui.draftMode;
    }
  }
  function readModeRadios() {
    var o = document.querySelector('input[name="inspOutlineMode"]:checked');
    var d = document.querySelector('input[name="inspDraftMode"]:checked');
    if (o) ui.outlineMode = o.value === 'replace' ? 'replace' : 'append';
    if (d) ui.draftMode = d.value === 'replace' ? 'replace' : 'append';
  }

  function canGenerate() {
    if (ui.busy) return false;
    if (!ui.book && !ui.bookId) return false;
    if (ui.book && ui.book.freeChapters === 0) return false;
    return true;
  }

  // ---------------- 渲染：步骤条 / 阶段卡片 ----------------
  function renderStepper() {
    STAGE_ORDER.forEach(function (k) {
      var btn = byId('inspStep' + cap(k)), stateEl = byId('inspStepState' + cap(k));
      if (!btn || !stateEl) return;
      var unlocked = stageUnlocked(k);
      var active = ui.stage === k;
      btn.disabled = !unlocked;
      btn.setAttribute('aria-pressed', String(active));
      btn.setAttribute('aria-selected', String(active));
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-locked', !unlocked);
      btn.classList.toggle('is-done', stageConfirmed(k));
      stateEl.textContent = unlocked ? stageStatus(k) : '未解锁';
      btn.title = unlocked ? ('进入' + STAGE_LABEL[k]) : ('请先确认上一步（' + (k === 'outline' ? '策划' : '集纲') + '）');
    });
  }

  function renderStageChrome(k) {
    var btn = byId('inspGen' + cap(k));
    var badge = byId('inspBadge' + cap(k));
    var sum = byId('inspSummary' + cap(k));
    var confirm = byId('inspConfirm' + cap(k));
    var checkBtn = byId('inspCheck' + cap(k) + 'Btn');
    var fixBtn = byId('inspCheckFix' + cap(k));
    var has = !!stageText(k).trim();
    var confirmed = stageConfirmed(k);
    var blocked = false;
    if (k === 'plan') {
      if (btn) {
        btn.textContent = ui.busy === 'plan' ? '正在生成策划…' : (has ? 'AI 重新生成策划' : 'AI 生成策划');
        btn.disabled = !canGenerate();
      }
    } else if (k === 'outline') {
      var o = outlineRange();
      blocked = o.blocked;
      if (btn) {
        btn.textContent = ui.busy === 'outline' ? '正在生成集纲…' : (blocked ? ('已写满 ' + o.detected.count + ' 集') : ('AI 生成集纲（第 ' + o.from + '–' + o.to + ' 集）'));
        btn.disabled = !canGenerate() || blocked;
        btn.title = blocked ? '已写满目标集数；如需重写某批，请在「起始集」填入 1–' + o.total : '按批生成集纲（默认每批 20 集），自动带上人工确认的策划与已有集纲';
      }
    } else if (k === 'draft') {
      var d = draftRange();
      blocked = d.blocked;
      if (btn) {
        btn.textContent = ui.busy === 'draft' ? '正在生成正文…' : (blocked ? ('已写满 ' + d.detected.count + ' 集') : ('AI 生成正文（第 ' + d.from + '–' + d.to + ' 集）'));
        btn.disabled = !canGenerate() || blocked;
        btn.title = blocked ? '已写满目标集数；如需重写某一集，请在「起始集」填入 1–' + d.total : '生成正文；第 N 集（N≥2）自动带上上一集全文、对应集纲与人工策划';
      }
      var next = byId('inspNextDraft');
      if (next) {
        var canNext = !ui.busy && !blocked && canGenerate() && d.nextStart <= d.total;
        next.disabled = !canNext;
        next.title = canNext ? ('从第 ' + d.nextStart + ' 集起续写 1 集（自动带第 ' + Math.max(1, d.nextStart - 1) + ' 集正文全文）') : (blocked ? '已写满目标集数；如需重写，请调整「起始集」' : '当前无法续写');
      }
    }
    if (badge) {
      badge.textContent = stageStatus(k);
      badge.className = 'insp-badge ' + statusClass(k);
    }
    if (sum) {
      var stxt = '';
      if (k === 'plan') {
        stxt = '人工修改区：直接改下方文本；改动会保存进项目并重置确认。重新生成前旧稿自动进历史版本。';
      } else if (k === 'outline') {
        stxt = (ui.stale.outline ? '上游策划已修改，本步确认已重置，请复核后重新确认。（旧确认不再生效）' : '');
      } else if (k === 'draft') {
        stxt = (ui.stale.draft ? '上游策划/集纲已修改，本步确认已重置，请复核后重新确认。（旧确认不再生效）' : '');
      }
      sum.textContent = stxt;
    }
    if (confirm) {
      var label;
      if (k === 'draft') label = confirmed ? '正文已确认 ✓' : '确认正文';
      else label = confirmed ? '已确认 ✓' : (has && ui.touched[k] ? '确认修改并进入下一步' : '确认并进入下一步');
      confirm.textContent = label;
      confirm.disabled = !!ui.busy || !has || confirmed;
      confirm.title = confirmed ? '已确认；直接修改文本会重置确认，需重新确认' : (has ? '确认后将作为下一步的最高依据' : '请先填写或生成内容');
    }
    if (checkBtn) { checkBtn.disabled = !!ui.busy || !has; checkBtn.textContent = (ui.busy === k && ui.busyKind === 'check') ? '检查中…' : '检查'; }
    if (fixBtn) { fixBtn.disabled = !!ui.busy || !has; fixBtn.textContent = (ui.busy === k && ui.busyKind === 'check') ? '检查中…' : '检查纠正'; }
    updateModeRadios();
    updateSaveButtons();
  }

  function renderStageText(k) {
    var ta = byId('insp' + cap(k));
    if (ta && ta.value !== stageText(k)) ta.value = stageText(k);
  }

  function renderMeta(k) {
    var box = byId('inspMeta' + cap(k));
    if (!box) return;
    var m = ui.meta[k];
    box.replaceChildren();
    if (!m) { box.hidden = true; return; }
    box.hidden = false;
    var bits = [];
    bits.push('上次生成：用时 ' + (m.elapsed || '—') + ' 秒');
    if (m.model) bits.push('模型 ' + m.model);
    if (m.chapters && m.chapters.length) {
      var first = m.chapters[0].n, last = m.chapters[m.chapters.length - 1].n;
      bits.push('读取公开免费章 ' + (first === last ? '第' + first + '章' : '第' + first + '–' + last + '章') + '（' + m.chapters.length + ' 章，约 ' + (m.totalChars || 0) + ' 字）');
    }
    if (m.truncated) bits.push('小说节选已按字数上限截断');
    if (m.outlineFrom != null) bits.push('本批集纲 第' + m.outlineFrom + '–' + m.outlineTo + '集');
    if (m.episodeFrom != null) bits.push('本批正文 第' + m.episodeFrom + '–' + m.episodeTo + '集');
    if (m.detectedEpisodes != null) bits.push('模型输出检测到 ' + m.detectedEpisodes + ' 集');
    box.append(el('div', bits.join(' · '), 'insp-meta-line'));
    var warns = Array.isArray(m.warnings) ? m.warnings : [];
    if (warns.length) box.append(el('div', '提示：' + warns.slice(0, 6).join('；') + (warns.length > 6 ? ' 等 ' + warns.length + ' 条' : ''), 'insp-meta-warn'));
  }

  function renderHistory(k) {
    var box = byId('inspHistory' + cap(k));
    if (!box) return;
    box.replaceChildren();
    var h = ui.stages[k].history || [];
    if (!h.length) { box.hidden = true; return; }
    box.hidden = false;
    var last = h[h.length - 1];
    var row = el('div', null, 'insp-history-row');
    var info = el('span', '历史版本 ' + h.length + ' 版（最近：' + (last.label || '旧稿') + ' · ' + fmtTime(last.at) + '）', 'insp-hint');
    var restore = el('button', '恢复上一版', 'quiet');
    restore.type = 'button';
    restore.id = 'inspRestore' + cap(k);
    restore.disabled = !!ui.busy;
    restore.title = '恢复最近一次旧稿；当前稿会存入历史版本';
    restore.onclick = function () { restoreVersion(k, h.length - 1); };
    row.append(restore, info);
    box.append(row);
    var det = document.createElement('details');
    det.className = 'insp-hist-details';
    det.append(el('summary', '查看全部历史版本（' + h.length + '）'));
    h.slice().reverse().forEach(function (entry, revIdx) {
      var realIdx = h.length - 1 - revIdx;
      var item = el('div', null, 'insp-hist-item');
      var txt = el('div', (entry.label || '旧稿') + ' · ' + fmtTime(entry.at) + '\n' + String(entry.text || '').slice(0, 80) + (String(entry.text || '').length > 80 ? '…' : ''), 'insp-hist-text');
      var b = el('button', '恢复此版', 'quiet');
      b.type = 'button';
      b.disabled = !!ui.busy;
      b.onclick = function () { restoreVersion(k, realIdx); };
      item.append(txt, b);
      det.append(item);
    });
    box.append(det);
  }

  var LEVEL_LABEL = {blocking: '阻断（必须改）', warning: '提醒（人工判断）', info: '提示'};
  function renderCheck(k) {
    var box = byId('inspCheck' + cap(k));
    if (!box) return;
    box.replaceChildren();
    var c = ui.checks[k];
    if (!c) return;
    var wrap = el('div', null, 'insp-checkbox');
    var head = el('div', null, 'insp-check-head');
    var title = c.source === 'generate' ? '生成后规则初筛' : (c.showCorrected ? '检查纠正结果' : '检查结果');
    head.append(el('span', title, 'insp-check-title'));
    var det = detectEpisodes(stageText(k));
    var st = c.stats || {};
    var statBits = [];
    if (Number.isFinite(st.chars)) statBits.push('约 ' + st.chars + ' 字');
    if (Number.isFinite(st.lines)) statBits.push(st.lines + ' 行');
    if (det.count) statBits.push('检测到 ' + det.count + ' 集');
    if (st.band && st.band.name) statBits.push('字数口径：' + (st.band.name === 'outline' ? '集纲每集≥' + (st.band.min == null ? 100 : st.band.min) + ' 字' : '正文每集 ' + st.band.min + '–' + st.band.max + ' 字'));
    statBits.push('阻断 ' + (st.blocking || 0) + ' · 提醒 ' + (st.warning || 0) + ' · 提示 ' + (st.info || 0));
    head.append(el('span', statBits.join(' · '), 'insp-check-stats'));
    wrap.append(head);
    var noteBits = [];
    if (k === 'outline' || k === 'draft') noteBits.push('检查基于当前文本框全文，目标集数按上方「目标集数」(' + clampInt(ui.params.episodes, 1, MAX_EPISODES) + ' 集) 计；若只完成部分批次，集数提醒请以生成结果与已写集数为准。');
    noteBits.push('规则初筛仅供参考，提醒项需人工逐条判断。');
    wrap.append(el('p', noteBits.join(' '), 'insp-hint'));
    var issues = Array.isArray(c.issues) ? c.issues.slice() : [];
    ['blocking', 'warning', 'info'].forEach(function (lv) {
      var list = issues.filter(function (it) { return it && it.level === lv; });
      if (!list.length) return;
      var g = el('div', null, 'insp-check-group');
      var h4 = el('h4', '', '');
      h4.append(document.createTextNode(LEVEL_LABEL[lv]), el('span', String(list.length), 'insp-count'));
      g.append(h4);
      list.slice(0, 120).forEach(function (it) {
        var item = el('div', null, 'insp-issue ' + lv);
        var ih = el('div', null, 'insp-issue-head');
        ih.append(el('span', String(it.rule || '—'), 'insp-rule'), el('span', '第 ' + (Number.isFinite(Number(it.line)) ? Number(it.line) : 1) + ' 行'));
        item.append(ih);
        item.append(el('div', String(it.message || ''), 'insp-issue-msg'));
        if (it.suggestion) {
          var sg = el('div', null, 'insp-issue-sug');
          sg.append(el('em', '建议：'), document.createTextNode(String(it.suggestion)));
          item.append(sg);
        }
        if (it.sample) item.append(el('div', String(it.sample), 'insp-issue-sample'));
        g.append(item);
      });
      if (list.length > 120) g.append(el('p', '另有 ' + (list.length - 120) + ' 条未显示，请分批检查。', 'insp-hint'));
      wrap.append(g);
    });
    if (!issues.length) wrap.append(el('p', '未发现规则问题（检查是规则初筛，仍需人工通读判断）。', 'insp-ok'));
    if (c.showCorrected) {
      var fix = el('div', null, 'insp-fix');
      fix.append(el('div', '自动纠正稿（可选用；应用前请人工对照，应用后需重新检查/确认）', 'insp-fix-head'));
      var corrected = typeof c.corrected === 'string' ? c.corrected : '';
      if (corrected && corrected !== stageText(k)) {
        fix.append(el('pre', corrected, 'insp-fix-pre'));
        var fa = el('div', null, 'insp-fix-actions');
        var apply = el('button', '应用纠正稿', 'primary');
        apply.type = 'button';
        apply.id = 'inspApplyFix' + cap(k);
        apply.disabled = !!ui.busy;
        apply.onclick = function () { applyCorrected(k); };
        var cnt = Number.isFinite(c.changesTotal) ? c.changesTotal : (Array.isArray(c.changes) ? c.changes.length : 0);
        fa.append(apply, el('span', cnt ? ('自动纠正 ' + cnt + ' 处；应用前请逐处核对（旧稿会存入历史版本）') : '应用前请逐处核对（旧稿会存入历史版本）', 'insp-hint'));
        fix.append(fa);
      } else {
        fix.append(el('p', '本阶段没有可自动纠正的差异（规则提醒需人工判断；原稿未改动）。', 'insp-hint'));
      }
      wrap.append(fix);
    }
    box.append(wrap);
  }

  function renderPublish() {
    var sum = byId('inspPublishSummary');
    var publish = byId('inspPublish'), dl = byId('inspDownload'), saveAll = byId('inspSaveAll');
    var link = byId('inspPublishLink');
    if (sum) {
      sum.replaceChildren();
      STAGE_ORDER.forEach(function (k) {
        var chip = el('span', '', 'insp-pub-chip');
        if (stageConfirmed(k)) { chip.textContent = STAGE_LABEL[k] + '：已确认（收录）'; chip.classList.add('is-confirmed'); }
        else if (stageText(k).trim()) { chip.textContent = STAGE_LABEL[k] + '：未确认草稿（不收录）'; chip.classList.add('is-draft'); }
        else { chip.textContent = STAGE_LABEL[k] + '：尚未生成'; }
        sum.append(chip);
      });
    }
    var anyText = STAGE_ORDER.some(function (k) { return !!stageText(k).trim(); });
    if (publish) {
      publish.disabled = !!ui.busy || !ui.book && !ui.project;
      publish.textContent = ui.busy === 'publish' ? '正在存入剧本库…' : '存入剧本库';
    }
    if (dl) dl.disabled = !!ui.busy || !anyText;
    if (saveAll) saveAll.disabled = !!ui.busy || !!ui.saving || (!ui.book && !ui.project);
    if (link) {
      link.replaceChildren();
      if (ui.lastReport && ui.lastReport.id) {
        var b = el('button', '查看已存报告：' + (ui.lastReport.title || '小说改编'), 'quiet');
        b.type = 'button';
        b.id = 'inspViewReport';
        b.onclick = function () { goReport(ui.lastReport.id); };
        link.append(b);
      }
    }
  }

  function refreshChrome() {
    syncRangeInputs(false);
    renderStepper();
    STAGE_ORDER.forEach(function (k) {
      renderStageChrome(k);
      renderHistory(k);
      renderCheck(k);
      renderMeta(k);
    });
    renderPublish();
    renderCurrentProject();
  }

  function renderAll() {
    syncParamInputs();
    renderBook();
    renderRecent();
    renderBanners();
    syncRangeInputs(true);
    refreshChrome();
    renderVisibility();
  }

  // ---------------- 动作：选书 / 项目 ----------------
  function showBookError(msg) {
    ui.bookLoading = false;
    ui.bookError = msg || '读取失败';
    ui.book = null;
    renderVisibility();
    renderBook();
    renderBanners();
    refreshChrome();
  }
  async function ensureBookInfo(id) {
    if (!id || isOffline()) return;
    try {
      var info = await callApi('fanqieRank/book', {id: id});
      if (ui.bookId !== id) return;
      var nb = normalizeBookInfo(info);
      var base = ui.book || {};
      ui.book = {
        id: nb.id || id,
        title: nb.title || base.title || (ui.project && ui.project.bookTitle) || '',
        author: nb.author || base.author || (ui.project && ui.project.author) || '',
        category: nb.category || base.category || (ui.project && ui.project.category) || '',
        value: nb.value != null ? nb.value : (base.value != null ? base.value : null),
        freeChapters: nb.freeChapters,
        totalChapters: nb.totalChapters,
        chapters: nb.chapters,
      };
      ui.bookError = '';
      renderBook();
      refreshChrome();
    } catch (e) { /* 保留项目里已有的书名/作者；不打断编辑 */ }
  }

  async function openBook(id, opts) {
    opts = opts || {};
    var bid = String(id == null ? '' : id).trim();
    if (!/^\d{8,22}$/.test(bid)) {
      sayGuide('书号无效：请从番茄榜单重新选择（8–22 位数字）。', 'error');
      return false;
    }
    if (ui.busy) {
      sayBook('当前有生成/检查任务进行中，请稍候再切换书籍。', 'warn');
      return false;
    }
    if (isOffline()) {
      renderBanners();
      if (ui.book) sayBook('已开启页面离线：请先关闭右上角「页面离线」后再读取番茄公开书目。', 'error');
      else sayGuide('已开启页面离线：请先关闭右上角「页面离线」后再读取番茄公开书目。', 'error');
      return false;
    }
    var seq = ++ui.openSeq;
    ui.bookId = bid;
    ui.book = null;
    ui.bookError = '';
    ui.bookLoading = true;
    sayGuide('');
    renderVisibility();
    renderBook();
    renderBanners();
    try {
      var results = await Promise.all([
        callApi('fanqieRank/book', {id: bid}),
        callApi('inspire/projects').catch(function () { return {items: []}; }),
      ]);
      if (seq !== ui.openSeq) return false;
      var info = results[0];
      var proj = results[1];
      ui.projects = Array.isArray(proj && proj.items) ? proj.items : [];
      ui.book = normalizeBookInfo(info);
      ui.bookLoading = false;
      ui.bookError = '';
      sayBook('');
      safeStorageSet('insp.lastBook', bid);
      try {
        window.__fanqieCtx = {bookId: bid, title: ui.book.title, author: ui.book.author, category: ui.book.category, value: ui.book.value, freeChapters: ui.book.freeChapters, at: Date.now()};
      } catch (e) {}
      var existing = ui.projects.filter(function (p) { return p && p.bookId === bid; }).sort(function (a, b) { return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')); })[0];
      if (existing) {
        return await openProject(existing.id, {keepBook: true, fromBook: true});
      }
      startBlankProject({keepBook: true});
      renderAll();
      scrollToFlow();
      return true;
    } catch (e) {
      if (seq !== ui.openSeq) return false;
      ui.bookLoading = false;
      ui.bookError = (e && e.message) || '读取番茄公开书目失败，请稍后重试';
      ui.book = null;
      renderVisibility();
      renderBook();
      renderBanners();
      refreshChrome();
      return false;
    }
  }

  async function openProject(id, opts) {
    opts = opts || {};
    var pid = String(id == null ? '' : id).trim();
    if (!pid) return false;
    if (ui.busy) { sayProject('当前有生成/检查任务进行中，请稍候再切换项目。', 'warn'); return false; }
    try {
      var p = await callApi('inspire/project', {id: pid});
      var np = normalizeProject(p);
      ui.project = np;
      ui.bookId = np.bookId || '';
      ui.stages = {plan: cloneStage(np.plan), outline: cloneStage(np.outline), draft: cloneStage(np.draft)};
      ui.params = paramsFromProject(np);
      ui.stage = STAGE_ORDER.indexOf(np.stage) >= 0 ? np.stage : 'plan';
      if (!stageUnlocked(ui.stage)) ui.stage = 'plan';
      ui.touched = {
        plan: !!ui.stages.plan.text.trim() && !ui.stages.plan.confirmed,
        outline: !!ui.stages.outline.text.trim() && !ui.stages.outline.confirmed,
        draft: !!ui.stages.draft.text.trim() && !ui.stages.draft.confirmed,
      };
      ui.stale = {outline: false, draft: false};
      ui.checks = {plan: null, outline: null, draft: null};
      ui.meta = {plan: null, outline: null, draft: null};
      ui.outlineFrom = null;
      ui.draftFrom = null;
      ui.draftCount = 2;
      ui.outlineMode = 'append';
      ui.draftMode = 'append';
      ui.lastReport = np.reportId ? {id: np.reportId, title: np.reportTitle || ('小说改编：' + (np.bookTitle || '未命名'))} : null;
      if (np.bookTitle) {
        var baseBook = ui.book && ui.book.id === np.bookId ? ui.book : null;
        ui.book = {
          id: np.bookId || '',
          title: np.bookTitle,
          author: np.author || '',
          category: np.category || '',
          value: baseBook ? baseBook.value : null,
          freeChapters: baseBook ? baseBook.freeChapters : null,
          totalChapters: baseBook ? baseBook.totalChapters : null,
          chapters: baseBook ? baseBook.chapters : null,
        };
      } else if (!np.bookId) {
        ui.book = null;
      }
      ui.bookLoading = false;
      ui.bookError = '';
      safeStorageSet('insp.lastProject', np.id);
      if (np.bookId) safeStorageSet('insp.lastBook', np.bookId);
      upsertProjectSummary(np);
      renderAll();
      renderStageText('plan');
      renderStageText('outline');
      renderStageText('draft');
      sayBook('');
      sayGuide('');
      sayStep('');
      if (!ui.book) sayGuide('该项目缺少书籍信息；可在番茄榜重新选书。', 'warn');
      if (np.bookId && !opts.keepBook) ensureBookInfo(np.bookId);
      if (!opts.fromBook) scrollToFlow();
      return true;
    } catch (e) {
      sayProject('打开项目失败：' + ((e && e.message) || '请稍后重试'), 'error');
      renderRecent();
      return false;
    }
  }

  function startBlankProject(opts) {
    opts = opts || {};
    if (!opts.keepBook) { ui.book = null; ui.bookId = ''; }
    ui.project = null;
    ui.stages = {plan: emptyStage(), outline: emptyStage(), draft: emptyStage()};
    ui.params = defaults();
    ui.stage = 'plan';
    ui.touched = {plan: false, outline: false, draft: false};
    ui.stale = {outline: false, draft: false};
    ui.checks = {plan: null, outline: null, draft: null};
    ui.meta = {plan: null, outline: null, draft: null};
    ui.outlineFrom = null;
    ui.draftFrom = null;
    ui.draftCount = 2;
    ui.outlineMode = 'append';
    ui.draftMode = 'append';
    ui.lastReport = null;
    ui.lastSaveError = '';
    try { localStorage.removeItem('insp.lastProject'); } catch (e) {}
    STAGE_ORDER.forEach(function (k) { renderStageText(k); });
    sayPublish('');
    sayBook('');
  }

  function newProject() {
    if (ui.busy) return;
    if (!ui.book) { sayGuide('请先从番茄榜选择一本书，再新建项目。', 'warn'); return; }
    startBlankProject({keepBook: true});
    renderAll();
    renderStageText('plan'); renderStageText('outline'); renderStageText('draft');
    sayProject('已新建空白项目（尚未保存）；开始编辑或生成后自动创建。', '');
    sayStep('');
    scrollToFlow();
  }

  async function deleteProject() {
    if (ui.busy) return;
    if (!ui.project || !ui.project.id) { sayProject('当前没有已保存的项目可删除。', 'warn'); return; }
    var id = ui.project.id;
    var ok = true;
    try { ok = window.confirm('删除当前项目？该项目下未存入剧本库的策划/集纲/正文与历史版本将一并删除，且不可恢复。'); } catch (e) { ok = true; }
    if (!ok) return;
    ui.busy = 'delete';
    renderRecent();
    try {
      await postJson('inspire/projectDelete', {id: id});
      ui.projects = (ui.projects || []).filter(function (p) { return p && p.id !== id; });
      ui.project = null;
      try { localStorage.removeItem('insp.lastProject'); } catch (e2) {}
      startBlankProject({keepBook: true});
      renderAll();
      renderStageText('plan'); renderStageText('outline'); renderStageText('draft');
      sayProject('已删除项目。当前书仍保留，可重新开始策划。', 'ok');
      scrollToFlow();
    } catch (e) {
      sayProject('删除失败：' + ((e && e.message) || '请稍后重试'), 'error');
    } finally {
      ui.busy = null;
      renderAll();
    }
  }

  async function loadProjects() {
    try {
      var d = await callApi('inspire/projects');
      ui.projects = Array.isArray(d && d.items) ? d.items : [];
    } catch (e) {
      ui.projects = ui.projects || [];
      sayProject('项目列表读取失败：' + ((e && e.message) || '请稍后重试'), 'error');
    }
    renderRecent();
  }

  async function loadModel() {
    try {
      var m = await callApi('model');
      ui.model = {configured: m && m.configured === true, model: (m && m.model) || '', baseUrl: (m && m.baseUrl) || ''};
    } catch (e) {
      ui.model = {configured: false, model: '', error: (e && e.message) || ''};
    }
    renderBanners();
    refreshChrome();
  }

  async function refresh() {
    await Promise.all([loadModel(), loadProjects()]);
    renderBanners();
    renderRecent();
    refreshChrome();
    return true;
  }

  // ---------------- 动作：AI 生成 ----------------
  function buildGenerateParams(k) {
    var p = ui.params;
    var out = {
      chaptersStart: p.chaptersStart,
      chaptersCount: p.chaptersCount,
      episodes: p.episodes,
      band: 'draft',
      audience: p.audience || '',
      genre: p.genre || '',
      wordsPerEpisode: p.wordsPerEpisode,
    };
    if (p.minutes != null) out.minutes = p.minutes;
    if (k === 'outline') { var o = outlineRange(); out.episodeFrom = o.from; out.episodeTo = o.to; }
    if (k === 'draft') { var d = draftRange(); out.episodeFrom = d.from; out.episodeTo = d.to; }
    return out;
  }
  function startTimer(k) {
    var started = Date.now();
    var verb = k === 'plan' ? '生成策划' : k === 'outline' ? '生成集纲' : '生成正文';
    function tick() {
      var sec = Math.max(0, Math.round((Date.now() - started) / 1000));
      stageMsg(k, '正在' + verb + '…已用时 ' + sec + ' 秒（读取公开免费章节 → 调用模型 → 规则初筛）');
    }
    tick();
    return setInterval(tick, 500);
  }

  async function generateStage(k) {
    if (STAGE_ORDER.indexOf(k) < 0 || ui.busy) return;
    if (!ui.book && !ui.bookId) { stageMsg(k, '请先从番茄榜选择一本书。', 'error'); return; }
    if (isOffline()) {
      stageMsg(k, '已开启页面离线：请先关闭右上角「页面离线」后再使用 AI 生成。', 'error');
      renderBanners();
      return;
    }
    if (ui.book && ui.book.freeChapters === 0) {
      stageMsg(k, '该书暂无可读取的公开免费章节（可能为图文混排或已锁定），无法生成；请换一本。', 'error');
      return;
    }
    if (k === 'outline' && outlineRange().blocked) {
      stageMsg(k, '已写满目标集数；如需重写某批，请在「起始集」填入 1–' + outlineRange().total + '。', 'warn');
      return;
    }
    if (k === 'draft' && draftRange().blocked) {
      stageMsg(k, '已写满目标集数；如需重写某一集，请在「起始集」填入 1–' + draftRange().total + '。', 'warn');
      return;
    }
    readModeRadios();
    var mode = k === 'outline' ? ui.outlineMode : (k === 'draft' ? ui.draftMode : 'replace');
    var body = {
      stage: k,
      bookId: ui.bookId || (ui.book && ui.book.id),
      params: buildGenerateParams(k),
      instruction: ui.params.instruction || '',
      previous: {},
    };
    if (ui.project && ui.project.id) body.projectId = ui.project.id;
    if (k === 'plan') {
      if (stageText('plan').trim()) body.previous.plan = stageText('plan');
    } else if (k === 'outline') {
      body.previous.plan = stageText('plan');
      body.previous.outline = stageText('outline');
    } else {
      body.previous.plan = stageText('plan');
      body.previous.outline = stageText('outline');
      body.previous.draft = stageText('draft');
    }
    ui.busy = k;
    ui.busyKind = 'generate';
    sayStep('');
    refreshChrome();
    var timer = startTimer(k);
    var started = Date.now();
    try {
      var res = await postJson('inspire/generate', body);
      clearInterval(timer); timer = null;
      var markdown = typeof res.markdown === 'string' ? res.markdown : '';
      if (!markdown.trim()) throw Error('模型未返回有效内容，请稍后重试');
      var elapsed = ((Date.now() - started) / 1000).toFixed(1);
      var notices = [];
      var oldText = stageText(k);
      if (k === 'plan') {
        if (oldText.trim()) { pushHistory(k, '重新生成前旧稿'); notices.push('旧稿已存入历史版本，可恢复'); }
        setStageText(k, markdown, {confirmed: false, touched: false});
      } else {
        var oldEps = detectEpisodes(oldText);
        var newEps = detectEpisodes(markdown);
        var dup = newEps.unique.filter(function (n) { return oldEps.unique.indexOf(n) >= 0; });
        var useReplace = mode === 'replace' || !oldText.trim();
        if (useReplace) {
          if (oldText.trim()) { pushHistory(k, '覆盖重写前旧稿'); notices.push('旧稿已存入历史版本，可恢复'); }
          setStageText(k, markdown, {confirmed: false, touched: false});
          if (dup.length) notices.push('本批覆盖了已有集号：第 ' + dup.slice(0, 12).join('、') + (dup.length > 12 ? ' 等' : '') + ' 集');
        } else {
          var joined = oldText.replace(/\s+$/, '') + '\n\n' + markdown;
          setStageText(k, joined, {confirmed: false, touched: false});
          if (dup.length) notices.push('已追加到末尾；检测到重复集号：第 ' + dup.slice(0, 12).join('、') + (dup.length > 12 ? ' 等' : '') + ' 集，请核对（可改用「覆盖重写本批」重新生成）');
        }
      }
      if (k === 'outline') { ui.outlineFrom = null; ui.outlineMode = 'append'; }
      if (k === 'draft') { ui.draftFrom = null; ui.draftMode = 'append'; }
      invalidateDownstream(k);
      ui.stale[k] = false;
      ui.checks[k] = {
        issues: (res.checks && Array.isArray(res.checks.issues)) ? res.checks.issues : [],
        stats: (res.checks && res.checks.stats) || {},
        ok: !!(res.checks && res.checks.ok),
        source: 'generate',
        showCorrected: false,
        corrected: '',
        changes: [],
        changesTotal: 0,
      };
      ui.meta[k] = {
        model: res.model || '',
        chapters: (res.meta && res.meta.chapters) || [],
        totalChars: (res.meta && res.meta.totalChars) || 0,
        truncated: !!(res.meta && res.meta.truncated),
        warnings: (res.meta && Array.isArray(res.meta.warnings)) ? res.meta.warnings : [],
        episodesTarget: res.meta && res.meta.episodesTarget,
        outlineFrom: res.meta && res.meta.outlineFrom,
        outlineTo: res.meta && res.meta.outlineTo,
        episodeFrom: res.meta && res.meta.episodeFrom,
        episodeTo: res.meta && res.meta.episodeTo,
        detectedEpisodes: res.meta && res.meta.detectedEpisodes,
        elapsed: elapsed,
      };
      renderStageText(k);
      var saved = await persist({silent: true});
      refreshChrome();
      var msg = STAGE_LABEL[k] + '已生成（用时 ' + elapsed + ' 秒' + (res.model ? '，模型 ' + res.model : '') + '）。已写入编辑区，请人工修改、检查后确认。';
      if (notices.length) msg += ' ' + notices.join('；') + '。';
      if (res.meta && res.meta.truncated) msg += ' 小说节选已按字数上限截断。';
      var warns = (res.meta && Array.isArray(res.meta.warnings)) ? res.meta.warnings : [];
      if (warns.length) msg += ' 提示：' + warns.slice(0, 3).join('；') + (warns.length > 3 ? ' 等' : '') + '。';
      if (!saved) msg += ' 保存失败：' + (ui.lastSaveError || '请点「保存」重试') + '。';
      stageMsg(k, msg, saved ? 'ok' : 'warn');
    } catch (e) {
      if (timer) { clearInterval(timer); timer = null; }
      var emsg = (e && e.message) || '生成失败，请稍后重试';
      var isCfg = /配置平台模型/.test(emsg);
      if (isCfg) { ui.model = {configured: false, model: ''}; renderBanners(); }
      stageMsg(k, '生成失败：' + emsg, 'error', {config: isCfg});
    } finally {
      if (timer) clearInterval(timer);
      ui.busy = null;
      ui.busyKind = '';
      refreshChrome();
    }
  }

  // ---------------- 动作：检查 / 纠正 / 历史 / 确认 ----------------
  async function runCheck(k, withFix) {
    if (ui.busy) return;
    var text = stageText(k);
    if (!text.trim()) { stageMsg(k, '请先填写或生成' + STAGE_LABEL[k] + '内容，再检查。', 'error'); return; }
    ui.busy = k;
    ui.busyKind = 'check';
    refreshChrome();
    stageMsg(k, '正在检查' + STAGE_LABEL[k] + '（规则初筛，不改动稿件）…');
    try {
      var res = await postJson('coach', {
        stage: k,
        text: text,
        targetEpisodes: clampInt(ui.params.episodes, 1, MAX_EPISODES),
        band: k === 'outline' ? 'outline' : 'draft',
      });
      ui.checks[k] = {
        issues: Array.isArray(res.issues) ? res.issues : [],
        stats: res.stats || {},
        ok: res.ok !== false,
        corrected: typeof res.corrected === 'string' ? res.corrected : '',
        changes: Array.isArray(res.changes) ? res.changes : [],
        changesTotal: Number.isFinite(res.changesTotal) ? res.changesTotal : (Array.isArray(res.changes) ? res.changes.length : 0),
        source: withFix ? 'fix' : 'check',
        showCorrected: !!withFix,
      };
      renderCheck(k);
      stageMsg(k, withFix
        ? '检查纠正完成：提醒项需人工逐条判断；如有自动纠正稿，可在下方核对后选用（应用前请对照原文）。'
        : '检查完成：规则初筛结果见下方；提醒项需人工判断。', 'ok');
    } catch (e) {
      stageMsg(k, '检查失败：' + ((e && e.message) || '请稍后重试'), 'error');
    } finally {
      ui.busy = null;
      ui.busyKind = '';
      refreshChrome();
    }
  }

  async function applyCorrected(k) {
    if (ui.busy) return;
    var c = ui.checks[k];
    if (!c || typeof c.corrected !== 'string' || !c.corrected.trim()) { stageMsg(k, '没有可应用的纠正稿。', 'warn'); return; }
    if (c.corrected === stageText(k)) { stageMsg(k, '纠正稿与当前文本一致，无需应用。', 'warn'); return; }
    if (stageText(k).trim()) pushHistory(k, '应用纠正稿前旧稿');
    var st = ui.stages[k];
    st.text = c.corrected;
    st.confirmed = false;
    st.updatedAt = nowIso();
    ui.touched[k] = true;
    invalidateDownstream(k);
    ui.stale[k] = false;
    ui.checks[k] = null;
    renderStageText(k);
    var saved = await persist({silent: true});
    refreshChrome();
    stageMsg(k, '已应用纠正稿到编辑区；旧稿已存入历史版本。请人工核对后重新检查/确认。' + (saved ? '' : ' 保存失败：' + (ui.lastSaveError || '请点「保存」重试') + '。'), saved ? 'ok' : 'warn');
  }

  async function restoreVersion(k, idx) {
    if (ui.busy) return;
    var h = ui.stages[k].history || [];
    if (!h.length || idx < 0 || idx >= h.length) return;
    var entry = h[idx];
    var cur = stageText(k);
    h.splice(idx, 1);
    if (cur.trim()) h.push({text: cur, at: nowIso(), label: '恢复前版本'});
    ui.stages[k].history = trimHistory(h);
    ui.stages[k].text = entry.text;
    ui.stages[k].confirmed = false;
    ui.stages[k].updatedAt = nowIso();
    ui.touched[k] = true;
    invalidateDownstream(k);
    ui.stale[k] = false;
    ui.checks[k] = null;
    renderStageText(k);
    var saved = await persist({silent: true});
    refreshChrome();
    stageMsg(k, '已恢复' + (entry.label ? '「' + entry.label + '」' : '历史版本') + '；原当前稿已存入历史版本。请人工核对后重新确认。' + (saved ? '' : ' 保存失败：' + (ui.lastSaveError || '请点「保存」重试') + '。'), saved ? 'ok' : 'warn');
  }

  async function confirmStage(k) {
    if (ui.busy) return;
    if (!stageUnlocked(k)) {
      sayStep('请先确认上一步（' + (k === 'outline' ? '策划' : '集纲') + '）后再进入' + STAGE_LABEL[k] + '。', 'warn');
      return;
    }
    if (!stageText(k).trim()) { stageMsg(k, '请先填写或生成' + STAGE_LABEL[k] + '内容，再确认。', 'error'); return; }
    if (stageConfirmed(k)) return;
    ui.stages[k].confirmed = true;
    ui.stages[k].updatedAt = nowIso();
    ui.touched[k] = false;
    ui.stale[k] = false;
    sayStep('');
    var saved = await persist({silent: true});
    refreshChrome();
    var msg = STAGE_LABEL[k] + '已确认。';
    if (k === 'draft') msg += '可「存入剧本库」或「下载 Markdown」；继续修改会重置确认，需重新确认。';
    else msg += '已解锁下一步；也可随时回来修改（修改会重置本步确认，需重新确认）。';
    if (!saved) msg += ' 保存失败：' + (ui.lastSaveError || '请点「保存」重试') + '。';
    stageMsg(k, msg, saved ? 'ok' : 'warn');
    if (k !== 'draft') {
      var next = k === 'plan' ? 'outline' : 'draft';
      if (stageUnlocked(next)) {
        ui.stage = next;
        refreshChrome();
        renderVisibility();
        scrollToStage(next);
      }
    }
  }

  function switchStage(k) {
    if (STAGE_ORDER.indexOf(k) < 0) return;
    if (ui.busy) return;
    if (!stageUnlocked(k)) {
      sayStep('未确认不能进下一步：请先确认上一步（' + (k === 'outline' ? '策划' : '集纲') + '）后再进入' + STAGE_LABEL[k] + '。', 'warn');
      return;
    }
    ui.stage = k;
    sayStep('');
    refreshChrome();
    renderVisibility();
    scrollToStage(k);
  }

  // ---------------- 动作：参数 / 编辑 ----------------
  function syncParamsFromInputs() {
    var p = ui.params;
    var cs = byId('inspChStart'), cc = byId('inspChCount'), ep = byId('inspEpisodes'), epc = byId('inspEpisodesCustom');
    var au = byId('inspAudience'), ge = byId('inspGenre'), wd = byId('inspWords'), mi = byId('inspMinutes'), ins = byId('inspInstruction');
    if (cs) p.chaptersStart = clampInt(cs.value, 1, 99999);
    if (cc) p.chaptersCount = clampInt(cc.value, 1, 15);
    if (ep) {
      if (ep.value === 'custom') {
        p.episodes = clampInt(epc ? epc.value : 70, 1, MAX_EPISODES);
        if (epc) epc.hidden = false;
      } else {
        p.episodes = clampInt(ep.value, 1, MAX_EPISODES);
        if (epc) epc.hidden = true;
      }
    }
    if (au) p.audience = (au.value === '男频' || au.value === '女频') ? au.value : '';
    if (ge) p.genre = String(ge.value || '').trim().slice(0, 30);
    if (wd) p.wordsPerEpisode = clampInt(wd.value, 800, 1200);
    if (mi) {
      var mv = String(mi.value || '').trim();
      if (!mv) p.minutes = null;
      else p.minutes = clampInt(mv, 1, 600);
    }
    if (ins) p.instruction = String(ins.value || '').slice(0, MAX_INSTRUCTION);
  }
  function onParamChange() {
    syncParamsFromInputs();
    syncRangeInputs(true);
    refreshChrome();
    scheduleSave();
  }
  function normalizeParamInputs() {
    var p = ui.params;
    var cs = byId('inspChStart'), cc = byId('inspChCount'), ep = byId('inspEpisodes'), epc = byId('inspEpisodesCustom');
    var wd = byId('inspWords'), mi = byId('inspMinutes');
    if (cs) cs.value = String(p.chaptersStart);
    if (cc) cc.value = String(p.chaptersCount);
    if (ep) {
      if ([40, 70, 100].indexOf(p.episodes) >= 0) { ep.value = String(p.episodes); if (epc) epc.hidden = true; }
      else { ep.value = 'custom'; if (epc) { epc.hidden = false; epc.value = String(p.episodes); } }
    }
    if (wd) wd.value = String(p.wordsPerEpisode);
    if (mi) mi.value = p.minutes == null ? '' : String(p.minutes);
  }

  function onStageInput(k) {
    var ta = byId('insp' + cap(k));
    if (!ta) return;
    var val = ta.value;
    var st = ui.stages[k];
    if (val === st.text) return;
    st.text = val;
    st.confirmed = false;
    st.updatedAt = nowIso();
    ui.touched[k] = true;
    invalidateDownstream(k);
    ui.checks[k] = null;
    refreshChrome();
    scheduleSave();
  }

  function onOutlineFromInput() {
    var v = byId('inspOutlineFrom').value;
    ui.outlineFrom = String(v).trim() === '' ? null : clampInt(v, 1, clampInt(ui.params.episodes, 1, MAX_EPISODES));
    refreshChrome();
  }
  function onDraftFromInput() {
    var v = byId('inspDraftFrom').value;
    ui.draftFrom = String(v).trim() === '' ? null : clampInt(v, 1, clampInt(ui.params.episodes, 1, MAX_EPISODES));
    refreshChrome();
  }
  function onDraftCountInput() {
    var v = byId('inspDraftCount').value;
    ui.draftCount = clampInt(v, 1, MAX_DRAFT_BATCH);
    refreshChrome();
  }
  function onDraftCountChange() {
    ui.draftCount = clampInt(byId('inspDraftCount').value, 1, MAX_DRAFT_BATCH);
    byId('inspDraftCount').value = String(ui.draftCount);
    refreshChrome();
  }

  function nextDraft() {
    if (ui.busy) return;
    if (isOffline()) { stageMsg('draft', '已开启页面离线：请先关闭右上角「页面离线」后再使用 AI 生成。', 'error'); renderBanners(); return; }
    if (!canGenerate()) { stageMsg('draft', '当前无法生成：请确认已选书且该书有公开免费章。', 'error'); return; }
    var d = draftRange();
    if (d.nextStart > d.total || d.blocked) {
      stageMsg('draft', '已写满目标集数；如需重写某一集，请调整「起始集」与「本批集数」。', 'warn');
      return;
    }
    ui.draftFrom = d.nextStart;
    ui.draftCount = 1;
    syncRangeInputs(true);
    refreshChrome();
    generateStage('draft');
  }

  // ---------------- 动作：存入剧本库 / 下载 ----------------
  function buildLocalMarkdown() {
    var present = STAGE_ORDER.filter(function (k) { return !!stageText(k).trim(); });
    if (!present.length) return '';
    var book = ui.book || {};
    var bookName = book.title || (ui.project && ui.project.bookTitle) || '未命名小说';
    var lines = [];
    lines.push('# 小说改编：' + bookName);
    lines.push('');
    lines.push('来源：番茄公开免费章节 + AI 辅助（人工确认稿）');
    lines.push('');
    lines.push('> 口径说明：本文件由「番茄灵感」工作流在本地导出：AI 依据番茄公开免费章节节选与人工创意起草，经人工修改与确认（未确认草稿已标注）；仅作创作辅助与人工确认稿留档，不替代原著授权，不保证与原著后续情节一致；短剧化新增的人物/关键情节以「（改编新增）」标注为准。');
    lines.push('> 项目：' + ((ui.project && ui.project.title) || ('小说改编：' + bookName)) + ' · 书号：' + (ui.bookId || '—') + ' · 作者：' + (book.author || (ui.project && ui.project.author) || '—'));
    lines.push('> 导出时间：' + fmtFullTime(nowIso()));
    lines.push('');
    var nums = {plan: '一', outline: '二', draft: '三'};
    present.forEach(function (k) {
      var s = ui.stages[k];
      var hist = Array.isArray(s.history) ? s.history : [];
      lines.push('## ' + nums[k] + '、' + STAGE_LABEL[k] + (stageConfirmed(k) ? '（人工确认稿）' : '（未确认草稿·未收录进剧本库）'));
      lines.push('');
      lines.push('> 版本时间：' + (s.updatedAt ? fmtFullTime(s.updatedAt) : '未记录') + (hist.length ? ' · 历史版本 ' + hist.length + ' 版' : ''));
      lines.push('');
      lines.push(s.text.trim());
      lines.push('');
    });
    lines.push('---');
    lines.push('');
    lines.push('## 附：口径与限制');
    lines.push('');
    lines.push('- 依据范围：仅使用番茄官网公开免费章节节选（可能因锁定、图文混排或校验未通过而跳过/截断）；未读取登录/付费内容，小说原文不保存进本文件。');
    lines.push('- 人工关卡：策划 → 人工修改确认 → 集纲 → 人工修改确认 → 正文 → 人工修改确认；AI 产出不自动覆盖人工定稿，旧稿保留在历史版本中。');
    lines.push('- 检查口径：单集字数按「第N集」分集的可见汉字计；集纲每集不少于 100 字，正文每集 800–1200 字；检查是规则初筛，提醒项需人工判断。');
    lines.push('- 不构成授权：对外使用请自行确认版权与平台规则。');
    return lines.join('\n');
  }
  function safeFilename(name) {
    return String(name || '未命名').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '未命名';
  }
  function downloadMarkdown() {
    if (ui.busy) return;
    var md = buildLocalMarkdown();
    if (!md) { sayPublish('暂无可导出的内容：请先生成或填写策划 / 集纲 / 正文。', 'error'); return; }
    try {
      var blob = new Blob([md], {type: 'text/markdown;charset=utf-8'});
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = '小说改编-' + safeFilename((ui.book && ui.book.title) || (ui.project && ui.project.bookTitle) || '未命名') + '.md';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { try { a.remove(); URL.revokeObjectURL(url); } catch (e) {} }, 800);
      sayPublish('已生成 Markdown 下载：含策划 / 集纲 / 正文与来源口径（未确认阶段已标注）。', 'ok');
    } catch (e) {
      sayPublish('下载失败：' + ((e && e.message) || '请稍后重试'), 'error');
    }
  }

  async function publishProject() {
    if (ui.busy) return;
    if (!ui.book && !ui.project) { sayPublish('请先选择一本书并生成/编辑内容。', 'error'); return; }
    var confirmed = STAGE_ORDER.filter(function (k) { return stageConfirmed(k); });
    if (!confirmed.length) {
      sayPublish('请先确认至少一个阶段（策划 / 集纲 / 正文）后再存入剧本库；未确认草稿不会收录。', 'error');
      return;
    }
    ui.busy = 'publish';
    refreshChrome();
    sayPublish('正在保存项目并整理人工确认稿（' + confirmed.map(function (k) { return STAGE_LABEL[k]; }).join(' / ') + '）…');
    try {
      var saved = await persist({silent: true});
      if (!saved) throw Error('保存项目失败：' + (ui.lastSaveError || '请重试'));
      var res = await postJson('inspire/publish', {id: ui.project.id});
      ui.lastReport = {id: res.reportId, title: res.title};
      renderPublish();
      sayPublish('已存入剧本库：' + res.title + '（报告 ID：' + res.reportId + '）。已收录：' + confirmed.map(function (k) { return STAGE_LABEL[k]; }).join(' / ') + '。正在打开报告…', 'ok');
      await loadProjects();
      ui.busy = null;
      refreshChrome();
      renderPublish();
      if (window.Shell && typeof window.Shell.openReport === 'function') {
        try { window.Shell.openReport(res.reportId); } catch (e) {}
      }
      return res;
    } catch (e) {
      sayPublish('存入剧本库失败：' + ((e && e.message) || '请稍后重试'), 'error');
    } finally {
      ui.busy = null;
      refreshChrome();
      renderPublish();
    }
  }

  // ---------------- 事件绑定 / 构建 ----------------
  function bind() {
    var guidePick = byId('inspGuidePick');
    if (guidePick) guidePick.onclick = scrollToFanqie;
    var changeBook = byId('inspChangeBook');
    if (changeBook) changeBook.onclick = scrollToFanqie;
    var goRank = byId('inspGoRank');
    if (goRank) goRank.onclick = scrollToFanqie;
    var retry = byId('inspBookRetry');
    if (retry) retry.onclick = function () { if (ui.bookId) openBook(ui.bookId); };

    var sel = byId('inspProjectSelect');
    if (sel) sel.onchange = function () { if (sel.value) openProject(sel.value); };
    var nw = byId('inspNewProject');
    if (nw) nw.onclick = newProject;
    var del = byId('inspDeleteProject');
    if (del) del.onclick = deleteProject;

    // 参数
    var onNum = function () { onParamChange(); };
    ['inspChStart', 'inspChCount', 'inspWords', 'inspMinutes'].forEach(function (id) {
      var e = byId(id);
      if (e) { e.addEventListener('input', onNum); e.addEventListener('change', function () { normalizeParamInputs(); onParamChange(); }); }
    });
    var ep = byId('inspEpisodes'), epc = byId('inspEpisodesCustom');
    if (ep) ep.addEventListener('change', function () { if (ep.value === 'custom' && epc) { epc.hidden = false; try { epc.focus(); } catch (e) {} } onParamChange(); });
    if (epc) { epc.addEventListener('input', onNum); epc.addEventListener('change', function () { normalizeParamInputs(); onParamChange(); }); }
    var au = byId('inspAudience');
    if (au) au.addEventListener('change', onParamChange);
    var ge = byId('inspGenre');
    if (ge) ge.addEventListener('input', function () { onParamChange(); });
    var ins = byId('inspInstruction');
    if (ins) ins.addEventListener('input', function () { ui.params.instruction = String(ins.value || '').slice(0, MAX_INSTRUCTION); scheduleSave(); });

    // 步骤
    STAGE_ORDER.forEach(function (k) {
      var step = byId('inspStep' + cap(k));
      if (step) step.onclick = function () { switchStage(k); };
      var ta = byId('insp' + cap(k));
      if (ta) ta.addEventListener('input', function () { onStageInput(k); });
      var gen = byId('inspGen' + cap(k));
      if (gen) gen.onclick = function () { generateStage(k); };
      var cbtn = byId('inspCheck' + cap(k) + 'Btn');
      if (cbtn) cbtn.onclick = function () { runCheck(k, false); };
      var fbtn = byId('inspCheckFix' + cap(k));
      if (fbtn) fbtn.onclick = function () { runCheck(k, true); };
      var sbtn = byId('inspSave' + cap(k));
      if (sbtn) sbtn.onclick = saveNow;
      var cf = byId('inspConfirm' + cap(k));
      if (cf) cf.onclick = function () { confirmStage(k); };
    });
    var oi = byId('inspOutlineFrom');
    if (oi) { oi.addEventListener('input', onOutlineFromInput); oi.addEventListener('change', function () { normalizeRangeInputOnly(); }); }
    var di = byId('inspDraftFrom');
    if (di) { di.addEventListener('input', onDraftFromInput); di.addEventListener('change', function () { normalizeDraftInputs(); }); }
    var dc = byId('inspDraftCount');
    if (dc) { dc.addEventListener('input', onDraftCountInput); dc.addEventListener('change', onDraftCountChange); }
    var nd = byId('inspNextDraft');
    if (nd) nd.onclick = nextDraft;

    ['inspOutlineMode', 'inspDraftMode'].forEach(function (name) {
      var radios = document.querySelectorAll('input[name="' + name + '"]');
      for (var i = 0; i < radios.length; i++) {
        radios[i].addEventListener('change', function () { readModeRadios(); });
      }
    });

    var pub = byId('inspPublish');
    if (pub) pub.onclick = publishProject;
    var dl = byId('inspDownload');
    if (dl) dl.onclick = downloadMarkdown;
    var sa = byId('inspSaveAll');
    if (sa) sa.onclick = saveNow;

    var off = byId('offline');
    if (off) off.addEventListener('change', function () { renderBanners(); refreshChrome(); });
  }
  function normalizeRangeInputOnly() {
    var o = outlineRange();
    var oi = byId('inspOutlineFrom');
    if (oi) oi.value = String(o.from);
    refreshChrome();
  }
  function normalizeDraftInputs() {
    var d = draftRange();
    var di = byId('inspDraftFrom'), dc = byId('inspDraftCount');
    if (di) di.value = String(d.from);
    if (dc) dc.value = String(d.count);
    refreshChrome();
  }

  function build() {
    var root = byId('inspireFlow');
    if (!root) return false;
    injectStyle();
    root.innerHTML = SKELETON;
    bind();
    bindJumpBar();
    return true;
  }

  // ---------------- 初始化 / 对外 API ----------------
  async function restoreLast() {
    var pending = window.__pendingBookId;
    if (pending) {
      window.__pendingBookId = null;
      await openBook(pending);
      return;
    }
    var lastP = safeStorageGet('insp.lastProject');
    if (lastP && (ui.projects || []).some(function (p) { return p && p.id === lastP; })) {
      await openProject(lastP, {fromRestore: true});
      return;
    }
    var lastB = safeStorageGet('insp.lastBook');
    if (lastB && /^\d{8,22}$/.test(lastB) && !isOffline()) {
      await openBook(lastB, {fromRestore: true});
      return;
    }
    renderAll();
  }

  async function init() {
    if (!ui.built) {
      if (!build()) return;
      ui.built = true;
    }
    if (ui.inited) {
      await refresh();
      return;
    }
    ui.inited = true;
    renderAll();
    try {
      await Promise.all([loadModel(), loadProjects()]);
      await restoreLast();
    } catch (e) {
      renderAll();
      sayGuide('番茄灵感初始化未完全成功：' + ((e && e.message) || '请刷新重试'), 'error');
    }
  }

  var api = {
    init: init,
    openBook: function (id) { return openBook(id); },
    openProject: function (id) { return openProject(id); },
    refresh: refresh,
    // 供测试/排障读取的只读快照（不保证稳定）
    _state: function () { return ui; },
  };
  window.InspireUI = api;

  // 事件：Workflow 入口 / 番茄书城上下文 / Shell 就绪
  window.addEventListener('inspire:open', function (e) {
    var id = e && e.detail && e.detail.id ? e.detail.id : (window.__pendingBookId || '');
    if (id) {
      window.__pendingBookId = null;
      if (!ui.inited) init().then(function () { return openBook(id); });
      else openBook(id);
    } else if (!ui.inited) {
      init();
    } else {
      refresh();
    }
  });
  window.addEventListener('fanqie:book', function (e) {
    // 记录最近浏览的书上下文（不自动切换当前项目；由「用这本书做策划」显式触发）。
    var d = e && e.detail;
    if (d && d.bookId && !ui.book) {
      /* 保留引导卡；仅记录上下文供提示 */
      var g = byId('inspGuideMsg');
      if (g && !g.textContent) g.textContent = '已浏览到《' + (d.title || d.bookId) + '》：点「用这本书做策划 →」即可开始。';
    }
  });

  function ensureInit() {
    if (!ui.built || !ui.inited) init();
  }
  if (window.Shell && window.Shell.ready && typeof window.Shell.ready.then === 'function') {
    window.Shell.ready.then(ensureInit, ensureInit);
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureInit, {once: true});
  } else {
    ensureInit();
  }
  window.addEventListener('shell:ready', ensureInit);
  window.addEventListener('load', function () { if (window.__pendingBookId && ui.inited) { var id = window.__pendingBookId; window.__pendingBookId = null; openBook(id); } });
})();
