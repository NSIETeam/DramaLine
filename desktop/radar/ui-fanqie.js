/* 番茄书城：公开榜单 / 公开目录 / 公开免费章节试读 + 导入书架。
 * Classic script; exposes window.FanqieUI = {init}. Uses only the workbench
 * globals ($, node, msg, url, api, post, offline, local, num, short) and the
 * existing /api/fanqieRank/* + /api/fanqieText + /api/books + /api/job routes.
 * Never writes untrusted text through innerHTML; the only innerHTML assignment
 * is the static skeleton below (no data interpolated). */
(function () {
  'use strict';

  var ui = {
    built: false,
    categories: null,
    gender: 'male',
    category: '',
    page: 1,
    list: null,
    loadingList: false,
    listSeq: 0,
    book: null,        // rank item of the book currently shown
    detail: null,      // /api/fanqieRank/book payload
    detailSeq: 0,
    view: 'list',      // list | detail | reader
    n: 0,
    chapterSeq: 0,
    importing: false,
    imported: new Map(), // fanqie bookId -> shelf bookKey (this page session)
  };

  var GENDER_LABEL = {male: '男频', female: '女频'};

  var CSS = [
    '#fanqie .fq-list{display:flex;flex-direction:column}',
    '#fanqie .fq-row{display:grid;grid-template-columns:46px minmax(0,1fr) 92px 82px;gap:12px;align-items:start;padding:14px 6px;border-bottom:1px solid #eee}',
    '#fanqie .fq-row:last-child{border-bottom:0}',
    '#fanqie .fq-rank-no{font:700 19px/1.5 "Songti SC","STSong","SimSun",serif;color:var(--sub);padding-top:1px}',
    '#fanqie .fq-row:nth-child(-n+3) .fq-rank-no{color:var(--ink)}',
    '#fanqie .fq-booklink{border:0;background:transparent;padding:0;min-height:0;font-family:inherit;font-size:16px;font-weight:700;line-height:1.6;text-align:left;justify-content:flex-start;color:var(--ink);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:4px;overflow-wrap:anywhere}',
    '#fanqie .fq-booklink:hover{background:transparent;color:#000;text-decoration-thickness:2px}',
    '#fanqie .fq-rowsub{font-size:12px;color:var(--sub);margin-top:2px}',
    '#fanqie .fq-tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}',
    '#fanqie .fq-tag{font-size:11px;line-height:1.6;padding:1px 7px;border:1px solid var(--line);border-radius:3px;color:var(--sub);background:#fafafa;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;min-width:0}',
    '#fanqie .fq-tagbox{display:flex;flex-wrap:wrap;gap:3px;margin-top:6px;min-width:0}',
    '#fanqie .fq-tagbox .fq-tags{margin-top:0;width:100%}',
    '#fanqie .fq-tagsrc{font-size:11px;line-height:1.6;color:var(--sub);width:100%;margin-top:1px}',
    '#fanqie .fq-cpnote{font-size:11px;line-height:1.7;color:var(--sub);width:100%;overflow-wrap:anywhere}',
    '#fanqie .fq-detailhead .fq-tagbox{flex:1 1 100%;margin-top:0}',
    '#fanqie .fq-rowstat{display:flex;flex-direction:column;align-items:flex-end;gap:1px;padding-top:3px;font-variant-numeric:tabular-nums}',
    '#fanqie .fq-rowstat b{font-size:15px;font-weight:650;white-space:nowrap}',
    '#fanqie .fq-rowstat small{font-size:11px;color:var(--sub)}',
    '#fanqie .fq-detailhead{display:flex;flex-wrap:wrap;align-items:baseline;gap:10px}',
    '#fanqie .fq-detailhead h2{font:800 24px/1.5 "Songti SC","STSong","SimSun",serif;letter-spacing:.02em}',
    '#fanqie .fq-metarow{display:flex;flex-wrap:wrap;gap:6px 18px;color:var(--sub);font-size:13px;margin:10px 0 0}',
    '#fanqie .fq-statrow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;border-block:1px solid var(--line);padding:12px 0;margin:16px 0 4px}',
    '#fanqie .fq-kv{display:flex;flex-direction:column;gap:2px}',
    '#fanqie .fq-kv small{color:var(--sub);font-size:12px}',
    '#fanqie .fq-kv b{font-size:19px;line-height:1.5}',
    '#fanqie .fq-abstract{white-space:pre-wrap;line-height:1.9;color:#222;font-size:14px;margin:8px 0 18px;padding:12px 14px;background:#fafafa;border-left:3px solid var(--ink);border-radius:0 3px 3px 0;overflow-wrap:anywhere}',
    '#fanqie h3{font-size:15px;margin:20px 0 6px}',
    '#fanqie .fq-hint{font-size:12px;color:var(--sub);margin:4px 0 8px;line-height:1.7}',
    '#fanqie .fq-chapters{max-height:330px;overflow:auto;border:1px solid var(--line);border-radius:3px;padding:6px;display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:2px 8px;background:#fff}',
    '#fanqie .fq-chbtn{border:0;background:transparent;padding:7px 8px;min-height:36px;font-size:13px;font-weight:400;justify-content:space-between;text-align:left;gap:8px;border-radius:3px;color:var(--ink)}',
    '#fanqie .fq-chbtn:hover:not(:disabled){background:#eee}',
    '#fanqie .fq-chbtn span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
    '#fanqie .fq-chbtn:disabled{opacity:.5;cursor:not-allowed;text-decoration:line-through}',
    '#fanqie .fq-lock{flex:none;font-size:11px;border:1px solid var(--line);border-radius:3px;padding:0 5px;color:var(--sub);background:#f5f5f5}',
    '#fanqie .fq-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:18px}',
    '#fanqie .fq-planbtn{font-weight:700;letter-spacing:.02em}',
    '#fanqie .fq-importbox{margin-top:14px;border-top:1px dashed var(--line);padding-top:14px;display:flex;flex-direction:column;gap:8px;align-items:flex-start}',
    '#fanqie .fq-consent{display:flex;align-items:flex-start;gap:8px;font-size:13px;cursor:pointer;line-height:1.6}',
    '#fanqie .fq-consent input{width:16px;height:16px;flex:none;margin-top:2px}',
    '#fanqie .fq-importbox .fq-hint{margin:0}',
    '#fanqie .fq-reader-head{margin:10px 0 6px;text-align:center}',
    '#fanqie .fq-reader-head h2{font:800 24px/1.5 "Songti SC","STSong","SimSun",serif;letter-spacing:.02em}',
    '#fanqie .fq-reader-head p{margin-top:4px;color:var(--sub);font-size:12px}',
    '#fanqie .fq-reader{max-width:760px;margin:18px auto 8px;font-family:"Songti SC","STSong","SimSun",serif;font-size:19px;line-height:2.05;color:#1a1a1a;letter-spacing:.01em;overflow-wrap:anywhere}',
    '#fanqie .fq-reader p{margin:0 0 1.05em;text-indent:2em;color:#1a1a1a;font-size:inherit}',
    '#fanqie .fq-reader .fq-empty-note{text-indent:0;text-align:center;color:var(--sub);font-family:inherit}',
    '#fanqie .fq-reader-tools{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin:22px 0 10px;padding-top:16px;border-top:1px solid var(--line)}',
    '#fanqie .fq-reader-note{display:block;text-align:center;margin-top:4px;line-height:1.8}',
    '#fanqie .fq-center{justify-content:center}',
    '#fanqie .fq-pager{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;margin-top:14px}',
    '#fanqie .fq-ranknote{display:block;margin-top:12px;line-height:1.8}',
    '@media(max-width:680px){#fanqie .fq-row{grid-template-columns:34px minmax(0,1fr) 74px 64px;gap:8px;padding:12px 2px}#fanqie .fq-booklink{font-size:15px}#fanqie .fq-rowstat b{font-size:13px}#fanqie .fq-rank-no{font-size:16px}#fanqie .fq-statrow{grid-template-columns:1fr 1fr;gap:8px}#fanqie .fq-chapters{grid-template-columns:1fr}#fanqie .fq-reader{font-size:18px;line-height:2}#fanqie .fq-detailhead h2,#fanqie .fq-reader-head h2{font-size:21px}}',
  ].join('\n');

  // Static skeleton only. No book/rank/API text ever goes through innerHTML.
  var SKELETON = [
    '<div class="heading"><h1>番茄书城</h1><p>官网公开榜单与公开免费章节试读：字形按校验映射解码，仅展示通过校验的正文；仅用于研究，不等于全文授权。</p></div>',
    '<section class="card" id="fqRankCard">',
    '  <div class="line"><h2>番茄榜单</h2><div class="flex">',
    '    <div class="period" role="group" aria-label="频道"><button type="button" id="fqGenderMale" aria-pressed="true">男频</button><button type="button" id="fqGenderFemale" aria-pressed="false">女频</button></div>',
    '    <select id="fqCategorySelect" aria-label="榜单分类"></select>',
    '    <button type="button" id="fqRefreshBtn">刷新榜单</button>',
    '  </div></div>',
    '  <p id="fqRankStatus" class="notice" role="status"></p>',
    '  <div id="fqRankList" class="fq-list"></div>',
    '  <div id="fqPager" class="fq-pager" hidden><button type="button" id="fqPagerPrev">上一页</button><span id="fqPagerInfo" class="small"></span><button type="button" id="fqPagerNext">下一页</button></div>',
    '  <small id="fqRankNote" class="fq-ranknote"></small>',
    '</section>',
    '<section class="card" id="fqDetailCard" hidden>',
    '  <div class="line"><button type="button" id="fqDetailBack" class="quiet">← 返回榜单</button><small class="small">公开目录 · 锁定章节不可读</small></div>',
    '  <div id="fqDetailBody"></div>',
    '  <p id="fqDetailMsg" class="notice" role="status"></p>',
    '</section>',
    '<section class="card" id="fqReaderCard" hidden>',
    '  <div class="line"><button type="button" id="fqReaderBack" class="quiet">← 返回目录</button><small class="small">仅公开免费章节</small></div>',
    '  <div class="fq-reader-head"><h2 id="fqReaderTitle"></h2><p id="fqReaderMeta"></p></div>',
    '  <p id="fqReaderMsg" class="notice" role="status"></p>',
    '  <div id="fqReaderText" class="fq-reader"></div>',
    '  <div class="fq-reader-tools"><button type="button" id="fqReaderPrev">上一章</button><button type="button" id="fqReaderNext">下一章</button><button type="button" id="fqReaderBack2">回目录</button><button type="button" id="fqReaderPlan" class="primary">用这本书做策划 →</button><button type="button" id="fqReaderShelf">边读边拆（去书架）</button></div>',
    '  <small id="fqReaderNote" class="fq-reader-note">口径：仅公开免费章节；字体已解码；不等于全文。锁定章节不可读；图文混排、字体变更或未通过校验的章节会失败关闭并统一提示「不在公开免费范围或字体格式已变化」，不展示未校验文本。阅读数据仅用于研究。</small>',
    '</section>',
  ].join('\n');

  function say(id, text, type) {
    var el = typeof id === 'string' ? $(id) : id;
    if (!el) return;
    el.textContent = text || '';
    el.className = 'notice ' + (type || '');
  }

  function scrollTop(el) {
    try { if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({block: 'start'}); } catch (e) {}
  }

  function humanError(e, fallback) {
    var m = e && e.message ? e.message : (fallback || '请求失败，请稍后重试。');
    if (m === '请先关闭页面离线') return '已开启页面离线：请关闭「页面离线」后再读取榜单与目录；当前已打开的详情/阅读器内，已缓存章节仍可直接阅读（刷新页面后离线无法重新进入详情）。';
    if (/不在公开免费范围|字体格式/.test(m)) return '该章节不在公开免费范围或字体格式已变化；为避免展示未校验内容，本章不显示。';
    return m;
  }

  function stateBlock(title, text, actions) {
    var box = node('div', null, 'empty');
    box.append(node('h3', title), node('p', text));
    if (actions && actions.length) {
      var bar = node('div', null, 'flex fq-center');
      actions.forEach(function (a) {
        var btn = node('button', a.label, a.primary ? 'primary' : '');
        btn.type = 'button';
        btn.onclick = a.onclick;
        bar.append(btn);
      });
      box.append(bar);
    }
    return box;
  }

  function injectStyle() {
    if ($('fanqieUiStyle')) return;
    var style = document.createElement('style');
    style.id = 'fanqieUiStyle';
    style.textContent = CSS;
    document.head.append(style);
  }

  function build() {
    var root = $('fanqie');
    if (!root || $('fqRankCard')) return;
    injectStyle();
    root.innerHTML = SKELETON;
    $('fqGenderMale').onclick = function () { setGender('male'); };
    $('fqGenderFemale').onclick = function () { setGender('female'); };
    $('fqCategorySelect').onchange = function (e) {
      ui.category = e.target.value;
      ui.page = 1;
      loadList();
    };
    $('fqRefreshBtn').onclick = function () { retryLoad(); };
    $('fqPagerPrev').onclick = function () { if (ui.page > 1) { ui.page--; loadList(); } };
    $('fqPagerNext').onclick = function () {
      var pages = ui.list ? ui.list.pages : 0;
      if (ui.page < pages) { ui.page++; loadList(); }
    };
    $('fqDetailBack').onclick = function () { showView('list'); };
    $('fqReaderBack').onclick = function () { showView(ui.detail ? 'detail' : 'list'); };
    $('fqReaderBack2').onclick = function () { showView(ui.detail ? 'detail' : 'list'); };
    $('fqReaderShelf').onclick = function () { goShelfForBook(); };
    var readerPlan = $('fqReaderPlan');
    if (readerPlan) readerPlan.onclick = function () { planBook(ui.book && ui.book.id); };
    var off = $('offline');
    if (off) off.addEventListener('change', function () { updateImportControls(); });
    syncListControls();
  }

  function showView(view) {
    ui.view = view;
    $('fqRankCard').hidden = view !== 'list';
    $('fqDetailCard').hidden = view !== 'detail';
    $('fqReaderCard').hidden = view !== 'reader';
    scrollTop($('fanqie'));
  }

  function syncListControls() {
    var btn = $('fqRefreshBtn');
    if (btn) { btn.disabled = ui.loadingList; btn.textContent = ui.loadingList ? '读取中…' : '刷新榜单'; }
    var cat = $('fqCategorySelect');
    if (cat) cat.disabled = ui.loadingList || !ui.categories;
    var male = $('fqGenderMale'), female = $('fqGenderFemale');
    if (male) male.setAttribute('aria-pressed', String(ui.gender === 'male'));
    if (female) female.setAttribute('aria-pressed', String(ui.gender === 'female'));
    var prev = $('fqPagerPrev'), next = $('fqPagerNext');
    var pages = ui.list ? ui.list.pages : 0;
    if (prev) prev.disabled = ui.loadingList || !ui.list || ui.page <= 1;
    if (next) next.disabled = ui.loadingList || !ui.list || ui.page >= pages;
  }

  function fillCategories() {
    var sel = $('fqCategorySelect');
    if (!sel) return;
    var list = (ui.categories && ui.categories[ui.gender]) || [];
    var current = ui.category;
    sel.replaceChildren();
    list.forEach(function (c) { sel.add(new Option(c.name, c.id)); });
    if (current && list.some(function (c) { return c.id === current; })) {
      sel.value = current;
    } else {
      ui.category = list.length ? list[0].id : '';
      if (ui.category) sel.value = ui.category;
    }
    sel.disabled = ui.loadingList || !list.length;
  }

  async function loadCategories() {
    say('fqRankStatus', '正在读取榜单分类…');
    syncListControls();
    try {
      var data = await api('fanqieRank/categories', local());
      ui.categories = {
        male: Array.isArray(data.male) ? data.male : [],
        female: Array.isArray(data.female) ? data.female : [],
      };
      fillCategories();
      return true;
    } catch (e) {
      renderRankError(humanError(e, '榜单分类读取失败，请稍后重试。'));
      return false;
    }
  }

  async function retryLoad() {
    if (!ui.categories) {
      var ok = await loadCategories();
      if (!ok) return;
    }
    if (!ui.category) fillCategories();
    if (!ui.category) { renderRankError('暂无可用的榜单分类，请稍后重试。'); return; }
    await loadList();
  }

  function setGender(gender) {
    if (!GENDER_LABEL[gender] || gender === ui.gender) return;
    ui.gender = gender;
    ui.page = 1;
    ui.list = null;
    ui.category = '';
    syncListControls();
    (async function () {
      if (!ui.categories) {
        var ok = await loadCategories();
        if (!ok) return;
      }
      fillCategories();
      if (ui.category) await loadList();
    })();
  }

  function renderRankError(message) {
    ui.loadingList = false;
    ui.list = null;
    var root = $('fqRankList');
    if (root) {
      root.replaceChildren();
      root.append(stateBlock('暂未取得榜单', message, [{label: '重试', primary: true, onclick: function () { retryLoad(); }}]));
    }
    if ($('fqPager')) $('fqPager').hidden = true;
    if ($('fqRankNote')) $('fqRankNote').textContent = '';
    say('fqRankStatus', '');
    syncListControls();
  }

  // 标签/CP 说明都只是简介启发式提取，不是番茄官网题材标签；在列表和详情统一标注来源。
  function tagsBlock(tags, cpNote) {
    var hasTags = !!(tags && tags.length), hasCp = !!cpNote;
    if (!hasTags && !hasCp) return null;
    var box = node('div', null, 'fq-tagbox');
    if (hasTags) {
      var row = node('div', null, 'fq-tags');
      tags.forEach(function (t) {
        var chip = node('span', t, 'fq-tag');
        chip.title = t + ' · 简介启发式标签（自动提取，非官网，可能不全或误提）';
        row.append(chip);
      });
      box.append(row);
    }
    if (hasCp) {
      var cp = node('div', null, 'fq-cpnote');
      cp.textContent = 'CP / 角色组合（简介）：' + cpNote;
      cp.title = '来自简介的角色组合描述，不是题材标签，未经官网核对';
      box.append(cp);
    }
    var src = node('div', null, 'fq-tagsrc');
    src.textContent = '简介标签（自动提取，非官网）';
    src.title = '标签与 CP 说明由榜单简介文本启发式提取，可能不全或误提；不是番茄官网题材标签';
    box.append(src);
    return box;
  }

  function rankRow(b, data) {
    var row = node('div', null, 'fq-row');
    row.append(node('div', String(b.rank == null ? '' : b.rank).padStart(2, '0'), 'fq-rank-no'));
    var main = node('div', null, 'fq-rowmain');
    var link = node('button', b.name || '（未命名）', 'fq-booklink');
    link.type = 'button';
    link.title = '查看《' + (b.name || '') + '》的公开目录与公开免费章节';
    link.onclick = function () { openDetail(b); };
    main.append(link);
    var sub = [b.author || '佚名', data.categoryName || ''].filter(Boolean).join(' · ');
    main.append(node('div', sub, 'fq-rowsub'));
    var tagBox = tagsBlock(b.tags, b.cpNote);
    if (tagBox) main.append(tagBox);
    row.append(main);
    var rc = node('div', null, 'fq-rowstat');
    rc.append(node('b', b.readCount == null ? '—' : short(b.readCount)), node('small', '阅读数'));
    rc.title = b.readCount == null ? '榜单未提供阅读数' : '阅读数（榜单 read_count）：' + num(b.readCount);
    row.append(rc);
    var wc = node('div', null, 'fq-rowstat');
    wc.append(node('b', b.wordNumber == null ? '—' : short(b.wordNumber)), node('small', '字数'));
    wc.title = b.wordNumber == null ? '榜单未提供字数' : '字数（wordNumber）：' + num(b.wordNumber) + ' 字';
    row.append(wc);
    return row;
  }

  function renderList(data) {
    ui.list = data;
    ui.page = data.page || 1;
    if (data.category) ui.category = data.category;
    var sel = $('fqCategorySelect');
    if (sel && ui.category && sel.value !== ui.category && Array.from(sel.options).some(function (o) { return o.value === ui.category; })) sel.value = ui.category;
    var root = $('fqRankList');
    root.replaceChildren();
    if (!data.books || !data.books.length) {
      root.append(stateBlock('暂无榜单数据', '该分类当前没有符合条件的榜单条目，可切换分类、切换频道或稍后刷新。', [{label: '刷新榜单', onclick: function () { loadList(); }}]));
    } else {
      data.books.forEach(function (b) { root.append(rankRow(b, data)); });
    }
    var pages = data.pages || 0;
    $('fqPager').hidden = pages <= 1;
    $('fqPagerInfo').textContent = '第 ' + (data.page || 1) + ' / ' + Math.max(1, pages) + ' 页 · 共 ' + (data.total == null ? data.books.length : data.total) + ' 条';
    $('fqRankNote').textContent = GENDER_LABEL[data.gender] + ' · ' + data.categoryName + ' · ' + data.rankName + ' · 共 ' + (data.total == null ? data.books.length : data.total) + ' 本。阅读数取榜单 read_count（官网榜单页显示为「在读」，不是实时在读人数）；字数为 wordNumber；本工具最多展示前 100 名（官网 total 为 100，但接口在第 100 名之后仍会返回条目，本工具硬截到前 100）。标签与 CP 说明由简介启发式自动提取，非官网标签，可能不全或误提。';
    var notes = [];
    if (data.source === 'page') notes.push('榜单接口暂不可用，已退回官网首屏（仅前 10 本，无法翻页）。');
    if (data.unknownGlyphs) notes.push('有 ' + data.unknownGlyphs + ' 个私用区字形未能解码，已保留原字符，未编造。');
    say('fqRankStatus', notes.join(' '), '');
    syncListControls();
  }

  async function loadList() {
    if (!ui.category) { renderRankError('暂未取得榜单分类，请稍后重试。'); return; }
    if (offline()) {
      renderRankError('已开启页面离线：请关闭「页面离线」后再读取榜单与目录；当前已打开的详情/阅读器内，已缓存章节仍可直接阅读（刷新页面后离线无法重新进入详情）。');
      return;
    }
    var seq = ++ui.listSeq;
    ui.loadingList = true;
    syncListControls();
    say('fqRankStatus', '正在读取榜单…');
    var root = $('fqRankList');
    root.replaceChildren(node('p', '正在读取公开榜单…', 'empty'));
    $('fqPager').hidden = true;
    $('fqRankNote').textContent = '';
    try {
      var data = await api('fanqieRank/list', {gender: ui.gender, category: ui.category, page: ui.page, size: 20, ...local()});
      if (seq !== ui.listSeq) return;
      ui.loadingList = false;
      renderList(data);
    } catch (e) {
      if (seq !== ui.listSeq) return;
      ui.loadingList = false;
      renderRankError(humanError(e, '榜单读取失败，请稍后重试。'));
    }
  }

  // ---- detail -------------------------------------------------------------

  async function openDetail(book) {
    if (!book || !book.id) return;
    ui.book = book;
    ui.detail = null;
    var seq = ++ui.detailSeq;
    showView('detail');
    var body = $('fqDetailBody');
    body.replaceChildren(node('p', '正在读取公开目录（仅官网公开书页）…', 'empty'));
    say('fqDetailMsg', '');
    try {
      var d = await api('fanqieRank/book', {id: book.id, ...local()});
      if (seq !== ui.detailSeq || ui.view !== 'detail' || ui.book !== book) return;
      ui.detail = d;
      setBookCtx(book, d);
      renderDetail();
    } catch (e) {
      if (seq !== ui.detailSeq || ui.view !== 'detail' || ui.book !== book) return;
      renderDetailError(humanError(e, '目录读取失败，请稍后重试。'));
    }
  }

  function renderDetailError(message) {
    var body = $('fqDetailBody');
    body.replaceChildren();
    body.append(stateBlock('目录读取失败', message, [
      {label: '重试', primary: true, onclick: function () { if (ui.book) openDetail(ui.book); }},
      {label: '返回榜单', onclick: function () { showView('list'); }},
    ]));
    say('fqDetailMsg', '');
  }

  function renderDetail() {
    var d = ui.detail, b = ui.book;
    if (!d || !b) return;
    var body = $('fqDetailBody');
    body.replaceChildren();
    var free = d.chapters.filter(function (c) { return !c.locked; });

    var head = node('div', null, 'fq-detailhead');
    head.append(node('h2', d.title || b.name || '（未命名）'));
    // 详情优先用 /book 返回的简介标签（来自官网书页简介），缺失时回退榜单条目。
    var tags = (d.tags && d.tags.length ? d.tags : b.tags) || [];
    var cpNote = d.cpNote || b.cpNote || '';
    var tagBox = tagsBlock(tags, cpNote);
    if (tagBox) head.append(tagBox);
    body.append(head);

    var meta = node('div', null, 'fq-metarow');
    meta.append(node('span', '作者：' + (d.author || b.author || '—')));
    meta.append(node('span', '分类：' + (d.category || '—')));
    meta.append(node('span', '目录：' + d.chapters.length + ' 章 · 公开可读 ' + free.length + ' 章'));
    body.append(meta);

    var stats = node('div', null, 'fq-statrow');
    function kv(label, value, title) {
      var el = node('div', null, 'fq-kv');
      var v = node('b', value);
      if (title) v.title = title;
      el.append(node('small', label), v);
      return el;
    }
    stats.append(
      kv(d.metric || '阅读数（readCount）', d.value == null ? '—' : num(d.value), '官网公开书页 readCount；统计周期未公开，不是实时在读人数'),
      kv('榜单阅读数（read_count）', b.readCount == null ? '—' : short(b.readCount), b.readCount == null ? '' : num(b.readCount)),
      kv('字数（wordNumber）', b.wordNumber == null ? '—' : short(b.wordNumber) + ' 字', b.wordNumber == null ? '' : num(b.wordNumber) + ' 字')
    );
    body.append(stats);

    body.append(node('h3', '简介'));
    body.append(node('p', (b.abstract || '').trim() || '榜单未提供简介。', 'fq-abstract'));
    body.append(node('p', '标签说明：标签与 CP 说明由简介文本启发式提取（自动提取，非官网标签），可能不全或误提；以简介原文为准。', 'fq-hint'));

    body.append(node('h3', '章节目录'));
    body.append(node('p', '仅公开免费章节可读；锁定章节不可读（已标注「锁定」）。', 'fq-hint'));
    var chapters = node('div', null, 'fq-chapters');
    d.chapters.forEach(function (c) {
      var btn = node('button', null, 'fq-chbtn');
      btn.type = 'button';
      btn.append(node('span', c.title || ('第' + (c.n + 1) + '章')));
      if (c.locked) {
        btn.disabled = true;
        btn.append(node('small', '锁定', 'fq-lock'));
        btn.title = '锁定章节不可读';
        btn.setAttribute('aria-label', (c.title || ('第' + (c.n + 1) + '章')) + '（锁定，不可读）');
      } else {
        btn.title = '阅读本章公开正文';
        btn.onclick = function () { openReader(c.n); };
      }
      chapters.append(btn);
    });
    if (!d.chapters.length) chapters.append(node('p', '公开目录为空。', 'empty'));
    body.append(chapters);

    var actions = node('div', null, 'fq-actions');
    var start = node('button', '开始阅读');
    start.type = 'button';
    start.id = 'fqStartRead';
    start.disabled = !free.length;
    start.onclick = function () {
      var first = d.chapters.find(function (c) { return !c.locked; });
      if (first) openReader(first.n);
    };
    // 最小接线：把当前书交给「番茄灵感」工作流做策划（人工修改 → 集纲 → 正文）。
    var planBtn = node('button', '用这本书做策划 →', 'primary fq-planbtn');
    planBtn.type = 'button';
    planBtn.id = 'fqPlanBook';
    planBtn.title = '把《' + (d.title || b.name || '') + '》交给番茄灵感工作流：AI 生成策划/集纲/正文，每一步由你修改确认';
    planBtn.onclick = function () { planBook(b && b.id); };
    actions.append(start, planBtn);
    body.append(actions);
    if (!free.length) {
      body.append(node('p', '该目录暂无可读的公开免费章节（可能为图文混排或已锁定）：可阅读锁定前的公开章，或换一本；AI 改编只读取公开免费章节。', 'fq-hint'));
    }

    var box = node('div', null, 'fq-importbox');
    var label = node('label', null, 'fq-consent');
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'fqImportConsent';
    cb.onchange = updateImportControls;
    label.append(cb, node('span', '我确认仅将官网公开免费章节用于研究，且我有权使用这些内容'));
    box.append(label);
    var imp = node('button', null, 'fq-importbtn');
    imp.type = 'button';
    imp.id = 'fqImportBook';
    imp.onclick = importToShelf;
    box.append(imp);
    var hint = node('p', null, 'fq-hint');
    hint.id = 'fqImportHint';
    box.append(hint);
    body.append(box);

    updateImportControls();
    say('fqDetailMsg', '');
  }

  function updateImportControls() {
    var btn = $('fqImportBook');
    if (!btn) return;
    var d = ui.detail;
    var free = d ? d.chapters.filter(function (c) { return !c.locked; }).length : 0;
    var cb = $('fqImportConsent');
    var consent = !!(cb && cb.checked);
    var off = offline();
    btn.disabled = ui.importing || off || !free || !consent;
    btn.textContent = ui.importing ? '正在导入…' : '导入前 20 章到书架（边读边拆）';
    if (cb) cb.disabled = ui.importing || off;
    var hint = $('fqImportHint');
    if (hint) {
      hint.textContent = off
        ? '已开启页面离线：关闭「页面离线」后可导入公开章节。'
        : !free
          ? '该目录暂无可读的公开免费章节，无法导入。'
          : !consent
            ? '导入前请先勾选上方确认：仅将官网公开免费章节用于研究，且有权使用。'
            : '仅尝试导入前 20 章范围内的公开免费章节，锁定章节自动跳过；逐章校验可见正文与字体后才入库，不读取登录/付费内容。';
    }
  }

  async function pollJob(jobId) {
    var deadline = Date.now() + 180000;
    for (;;) {
      if (Date.now() > deadline) throw new Error('导入等待超时，请稍后到「小说拆本」查看书架。');
      var job = await api('job', {id: jobId});
      if (job && job.status !== 'running') return job;
      var steps = job && Array.isArray(job.steps) ? job.steps : [];
      var last = steps[steps.length - 1];
      if (last && ui.book) {
        var done = steps.filter(function (s) { return s.status === 'done' && s.name !== '读取目录'; }).length;
        var text = '正在导入《' + (ui.book.name || '') + '》：' + last.name + (last.detail ? ' · ' + last.detail : '') + (done ? '（已核验 ' + done + ' 章）' : '');
        say('fqDetailMsg', text);
      }
      await new Promise(function (resolve) { setTimeout(resolve, 700); });
    }
  }

  async function importToShelf() {
    var book = ui.book, detail = ui.detail;
    if (!book || !detail || ui.importing) return;
    if (offline()) { say('fqDetailMsg', '已开启页面离线：请关闭「页面离线」后再导入。', 'error'); return; }
    var cb = $('fqImportConsent');
    if (!cb || !cb.checked) { say('fqDetailMsg', '请先勾选确认：仅将官网公开免费章节用于研究，且有权使用。', 'error'); return; }
    var free = detail.chapters.filter(function (c) { return !c.locked; });
    if (!free.length) { say('fqDetailMsg', '该目录暂无可读的公开免费章节，无法导入。', 'error'); return; }
    ui.importing = true;
    updateImportControls();
    say('fqDetailMsg', '正在导入前 20 章中的公开免费章节（逐章校验可见正文与字体）…');
    try {
      var started = await api('fanqieText', {id: book.id, authorized: 1, start: 0, count: 20, ...local()}, post);
      var job = await pollJob(started.jobId);
      if (job.status !== 'done' || !job.bookKey) throw new Error(job.error || '导入未完成，请稍后重试。');
      ui.imported.set(book.id, job.bookKey);
      var summary = '已导入 ' + job.fetched + ' 章到书架' +
        (job.skippedLocked ? '，跳过锁定 ' + job.skippedLocked + ' 章' : '') +
        (job.missing ? '，未取得 ' + job.missing + ' 章（可按原范围重试）' : '') + '。';
      if (ui.view === 'detail' && ui.book === book) {
        say('fqDetailMsg', summary + '正在打开「小说拆本」…', 'ok');
        setTimeout(function () {
          if (ui.view === 'detail' && ui.book === book) openInShelf(job.bookKey);
        }, 1100);
      } else if (ui.view === 'reader') {
        say('fqDetailMsg', summary, 'ok');
        say('fqReaderMsg', summary + '可点「边读边拆（去书架）」。', 'ok');
      } else {
        say('fqDetailMsg', summary, 'ok');
      }
    } catch (e) {
      var m = e && e.message ? e.message : '导入失败，请稍后重试。';
      if (/请先关闭页面离线/.test(m)) m = '已开启页面离线：请关闭「页面离线」后再导入。';
      say('fqDetailMsg', m, 'error');
    } finally {
      ui.importing = false;
      updateImportControls();
    }
  }

  // Jump to 小说拆本 and select the shelf book, opening its reader (边读边拆).
  async function openInShelf(bookKey) {
    if (!bookKey) return false;
    var tab = $('tabBook');
    if (tab) tab.click();
    var sel = $('library');
    for (var i = 0; i < 30; i++) {
      if (sel && Array.from(sel.options).some(function (o) { return o.value === bookKey; })) {
        sel.value = bookKey;
        sel.dispatchEvent(new Event('change'));
        setTimeout(function () { scrollTop($('reader')); }, 220);
        return true;
      }
      await new Promise(function (resolve) { setTimeout(resolve, 120); });
    }
    try { msg('bookMsg', '已导入书架，但未在列表中找到该书；请点「刷新列表」后再选择。', 'error'); } catch (e) {}
    return false;
  }

  // ---- 番茄灵感接线：记录当前书并交给工作流 --------------------------------
  // 只负责把当前书 id / 上下文交给 window.InspireUI；不改变列表、阅读、导入逻辑。
  function setBookCtx(book, detail) {
    if (!book || !book.id) return;
    var ctx = {
      bookId: String(book.id),
      title: (detail && detail.title) || book.name || book.title || '',
      author: (detail && detail.author) || book.author || '',
      category: (detail && detail.category) || book.category || '',
      value: detail && detail.value != null ? detail.value : null,
      freeChapters: detail && detail.chapters ? detail.chapters.filter(function (c) { return !c.locked; }).length : null,
      at: Date.now(),
    };
    window.__fanqieCtx = ctx;
    try { window.dispatchEvent(new CustomEvent('fanqie:book', { detail: ctx })); } catch (e) {}
  }

  function planBook(bookId) {
    var id = String(bookId || (window.__fanqieCtx && window.__fanqieCtx.bookId) || '').trim();
    if (!/^\d{8,22}$/.test(id)) {
      say('fqDetailMsg', '书号无效，请重新选择书籍。', 'error');
      return false;
    }
    var prev = window.__fanqieCtx;
    var ctx = prev && String(prev.bookId) === id
      ? prev
      : { bookId: id, title: (ui.detail && ui.detail.title) || (ui.book && ui.book.name) || '', at: Date.now() };
    window.__fanqieCtx = ctx;
    try { window.dispatchEvent(new CustomEvent('fanqie:book', { detail: ctx })); } catch (e) {}
    // 若当前不在番茄灵感页，先切过去（通常已在）。
    if (window.Shell && typeof window.Shell.current === 'function' && window.Shell.current() !== 'inspire' && typeof window.Shell.go === 'function') {
      window.Shell.go('inspire');
    }
    if (window.InspireUI && typeof window.InspireUI.openBook === 'function') {
      try {
        var p = window.InspireUI.openBook(id);
        if (p && typeof p.then === 'function') p.catch(function () {});
      } catch (e) {}
    } else {
      // 回退：把书号挂到全局，等 Shell / InspireUI 就绪后读取。
      window.__pendingBookId = id;
      try { window.dispatchEvent(new CustomEvent('inspire:open', { detail: { id: id } })); } catch (e) {}
      if (window.Shell && typeof window.Shell.go === 'function') window.Shell.go('inspire');
      else { var tab = $('tabFanqie'); if (tab) tab.click(); }
    }
    // 滚动到工作流区域（书详情在页面上方，按钮点击后直接进入参数/步骤）。
    setTimeout(function () {
      var el = $('inspireFlow');
      if (el && typeof el.scrollIntoView === 'function') {
        try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { el.scrollIntoView(); }
      }
    }, 100);
    return true;
  }

  // ---- reader -------------------------------------------------------------

  function renderReaderError(message, n) {
    var textEl = $('fqReaderText');
    textEl.replaceChildren();
    textEl.append(stateBlock('本章暂不可读', message, [
      {label: '重试', primary: true, onclick: function () { openReader(n); }},
      {label: '回目录', onclick: function () { showView(ui.detail ? 'detail' : 'list'); }},
    ]));
    $('fqReaderPrev').disabled = true;
    $('fqReaderNext').disabled = true;
    $('fqReaderShelf').disabled = true;
    var total = ui.detail ? ui.detail.chapters.length : (ui.chapter ? ui.chapter.total : 0);
    $('fqReaderMeta').textContent = '第 ' + (n + 1) + ' / ' + (total || '?') + ' 章';
    say('fqReaderMsg', '');
  }

  function renderReader(r) {
    var d = ui.detail;
    $('fqReaderTitle').textContent = r.title || ('第' + (r.n + 1) + '章');
    $('fqReaderMeta').textContent = '第 ' + (r.n + 1) + ' / ' + r.total + ' 章 · 本章 ' + num(r.chars) + ' 字' + (r.cached ? ' · 本机缓存' : '');
    var textEl = $('fqReaderText');
    textEl.replaceChildren();
    var paras = String(r.text || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!paras.length) {
      textEl.append(node('p', '（本章暂无正文）', 'fq-empty-note'));
    } else {
      paras.forEach(function (p) { textEl.append(node('p', p)); });
    }
    var nextLocked = r.next != null && d && d.chapters && d.chapters[r.next] && d.chapters[r.next].locked;
    $('fqReaderPrev').disabled = r.prev == null;
    $('fqReaderNext').disabled = r.next == null || nextLocked;
    $('fqReaderPrev').onclick = function () { if (r.prev != null) openReader(r.prev); };
    $('fqReaderNext').onclick = function () { if (r.next != null && !nextLocked) openReader(r.next); };
    $('fqReaderShelf').disabled = false;
    var hint = '';
    if (nextLocked) hint = '下一章（第 ' + (r.next + 1) + ' 章）为锁定章节，仅公开免费章节可读。';
    else if (r.next == null) hint = '已到目录最后一章；后续如有更新或锁定章节，不在公开免费范围。';
    say('fqReaderMsg', hint, '');
  }

  async function openReader(n) {
    var d = ui.detail, b = ui.book;
    if (!d || !b) { showView('list'); return; }
    var idx = Number(n);
    var target = d.chapters[idx];
    if (!Number.isInteger(idx) || idx < 0 || idx >= d.chapters.length) {
      showView('reader');
      renderReaderError('章节序号超出公开目录范围。', Number.isFinite(idx) ? idx : 0);
      return;
    }
    ui.n = idx;
    var seq = ++ui.chapterSeq;
    showView('reader');
    scrollTop($('fqReaderCard'));
    $('fqReaderTitle').textContent = target.title || ('第' + (idx + 1) + '章');
    $('fqReaderMeta').textContent = '第 ' + (idx + 1) + ' / ' + d.chapters.length + ' 章';
    $('fqReaderText').replaceChildren();
    $('fqReaderPrev').disabled = true;
    $('fqReaderNext').disabled = true;
    $('fqReaderShelf').disabled = true;
    if (target.locked) {
      renderReaderError('该章节为锁定章节，不在公开免费范围，不可读；请选择未标注「锁定」的章节。', idx);
      return;
    }
    say('fqReaderMsg', '正在读取并校验公开正文（每次只取一章；未通过校验不展示）…');
    try {
      var r = await api('fanqieRank/chapter', {id: b.id, n: idx, ...local()});
      if (seq !== ui.chapterSeq || ui.view !== 'reader') return;
      ui.chapter = r;
      renderReader(r);
    } catch (e) {
      if (seq !== ui.chapterSeq || ui.view !== 'reader') return;
      ui.chapter = null;
      renderReaderError(humanError(e, '公开章节读取失败，请稍后重试。'), idx);
    }
  }

  async function goShelfForBook() {
    var b = ui.book;
    if (!b) return;
    if (ui.imported.has(b.id)) {
      var ok = await openInShelf(ui.imported.get(b.id));
      if (ok) return;
    }
    try {
      var data = await api('books');
      var list = data && Array.isArray(data.books) ? data.books : [];
      var hit = list.find(function (x) { return x && x.provenance && x.provenance.fanqieId === b.id; });
      if (hit) { await openInShelf(hit.id); return; }
      say('fqReaderMsg', '尚未导入书架：请先回目录点「导入前 20 章到书架（边读边拆）」，完成后再点「边读边拆（去书架）」。', 'error');
    } catch (e) {
      say('fqReaderMsg', humanError(e, '读取书架失败，请稍后重试。'), 'error');
    }
  }

  // ---- init ---------------------------------------------------------------

  async function init() {
    try {
      if (!ui.built) {
        build();
        ui.built = true;
      }
      if (!ui.categories) {
        var ok = await loadCategories();
        if (!ok) return;
      } else if (!$('fqCategorySelect').options.length) {
        fillCategories();
      }
      if (!ui.list && !ui.loadingList && ui.category) await loadList();
    } catch (e) {
      renderRankError(humanError(e, '番茄书城初始化失败，请稍后重试。'));
    }
  }

  window.FanqieUI = {init: init};
})();
