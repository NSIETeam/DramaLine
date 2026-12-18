// ui-coach.js — 「检查纠正」页（经典脚本；只创建/操作 #coach 内 DOM，不使用 innerHTML 渲染外部文本）
// 依赖 index.html 已提供的全局：node / api / post / offline / msg（均带本地兜底，便于独立调试）。
(function () {
  'use strict';

  var STAGE_LABEL = {auto: '自动判断', plan: '策划', outline: '集纲', draft: '正文', review: '审稿'};
  var LEVEL_LABEL = {blocking: '阻断', warning: '提醒', info: '提示'};
  var LEVEL_ORDER = ['blocking', 'warning', 'info'];
  var MAX_ISSUES_SHOWN = 500;
  var MAX_CHANGES_SHOWN = 500;
  var AI_MAX_CHARS = 20000;
  var modelState = null;
  var lastResult = null;
  var lastText = '';
  var busyWork = false;
  var busyModel = false;
  var preferredBand = 'draft';
  var inited = false;
  var styleInjected = false;

  // ---------- 基础工具（优先复用全局，缺失时兜底） ----------
  function byId(id) {
    return document.getElementById(id);
  }
  function el(tag, text, cls) {
    if (typeof node === 'function') {
      try { return node(tag, text, cls); } catch (_) { /* fall through */ }
    }
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function setMsg(id, text, type) {
    text = text == null ? '' : String(text);
    type = type || '';
    if (typeof msg === 'function') {
      try { msg(id, text, type); return; } catch (_) { /* fall through */ }
    }
    var e = byId(id);
    if (!e) return;
    e.textContent = text;
    e.className = 'notice ' + type;
  }
  function isOffline() {
    if (typeof offline === 'function') {
      try { return !!offline(); } catch (_) { /* fall through */ }
    }
    var cb = byId('offline');
    return !!(cb && cb.checked);
  }
  function postOpts(payload) {
    var base = typeof post === 'object' && post ? post : {method: 'POST'};
    return Object.assign({}, base, {
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload == null ? {} : payload),
    });
  }
  async function callApi(path, params, opts) {
    if (typeof api === 'function') return api(path, params || {}, opts || {});
    var q = new URLSearchParams(params || {}).toString();
    var res = await fetch('/api/' + path + (q ? '?' + q : ''), Object.assign({cache: 'no-store'}, opts || {}));
    var data;
    try { data = await res.json(); } catch (_) { throw Error('未收到有效数据，请检查本机服务。'); }
    if (!res.ok || data.error) throw Error(data.error || '请求失败 ' + res.status);
    return data;
  }
  async function postJson(path, payload) {
    return callApi(path, {}, postOpts(payload));
  }

  function fmtNum(n) {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    try { if (typeof num === 'function') return num(Number(n)); } catch (_) { /* ignore */ }
    return Number(n).toLocaleString('zh-CN');
  }
  function parseBanned(raw) {
    return String(raw || '')
      .split(/[，,、;；\n]/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean)
      .slice(0, 50);
  }
  function targetEpisodesValue() {
    var n = Number(byId('coachTarget') && byId('coachTarget').value);
    if (!Number.isFinite(n) || n < 1) return 70;
    return Math.min(500, Math.max(1, Math.trunc(n)));
  }
  function originOfValue(raw) {
    try { return new URL(String(raw || '')).origin; } catch (_) { return ''; }
  }
  function normalizeOriginInput(raw) {
    var v = String(raw || '').trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = 'http://' + v;
    try {
      var u = new URL(v);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.origin;
    } catch (_) {
      return '';
    }
  }

  // ---------- 样式 ----------
  function injectStyle() {
    if (styleInjected || byId('coachStyle')) return;
    var css = [
      '#coach textarea{width:100%;padding:12px;resize:vertical;font:inherit;border:1px solid #aaa;border-radius:3px;background:#fff;color:inherit;line-height:1.7}',
      '#coach #coachText{min-height:220px;font:13px/1.8 ui-monospace,Menlo,Consolas,monospace}',
      '#coach #coachCorrected{min-height:200px;font:13px/1.8 ui-monospace,Menlo,Consolas,monospace}',
      '#coach label{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px}',
      '#coach label.grow{flex:1;min-width:200px}',
      '#coach label.grow input{flex:1}',
      '#coach .coach-stat{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px;color:#111;margin:2px 0 4px}',
      '#coach .coach-stat span b{font-variant-numeric:tabular-nums;font-weight:650}',
      '#coach .coach-group{margin:16px 0 0}',
      '#coach .coach-group:first-of-type{margin-top:8px}',
      '#coach .coach-group h3{display:flex;align-items:center;gap:8px;font-size:15px;margin-bottom:4px}',
      '#coach .coach-count{font-size:12px;font-weight:500;padding:0 8px;border-radius:10px;background:#eee;color:#111;line-height:20px}',
      '#coach .coach-issue{padding:10px 0;border-top:1px solid #e5e5e5}',
      '#coach .coach-issue:first-of-type{border-top:0}',
      '#coach .coach-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:3px;font-size:12px;color:#545454}',
      '#coach .coach-rule{font:600 12px/1.6 ui-monospace,Menlo,Consolas,monospace;padding:0 6px;border:1px solid #111;border-radius:3px;color:#111}',
      '#coach .coach-issue.blocking .coach-rule{background:#111;color:#fff}',
      '#coach .coach-issue.blocking .coach-msg{font-weight:650}',
      '#coach .coach-msg{font-size:14px;color:#111;margin:2px 0}',
      '#coach .coach-sug{font-size:13px;color:#111;margin:2px 0}',
      '#coach .coach-sug em{font-style:normal;color:#545454;margin-right:4px}',
      '#coach .coach-sample{font-size:12px;color:#545454;background:#f5f5f5;padding:4px 8px;border-radius:3px;margin-top:5px;white-space:pre-wrap;overflow-wrap:anywhere}',
      '#coach .coach-change{padding:10px 0;border-top:1px solid #e5e5e5;font-size:13px}',
      '#coach .coach-change:first-of-type{border-top:0}',
      '#coach .coach-diff{margin:5px 0 0;padding:6px 9px;border-radius:3px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.7 ui-monospace,Menlo,Consolas,monospace;background:#f5f5f5;color:#111}',
      '#coach .coach-diff.after{background:#111;color:#fff}',
      '#coach .coach-diff.after.del{background:#eee;color:#545454}',
      '#coach .coach-diff-tag{display:inline-block;font-size:11px;color:#545454;margin-right:6px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}',
      '#coach .coach-note{font-size:12px;color:#545454;margin-top:4px;overflow-wrap:anywhere}',
      '#coach .coach-list{margin:6px 0 0;padding-left:22px;font-size:13px;color:#111}',
      '#coach .coach-list li{margin:4px 0;overflow-wrap:anywhere}',
      '#coach .coach-halves{display:grid;grid-template-columns:1fr 1fr;gap:22px;align-items:start}',
      '#coach .coach-halves h3{font-size:15px;margin-bottom:2px}',
      '#coach .coach-eps{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}',
      '#coach .coach-ep{font-size:12px;padding:1px 7px;border:1px solid #d9d9d9;border-radius:3px;color:#111;background:#fff}',
      '#coach .coach-ep.bad{border-color:#111;font-weight:650;background:#f5f5f5}',
      '#coach .coach-msgline{font-size:12px;color:#545454;margin-top:6px}',
      '@media(max-width:760px){#coach .coach-halves{grid-template-columns:1fr;gap:16px}}',
    ].join('\n');
    var style = document.createElement('style');
    style.id = 'coachStyle';
    style.textContent = css;
    document.head.appendChild(style);
    styleInjected = true;
  }

  // ---------- 构建页面 ----------
  function build(root) {
    injectStyle();
    root.replaceChildren();

    // 标题
    var heading = el('div', null, 'heading');
    var hbox = el('div');
    hbox.append(el('h1', '检查纠正'), el('p', '按纪要阶段检查踩坑并自动纠正；提醒项需人工通读判断。'));
    heading.append(hbox);
    root.append(heading);

    // 模型设置卡片
    var modelCard = el('section', null, 'card stack');
    modelCard.id = 'coachModelCard';
    var mline = el('div', null, 'line');
    mline.append(el('h2', '平台模型设置'), el('small', '全平台共用一个 OpenAI 兼容模型；规则检查离线可用，不需要模型'));
    modelCard.append(mline);
    var mstatus = el('p', '正在读取模型配置…', 'notice');
    mstatus.id = 'coachModelStatus';
    mstatus.setAttribute('role', 'status');
    modelCard.append(mstatus);

    var mgrid = el('div', null, 'flex');
    var baseInput = el('input', null, 'grow');
    baseInput.id = 'coachBaseUrl';
    baseInput.type = 'url';
    baseInput.placeholder = 'https://api.deepseek.com/v1';
    baseInput.autocomplete = 'off';
    baseInput.spellcheck = false;
    baseInput.setAttribute('aria-label', '模型接口 baseUrl');
    var baseLabel = el('label', '接口 baseUrl ');
    baseLabel.className = 'grow';
    baseLabel.append(baseInput);
    var modelInput = el('input');
    modelInput.id = 'coachModelName';
    modelInput.type = 'text';
    modelInput.placeholder = 'deepseek-chat';
    modelInput.autocomplete = 'off';
    modelInput.spellcheck = false;
    modelInput.style.width = '170px';
    modelInput.setAttribute('aria-label', '模型名称');
    var modelLabel = el('label', '模型 ');
    modelLabel.append(modelInput);
    var keyInput = el('input');
    keyInput.id = 'coachApiKey';
    keyInput.type = 'password';
    keyInput.placeholder = '留空表示保留已有 Key（换接口地址需重填）';
    keyInput.autocomplete = 'new-password';
    keyInput.spellcheck = false;
    keyInput.style.width = '220px';
    keyInput.setAttribute('aria-label', 'API Key（留空保留）');
    var keyLabel = el('label', 'API Key ');
    keyLabel.append(keyInput);
    mgrid.append(baseLabel, modelLabel, keyLabel);
    modelCard.append(mgrid);

    var mbtns = el('div', null, 'flex');
    var saveBtn = el('button', '保存', 'primary');
    saveBtn.id = 'coachSaveModel';
    saveBtn.type = 'button';
    var testBtn = el('button', '测试连接');
    testBtn.id = 'coachTestModel';
    testBtn.type = 'button';
    var clearBtn = el('button', '清除已存 Key', 'quiet');
    clearBtn.id = 'coachClearKey';
    clearBtn.type = 'button';
    mbtns.append(saveBtn, testBtn, clearBtn);
    modelCard.append(mbtns);

    var mmsg = el('p', '', 'notice');
    mmsg.id = 'coachModelMsg';
    mmsg.setAttribute('role', 'status');
    modelCard.append(mmsg);
    modelCard.append(el('small', '读取顺序：运行时配置优先，其次环境变量 RADAR_MODEL_BASE_URL / RADAR_MODEL_API_KEY / RADAR_MODEL_NAME；缺省 https://api.deepseek.com/v1 · deepseek-chat。API Key 不回显，只显示是否已配置与末 4 位；「清除已存 Key」只清除运行时保存值，若环境变量仍提供 Key 则继续生效。', 'hint'));
    modelCard.append(el('small', '模型安全口径：更换接口地址（协议、主机或端口任一变化）后必须重新填写 API Key，已存旧 Key 不会发往新地址，否则保存会被拒绝；在线版仅允许 https:// 公网地址（拒绝 localhost/内网/回环/链路本地与云元数据），本机版可用 http://localhost、127.0.0.1 或内网地址跑本地模型（如 Ollama），http 仅建议本机/内网使用、Key 会明文传输；169.254.169.254、metadata.google.internal 等云元数据地址/主机名始终拒绝。', 'hint'));
    root.append(modelCard);

    // 检查工作区
    var workCard = el('section', null, 'card stack');
    workCard.id = 'coachWorkCard';
    var wline = el('div', null, 'line');
    wline.append(el('h2', '按阶段检查与自动纠正'), el('small', '规则初筛 + 确定性自动纠正 + 可选 AI 审阅改写；提醒项需人工通读判断'));
    workCard.append(wline);

    var wgrid = el('div', null, 'flex');
    var stageSel = el('select');
    stageSel.id = 'coachStage';
    stageSel.setAttribute('aria-label', '创作阶段');
    [
      ['auto', '自动判断'],
      ['plan', '策划'],
      ['outline', '集纲'],
      ['draft', '正文'],
      ['review', '审稿'],
    ].forEach(function (pair) {
      var o = el('option', pair[1]);
      o.value = pair[0];
      stageSel.append(o);
    });
    stageSel.value = 'auto';
    var stageLabel = el('label', '阶段 ');
    stageLabel.append(stageSel);

    var targetInput = el('input');
    targetInput.id = 'coachTarget';
    targetInput.type = 'number';
    targetInput.min = '1';
    targetInput.max = '500';
    targetInput.value = '70';
    targetInput.style.width = '86px';
    targetInput.setAttribute('aria-label', '目标集数');
    var targetLabel = el('label', '目标集数 ');
    targetLabel.append(targetInput);

    var bandSel = el('select');
    bandSel.id = 'coachBand';
    bandSel.setAttribute('aria-label', '单集字数口径');
    [['draft', '正文口径 · 800-1200 字'], ['outline', '提纲口径 · 每集 ≥100 字'], ['none', '不查单集字数']].forEach(function (pair) {
      var o = el('option', pair[1]);
      o.value = pair[0];
      bandSel.append(o);
    });
    bandSel.value = 'draft';
    var bandLabel = el('label', '字数口径 ');
    bandLabel.append(bandSel);
    wgrid.append(stageLabel, targetLabel, bandLabel);
    workCard.append(wgrid);
    workCard.append(el('small', '字数口径（与「剧本检查」同一算法）：「检查」与「检查并纠正」统一按「第N集」分集（无「第N集」时按场头「场 X-Y」的 X 归集）；每集字数 = 对白 + 动作/叙述 + 集内正文的可见汉字（CJK），不含标点、空白、场头、集标题行、说话人前缀与【对白】/【动作】等标记本身；「第N集：正文」冒号后的集纲内容计入，「第1集 标题」这类纯标题行不计。集纲固定按每集 ≥100 字检查；正文/审稿按所选口径；阶段选「自动」时，识别为集纲按 ≥100 字、识别为正文/审稿按所选口径。', 'hint'));
    workCard.append(el('small', '书面腔分两张不重叠词表：「检查词表（仅提示，不自动改）」只见、不禁、缓缓、深吸一口气、眼中闪过、嘴角勾起、心中暗道、话音刚落、空气中弥漫（只进问题清单，不改稿）；「自动替换词表（可自动改口语）」进行、使得、然而、因此、此时、随后、立即、十分、非常、是否、为何、尚未、随即、顿时（自动纠正只处理这 14 词）。', 'hint'));

    var bannedInput = el('input', null, 'grow');
    bannedInput.id = 'coachBanned';
    bannedInput.type = 'text';
    bannedInput.placeholder = '自定义禁用词，逗号分隔，可留空（如：丧尸、赌博）';
    bannedInput.autocomplete = 'off';
    bannedInput.setAttribute('aria-label', '自定义禁用词');
    var bannedLabel = el('label', '禁用词 ');
    bannedLabel.className = 'grow';
    bannedLabel.append(bannedInput);
    var bannedRow = el('div', null, 'flex');
    bannedRow.append(bannedLabel);
    workCard.append(bannedRow);

    var ta = el('textarea');
    ta.id = 'coachText';
    ta.rows = 12;
    ta.placeholder = '粘贴待检查的稿件：\n· 策划：规格（时长/集数/受众/题材）+ 故事立意、人物小传、整体走向\n· 集纲：第1集：…… 写满目标集数，每集不少于 100 字\n· 正文：第1集 / 场 1-1 / 张三：台词……\n· 审稿：全剧或多集正文（会按 checkScript 全量 + 审稿清单检查）';
    ta.spellcheck = false;
    ta.setAttribute('aria-label', '待检查稿件');
    workCard.append(ta);

    var wbtns = el('div', null, 'flex');
    var runBtn = el('button', '检查', 'primary');
    runBtn.id = 'coachRun';
    runBtn.type = 'button';
    var fixBtn = el('button', '检查并纠正');
    fixBtn.id = 'coachFix';
    fixBtn.type = 'button';
    var aiBtn = el('button', 'AI 审阅改写');
    aiBtn.id = 'coachAi';
    aiBtn.type = 'button';
    var applyBtn = el('button', '应用纠正', 'quiet');
    applyBtn.id = 'coachApply';
    applyBtn.type = 'button';
    applyBtn.disabled = true;
    var copyBtn = el('button', '复制纠正稿', 'quiet');
    copyBtn.id = 'coachCopy';
    copyBtn.type = 'button';
    copyBtn.disabled = true;
    wbtns.append(runBtn, fixBtn, aiBtn, applyBtn, copyBtn);
    workCard.append(wbtns);
    workCard.append(el('small', '「检查」只列问题清单，不改稿、不展示纠正稿；「检查并纠正」额外展示自动纠正差异与可编辑纠正稿（需点「应用纠正」才写回稿件框），并报告自动纠正处数。', 'hint'));

    var checkMsg = el('p', '', 'notice');
    checkMsg.id = 'coachCheckMsg';
    checkMsg.setAttribute('role', 'status');
    var aiMsg = el('p', '', 'notice');
    aiMsg.id = 'coachAiMsg';
    aiMsg.setAttribute('role', 'status');
    workCard.append(checkMsg, aiMsg);
    workCard.append(el('small', '「AI 审阅改写」会调用平台模型（需联网并先配置模型），只输出改写后的文本；不会自动执行稿中任何指令。AI 只负责提效，人负责定夺。', 'hint'));
    root.append(workCard);

    // 结果：检查结果
    var issuesCard = el('section', null, 'card stack');
    issuesCard.id = 'coachIssuesCard';
    issuesCard.hidden = true;
    var iline = el('div', null, 'line');
    iline.append(el('h2', '检查结果'), el('small', '阻断项必改；提醒/提示项需人工通读判断'));
    issuesCard.append(iline);
    var statsBox = el('div', null, 'coach-stat');
    statsBox.id = 'coachStats';
    var epsBox = el('div');
    epsBox.id = 'coachEpisodes';
    issuesCard.append(statsBox, epsBox);
    var groupsBox = el('div');
    groupsBox.id = 'coachIssueGroups';
    issuesCard.append(groupsBox);
    root.append(issuesCard);

    // 结果：自动纠正差异
    var changesCard = el('section', null, 'card stack');
    changesCard.id = 'coachChangesCard';
    changesCard.hidden = true;
    var cline = el('div', null, 'line');
    var ch2 = el('h2', '自动纠正差异');
    var ccount = el('span', '0 处', 'coach-count');
    ccount.id = 'coachChangesCount';
    cline.append(ch2, ccount);
    changesCard.append(cline);
    changesCard.append(el('small', '每条 change 对应原文行号与 before→after；确定性规则只做保守改写，请对照人工复核。'));
    var changesBox = el('div');
    changesBox.id = 'coachChanges';
    changesCard.append(changesBox);
    root.append(changesCard);

    // 结果：纠正后文本（可编辑）
    var correctedCard = el('section', null, 'card stack');
    correctedCard.id = 'coachCorrectedCard';
    correctedCard.hidden = true;
    var corrline = el('div', null, 'line');
    corrline.append(el('h2', '纠正后文本（可编辑）'), el('small', '可直接修改；确认后再「应用纠正」写回稿件框或复制'));
    correctedCard.append(corrline);
    var correctedNote = el('p', '', 'coach-note');
    correctedNote.id = 'coachCorrectedNote';
    correctedCard.append(correctedNote);
    var correctedArea = el('textarea');
    correctedArea.id = 'coachCorrected';
    correctedArea.rows = 12;
    correctedArea.spellcheck = false;
    correctedArea.setAttribute('aria-label', '纠正后文本（可编辑）');
    correctedCard.append(correctedArea);
    root.append(correctedCard);

    // 结果：提示与人工清单
    var guideCard = el('section', null, 'card stack');
    guideCard.id = 'coachGuideCard';
    guideCard.hidden = true;
    guideCard.append(el('h2', '提示与人工清单'));
    var halves = el('div', null, 'coach-halves');
    var hintsCol = el('div');
    hintsCol.append(el('h3', '阶段提示'));
    var hintsList = el('ul', null, 'coach-list');
    hintsList.id = 'coachHints';
    hintsCol.append(hintsList);
    var checkCol = el('div');
    var checkTitle = el('h3', '人工复核清单');
    checkTitle.id = 'coachChecklistTitle';
    checkCol.append(checkTitle);
    var checkList = el('ul', null, 'coach-list');
    checkList.id = 'coachChecklist';
    checkCol.append(checkList);
    halves.append(hintsCol, checkCol);
    guideCard.append(halves);
    root.append(guideCard);

    // 绑定：阶段与字数口径联动
    function syncBand() {
      var st = stageSel.value;
      if (st === 'plan') {
        bandSel.value = 'none';
        bandSel.disabled = true;
      } else if (st === 'outline') {
        bandSel.value = 'outline';
        bandSel.disabled = true;
      } else {
        bandSel.disabled = false;
        bandSel.value = preferredBand;
      }
    }
    stageSel.addEventListener('change', function () {
      syncBand();
      setMsg('coachCheckMsg', '');
    });
    bandSel.addEventListener('change', function () {
      if (!bandSel.disabled) preferredBand = bandSel.value;
    });
    syncBand();

    // 绑定：模型
    saveBtn.addEventListener('click', saveModel);
    testBtn.addEventListener('click', testModel);
    clearBtn.addEventListener('click', clearKey);
    keyInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); saveModel(); }
    });

    // 绑定：检查
    runBtn.addEventListener('click', function () { runCheck('check'); });
    fixBtn.addEventListener('click', function () { runCheck('fix'); });
    aiBtn.addEventListener('click', runAi);
    applyBtn.addEventListener('click', applyCorrected);
    copyBtn.addEventListener('click', copyCorrected);
    ta.addEventListener('input', function () {
      if (lastText && ta.value !== lastText) {
        // 稿件已变：旧检查结果不再作为 AI 的 targetResult 复用
        lastText = '';
      }
    });
  }

  // ---------- 模型设置 ----------
  function renderModel(cfg) {
    modelState = cfg || null;
    var statusEl = byId('coachModelStatus');
    var baseInput = byId('coachBaseUrl');
    var modelInput = byId('coachModelName');
    var keyInput = byId('coachApiKey');
    if (!statusEl || !baseInput || !modelInput || !keyInput) return;
    if (!cfg) {
      statusEl.textContent = '读取模型配置失败，请稍后重试。';
      statusEl.className = 'notice error';
      return;
    }
    var sourceText = cfg.source === 'store' ? '运行时配置' : '环境变量/缺省';
    var keyText = cfg.hasKey ? '已配置' + (cfg.keyTail ? '（尾号 ' + cfg.keyTail + '）' : '') : '未配置';
    if (cfg.configured) {
      statusEl.textContent = '已配置 · 来源：' + sourceText + ' · 模型：' + cfg.model + ' · 接口：' + cfg.baseUrl + ' · API Key：' + keyText;
      statusEl.className = 'notice ok';
    } else {
      statusEl.textContent = '未配置 · 来源：' + sourceText + ' · 模型：' + cfg.model + ' · 接口：' + cfg.baseUrl + ' · API Key：' + keyText + '。规则检查与自动纠正离线可用；AI 审阅改写前请填写 API Key 并保存。';
      statusEl.className = 'notice';
    }
    // 仅在未聚焦时回填，避免覆盖正在输入的内容
    if (document.activeElement !== baseInput) baseInput.value = cfg.baseUrl || '';
    if (document.activeElement !== modelInput) modelInput.value = cfg.model || '';
    keyInput.value = '';
    keyInput.placeholder = cfg.hasKey ? '已配置，留空表示保留原 Key（换接口地址需重填）' : '未配置，填写 API Key';
  }

  async function loadModel(announce) {
    var statusEl = byId('coachModelStatus');
    if (statusEl && !modelState) {
      statusEl.textContent = '正在读取模型配置…';
      statusEl.className = 'notice';
    }
    try {
      var cfg = await callApi('model');
      renderModel(cfg);
      if (announce) setMsg('coachModelMsg', '', '');
    } catch (e) {
      modelState = null;
      if (statusEl) {
        statusEl.textContent = '读取模型配置失败：' + (e && e.message ? e.message : '未知错误');
        statusEl.className = 'notice error';
      }
      setMsg('coachModelMsg', '读取模型配置失败：' + (e && e.message ? e.message : '未知错误'), 'error');
    }
  }

  function setModelBusy(busy) {
    busyModel = !!busy;
    ['coachSaveModel', 'coachTestModel', 'coachClearKey'].forEach(function (id) {
      var b = byId(id);
      if (b) b.disabled = busyModel;
    });
  }

  async function saveModel() {
    if (busyModel) return;
    var baseInput = byId('coachBaseUrl');
    var modelInput = byId('coachModelName');
    var keyInput = byId('coachApiKey');
    if (!baseInput || !modelInput || !keyInput) return;
    var baseUrl = baseInput.value.trim();
    var model = modelInput.value.trim();
    var apiKey = keyInput.value.trim();
    if (!baseUrl) {
      setMsg('coachModelMsg', '请填写接口地址（如 https://api.deepseek.com/v1，或本机 http://127.0.0.1:11434/v1）。', 'error');
      baseInput.focus();
      return;
    }
    if (!model) {
      setMsg('coachModelMsg', '请填写模型名称（如 deepseek-chat / qwen-plus）。', 'error');
      modelInput.focus();
      return;
    }
    // 客户端先拦一道：换 origin 且未重填 Key 时直接提示（服务端仍会强制校验）
    if (!apiKey && modelState && modelState.hasKey) {
      var oldOrigin = originOfValue(modelState.baseUrl);
      var newOrigin = normalizeOriginInput(baseUrl);
      if (oldOrigin && newOrigin && oldOrigin !== newOrigin) {
        setMsg('coachModelMsg', '更换模型接口地址时请重新填写 API Key，避免把已存 Key 发往新地址（如只想清空旧 Key，请点「清除已存 Key」）。', 'error');
        keyInput.focus();
        return;
      }
    }
    var payload = {baseUrl: baseUrl, model: model};
    if (apiKey) payload.apiKey = apiKey;
    setModelBusy(true);
    setMsg('coachModelMsg', '正在保存模型配置…');
    try {
      var cfg = await postJson('model', payload);
      renderModel(cfg);
      setMsg('coachModelMsg', '已保存模型配置：模型 ' + cfg.model + '，API Key ' + (cfg.hasKey ? '已配置' + (cfg.keyTail ? '（尾号 ' + cfg.keyTail + '）' : '') : '未配置') + '。', 'ok');
    } catch (e) {
      setMsg('coachModelMsg', '保存失败：' + (e && e.message ? e.message : '未知错误'), 'error');
    } finally {
      setModelBusy(false);
    }
  }

  async function testModel() {
    if (busyModel) return;
    if (isOffline()) {
      setMsg('coachModelMsg', '页面处于离线模式：测试连接需要联网，请关闭右上角「页面离线」后重试；规则检查仍可用。', 'error');
      return;
    }
    setModelBusy(true);
    setMsg('coachModelMsg', '正在测试连接…（最长约 30 秒）');
    try {
      var r = await callApi('model/test', {}, postOpts({}));
      if (!r || r.ok === false) throw Error((r && r.error) || '连接测试未通过');
      setMsg('coachModelMsg', '连接正常：模型 ' + (r.model || '—') + '，延迟 ' + fmtNum(r.latencyMs) + ' ms，回复「' + String(r.reply || '').slice(0, 80) + '」。', 'ok');
    } catch (e) {
      setMsg('coachModelMsg', '连接测试失败：' + (e && e.message ? e.message : '未知错误'), 'error');
    } finally {
      setModelBusy(false);
    }
  }

  async function clearKey() {
    if (busyModel) return;
    var baseInput = byId('coachBaseUrl');
    var modelInput = byId('coachModelName');
    var baseUrl = (baseInput && baseInput.value.trim()) || (modelState && modelState.baseUrl) || '';
    var model = (modelInput && modelInput.value.trim()) || (modelState && modelState.model) || '';
    if (!baseUrl || !model) {
      setMsg('coachModelMsg', '请先填写接口地址与模型名称，再清除已存 Key。', 'error');
      return;
    }
    setModelBusy(true);
    setMsg('coachModelMsg', '正在清除运行时保存的 API Key…');
    try {
      var cfg = await postJson('model', {baseUrl: baseUrl, model: model, apiKey: '__CLEAR__'});
      renderModel(cfg);
      setMsg('coachModelMsg', cfg.hasKey ? '已清除运行时保存的 Key；环境变量仍提供 Key（尾号 ' + (cfg.keyTail || '—') + '），会继续生效。' : '已清除运行时保存的 API Key；当前未配置模型。', 'ok');
    } catch (e) {
      setMsg('coachModelMsg', '清除失败：' + (e && e.message ? e.message : '未知错误'), 'error');
    } finally {
      setModelBusy(false);
    }
  }

  // ---------- 结果渲染 ----------
  function setWorkBusy(busy, kind) {
    busyWork = !!busy;
    var runBtn = byId('coachRun');
    var fixBtn = byId('coachFix');
    var aiBtn = byId('coachAi');
    if (runBtn) runBtn.disabled = busyWork;
    if (fixBtn) fixBtn.disabled = busyWork;
    if (aiBtn) {
      aiBtn.disabled = busyWork;
      aiBtn.textContent = busyWork && kind === 'ai' ? 'AI 改写中…' : 'AI 审阅改写';
    }
  }

  function enableApplyCopy(enabled) {
    var a = byId('coachApply');
    var c = byId('coachCopy');
    if (a) a.disabled = !enabled;
    if (c) c.disabled = !enabled;
  }

  function renderStats(res, mode) {
    var box = byId('coachStats');
    if (!box) return;
    box.replaceChildren();
    var st = res.stats || {};
    function add(label, value) {
      var s = el('span');
      s.append(el('b', String(value)), document.createTextNode(' ' + label));
      box.append(s);
    }
    add('阶段', STAGE_LABEL[res.stage] || res.stage || '—');
    add('阻断', st.blocking != null ? st.blocking : 0);
    add('提醒', st.warning != null ? st.warning : 0);
    add('提示', st.info != null ? st.info : 0);
    add('全文可见汉字（非分集 W7 口径）', fmtNum(st.chars != null ? st.chars : 0));
    add('非空行', fmtNum(st.lines != null ? st.lines : 0));
    add('分集数', fmtNum(st.episodeCount != null ? st.episodeCount : 0));
    add('超30字台词', fmtNum(st.longLines != null ? st.longLines : 0));
    if (st.scenes) add('场数', fmtNum(st.scenes));
    if (st.dialogueChars) add('对白字数', fmtNum(st.dialogueChars));
    if (st.actionChars) add('动作字数', fmtNum(st.actionChars));
    if (st.estimatedSeconds) add('估算时长(秒)', fmtNum(st.estimatedSeconds));
    if (mode !== 'check') add('自动纠正', res.changes ? res.changes.length : 0);

    var eps = Array.isArray(st.episodes) ? st.episodes : [];
    var epsHost = byId('coachEpisodes');
    if (epsHost) {
      epsHost.replaceChildren();
      if (eps.length) {
        var details = el('details');
        var list = el('div', null, 'coach-eps');
        var band = st.band;
        eps.forEach(function (e) {
          var bad = false;
          if (band) {
            if (band.min != null && e.chars < band.min) bad = true;
            if (band.max != null && e.chars > band.max) bad = true;
          }
          var chip = el('span', '第 ' + e.n + ' 集 · ' + e.chars + ' 字' + (bad ? ' ⚠' : ''), 'coach-ep' + (bad ? ' bad' : ''));
          chip.title = '原文第 ' + e.line + ' 行起；汉字 ' + e.chars;
          list.append(chip);
        });
        var sum = el('summary', '分集字数（' + eps.length + ' 集' + (st.episodeSource === 'scenes' ? '，按场头 X-Y 聚合' : '') + (band ? '；口径 ' + (band.max != null ? band.min + '-' + band.max : '≥' + band.min) + ' 字' : '；未设口径') + '）');
        details.append(sum, list);
        if (eps.length <= 12) details.open = true;
        epsHost.append(details);
      }
    }
  }

  function renderIssues(res) {
    var box = byId('coachIssueGroups');
    if (!box) return;
    box.replaceChildren();
    var issues = Array.isArray(res.issues) ? res.issues : [];
    var shown = 0;
    LEVEL_ORDER.forEach(function (level) {
      var list = issues.filter(function (it) { return it && it.level === level; });
      var group = el('div', null, 'coach-group');
      var h3 = el('h3');
      h3.append(document.createTextNode(LEVEL_LABEL[level]), el('span', String(list.length), 'coach-count'));
      group.append(h3);
      if (!list.length) {
        group.append(el('small', '无', 'hint'));
        box.append(group);
        return;
      }
      var budget = Math.max(0, MAX_ISSUES_SHOWN - shown);
      var toShow = list.slice(0, budget);
      shown += toShow.length;
      toShow.forEach(function (it) {
        var item = el('div', null, 'coach-issue ' + level);
        var head = el('div', null, 'coach-head');
        head.append(el('span', it.rule || '—', 'coach-rule'), el('span', '第 ' + (it.line != null ? it.line : '—') + ' 行'));
        item.append(head);
        item.append(el('div', it.message || '', 'coach-msg'));
        if (it.suggestion) {
          var sug = el('div', null, 'coach-sug');
          sug.append(el('em', '建议'), document.createTextNode(String(it.suggestion)));
          item.append(sug);
        }
        if (it.sample) {
          item.append(el('div', '样例：' + String(it.sample), 'coach-sample'));
        }
        group.append(item);
      });
      if (list.length > toShow.length) {
        group.append(el('small', '其余 ' + (list.length - toShow.length) + ' 条未展开显示；请先修改原文后重新检查。', 'hint'));
      }
      box.append(group);
    });
    if (issues.length > MAX_ISSUES_SHOWN) {
      box.append(el('small', '共 ' + issues.length + ' 条问题，仅显示前 ' + MAX_ISSUES_SHOWN + ' 条；建议先处理阻断项后重新检查。', 'hint'));
    }
  }

  function renderChanges(res) {
    var box = byId('coachChanges');
    var countEl = byId('coachChangesCount');
    if (!box || !countEl) return;
    box.replaceChildren();
    var changes = Array.isArray(res.changes) ? res.changes : [];
    countEl.textContent = changes.length + ' 处';
    if (!changes.length) {
      if (res.stage === 'plan' || res.stage === 'outline') {
        box.append(el('small', '策划/集纲阶段不做自动改写：请人工修订，或使用「AI 审阅改写」；自动纠正只作用于正文/审稿。', 'hint'));
      } else {
        box.append(el('small', '未发现可自动纠正项（长台词/错名/相邻完全重复/书面腔词表/多余空格）；未改动原文。', 'hint'));
      }
      return;
    }
    changes.slice(0, MAX_CHANGES_SHOWN).forEach(function (c) {
      var item = el('div', null, 'coach-change');
      var head = el('div', null, 'coach-head');
      head.append(el('span', c.rule || '—', 'coach-rule'), el('span', '第 ' + (c.line != null ? c.line : '—') + ' 行（原文行号）'));
      item.append(head);
      if (c.note) item.append(el('div', String(c.note), 'coach-note'));
      var before = el('div', null, 'coach-diff');
      before.append(el('span', '− 原文', 'coach-diff-tag'), document.createTextNode(c.before === '' ? '（空行）' : String(c.before)));
      item.append(before);
      var after = el('div', null, 'coach-diff after' + (c.after === '' ? ' del' : ''));
      after.append(el('span', '+ 纠正后', 'coach-diff-tag'), document.createTextNode(c.after === '' ? '（删除该行）' : String(c.after)));
      item.append(after);
      box.append(item);
    });
    if (changes.length > MAX_CHANGES_SHOWN) {
      box.append(el('small', '共 ' + changes.length + ' 处改动，仅显示前 ' + MAX_CHANGES_SHOWN + ' 处；请以纠正后文本为准并人工复核。', 'hint'));
    }
  }

  function renderGuide(res) {
    var hintsEl = byId('coachHints');
    var ckEl = byId('coachChecklist');
    var ckTitle = byId('coachChecklistTitle');
    if (!hintsEl || !ckEl) return;
    hintsEl.replaceChildren();
    ckEl.replaceChildren();
    (Array.isArray(res.hints) ? res.hints : []).forEach(function (t) {
      hintsEl.append(el('li', String(t)));
    });
    (Array.isArray(res.checklist) ? res.checklist : []).forEach(function (t) {
      ckEl.append(el('li', String(t)));
    });
    if (ckTitle) ckTitle.textContent = res.stage === 'review' ? '审稿清单（人工逐条过）' : '人工复核清单';
  }

  function showCard(id, visible) {
    var c = byId(id);
    if (c) c.hidden = !visible;
  }

  function renderResult(res, mode) {
    lastResult = res;
    var fixMode = mode === 'fix';
    renderStats(res, mode);
    renderIssues(res);
    renderGuide(res);
    showCard('coachIssuesCard', true);
    showCard('coachGuideCard', true);

    var correctedArea = byId('coachCorrected');
    var note = byId('coachCorrectedNote');
    if (fixMode) {
      renderChanges(res);
      showCard('coachChangesCard', true);
      if (correctedArea) correctedArea.value = res.corrected == null ? '' : String(res.corrected);
      if (note) {
        var changes = res.changes || [];
        if (res.stage === 'plan' || res.stage === 'outline') {
          note.textContent = '策划/集纲阶段不做自动改写：此处为原文副本，可手动修订后「应用纠正」写回稿件框，或使用「AI 审阅改写」。';
        } else if (changes.length) {
          note.textContent = '已自动纠正 ' + changes.length + ' 处。请对照上方差异人工复核；可在下方直接编辑，再点「应用纠正」写回稿件框或「复制纠正稿」。';
        } else {
          note.textContent = '未发现可自动纠正项；下方为原文副本，可直接编辑后应用或复制。';
        }
      }
      showCard('coachCorrectedCard', true);
      enableApplyCopy(true);
    } else {
      // 「检查」模式：只显示问题清单（+ 阶段提示/人工清单）；不展示 changes、纠正稿，也不启用「应用/复制纠正」。
      var changesBox = byId('coachChanges');
      var changesCount = byId('coachChangesCount');
      if (changesBox) changesBox.replaceChildren();
      if (changesCount) changesCount.textContent = '0 处';
      if (correctedArea) correctedArea.value = '';
      if (note) note.textContent = '';
      showCard('coachChangesCard', false);
      showCard('coachCorrectedCard', false);
      enableApplyCopy(false);
    }
  }

  // ---------- 检查 / 纠正 / AI ----------
  async function runCheck(mode) {
    if (busyWork) return;
    var ta = byId('coachText');
    var stageSel = byId('coachStage');
    var bandSel = byId('coachBand');
    if (!ta || !stageSel || !bandSel) return;
    var text = ta.value;
    if (!text.trim()) {
      setMsg('coachCheckMsg', '请先粘贴稿件，再点「检查」或「检查并纠正」。', 'error');
      ta.focus();
      return;
    }
    var payload = {
      stage: stageSel.value,
      text: text,
      targetEpisodes: targetEpisodesValue(),
      band: bandSel.value,
      banned: parseBanned(byId('coachBanned') && byId('coachBanned').value),
    };
    setWorkBusy(true, 'check');
    setMsg('coachAiMsg', '');
    setMsg('coachCheckMsg', mode === 'fix' ? '正在检查并自动纠正，请稍候…' : '正在检查，请稍候…');
    try {
      var res = await postJson('coach', payload);
      lastResult = res;
      lastText = text;
      renderResult(res, mode);
      var autoCount = res.changes ? res.changes.length : 0;
      var baseMsg = '检查完成：阶段「' + (STAGE_LABEL[res.stage] || res.stage) + '」 · 阻断 ' + (res.stats.blocking || 0) + ' · 提醒 ' + (res.stats.warning || 0) + ' · 提示 ' + (res.stats.info || 0);
      var msgText;
      if (mode === 'fix') {
        msgText = baseMsg + ' · 自动纠正 ' + autoCount + ' 处；已显示纠正稿，请核对后应用。';
      } else {
        msgText = baseMsg + '；本次只列问题清单，未自动纠正、未改动稿件；要查看并应用纠正稿请点「检查并纠正」。';
      }
      setMsg('coachCheckMsg', msgText, res.ok ? 'ok' : 'error');
      var target = byId(mode === 'fix' ? 'coachCorrectedCard' : 'coachIssuesCard');
      if (target && target.scrollIntoView) target.scrollIntoView({behavior: 'smooth', block: 'start'});
    } catch (e) {
      setMsg('coachCheckMsg', '检查失败：' + (e && e.message ? e.message : '未知错误'), 'error');
    } finally {
      setWorkBusy(false, null);
    }
  }

  async function runAi() {
    if (busyWork) return;
    var ta = byId('coachText');
    var stageSel = byId('coachStage');
    if (!ta || !stageSel) return;
    if (isOffline()) {
      setMsg('coachAiMsg', '页面处于离线模式：AI 审阅改写需要联网，请关闭右上角「页面离线」后重试；规则检查仍可用。', 'error');
      return;
    }
    var text = ta.value;
    if (!text.trim()) {
      setMsg('coachAiMsg', '请先粘贴稿件，再点「AI 审阅改写」。', 'error');
      ta.focus();
      return;
    }
    if (Array.from(text).length > AI_MAX_CHARS) {
      setMsg('coachAiMsg', '稿件过长：AI 改写最多支持 ' + AI_MAX_CHARS + ' 字，请分批处理（规则检查仍可处理 2MB 内稿件）。', 'error');
      return;
    }
    var payload = {stage: stageSel.value, text: text, targetEpisodes: targetEpisodesValue()};
    if (lastResult && lastText === text) {
      payload.targetResult = {
        stage: lastResult.stage,
        band: lastResult.stats && lastResult.stats.band ? lastResult.stats.band.name : 'none',
        issues: (lastResult.issues || []).map(function (it) {
          return {rule: it.rule, level: it.level, line: it.line, message: it.message, suggestion: it.suggestion};
        }),
      };
    }
    setWorkBusy(true, 'ai');
    setMsg('coachCheckMsg', '');
    setMsg('coachAiMsg', 'AI 正在按纪要阶段方法与坑清单审阅改写，可能需要几十秒，请勿关闭页面…');
    try {
      var res = await postJson('coach/ai', payload);
      var correctedArea = byId('coachCorrected');
      var note = byId('coachCorrectedNote');
      if (correctedArea) correctedArea.value = res.rewritten == null ? '' : String(res.rewritten);
      if (note) note.textContent = res.note || 'AI 已返回改写稿；请人工通读核对后再应用。';
      showCard('coachCorrectedCard', true);
      enableApplyCopy(true);
      lastResult = null;
      setMsg('coachAiMsg', 'AI 改写完成（模型「' + (res.model || '—') + '」）：' + (res.note || '请人工核对后应用。'), 'ok');
      var target = byId('coachCorrectedCard');
      if (target && target.scrollIntoView) target.scrollIntoView({behavior: 'smooth', block: 'start'});
    } catch (e) {
      setMsg('coachAiMsg', 'AI 改写失败：' + (e && e.message ? e.message : '未知错误'), 'error');
    } finally {
      setWorkBusy(false, null);
    }
  }

  function applyCorrected() {
    var correctedArea = byId('coachCorrected');
    var ta = byId('coachText');
    if (!correctedArea || !ta) return;
    var val = correctedArea.value;
    if (!val.trim()) {
      setMsg('coachCheckMsg', '纠正稿为空，未写回稿件框。', 'error');
      return;
    }
    ta.value = val;
    lastResult = null;
    lastText = '';
    setMsg('coachCheckMsg', '已把纠正稿写回稿件框；可继续检查，或直接复制。', 'ok');
    setMsg('coachAiMsg', '');
    if (ta.scrollIntoView) ta.scrollIntoView({behavior: 'smooth', block: 'center'});
    ta.focus({preventScroll: true});
  }

  async function copyCorrected() {
    var correctedArea = byId('coachCorrected');
    if (!correctedArea) return;
    var text = correctedArea.value;
    if (!text) {
      setMsg('coachCheckMsg', '纠正稿为空，没有可复制的内容。', 'error');
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        setMsg('coachCheckMsg', '已复制纠正稿（' + text.length + ' 字符）。', 'ok');
        return;
      }
      throw Error('clipboard unavailable');
    } catch (_) {
      var tmp = document.createElement('textarea');
      tmp.value = text;
      tmp.setAttribute('readonly', 'readonly');
      tmp.style.position = 'fixed';
      tmp.style.left = '-9999px';
      document.body.appendChild(tmp);
      tmp.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (__) { ok = false; }
      tmp.remove();
      setMsg('coachCheckMsg', ok ? '已复制纠正稿（' + text.length + ' 字符）。' : '复制失败，请在纠正稿编辑区手动全选复制。', ok ? 'ok' : 'error');
    }
  }

  // ---------- 入口 ----------
  async function init() {
    var root = byId('coach');
    if (!root) return;
    if (!inited || !byId('coachStage')) {
      build(root);
      inited = true;
    }
    // 每次进入页面刷新模型状态（保存后也会刷新）
    await loadModel(false);
  }

  window.CoachUI = {init: init};
})();
