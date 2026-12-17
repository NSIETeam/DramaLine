/* 爆款短剧库 + 爆款逻辑页面（经典脚本，定义 window.HitsUI）。
 * 依赖主页面全局：$、node、msg、url、api、post、offline、local、num、short、state。
 * 所有 markdown 均通过 DOM API 构建，不使用 innerHTML，链接只允许 http(s)。
 */
(function () {
  'use strict';

  var KIND_LABEL = {breakdown: '爆款拆解', script: '剧本试读', method: '写法方法论', rank: '榜单数据', opensource: '开源剧本', index: '索引'};
  var KIND_OPTIONS = [
    ['breakdown', '爆款拆解'],
    ['script', '剧本试读'],
    ['method', '写法方法论'],
    ['rank', '榜单数据'],
    ['opensource', '开源剧本'],
  ];
  var PAGE_LIMIT = 20;

  var view = {
    mounted: false,
    mode: 'list',
    q: '',
    kind: '',
    tag: '',
    offset: 0,
    total: 0,
    counts: {},
    tags: [],
    items: [],
    listLoaded: false,
    listSeq: 0,
    listScroll: 0,
    currentId: '',
    logic: null,
    logicLoaded: false,
    logicLoading: false,
    learnBusy: false,
  };
  var el = {};

  function byId(id) {
    return document.getElementById(id);
  }

  function mk(tag, text, cls) {
    var e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }

  function setMsg(id, text, type) {
    var e = byId(id);
    if (!e) return;
    e.textContent = text || '';
    e.className = 'notice' + (type ? ' ' + type : '');
  }

  function numText(n) {
    return typeof num === 'function' ? num(n) : String(n);
  }

  function shortText(n) {
    return typeof short === 'function' ? short(n) : String(n);
  }

  function isOffline() {
    try {
      return typeof offline === 'function' && offline();
    } catch (e) {
      return false;
    }
  }

  function ensureStyle() {
    if (byId('hitsStyle')) return;
    var style = document.createElement('style');
    style.id = 'hitsStyle';
    style.textContent = [
      '#hits .hits-item{padding:16px 20px;border-top:1px solid var(--ink);margin-bottom:12px;cursor:pointer;transition:background .15s}',
      '#hits .hits-item:hover{background:#fafafa}',
      '#hits .hits-itemhead{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}',
      '#hits .hits-title{font:700 17px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;letter-spacing:.01em;text-align:left;justify-content:flex-start;border:0;background:none;padding:0;min-height:0;color:var(--ink);cursor:pointer;white-space:normal;overflow-wrap:anywhere}',
      '#hits .hits-title:hover{text-decoration:underline;background:none}',
      '#hits .hits-kind{flex:none;background:#111;color:#fff;font-size:11px;padding:3px 8px;margin-top:3px;border-radius:3px;letter-spacing:.02em}',
      '#hits .hits-sub{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px;color:var(--sub);font-size:12px}',
      '#hits .hits-excerpt{margin:8px 0 10px;font-size:13.5px;line-height:1.8;color:#333;overflow-wrap:anywhere}',
      '#hits .hits-tags{display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
      '#hits .hits-tag{border:1px solid #ccc;background:#fff;border-radius:20px;padding:3px 10px;min-height:26px;font-size:12px;font-weight:500;color:#333;cursor:pointer;line-height:1.4}',
      '#hits .hits-tag:hover{background:#eee}',
      '#hits .hits-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap}',
      '#hits .hits-foot small{color:var(--sub)}',
      '#hits .hits-read{border:0;background:none;padding:2px 0;min-height:28px;color:var(--ink);font-weight:600;font-size:13px}',
      '#hits .hits-read:hover{background:none;text-decoration:underline}',
      '#hits .hits-pager{margin:4px 0 24px;gap:12px}',
      '#hits .hits-pager button{min-width:88px}',
      '#hits .hits-empty{padding:34px 20px;text-align:center;background:#fafafa}',
      '#hits .hits-empty h3{color:var(--ink);margin-bottom:6px}',
      '#hits .hits-reader{padding:24px 28px;margin-bottom:20px;border-top:2px solid var(--ink)}',
      '#hits .hits-reader h1{font:800 30px/1.45 "Songti SC","STSong","SimSun",serif;letter-spacing:.02em;margin:0 0 6px;overflow-wrap:anywhere}',
      '#hits .hits-reader-meta{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;color:var(--sub);font-size:12.5px;margin:10px 0 4px}',
      '#hits .hits-reader-meta .badge{background:#111;color:#fff}',
      '#hits .hits-file{color:#777;font-size:11.5px;flex-basis:100%;overflow-wrap:anywhere}',
      '#hits .hits-backrow{margin-bottom:12px}',
      '#hits .hits-md{font-size:14.5px;line-height:1.9;overflow-wrap:anywhere}',
      '#hits .hits-md h2{font:800 27px/1.45 "Songti SC","STSong","SimSun",serif;letter-spacing:.02em;margin:0 0 12px}',
      '#hits .hits-md h3{font:700 20px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;margin:26px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--line)}',
      '#hits .hits-md h4{font-size:16.5px;line-height:1.55;margin:18px 0 8px}',
      '#hits .hits-md h5{font-size:14.5px;line-height:1.55;margin:14px 0 6px;color:#222}',
      '#hits .hits-md p{margin:10px 0;white-space:pre-wrap}',
      '#hits .hits-md ul,#hits .hits-md ol{margin:8px 0;padding-left:24px}',
      '#hits .hits-md li{margin:5px 0;white-space:pre-wrap}',
      '#hits .hits-md li>input.hits-check{width:15px;height:15px;margin:0 7px 0 0;vertical-align:-2px;accent-color:#111}',
      '#hits .hits-md blockquote{margin:12px 0;padding:9px 14px;border-left:3px solid #111;background:#fafafa;color:#333;white-space:pre-wrap;font-size:13.5px;line-height:1.85}',
      '#hits .hits-md a{color:var(--ink);text-decoration:underline;text-underline-offset:2px}',
      '#hits .hits-md code{background:#f2f2f2;padding:1px 5px;border-radius:3px;font-size:.92em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}',
      '#hits .hits-md pre,#hits .hits-raw{background:#fafafa;border:1px solid var(--line);border-radius:3px;padding:12px 14px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.75 ui-monospace,SFMono-Regular,Menlo,monospace;margin:12px 0;max-height:75vh}',
      '#hits .hits-md hr{border:0;border-top:1px solid var(--line);margin:18px 0}',
      '#hits .hits-md .tablewrap{overflow-x:auto;margin:12px -4px}',
      '#hits .hits-md table{border-collapse:collapse;width:100%;font-size:13px;white-space:normal;text-align:left}',
      '#hits .hits-md th,#hits .hits-md td{padding:8px 10px;border-bottom:1px solid #e6e6e6;vertical-align:top;text-align:left}',
      '#hits .hits-md th{background:#f5f5f5;font-weight:600;font-size:12.5px;white-space:nowrap}',
      '#hits .hits-md tr:last-child td{border-bottom:0}',
      '#hits .hits-learnrow input{flex:1;min-width:200px}',
      '#hits .hits-learnrow select{flex:none}',
      '#hits .hits-learnactions{margin-top:8px}',
      '#hits .hits-learn-result{border-top:2px solid var(--ink);margin-top:16px;padding-top:14px}',
      '#hits .hits-learn-result .hits-md{margin-top:10px}',
      '#hits .hits-logic-head{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}',
      '#hits .hits-note{color:var(--sub);font-size:12px;margin-top:6px}',
      '@media(max-width:620px){#hits .hits-item{padding:14px 14px}#hits .hits-reader{padding:16px 12px}#hits .hits-title{font-size:16px}#hits .hits-reader h1{font-size:24px}#hits .hits-md h2{font-size:23px}#hits .hits-md h3{font-size:18px}#hits .hits-learnrow input{min-width:100%;flex:1 1 100%}#hits .hits-learnrow select{flex:1}}',
    ].join('\n');
    document.head.append(style);
  }

  // -------------------------------------------------------------------------
  // 安全 markdown 渲染：只创建 DOM 节点，不拼接 HTML；链接仅限 http(s)
  // -------------------------------------------------------------------------
  function inlineNodes(text) {
    var out = [];
    var src = String(text == null ? '' : text);
    var re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|~~([^~]+)~~/g;
    var last = 0;
    var m;
    function pushText(t) {
      if (t) out.push(document.createTextNode(t));
    }
    while ((m = re.exec(src))) {
      pushText(src.slice(last, m.index));
      if (m[1] != null) {
        var strong = mk('strong');
        var boldInner = inlineNodes(m[1]);
        for (var i = 0; i < boldInner.length; i++) strong.append(boldInner[i]);
        out.push(strong);
      } else if (m[2] != null) {
        out.push(mk('code', m[2]));
      } else if (m[3] != null) {
        var label = m[3];
        var href = m[4];
        if (/^https?:\/\//i.test(href)) {
          var a = mk('a', label);
          a.href = href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          out.push(a);
        } else {
          var inner = inlineNodes(label);
          for (var j = 0; j < inner.length; j++) out.push(inner[j]);
        }
      } else if (m[5] != null) {
        out.push(mk('del', m[5]));
      }
      last = re.lastIndex;
    }
    pushText(src.slice(last));
    return out;
  }

  function appendInline(parent, text) {
    var nodes = inlineNodes(text);
    for (var i = 0; i < nodes.length; i++) parent.append(nodes[i]);
  }

  function splitTableRow(row) {
    var t = String(row).trim();
    if (t.charAt(0) === '|') t = t.slice(1);
    if (t.charAt(t.length - 1) === '|') t = t.slice(0, -1);
    return t.split('|').map(function (c) { return c.trim(); });
  }

  function renderMarkdown(md, options) {
    options = options || {};
    var frag = document.createDocumentFragment();
    var lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
    var i = 0;
    var skippedH1 = false;
    var LIST_RE = /^(\s*)([-*+]|\d+[.)、])\s+(.*)$/;
    var BLOCK_RE = /^(#{1,6}\s|```|>|\||\s*([-*+]|\d+[.)、])\s+)/;
    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();
      if (!trimmed) {
        i++;
        continue;
      }
      // 代码块
      if (/^```/.test(trimmed)) {
        i++;
        var codeLines = [];
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        var pre = mk('pre', null, 'hits-code');
        pre.append(mk('code', codeLines.join('\n')));
        frag.append(pre);
        continue;
      }
      // 标题
      var hm = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
      if (hm) {
        var level = hm[1].length;
        if (options.skipFirstH1 && !skippedH1 && level === 1) {
          skippedH1 = true;
          i++;
          continue;
        }
        var tag = level === 1 ? 'h2' : level === 2 ? 'h3' : level === 3 ? 'h4' : 'h5';
        var h = mk(tag);
        appendInline(h, hm[2]);
        frag.append(h);
        i++;
        continue;
      }
      // 分隔线
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        frag.append(mk('hr'));
        i++;
        continue;
      }
      // 表格
      if (/^\|/.test(trimmed) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
        var rows = [splitTableRow(lines[i])];
        i += 2;
        while (i < lines.length && /^\|/.test(lines[i].trim())) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        var wrap = mk('div', null, 'tablewrap');
        var table = mk('table');
        var thead = table.createTHead();
        var htr = thead.insertRow();
        for (var c = 0; c < rows[0].length; c++) {
          var th = document.createElement('th');
          appendInline(th, rows[0][c]);
          htr.append(th);
        }
        var tbody = table.createTBody();
        for (var r = 1; r < rows.length; r++) {
          var tr = tbody.insertRow();
          for (var c2 = 0; c2 < rows[0].length; c2++) {
            var td = tr.insertCell();
            appendInline(td, rows[r][c2] == null ? '' : rows[r][c2]);
          }
        }
        wrap.append(table);
        frag.append(wrap);
        continue;
      }
      // 引用
      if (/^>/.test(trimmed)) {
        var quoteLines = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        var bq = mk('blockquote');
        for (var q = 0; q < quoteLines.length; q++) {
          if (q) bq.append(document.createTextNode('\n'));
          appendInline(bq, quoteLines[q]);
        }
        frag.append(bq);
        continue;
      }
      // 列表（含任务清单）
      if (LIST_RE.test(line)) {
        var ordered = /\d/.test(LIST_RE.exec(line)[2]);
        var list = mk(ordered ? 'ol' : 'ul');
        while (i < lines.length) {
          var lm = LIST_RE.exec(lines[i]);
          if (!lm) break;
          var isOrd = /\d/.test(lm[2]);
          if (isOrd !== ordered) break;
          var content = lm[3];
          var li = mk('li');
          var cb = /^\[([ xX])\]\s+(.*)$/.exec(content);
          if (cb) {
            var input = mk('input', null, 'hits-check');
            input.type = 'checkbox';
            input.disabled = true;
            input.checked = cb[1].toLowerCase() === 'x';
            li.append(input);
            content = cb[2];
          }
          appendInline(li, content);
          list.append(li);
          i++;
        }
        frag.append(list);
        continue;
      }
      // 段落：合并连续普通行；遇到空行或块级起始行停止
      var paraLines = [];
      while (i < lines.length) {
        var t = lines[i].trim();
        if (!t) break;
        if (BLOCK_RE.test(lines[i])) break;
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) break;
        paraLines.push(t);
        i++;
      }
      if (paraLines.length) {
        var p = mk('p');
        appendInline(p, paraLines.join('\n'));
        frag.append(p);
      } else {
        var p2 = mk('p');
        appendInline(p2, trimmed);
        frag.append(p2);
        i++;
      }
    }
    return frag;
  }

  // -------------------------------------------------------------------------
  // 构建页面骨架
  // -------------------------------------------------------------------------
  function build(root) {
    ensureStyle();
    var app = mk('div');
    app.id = 'hitsApp';

    // 标题与视图切换
    var heading = mk('div', null, 'line heading');
    var hleft = mk('div');
    hleft.append(
      mk('h1', '爆款库'),
      mk('p', '从本机短剧学习库检索爆款拆解、剧本试读、写法方法论、榜单数据与开源剧本；把「爆款逻辑」学成可执行的检查清单。')
    );
    var toggle = mk('div', null, 'period');
    toggle.setAttribute('role', 'group');
    toggle.setAttribute('aria-label', '爆款库视图');
    el.tabList = mk('button', '爆款短剧库');
    el.tabList.id = 'hitsTabList';
    el.tabList.type = 'button';
    el.tabList.setAttribute('aria-pressed', 'true');
    el.tabLogic = mk('button', '爆款逻辑');
    el.tabLogic.id = 'hitsTabLogic';
    el.tabLogic.type = 'button';
    el.tabLogic.setAttribute('aria-pressed', 'false');
    toggle.append(el.tabList, el.tabLogic);
    heading.append(hleft, toggle);
    app.append(heading);

    // 列表视图
    el.listView = mk('div');
    el.listView.id = 'hitsListView';
    var searchCard = mk('section', null, 'card stack');
    var filters = mk('div', null, 'flex filters');
    el.q = mk('input');
    el.q.type = 'search';
    el.q.id = 'hitsQ';
    el.q.placeholder = '搜剧名、题材、标签或摘要…';
    el.q.setAttribute('aria-label', '搜索爆款库');
    el.kind = mk('select');
    el.kind.id = 'hitsKind';
    el.kind.setAttribute('aria-label', '按类型筛选');
    el.tag = mk('select');
    el.tag.id = 'hitsTag';
    el.tag.setAttribute('aria-label', '按标签筛选');
    el.search = mk('button', '搜索', 'primary');
    el.search.id = 'hitsSearch';
    el.search.type = 'button';
    el.reset = mk('button', '重置', 'quiet');
    el.reset.id = 'hitsReset';
    el.reset.type = 'button';
    filters.append(el.q, el.kind, el.tag, el.search, el.reset);
    el.msg = mk('p');
    el.msg.id = 'hitsMsg';
    el.msg.className = 'notice';
    el.msg.setAttribute('role', 'status');
    var summaryRow = mk('div', null, 'line');
    el.summary = mk('small');
    el.summary.id = 'hitsSummary';
    summaryRow.append(el.summary);
    searchCard.append(filters, el.msg, summaryRow);
    el.listRoot = mk('div');
    el.listRoot.id = 'hitsList';
    el.pager = mk('div', null, 'line hits-pager');
    el.pager.id = 'hitsPager';
    el.prev = mk('button', '上一页', 'quiet');
    el.prev.id = 'hitsPrev';
    el.prev.type = 'button';
    el.pageInfo = mk('small');
    el.pageInfo.id = 'hitsPageInfo';
    el.next = mk('button', '下一页', 'quiet');
    el.next.id = 'hitsNext';
    el.next.type = 'button';
    el.pager.append(el.prev, el.pageInfo, el.next);
    el.listView.append(searchCard, el.listRoot, el.pager);
    app.append(el.listView);

    // 逻辑视图
    el.logicView = mk('div');
    el.logicView.id = 'hitsLogicView';
    el.logicView.hidden = true;
    var logicCard = mk('section', null, 'card stack');
    el.logicHead = mk('div', null, 'line');
    var lh = mk('div');
    lh.append(mk('h2', '爆款逻辑学习'), mk('small', '方法论目录 + 库内样本统计 + 10 条可执行检查清单；只描述库内样本，不代表全行业或成功率。'));
    var reloadBtn = mk('button', '刷新', 'quiet');
    reloadBtn.id = 'hitsLogicReload';
    reloadBtn.type = 'button';
    el.logicHead.append(lh, reloadBtn);
    el.reloadLogic = reloadBtn;
    var learnRow = mk('div', null, 'flex hits-learnrow');
    el.topic = mk('input');
    el.topic.id = 'hitsTopic';
    el.topic.placeholder = '可选：学习主题，如「开篇冲突」「甜宠虐恋」';
    el.topic.setAttribute('aria-label', '学习主题');
    el.topic.maxLength = 60;
    el.learnLimit = mk('select');
    el.learnLimit.id = 'hitsLearnLimit';
    el.learnLimit.setAttribute('aria-label', '拆解样本数');
    for (var n = 0; n < 3; n++) {
      var counts = [6, 8, 12];
      el.learnLimit.add(new Option(counts[n] + ' 篇拆解样本', String(counts[n])));
    }
    el.learnLimit.value = '8';
    el.learn = mk('button', '用模型生成学习笔记', 'primary');
    el.learn.id = 'hitsLearn';
    el.learn.type = 'button';
    learnRow.append(el.topic, el.learnLimit, el.learn);
    var learnHint = mk('small', '离线模式可浏览本页；生成学习笔记需先在「检查纠正」页配置模型并关闭「页面离线」。生成结果会存入「剧本库」。', 'hint');
    el.learnMsg = mk('p');
    el.learnMsg.id = 'hitsLearnMsg';
    el.learnMsg.className = 'notice';
    el.learnMsg.setAttribute('role', 'status');
    el.learnActions = mk('div', null, 'flex hits-learnactions');
    el.learnActions.id = 'hitsLearnActions';
    el.learnOut = mk('div');
    el.learnOut.id = 'hitsLearnOut';
    el.learnOut.hidden = true;
    logicCard.append(el.logicHead, learnRow, learnHint, el.learnMsg, el.learnActions, el.learnOut);
    el.logicMsg = mk('p');
    el.logicMsg.id = 'hitsLogicMsg';
    el.logicMsg.className = 'notice';
    el.logicMsg.setAttribute('role', 'status');
    el.logicBody = mk('div', null, 'card hits-md');
    el.logicBody.id = 'hitsLogicBody';
    el.logicView.append(logicCard, el.logicMsg, el.logicBody);
    app.append(el.logicView);

    // 阅读器视图
    el.readerView = mk('div');
    el.readerView.id = 'hitsReaderView';
    el.readerView.hidden = true;
    var backRow = mk('div', null, 'line hits-backrow');
    el.back = mk('button', '← 返回列表', 'quiet');
    el.back.id = 'hitsBack';
    el.back.type = 'button';
    el.readerKind = mk('span', null, 'badge');
    el.readerKind.id = 'hitsReaderKind';
    backRow.append(el.back, el.readerKind);
    el.readerCard = mk('article', null, 'card hits-reader');
    el.readerTitle = mk('h1');
    el.readerTitle.id = 'hitsReaderTitle';
    el.readerMeta = mk('div', null, 'hits-reader-meta');
    el.readerMeta.id = 'hitsReaderMeta';
    el.readerMsg = mk('p');
    el.readerMsg.id = 'hitsReaderMsg';
    el.readerMsg.className = 'notice';
    el.readerMsg.setAttribute('role', 'status');
    el.readerBody = mk('div', null, 'hits-md');
    el.readerBody.id = 'hitsReaderBody';
    el.readerCard.append(el.readerTitle, el.readerMeta, el.readerMsg, el.readerBody);
    el.readerView.append(backRow, el.readerCard);
    app.append(el.readerView);

    root.replaceChildren(app);

    // 事件
    var qTimer = null;
    el.q.oninput = function () {
      clearTimeout(qTimer);
      qTimer = setTimeout(function () {
        view.q = el.q.value.trim();
        view.offset = 0;
        loadList();
      }, 260);
    };
    el.q.onkeydown = function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(qTimer);
        view.q = el.q.value.trim();
        view.offset = 0;
        loadList();
      }
    };
    el.search.onclick = function () {
      clearTimeout(qTimer);
      view.q = el.q.value.trim();
      view.kind = el.kind.value;
      view.tag = el.tag.value;
      view.offset = 0;
      loadList();
    };
    el.kind.onchange = function () {
      view.q = el.q.value.trim();
      view.kind = el.kind.value;
      view.tag = el.tag.value;
      view.offset = 0;
      loadList();
    };
    el.tag.onchange = function () {
      view.q = el.q.value.trim();
      view.kind = el.kind.value;
      view.tag = el.tag.value;
      view.offset = 0;
      loadList();
    };
    el.reset.onclick = function () {
      clearTimeout(qTimer);
      view.q = '';
      view.kind = '';
      view.tag = '';
      view.offset = 0;
      el.q.value = '';
      el.kind.value = '';
      el.tag.value = '';
      loadList();
    };
    el.prev.onclick = function () {
      if (view.offset <= 0) return;
      view.offset = Math.max(0, view.offset - PAGE_LIMIT);
      loadList({scroll: true});
    };
    el.next.onclick = function () {
      if (view.offset + PAGE_LIMIT >= view.total) return;
      view.offset += PAGE_LIMIT;
      loadList({scroll: true});
    };
    el.tabList.onclick = function () {
      setMode('list');
    };
    el.tabLogic.onclick = function () {
      setMode('logic');
    };
    el.back.onclick = function () {
      closeReader();
    };
    el.reloadLogic.onclick = function () {
      view.logic = null;
      view.logicLoaded = false;
      loadLogic(true);
    };
    el.learn.onclick = onLearn;
  }

  // -------------------------------------------------------------------------
  // 列表
  // -------------------------------------------------------------------------
  function syncKindOptions(counts) {
    var cur = view.kind;
    el.kind.replaceChildren(new Option('全部类型', ''));
    var sum = 0;
    for (var k in counts) sum += counts[k] || 0;
    el.kind.options[0].textContent = '全部类型（' + numText(sum) + '）';
    for (var i = 0; i < KIND_OPTIONS.length; i++) {
      var key = KIND_OPTIONS[i][0];
      var label = KIND_OPTIONS[i][1];
      el.kind.add(new Option(label + '（' + (counts[key] || 0) + '）', key));
    }
    el.kind.value = KIND_OPTIONS.some(function (x) { return x[0] === cur; }) ? cur : '';
    if (el.kind.value !== cur) view.kind = '';
  }

  function syncTagOptions(tags) {
    var cur = view.tag;
    el.tag.replaceChildren(new Option('全部标签', ''));
    for (var i = 0; i < tags.length; i++) el.tag.add(new Option(tags[i], tags[i]));
    if (cur && tags.indexOf(cur) < 0) el.tag.add(new Option(cur, cur));
    el.tag.value = cur || '';
    if (el.tag.value !== cur) view.tag = '';
  }

  function setMode(mode) {
    view.mode = mode;
    el.tabList.setAttribute('aria-pressed', String(mode === 'list'));
    el.tabLogic.setAttribute('aria-pressed', String(mode === 'logic'));
    el.readerView.hidden = true;
    el.listView.hidden = mode !== 'list';
    el.logicView.hidden = mode !== 'logic';
    if (mode === 'logic' && !view.logicLoaded && !view.logicLoading) loadLogic();
    window.scrollTo(0, 0);
  }

  function openReader() {
    view.listScroll = window.scrollY || 0;
    el.listView.hidden = true;
    el.logicView.hidden = true;
    el.readerView.hidden = false;
    window.scrollTo(0, 0);
  }

  function closeReader() {
    el.readerView.hidden = true;
    el.listView.hidden = view.mode !== 'list';
    el.logicView.hidden = view.mode !== 'logic';
    window.scrollTo(0, view.listScroll || 0);
  }

  async function loadList(opts) {
    opts = opts || {};
    var seq = ++view.listSeq;
    if (!view.listLoaded) setMsg('hitsMsg', '正在读取爆款库…');
    else setMsg('hitsMsg', '');
    try {
      var data = await api('hits/list', {q: view.q, kind: view.kind, tag: view.tag, offset: view.offset, limit: PAGE_LIMIT});
      if (seq !== view.listSeq) return;
      view.listLoaded = true;
      view.total = data.total || 0;
      view.counts = data.counts || {};
      view.tags = Array.isArray(data.tags) ? data.tags : [];
      view.items = Array.isArray(data.items) ? data.items : [];
      syncKindOptions(view.counts);
      syncTagOptions(view.tags);
      renderList();
      setMsg('hitsMsg', '');
      if (opts.scroll) {
        var top = byId('hitsListView');
        if (top && top.scrollIntoView) top.scrollIntoView({block: 'start'});
      }
    } catch (e) {
      if (seq !== view.listSeq) return;
      setMsg('hitsMsg', e && e.message ? e.message : '爆款库读取失败，请稍后重试', 'error');
      el.listRoot.replaceChildren();
      var empty = mk('div', null, 'card hits-empty');
      empty.append(mk('h3', '暂时读不到爆款库'), mk('p', '请确认已运行 hits-import.mjs 导入资料，且本机服务正常。'));
      el.listRoot.append(empty);
      el.pager.hidden = true;
      el.summary.textContent = '';
    }
  }

  function renderList() {
    var total = view.total;
    var items = view.items;
    var from = total ? view.offset + 1 : 0;
    var to = view.offset + items.length;
    var bits = [];
    if (total) {
      bits.push('共 ' + numText(total) + ' 条');
      bits.push('显示第 ' + from + '–' + to + ' 条');
      if (view.q) bits.push('关键词「' + view.q + '」');
      if (view.kind) bits.push(KIND_LABEL[view.kind] || view.kind);
      if (view.tag) bits.push('标签「' + view.tag + '」');
    } else {
      bits.push('没有匹配的条目');
    }
    el.summary.textContent = bits.join(' · ');

    el.listRoot.replaceChildren();
    if (!items.length) {
      var empty = mk('div', null, 'card hits-empty');
      empty.append(mk('h3', '没有找到匹配的条目'), mk('p', '试试减少关键词，或把类型、标签改回「全部」。'));
      var resetBtn = mk('button', '清空筛选', 'quiet');
      resetBtn.type = 'button';
      resetBtn.onclick = function () { el.reset.click(); };
      empty.append(resetBtn);
      el.listRoot.append(empty);
    } else {
      for (var i = 0; i < items.length; i++) el.listRoot.append(itemCard(items[i]));
    }

    var pages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
    var page = Math.min(pages, Math.floor(view.offset / PAGE_LIMIT) + 1);
    el.pageInfo.textContent = total ? '第 ' + page + ' / ' + pages + ' 页 · 共 ' + numText(total) + ' 条' : '';
    el.prev.disabled = view.offset <= 0;
    el.next.disabled = view.offset + PAGE_LIMIT >= total;
    el.pager.hidden = total <= PAGE_LIMIT;
  }

  function itemCard(item) {
    var card = mk('article', null, 'card hits-item');
    card.setAttribute('data-id', item.id);
    var head = mk('div', null, 'hits-itemhead');
    var titleBtn = mk('button', item.title, 'hits-title');
    titleBtn.type = 'button';
    titleBtn.onclick = function (e) {
      e.stopPropagation();
      openItem(item.id);
    };
    head.append(titleBtn, mk('span', KIND_LABEL[item.kind] || item.kind, 'hits-kind'));
    card.append(head);

    var subBits = [];
    if (item.sourceTitle && String(item.title).indexOf(item.sourceTitle) < 0) subBits.push('原剧：' + item.sourceTitle);
    if (item.episodes != null) subBits.push((item.kind === 'script' ? '全剧 ' : '资料收录 ') + numText(item.episodes) + ' 集');
    if (item.heat != null) subBits.push('热度 ' + shortText(item.heat));
    if (subBits.length) {
      var sub = mk('div', null, 'hits-sub');
      for (var i = 0; i < subBits.length; i++) sub.append(mk('span', subBits[i]));
      card.append(sub);
    }

    card.append(mk('p', item.excerpt || '（暂无摘要）', 'hits-excerpt'));

    var foot = mk('div', null, 'hits-foot');
    var tags = mk('div', null, 'hits-tags');
    var list = Array.isArray(item.tags) ? item.tags : [];
    for (var j = 0; j < list.length; j++) {
      (function (tag) {
        var b = mk('button', tag, 'hits-tag');
        b.type = 'button';
        b.onclick = function (e) {
          e.stopPropagation();
          applyTag(tag);
        };
        tags.append(b);
      })(list[j]);
    }
    var readBtn = mk('button', '阅读全文 →', 'hits-read');
    readBtn.type = 'button';
    readBtn.onclick = function (e) {
      e.stopPropagation();
      openItem(item.id);
    };
    foot.append(tags, readBtn);
    card.append(foot);

    card.onclick = function (e) {
      if (e.target && e.target.closest && e.target.closest('button,a,select,input')) return;
      openItem(item.id);
    };
    return card;
  }

  function applyTag(tag) {
    if (!tag) return;
    if (view.mode !== 'list') setMode('list');
    view.tag = tag;
    view.offset = 0;
    if (!Array.prototype.some.call(el.tag.options, function (o) { return o.value === tag; })) {
      el.tag.add(new Option(tag, tag));
    }
    el.tag.value = tag;
    loadList({scroll: true});
  }

  // -------------------------------------------------------------------------
  // 阅读器
  // -------------------------------------------------------------------------
  async function openItem(id) {
    view.currentId = id;
    openReader();
    el.readerTitle.textContent = '正在读取…';
    el.readerMeta.replaceChildren();
    el.readerKind.textContent = '';
    el.readerKind.hidden = true;
    el.readerMsg.textContent = '';
    el.readerMsg.className = 'notice';
    el.readerBody.replaceChildren();
    try {
      var data = await api('hits/item', {id: id});
      if (view.currentId !== id) return;
      renderReader(data.item || {}, data.markdown || '');
    } catch (e) {
      if (view.currentId !== id) return;
      el.readerTitle.textContent = '读取失败';
      el.readerMsg.textContent = e && e.message ? e.message : '条目读取失败，请稍后重试';
      el.readerMsg.className = 'notice error';
    }
  }

  function renderReader(item, markdown) {
    el.readerTitle.textContent = item.title || '条目';
    el.readerKind.hidden = false;
    el.readerKind.textContent = KIND_LABEL[item.kind] || item.kind || '资料';
    el.readerMeta.replaceChildren();
    function add(text, cls) {
      if (text == null || text === '') return;
      el.readerMeta.append(mk('span', text, cls));
    }
    if (item.sourceTitle) add('原剧名：' + item.sourceTitle);
    if (item.episodes != null) add(numText(item.episodes) + ' 集');
    if (item.heat != null) add('热度 ' + shortText(item.heat));
    var list = Array.isArray(item.tags) ? item.tags : [];
    for (var i = 0; i < list.length; i++) {
      (function (tag) {
        var b = mk('button', tag, 'hits-tag');
        b.type = 'button';
        b.onclick = function () {
          closeReader();
          applyTag(tag);
        };
        el.readerMeta.append(b);
      })(list[i]);
    }
    if (item.file) el.readerMeta.append(mk('small', '文件：' + item.file, 'hits-file'));

    el.readerMsg.textContent = '';
    el.readerMsg.className = 'notice';
    el.readerBody.replaceChildren();
    if (markdown.length > 120000) {
      el.readerMsg.textContent = '该文件较大（约 ' + Math.round(markdown.length / 1024) + ' KB），为保证页面流畅，以下按原文纯文本展示。';
      el.readerMsg.className = 'notice';
      var raw = mk('pre', null, 'hits-raw');
      raw.textContent = markdown;
      el.readerBody.append(raw);
    } else {
      el.readerBody.append(renderMarkdown(markdown, {skipFirstH1: true}));
    }
  }

  // -------------------------------------------------------------------------
  // 爆款逻辑 + 学习笔记
  // -------------------------------------------------------------------------
  async function loadLogic(force) {
    if (view.logicLoading) return;
    if (!force && view.logicLoaded && view.logic) return;
    view.logicLoading = true;
    el.reloadLogic.disabled = true;
    setMsg('hitsLogicMsg', view.logicLoaded ? '正在刷新…' : '正在整理方法论与样本统计…');
    try {
      var data = await api('hits/logic');
      view.logic = data;
      view.logicLoaded = true;
      setMsg('hitsLogicMsg', '');
      el.logicBody.replaceChildren(renderMarkdown(data.markdown || ''));
    } catch (e) {
      setMsg('hitsLogicMsg', e && e.message ? e.message : '爆款逻辑读取失败，请稍后重试', 'error');
      if (!view.logicLoaded) el.logicBody.replaceChildren();
    } finally {
      view.logicLoading = false;
      el.reloadLogic.disabled = false;
    }
  }

  async function onLearn() {
    if (view.learnBusy) return;
    if (isOffline()) {
      setMsg('hitsLearnMsg', '离线模式下不能调用模型；请先关闭右上角「页面离线」再试。', 'error');
      return;
    }
    var topic = el.topic.value.trim().slice(0, 60);
    var limit = Number(el.learnLimit.value) || 8;
    view.learnBusy = true;
    el.learn.disabled = true;
    var oldLabel = el.learn.textContent;
    el.learn.textContent = '生成中，请稍候…';
    el.learnActions.replaceChildren();
    el.learnOut.hidden = true;
    el.learnOut.replaceChildren();
    setMsg('hitsLearnMsg', '正在把方法论要点、Top 拆解摘要与样本统计发给模型，约需数十秒…');
    try {
      var data = await api('hits/learn', {}, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({topic: topic, limit: limit}),
      });
      setMsg('hitsLearnMsg', '学习笔记已生成并存入「剧本库」。', 'ok');
      var box = mk('div', null, 'hits-learn-result');
      var head = mk('div', null, 'line');
      head.append(mk('h3', '爆款逻辑学习笔记'));
      var go = mk('button', '去剧本库查看 →', 'primary');
      go.id = 'hitsGoLibrary';
      go.type = 'button';
      go.onclick = function () {
        var tab = byId('tabLibrary');
        if (tab && tab.click) tab.click();
      };
      head.append(go);
      var mdBox = mk('div', null, 'hits-md');
      mdBox.append(renderMarkdown(data.markdown || ''));
      box.append(head, mdBox);
      el.learnOut.append(box);
      el.learnOut.hidden = false;
    } catch (e) {
      var text = e && e.message ? e.message : '生成失败，请稍后重试';
      setMsg('hitsLearnMsg', text, 'error');
      if (/配置模型|模型设置/.test(text)) {
        var coach = mk('button', '去「检查纠正」配置模型', 'quiet');
        coach.type = 'button';
        coach.onclick = function () {
          var tab = byId('tabCoach');
          if (tab && tab.click) tab.click();
        };
        el.learnActions.append(coach);
      }
    } finally {
      view.learnBusy = false;
      el.learn.disabled = false;
      el.learn.textContent = oldLabel;
    }
  }

  // -------------------------------------------------------------------------
  // 对外入口
  // -------------------------------------------------------------------------
  function init() {
    var root = byId('hits');
    if (!root) return;
    if (!view.mounted) {
      build(root);
      view.mounted = true;
      loadList();
      return;
    }
    // 已挂载：从阅读器回到库；逻辑页保持；确保未加载的数据补上
    if (!el.readerView.hidden) closeReader();
    if (view.mode === 'logic') {
      if (!view.logicLoaded && !view.logicLoading) loadLogic();
    } else if (!view.listLoaded) {
      loadList();
    }
  }

  window.HitsUI = {init: init};
})();
