/* 红果研究台 0.6 信息架构外壳（ui-shell.js）
 *
 * 经典脚本（IIFE），加载于 ui-coach.js 之后、ui-home.js / ui-breakdown.js / ui-inspire.js 之前。
 * 职责：
 *   1. 把旧 section 归位到 4 个顶层页容器：首页 / 拆爆款 / 番茄灵感 / 我的；
 *   2. 桌面顶部导航 + 移动端底部 4 项 tab bar 的切换与 aria-pressed；
 *   3. 旧 #tabX 页签的捕获阶段重定向（含 $('tabX').click() 与旧 page() 调用）；
 *   4. 暴露 window.Shell = { go, current, currentSub, openRadar, openReport, openBook, openShelfBook, ready, ... }；
 *   5. 以 window.Shell.ready（已 resolve 的 Promise）与 'shell:ready' 事件通知后续 UI 模块 DOM 已就位。
 *
 * 约定：
 *   - Shell.current() 返回当前顶层页名字符串：'home' | 'break' | 'inspire' | 'me'；
 *     子页名用 Shell.currentSub() 获取。Shell.state 可读取 {page, breakSub, meSub} 快照。
 *   - 'shell:ready' 在初始化完成时同步派发一次，并在 DOMContentLoaded 再派发一次（供之后加载的
 *     ui-home / ui-breakdown / ui-inspire 注册监听后仍能收到）；Shell.ready 在脚本执行时即已 resolve。
 *   - 旧 page(true) 映射为 Shell.go('break','upload')；旧 page(false) 不再隐藏新页面（无害清理）。
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var PAGES = ['home', 'break', 'inspire', 'me'];
  var BREAK_SUBS = ['watch', 'upload', 'hits'];
  var ME_SUBS = ['library', 'coach', 'guide', 'more'];
  var LEGACY_TABS = {
    tabRadar: 'home',
    tabStudio: 'break/upload',
    tabTheater: 'break/watch',
    tabHits: 'break/hits',
    tabFanqie: 'inspire',
    tabCoach: 'me/coach',
    tabLibrary: 'me/library',
    tabGuide: 'me/guide',
    tabBook: 'me/more',
    tabInsight: 'me/more'
  };
  var shell = { page: 'home', breakSub: 'watch', meSub: 'library' };
  var booted = false;
  var LEGACY_SELECTOR = '#' + Object.keys(LEGACY_TABS).join(',#');

  function safe(fn, fallback) {
    try { return fn(); } catch (e) { if (fallback !== undefined) return fallback; }
  }
  function setHidden(id, hidden) {
    var el = $(id);
    if (el) el.hidden = !!hidden;
  }
  function showRoot(id, visible) { setHidden(id, !visible); }

  // ---------------------------------------------------------------------------
  // 1. 旧 section 归位（幂等；index.html 已直接摆放时为空操作）
  // ---------------------------------------------------------------------------
  function ensurePlacement() {
    var main = document.querySelector('main');
    function place(id, parentId) {
      var el = $(id), parent = $(parentId);
      if (!el || !parent) return;
      if (el.parentElement !== parent) parent.appendChild(el);
    }
    // #reports 原本在 #studio 内部，必须先移到共享报告区，再移动 #studio。
    place('reports', 'breakReports');
    place('radar', 'homeRadar');
    place('theater', 'breakWatch');
    place('studio', 'breakUpload');
    place('hits', 'breakHits');
    place('fanqie', 'fanqieWrap');
    place('libraryPage', 'meLibrary');
    place('coach', 'meCoach');
    place('guide', 'meGuide');
    place('insight', 'meMore');
    place('shelf', 'meMore');
    // #reader 原本嵌在 #shelf 内；只要已在 #meMore 内即可。
    var reader = $('reader'), more = $('meMore');
    if (reader && more && !more.contains(reader)) more.appendChild(reader);
    // #notePanel / #checkPanel 是全局浮层：保持在 main 下、不进任何 page 容器。
    if (main) {
      ['notePanel', 'checkPanel'].forEach(function (id) {
        var el = $(id);
        if (el && el.parentElement !== main) main.appendChild(el);
      });
    }
    // 旧导航若仍在 DOM 中，确保隐藏（保留 #tabX 元素供旧代码 click()）。
    var legacy = $('legacyNav');
    if (legacy) legacy.hidden = true;
  }

  // ---------------------------------------------------------------------------
  // 2. 视图切换
  // ---------------------------------------------------------------------------
  function applyView() {
    var pg = shell.page, bsub = shell.breakSub, msub = shell.meSub;
    var pageIds = { home: 'pageHome', break: 'pageBreak', inspire: 'pageInspire', me: 'pageMe' };
    PAGES.forEach(function (k) { setHidden(pageIds[k], k !== pg); });

    var breakMap = { watch: 'breakWatch', upload: 'breakUpload', hits: 'breakHits' };
    Object.keys(breakMap).forEach(function (k) { setHidden(breakMap[k], !(pg === 'break' && k === bsub)); });
    var meMap = { library: 'meLibrary', coach: 'meCoach', guide: 'meGuide', more: 'meMore' };
    Object.keys(meMap).forEach(function (k) { setHidden(meMap[k], !(pg === 'me' && k === msub)); });

    // 旧 section 根节点可见性（其内部状态与事件监听保持原样）
    showRoot('theater', pg === 'break' && bsub === 'watch');
    showRoot('studio', pg === 'break' && bsub === 'upload');
    showRoot('hits', pg === 'break' && bsub === 'hits');
    showRoot('fanqie', pg === 'inspire');
    showRoot('coach', pg === 'me' && msub === 'coach');
    showRoot('guide', pg === 'me' && msub === 'guide');
    showRoot('libraryPage', pg === 'me' && msub === 'library');
    showRoot('insight', pg === 'me' && msub === 'more');
    showRoot('shelf', pg === 'me' && msub === 'more');
    // 报告区在拆爆款页内始终存在（两个拆法共享）
    setHidden('breakReports', false);
    setHidden('reports', false);
  }

  function updatePressed() {
    var pg = shell.page;
    var navs = document.querySelectorAll('[data-nav]');
    for (var i = 0; i < navs.length; i++) navs[i].setAttribute('aria-pressed', String(navs[i].getAttribute('data-nav') === pg));
    var breaks = document.querySelectorAll('[data-break]');
    for (var j = 0; j < breaks.length; j++) breaks[j].setAttribute('aria-pressed', String(breaks[j].getAttribute('data-break') === shell.breakSub));
    var mes = document.querySelectorAll('[data-me]');
    for (var k = 0; k < mes.length; k++) mes[k].setAttribute('aria-pressed', String(mes[k].getAttribute('data-me') === shell.meSub));
    for (var id in LEGACY_TABS) {
      var t = $(id);
      if (t) t.setAttribute('aria-pressed', 'false');
    }
  }

  function pauseTheater() {
    // 离开边看边拆时暂停视频与弹幕计时（旧版由旧页签上的监听完成；旧页签已隐藏，改由 Shell 负责）。
    safe(function () {
      var st = window.TheaterUI && window.TheaterUI._state;
      if (st) {
        if (st.dmTimer) { clearInterval(st.dmTimer); st.dmTimer = null; }
        if (st.els && st.els.video && st.els.video.pause) st.els.video.pause();
      }
    });
    safe(function () { document.querySelectorAll('#theater video').forEach(function (v) { try { v.pause(); } catch (e) {} }); });
    safe(function () { var p = $('player'); if (p && !p.paused) p.pause(); });
  }

  // ---------------------------------------------------------------------------
  // 3. 懒初始化 / 旧数据加载钩子
  // ---------------------------------------------------------------------------
  function runInit(fn) {
    try {
      var r = fn();
      if (r && typeof r.then === 'function') r.catch(function () {});
    } catch (e) { /* 单个模块初始化失败不应阻断导航 */ }
  }

  function initSideEffects(page, sub) {
    if (page === 'home') {
      runInit(function () { if (window.HomeUI && window.HomeUI.refresh) return window.HomeUI.refresh(); });
      runInit(function () { if (typeof window.loadForecasts === 'function') return window.loadForecasts(); });
      return;
    }
    if (page === 'break') {
      if (sub === 'watch') {
        runInit(function () { if (window.TheaterUI && window.TheaterUI.init) return window.TheaterUI.init(); });
        runInit(function () { if (window.TheaterUI && window.TheaterUI.refresh) return window.TheaterUI.refresh(); });
      } else if (sub === 'hits') {
        runInit(function () { if (window.HitsUI && window.HitsUI.init) return window.HitsUI.init(); });
      }
      return;
    }
    if (page === 'inspire') {
      runInit(function () { if (window.FanqieUI && window.FanqieUI.init) return window.FanqieUI.init(); });
      runInit(function () { if (window.InspireUI && window.InspireUI.init) return window.InspireUI.init(); });
      // 若在 InspireUI 就绪前调用过 openBook，这里补开一次。
      var pending = window.__pendingBookId;
      if (pending && window.InspireUI && typeof window.InspireUI.openBook === 'function') {
        window.__pendingBookId = null;
        runInit(function () { return window.InspireUI.openBook(pending); });
      }
      return;
    }
    if (page === 'me') {
      if (sub === 'library') {
        runInit(function () { if (typeof window.renderLibrary === 'function') return window.renderLibrary(); });
      } else if (sub === 'coach') {
        runInit(function () { if (window.CoachUI && window.CoachUI.init) return window.CoachUI.init(); });
      } else if (sub === 'guide') {
        runInit(function () { if (typeof window.guideRules === 'function') return window.guideRules(); });
      } else if (sub === 'more') {
        runInit(function () { if (typeof window.library === 'function') return window.library(); });
        runInit(function () { if (typeof window.loadInsight === 'function') return window.loadInsight(); });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 4. 导航
  // ---------------------------------------------------------------------------
  function normalizeRoute(page, sub) {
    page = String(page == null ? '' : page);
    if (PAGES.indexOf(page) < 0) page = 'home';
    if (page === 'break') return { page: page, sub: BREAK_SUBS.indexOf(sub) >= 0 ? sub : 'watch' };
    if (page === 'me') return { page: page, sub: ME_SUBS.indexOf(sub) >= 0 ? sub : 'library' };
    return { page: page, sub: null };
  }

  function go(page, sub) {
    var route = normalizeRoute(page, sub);
    var leavingWatch = shell.page === 'break' && shell.breakSub === 'watch' &&
      (route.page !== 'break' || route.sub !== 'watch');
    if (leavingWatch) pauseTheater();

    shell.page = route.page;
    if (route.page === 'break') shell.breakSub = route.sub;
    if (route.page === 'me') shell.meSub = route.sub;

    if (route.page === 'home') {
      // 默认进入首页时收起雷达；openRadar() 会在 go('home') 后立即展开。
      setHidden('homeRadar', true);
    }

    applyView();
    updatePressed();
    initSideEffects(route.page, route.sub);
    try { window.scrollTo(0, 0); } catch (e) {}
    return route.page;
  }

  // 完整数据雷达（收在首页 #homeRadar）
  function openRadar() {
    go('home');
    setHidden('homeRadar', false);
    var radar = $('radar');
    if (radar) radar.hidden = false;
    safe(function () {
      if (typeof window.loadRadar === 'function') window.loadRadar();
      else if (typeof window.load === 'function') window.load();
    });
    requestAnimationFrame(function () {
      // 雷达由隐藏变可见后，按真实宽度重绘对比图 / 走势图 / 榜单。
      safe(function () { if (typeof window.renderCompare === 'function') window.renderCompare(); });
      safe(function () { if (typeof window.renderRows === 'function') window.renderRows(); });
      safe(function () { (radar || $('homeRadar')).scrollIntoView({ block: 'start' }); });
    });
    return true;
  }

  function ensureReportOption(id, title) {
    // 尝试同步内联脚本里的 state.reports 与 #reportSelect（state 是内联脚本的全局词法绑定）。
    try {
      if (typeof state !== 'undefined' && state && Array.isArray(state.reports)) {
        if (!state.reports.some(function (x) { return x && x.id === id; })) state.reports.unshift({ id: id, title: title || '报告' });
        if (typeof reportOptions === 'function') { reportOptions(id); return; }
      }
    } catch (e) {}
    try {
      var sel = $('reportSelect');
      if (!sel) return;
      var exists = Array.prototype.some.call(sel.options, function (o) { return o.value === id; });
      if (!exists) sel.add(new Option(title || '报告', id));
      sel.value = id;
      sel.disabled = false;
    } catch (e) {}
  }

  function scrollReports() {
    var r = $('reports');
    if (!r) return;
    setHidden('breakReports', false);
    r.hidden = false;
    requestAnimationFrame(function () {
      safe(function () { r.scrollIntoView({ block: 'start' }); });
    });
  }

  function fetchReport(id) {
    if (typeof window.api === 'function') return window.api('report', { id: id });
    return fetch('/api/report?id=' + encodeURIComponent(id), { cache: 'no-store' }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || data.error) throw Error((data && data.error) || ('读取报告失败 ' + res.status));
        return data;
      });
    });
  }

  // 从任意入口（剧本库「打开」、旧 tab 等）打开一份拆解/研究/学习报告。
  function openReport(id) {
    if (!id) return Promise.resolve(false);
    var sub = shell.breakSub === 'upload' ? 'upload' : 'watch';
    go('break', sub);
    setHidden('breakReports', false);
    setHidden('reports', false);
    return fetchReport(id).then(function (data) {
      ensureReportOption(data.id || id, data.title);
      var shown = false;
      try {
        if (typeof window.showReport === 'function') { window.showReport(data); shown = true; }
      } catch (e) { shown = false; }
      if (!shown) {
        var report = $('report');
        if (report) report.textContent = data.markdown || '（报告内容为空）';
        try {
          ['srt', 'md'].forEach(function (format) {
            var a = $(format);
            if (a) { a.hidden = false; a.href = '/api/report?id=' + encodeURIComponent(data.id || id) + '&format=' + format; }
          });
          if (data.jobLog && data.jobLog.length) {
            var jh = $('jobHistory');
            if (jh) jh.hidden = false;
            if (typeof window.renderJob === 'function') window.renderJob({ steps: data.jobLog }, 'jobHistoryList');
          }
        } catch (e2) {}
      }
      // showReport 存在时已填充 #report；兜底再确保一次。
      var reportEl = $('report');
      if (reportEl && !reportEl.textContent && data.markdown) reportEl.textContent = data.markdown;
      scrollReports();
      return true;
    }).catch(function (e) {
      try { if (typeof window.msg === 'function') window.msg('reportMsg', (e && e.message) || '读取报告失败，请稍后重试', 'error'); } catch (e2) {}
      scrollReports();
      return false;
    });
  }

  function dispatchInspireOpen(id) {
    try {
      window.dispatchEvent(new CustomEvent('inspire:open', { detail: { id: id } }));
    } catch (e) {
      try { window.dispatchEvent(new Event('inspire:open')); } catch (e2) {}
    }
  }

  // 打开番茄灵感里的改编项目 / 书：优先交给 ui-inspire 的 openBook。
  function openBook(id) {
    if (!id) return Promise.resolve(false);
    go('inspire');
    var ui = window.InspireUI;
    if (ui && typeof ui.openBook === 'function') {
      try {
        var r = ui.openBook(id);
        if (r && typeof r.then === 'function') return r.then(function () { return true; }, function () { return false; });
        return Promise.resolve(true);
      } catch (e) {
        return Promise.resolve(false);
      }
    }
    window.__pendingBookId = id;
    dispatchInspireOpen(id);
    return Promise.resolve(false);
  }

  // 从剧本库「打开」一本小说台本：进入「我的 → 更多工具」并打开 #shelf / #reader。
  function openShelfBook(id, opts) {
    if (!id) return Promise.resolve(false);
    go('me', 'more');
    return Promise.resolve()
      .then(function () { if (typeof window.library === 'function') return window.library(); })
      .catch(function () {})
      .then(function () {
        if (typeof window.chooseBook === 'function') return window.chooseBook(id);
      })
      .then(function () {
        // 旧行为：已解析完成的书直接进入跟读解析。
        if (opts && opts.done) {
          try { reading = true; } catch (e) {}
          try { if (typeof window.readChapter === 'function') return window.readChapter(); } catch (e) {}
        }
      })
      .catch(function () {})
      .then(function () {
        var reader = $('reader');
        if (reader) {
          reader.hidden = false;
          requestAnimationFrame(function () { safe(function () { reader.scrollIntoView({ block: 'start' }); }); });
        }
        return true;
      });
  }

  // ---------------------------------------------------------------------------
  // 5. 兼容旧入口：page()、旧 #tabX 点击、品牌回首页、子切换按钮
  // ---------------------------------------------------------------------------
  function installLegacyPage() {
    var legacyPage = window.page;
    try {
      window.page = function (studio) {
        // 旧 page(true)：进入搜剧拆剧 → 拆爆款 / 上传视频后拆
        if (studio === true || studio === 1) { go('break', 'upload'); return undefined; }
        // 旧 page(false)：原本显示热度雷达；新信息架构下不再隐藏新页面，仅做无害清理。
        // 如仍在内联脚本作用域中，保留原函数引用避免被误删。
        void legacyPage;
        return undefined;
      };
    } catch (e) {
      try {
        Object.defineProperty(window, 'page', {
          configurable: true,
          writable: true,
          value: function (studio) { if (studio === true || studio === 1) go('break', 'upload'); }
        });
      } catch (e2) {}
    }
  }

  function routeFromLegacy(id) {
    var target = LEGACY_TABS[id];
    if (!target) return false;
    var parts = target.split('/');
    go(parts[0], parts[1]);
    return true;
  }

  function onLegacyClickCapture(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var btn = t.closest(LEGACY_SELECTOR);
    if (!btn) return;
    // 旧 onclick 已在元素上绑定；捕获阶段拦截，阻止旧处理器/其他监听执行。
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    routeFromLegacy(btn.id);
  }

  function bindNavigation() {
    // 顶部导航 + 底部 tab bar + 品牌
    [].forEach.call(document.querySelectorAll('[data-nav]'), function (btn) {
      btn.addEventListener('click', function () { go(btn.getAttribute('data-nav')); });
    });
    var brand = $('brandHome');
    if (brand) brand.addEventListener('click', function (e) { e.preventDefault(); go('home'); });
    // 拆爆款子切换
    [].forEach.call(document.querySelectorAll('[data-break]'), function (btn) {
      btn.addEventListener('click', function () { go('break', btn.getAttribute('data-break')); });
    });
    // 我的子切换
    [].forEach.call(document.querySelectorAll('[data-me]'), function (btn) {
      btn.addEventListener('click', function () { go('me', btn.getAttribute('data-me')); });
    });
    // 旧页签重定向：捕获阶段，兼容用户点击与 $('tabX').click() 程序触发。
    document.addEventListener('click', onLegacyClickCapture, true);
  }

  // 初始路由：兼容 /studio、/theater 与简单 hash。
  function initialRoute() {
    var path = String(location.pathname || '').replace(/\/+$/, '');
    var hash = String(location.hash || '').replace(/^#\/?/, '');
    if (/\/studio$/.test(path) || hash === 'studio' || hash === 'break/upload') return { page: 'break', sub: 'upload' };
    if (/\/theater$/.test(path) || hash === 'theater' || hash === 'break/watch') return { page: 'break', sub: 'watch' };
    if (hash === 'break' || hash === 'break/hits') return { page: 'break', sub: hash === 'break/hits' ? 'hits' : 'watch' };
    if (hash === 'inspire' || hash === 'fanqie') return { page: 'inspire', sub: null };
    if (hash === 'me/coach') return { page: 'me', sub: 'coach' };
    if (hash === 'me/guide') return { page: 'me', sub: 'guide' };
    if (hash === 'me/more' || hash === 'book' || hash === 'insight') return { page: 'me', sub: 'more' };
    if (hash === 'me') return { page: 'me', sub: 'library' };
    if (hash === 'home' || hash === 'radar') return { page: 'home', sub: null };
    return { page: 'home', sub: null };
  }

  function fireReady() {
    try { window.dispatchEvent(new CustomEvent('shell:ready')); } catch (e) {
      try { window.dispatchEvent(new Event('shell:ready')); } catch (e2) {}
    }
  }

  // 若在 ui-inspire 就绪前就调用了 openBook / 番茄「生成改编」按钮，DOM 就绪后补开一次。
  function handlePendingAfterLoad() {
    var pending = window.__pendingBookId;
    if (!pending) return;
    if (window.InspireUI && typeof window.InspireUI.openBook === 'function') {
      window.__pendingBookId = null;
      runInit(function () { return window.InspireUI.openBook(pending); });
    } else {
      dispatchInspireOpen(pending);
    }
  }

  // ---------------------------------------------------------------------------
  // 6. 启动
  // ---------------------------------------------------------------------------
  function boot() {
    if (booted) return;
    booted = true;
    ensurePlacement();
    installLegacyPage();
    bindNavigation();

    var route = initialRoute();
    go(route.page, route.sub);

    // 启动兜底：若旧内联 page()/UI 初始化在 Shell 之前把旧 section 的 hidden 改乱，纠正一次。
    applyView();
    updatePressed();

    try { document.documentElement.setAttribute('data-shell-ready', '1'); } catch (e) {}
  }

  // 对外 API（先挂 Shell，再 boot，保证其它脚本/测试能取到 ready）
  var Shell = {
    ready: Promise.resolve(),
    go: go,
    current: function () { return shell.page; },
    currentSub: function () { return shell.page === 'break' ? shell.breakSub : shell.page === 'me' ? shell.meSub : null; },
    openRadar: openRadar,
    openReport: openReport,
    openBook: openBook,
    openShelfBook: openShelfBook,
    consumePendingBook: function () { var id = window.__pendingBookId || null; window.__pendingBookId = null; return id; },
    refresh: function () { applyView(); updatePressed(); },
    _state: shell
  };
  try {
    Object.defineProperty(Shell, 'state', {
      enumerable: true,
      get: function () { return { page: shell.page, breakSub: shell.breakSub, meSub: shell.meSub }; }
    });
  } catch (e) { Shell.state = { page: 'home', breakSub: 'watch', meSub: 'library' }; }
  window.Shell = Shell;

  boot();

  // 初始化完成即派发一次；DOMContentLoaded 再派发一次，供之后加载的 UI 模块捕获。
  fireReady();
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', function () { fireReady(); handlePendingAfterLoad(); }, { once: true });
  } else {
    setTimeout(function () { fireReady(); handlePendingAfterLoad(); }, 0);
  }
})();
