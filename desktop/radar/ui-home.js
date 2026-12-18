/* ui-home.js — 红果研究台 0.6 首页（DataEye 式直观首页）
 *
 * 经典脚本（IIFE）。只创建/操作 #home 内 DOM；样式全部以 #home 作用域前缀，不污染其它页。
 * 契约：
 *   - window.HomeUI = { init, refresh }；#home 存在即自动渲染；Shell.go('home') 会调用 refresh()。
 *   - 依赖 window.Shell（go / openRadar / openReport / openBook）；不存在时降级到旧页签/提示。
 *   - 所有外部文本一律 textContent / DOM API，不使用 innerHTML（无外部数据拼 HTML）。
 *   - 数据来源：/api/state（本机快照，优先渲染）、/api/hits/list?limit=1（统计）、/api/hits/list?q=、
 *     /api/theater/search?q=、/api/fanqieRank/list、/api/fanqieRank/book?id=、/api/fanqieRank/categories、
 *     /api/library、/api/inspire/projects（可选，失败忽略）。
 *   - 不写死/不编造数据：所有数字来自接口；缺失/失败/离线时局部降级隐藏或提示。
 *   - 纯函数暴露于 window.HOME_TEST（仅供 home.test.mjs 离线测试）。
 */
(function () {
  'use strict';

  var HOME_ID = 'home';
  var STYLE_ID = 'hmHomeStyle';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var FIXED_HOT = ['闪婚', '逆袭', '穿越', '甜宠', '战神', '重生'];
  var SEARCH_ORDER = ['theater', 'hits', 'fanqie', 'reports'];
  var SEARCH_BLOCKS = {
    theater: { title: '短剧', sub: '红果公开搜索', icon: 'film', unit: '条' },
    hits: { title: '爆款库', sub: '拆解 · 试读 · 方法论', icon: 'hits', unit: '条' },
    fanqie: { title: '番茄小说', sub: '书号查询', icon: 'book', unit: '本' },
    reports: { title: '本地报告', sub: '剧本库', icon: 'doc', unit: '条' }
  };
  var ACTIONS = [
    { key: 'watch', label: '边看边拆', sub: '看剧同步拆解', icon: 'watch', tint: 'hm-t1' },
    { key: 'upload', label: '上传视频拆', sub: '视频 / 字幕转剧本', icon: 'upload', tint: 'hm-t2' },
    { key: 'hits', label: '爆款库', sub: '拆解 · 试读 · 方法论', icon: 'hits', tint: 'hm-t3' },
    { key: 'logic', label: '爆款逻辑', sub: '规律统计与检查清单', icon: 'logic', tint: 'hm-t4' },
    { key: 'inspire', label: '番茄灵感', sub: '榜单选书找灵感', icon: 'spark', tint: 'hm-t5' },
    { key: 'read', label: '番茄阅读', sub: '公开章节在线阅读', icon: 'book', tint: 'hm-t6' },
    { key: 'coach', label: '检查纠正', sub: '剧本规则初筛', icon: 'check', tint: 'hm-t7' },
    { key: 'model', label: '模型设置', sub: '全平台 AI 模型', icon: 'sliders', tint: 'hm-t8' }
  ];
  var BASE_BOARD_NOTE = '热度为红果平台显示值（非播放量）；涨跌为相对本机上一观测日的热度差，首日显示「首日」；迷你走势优先本机日线，其次公开档案（非本机热度），再次本机日内；点击任一行可去「边看边拆」自动搜索该剧。';

  // ==========================================================================
  // 1. 作用域样式（全部 #home 前缀，keyframes 用 hmHome 前缀避免冲突）
  // ==========================================================================
  var CSS = `
#home{--hm-ink:#22262b;--hm-sub:#71716b;--hm-line:#e6e4de;--hm-warm:#d9481c;--hm-warm2:#e8703d;--hm-warm-deep:#bf3c13;--hm-up:#d9481c;--hm-down:#0d835c;position:relative;padding-top:16px;color:var(--hm-ink);font-variant-numeric:tabular-nums}
#home *{box-sizing:border-box}
#home [hidden]{display:none!important}
#home button{font:inherit;color:inherit;background:none;border:0;border-radius:0;padding:0;margin:0;min-height:0;min-width:0;cursor:pointer;font-weight:inherit;display:inline-flex;align-items:center;justify-content:center;gap:0;text-align:inherit;transition:none;line-height:inherit;white-space:normal}
#home button:disabled{opacity:.55;cursor:not-allowed}
#home input{font:inherit;color:inherit;border:0;background:transparent;padding:0;margin:0;min-height:0;min-width:0;max-width:100%;outline:none;border-radius:0}
#home input::placeholder{color:#b3a299;opacity:1}
#home h2,#home h3{color:var(--hm-ink);margin:0;font-weight:800}
#home p{margin:0;color:var(--hm-sub);font-size:12.5px;line-height:1.65}
#home small{font-size:11.5px;color:var(--hm-sub);line-height:1.6}
#home svg{display:block}
#home :focus-visible{outline:2px solid var(--hm-warm);outline-offset:2px;border-radius:6px}

/* ---------- Hero：紧凑白色搜索卡 ---------- */
#home .hm-hero{position:relative;border:1px solid var(--hm-line);border-radius:14px;padding:16px 20px 14px;color:var(--hm-ink);background:#fff;box-shadow:0 1px 2px rgba(28,25,20,.04)}
#home .hm-brandrow{display:none;align-items:center;gap:8px;flex-wrap:wrap}
#home .hm-logo{width:28px;height:28px;border-radius:8px;background:var(--hm-warm);display:flex;align-items:center;justify-content:center;flex:0 0 auto}
#home .hm-logo svg{width:17px;height:17px}
#home .hm-brand{font-size:14px;font-weight:700;letter-spacing:.02em}
#home .hm-brandtag{font-size:10.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:#f0eee9;color:var(--hm-sub);letter-spacing:.02em}
#home .hm-herohint{margin-left:auto;font-size:11px;color:var(--hm-sub);letter-spacing:.02em}
#home .hm-hero h1{margin:0;font:650 16px/1.5 -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;letter-spacing:.01em;color:var(--hm-ink);max-width:780px}
#home .hm-hero h1 em{font-style:normal;color:var(--hm-warm);white-space:nowrap}
#home .hm-searchform{display:flex;align-items:center;gap:8px;margin-top:12px;background:#f5f4f0;border:1px solid var(--hm-line);border-radius:10px;padding:4px 4px 4px 12px;max-width:720px;transition:border-color .14s,box-shadow .14s}
#home .hm-searchform:focus-within{border-color:var(--hm-warm);box-shadow:0 0 0 3px rgba(217,72,28,.1);background:#fff}
#home .hm-searchicon{color:var(--hm-sub);flex:0 0 auto;display:flex}
#home .hm-searchform input{flex:1;min-width:0;height:36px;font-size:13.5px;background:transparent;border:0;color:var(--hm-ink)}
#home .hm-search-btn{flex:0 0 auto;height:36px;padding:0 18px;border-radius:8px;background:var(--hm-warm);color:#fff;font-weight:600;font-size:13px;gap:5px;transition:background .14s}
#home .hm-search-btn:hover{background:var(--hm-warm-deep)}
#home .hm-search-btn:active{transform:scale(.98)}
#home .hm-hotrow{display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}
#home .hm-hotlabel{font-size:11px;color:var(--hm-sub);flex:0 0 auto}
#home .hm-hotchips{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
#home .hm-chip-hot{font-size:11.5px;color:var(--hm-sub);padding:3px 10px;border-radius:999px;background:#f5f4f0;border:1px solid transparent;line-height:1.5;white-space:nowrap;transition:background .14s,color .14s}
#home .hm-chip-hot:hover{background:#fbeae2;color:var(--hm-warm-deep)}
#home .hm-stats{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:10px;padding-top:10px;border-top:1px dashed var(--hm-line)}
#home .hm-stat{display:inline-flex;align-items:baseline;gap:5px;color:var(--hm-ink);white-space:nowrap;line-height:1.3}
#home .hm-stat b{font-size:14px;font-weight:700;letter-spacing:.01em}
#home .hm-stat span{font-size:11px;color:var(--hm-sub)}

/* ---------- 快捷入口 ---------- */
#home .hm-actions{margin-top:12px;background:#fff;border:1px solid var(--hm-line);border-radius:14px;padding:8px 8px 6px;display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:2px;box-shadow:0 1px 2px rgba(28,25,20,.04)}
#home .hm-action{flex-direction:column;gap:5px;padding:9px 4px 7px;border-radius:10px;min-height:80px;transition:background .15s ease}
#home .hm-action:hover{background:#f6f4ef}
#home .hm-action:active{background:#efece5}
#home .hm-ico{width:38px;height:38px;border-radius:11px;display:flex;align-items:center;justify-content:center;background:var(--tint,#f0eee9);color:var(--fg,#d9481c);transition:transform .16s ease}
#home .hm-action:hover .hm-ico{transform:translateY(-1px)}
#home .hm-ico svg{width:20px;height:20px}
#home .hm-action b{font-size:12px;font-weight:600;color:var(--hm-ink);line-height:1.3;white-space:nowrap}
#home .hm-action small{font-size:10px;color:#9a968e;line-height:1.2;white-space:nowrap}
#home .hm-t1{--tint:#fff0e8;--fg:#f2541f}
#home .hm-t2{--tint:#fff4e3;--fg:#dd8a12}
#home .hm-t3{--tint:#ffeef0;--fg:#e2485a}
#home .hm-t4{--tint:#eef4ff;--fg:#3f7be0}
#home .hm-t5{--tint:#fff5e0;--fg:#d98a0b}
#home .hm-t6{--tint:#eefaf2;--fg:#1f9a63}
#home .hm-t7{--tint:#f4efff;--fg:#7a55d6}
#home .hm-t8{--tint:#eef2ff;--fg:#4f5fd6}

/* ---------- 卡片布局 ---------- */
#home .hm-grid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:16px;align-items:start;margin-top:14px}
#home .hm-col{display:flex;flex-direction:column;gap:16px;min-width:0}
#home .hm-card{background:#fff;border:1px solid var(--hm-line);border-radius:14px;padding:16px 16px 14px;box-shadow:0 1px 2px rgba(28,25,20,.04);min-width:0}
#home .hm-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
#home .hm-headl{min-width:0;flex:1 1 180px}
#home .hm-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#home .hm-card h2{font-size:18px;font-weight:800;letter-spacing:.01em;line-height:1.35}
#home .hm-badge{display:inline-flex;align-items:center;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:#fff1e7;color:#d84914;letter-spacing:.02em;white-space:nowrap}
#home .hm-badge.soft{background:#f6f1ee;color:#7f6b61}
#home .hm-sub{font-size:11.5px;color:#a08c82;margin-top:3px;line-height:1.5}
#home .hm-link{border-radius:8px;padding:6px 8px;font-size:12.5px;font-weight:700;color:#e24d17;gap:2px;white-space:nowrap;flex:0 0 auto;transition:background .14s ease}
#home .hm-link:hover{background:#fff1e8}
#home .hm-link svg{width:14px;height:14px}

/* ---------- 短剧热榜 ---------- */
#home .hm-chips{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 8px}
#home .hm-chip{font-size:12px;padding:4px 11px;border-radius:999px;background:#f8f4f1;color:#6d5b52;border:1px solid transparent;white-space:nowrap;line-height:1.5;transition:background .14s ease,color .14s ease}
#home .hm-chip:hover{background:#ffefe5;color:#d84914}
#home .hm-chip[aria-pressed="true"]{background:var(--hm-warm);color:#fff;font-weight:600;box-shadow:none}
#home .hm-top3{display:grid;grid-template-columns:1.24fr 1fr 1fr;gap:10px;margin-bottom:8px}
#home .hm-topcard{position:relative;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:6px;text-align:left;padding:11px 12px 10px;border-radius:15px;border:1px solid #f3e3d9;background:linear-gradient(180deg,#fffbf8,#fff);min-width:0;overflow:hidden;transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease}
#home .hm-topcard:hover{transform:translateY(-2px);border-color:#ffc4a8;box-shadow:0 14px 26px -18px rgba(190,80,30,.5)}
#home .hm-topcard:active{transform:translateY(0) scale(.995)}
#home .hm-topcard.is-first{padding:13px 14px 11px;background:linear-gradient(140deg,#fff1e5 0%,#fff9f4 52%,#fff 100%);border-color:#ffb98e;box-shadow:0 16px 30px -22px rgba(225,85,25,.65)}
#home .hm-topcard.is-first::before{content:"";position:absolute;right:-46px;top:-54px;width:130px;height:130px;border-radius:50%;background:radial-gradient(circle,rgba(255,150,80,.22),rgba(255,150,80,0) 70%);pointer-events:none}
#home .hm-toprow{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0;position:relative;z-index:1}
#home .hm-rankpill{display:inline-flex;align-items:center;gap:3px;font-size:10.5px;font-weight:800;letter-spacing:.04em;padding:2px 8px;border-radius:999px;background:#f6f0ec;color:#8a7468;white-space:nowrap;line-height:1.5}
#home .hm-topcard.is-first .hm-rankpill{background:linear-gradient(135deg,#ff5a2d,#ff8b3a);color:#fff;box-shadow:0 4px 10px -5px rgba(230,80,25,.8)}
#home .hm-topcard.rank-2 .hm-rankpill{background:#fff1e7;color:#d84914}
#home .hm-topcard.rank-3 .hm-rankpill{background:#fff4e6;color:#c47a13}
#home .hm-delta{display:inline-flex;align-items:center;gap:2px;font-size:11px;font-weight:750;padding:2px 7px;border-radius:999px;white-space:nowrap;line-height:1.5;margin-left:auto;flex:0 0 auto}
#home .hm-delta.up{color:#d8391a;background:#fff0ea}
#home .hm-delta.down{color:#0d7f58;background:#eaf8f1}
#home .hm-delta.flat{color:#8a766c;background:#f5f1ee}
#home .hm-topcard.is-first .hm-delta.up{background:#fff;color:#d8391a}
#home .hm-topcard.is-first .hm-delta.flat{background:rgba(255,255,255,.78)}
#home .hm-topmeta{display:inline-flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap}
#home .hm-topicchip{display:inline-flex;align-items:center;font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:6px;background:#fff1e7;color:#d84914;white-space:nowrap;line-height:1.6}
#home .hm-topcard.is-first .hm-topicchip{background:#fff;color:#e04a16}
#home .hm-tope{font-size:10.5px;color:#a08c82;white-space:nowrap}
#home .hm-top-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:13.5px;font-weight:750;line-height:1.4;color:#2c1d16;letter-spacing:.005em;overflow-wrap:anywhere;position:relative;z-index:1}
#home .hm-topcard.is-first .hm-top-title{font-size:16.5px;line-height:1.38;font-weight:800}
#home .hm-heatline{display:flex;align-items:baseline;gap:4px;margin-top:auto;padding-top:2px;position:relative;z-index:1}
#home .hm-heatlab{font-size:10.5px;color:#a08c82}
#home .hm-heatline b{font-size:19px;font-weight:800;color:#e14a16;letter-spacing:.01em;line-height:1.2}
#home .hm-topcard.is-first .hm-heatline b{font-size:25px;color:#e84312}
#home .hm-go{margin-left:auto;font-size:10.5px;font-weight:700;color:#d84914;opacity:.6;transition:opacity .16s ease;white-space:nowrap}
#home .hm-topcard:hover .hm-go{opacity:1}
#home .hm-topcard.is-first .hm-go{opacity:1}
#home .hm-topspark{display:block;height:34px;margin-top:2px;position:relative;z-index:1}
#home .hm-topspark svg{width:100%;height:100%}
#home .hm-topspark-note{display:block;font-size:10px;color:#a08c82;line-height:1.4;position:relative;z-index:1}
#home .hm-rows{display:flex;flex-direction:column;gap:1px}
#home .hm-row{display:grid;grid-template-columns:22px minmax(0,1fr) 62px minmax(96px,auto);align-items:center;gap:8px;padding:7px 6px;border-radius:10px;text-align:left;min-height:40px;transition:background .14s ease}
#home .hm-row:hover{background:#fff8f4}
#home .hm-row:active{background:#fff2e9}
#home .hm-rowrank{font-size:13px;font-weight:800;color:#b7a49a;text-align:center;font-variant-numeric:tabular-nums}
#home .hm-rowmain{display:flex;align-items:center;gap:6px;min-width:0}
#home .hm-rowtitle{font-size:12.8px;font-weight:650;color:#33241d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:0 1 auto}
#home .hm-rowsub{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;min-width:0}
#home .hm-rowtopic{font-size:10px;font-weight:700;padding:1px 6px;border-radius:5px;background:#f8f4f1;color:#8a6e60;white-space:nowrap;line-height:1.6}
#home .hm-rowep{font-size:10px;color:#b09d93;white-space:nowrap}
#home .hm-rowspark{display:block;width:62px;height:22px;flex:0 0 auto}
#home .hm-rowspark svg{width:100%;height:100%}
#home .hm-spark-none{display:block;font-size:11px;color:#c0b0a7;text-align:center;width:62px}
#home .hm-rowend{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
#home .hm-rowheat{font-size:12.5px;font-weight:750;color:#3a2a22;white-space:nowrap;min-width:52px;text-align:right}
#home .hm-rowdelta{font-size:11px;font-weight:700;white-space:nowrap;min-width:44px;text-align:right}
#home .hm-rowdelta.up{color:#d8391a}
#home .hm-rowdelta.down{color:#0d7f58}
#home .hm-rowdelta.flat{color:#a08c82;font-weight:600}
#home .hm-note{font-size:10.8px;line-height:1.7;color:#9c8a80;margin-top:10px;padding-top:9px;border-top:1px dashed #f1e6df}
#home .hm-loading{display:flex;align-items:center;justify-content:center;gap:8px;padding:24px 8px;color:#9a867c;font-size:12.5px}
#home .hm-loading.sm{padding:10px 4px;justify-content:flex-start}
#home .hm-spinner{width:16px;height:16px;border-radius:50%;border:2px solid #ffe1d2;border-top-color:#ff5a2d;animation:hmHomeSpin .8s linear infinite;flex:0 0 auto}
#home .hm-empty{padding:20px 12px 12px;text-align:center}
#home .hm-empty-ico{width:52px;height:52px;border-radius:16px;background:#fff4ec;color:#ff7a3d;display:flex;align-items:center;justify-content:center;margin:0 auto 10px}
#home .hm-empty-ico svg{width:26px;height:26px}
#home .hm-empty h3{font-size:15px;margin-bottom:5px}
#home .hm-empty p{font-size:12px;max-width:400px;margin:0 auto 12px}
#home .hm-emptybtns{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
#home .hm-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:36px;padding:0 14px;border-radius:10px;font-size:12.5px;font-weight:700;border:1px solid #f0dfd5;background:#fff;color:#5f4c42;white-space:nowrap;transition:background .14s ease,border-color .14s ease,transform .12s ease}
#home .hm-btn:hover{background:#fff5ef;border-color:#ffc9ad}
#home .hm-btn:active{transform:scale(.97)}
#home .hm-btn.primary{background:linear-gradient(135deg,#ff542e,#ff8031);border-color:transparent;color:#fff;box-shadow:0 8px 16px -9px rgba(225,80,25,.8)}
#home .hm-btn.primary:hover{filter:brightness(1.05);background:linear-gradient(135deg,#ff542e,#ff8031)}
#home .hm-btn.soft{background:#fff7f2;border-color:#ffe1d1;color:#d84914}
#home .hm-btn.soft:hover{background:#fff0e6}
#home .hm-notice{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;padding:7px 10px;border-radius:9px;background:#fff7f2;color:#8a6a5a;margin:0 0 9px;line-height:1.6}
#home .hm-notice.error{background:#fff1ee;color:#b3341a}
#home .hm-mini-link{color:#d84914;font-weight:700;text-decoration:underline;text-underline-offset:2px;padding:0 2px;font-size:inherit;min-height:0;display:inline;background:none;border:0}
#home .hm-mini-link:hover{color:#a83a11}

/* ---------- 题材趋势 ---------- */
#home .hm-topiclist{display:flex;flex-direction:column;gap:9px;margin-top:12px}
#home .hm-topic{display:flex;flex-direction:column;gap:4px}
#home .hm-topichead{display:flex;align-items:center;gap:6px;font-size:12px;min-width:0}
#home .hm-topicname{font-weight:700;color:#3a2a22;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#home .hm-topiccount{font-size:10.5px;color:#a08c82;font-weight:500;white-space:nowrap}
#home .hm-topicval{margin-left:auto;font-weight:800;color:#e14a16;font-size:12.5px;white-space:nowrap}
#home .hm-topicdelta{font-size:10.5px;font-weight:700;white-space:nowrap;min-width:52px;text-align:right}
#home .hm-topicdelta.up{color:#d8391a}
#home .hm-topicdelta.down{color:#0d7f58}
#home .hm-topicdelta.flat{color:#a59a94;font-weight:600}
#home .hm-topicbar{height:7px;border-radius:999px;background:#f7f1ed;overflow:hidden}
#home .hm-topicbar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#ff5a2d,#ffa152);transition:width .4s ease}
#home .hm-topic:nth-child(2) .hm-topicbar i{background:linear-gradient(90deg,#ff7433,#ffb46b)}
#home .hm-topic:nth-child(n+4) .hm-topicbar i{background:linear-gradient(90deg,#ff9a5c,#ffc79c)}
#home .hm-archive{margin-top:13px;border-top:1px dashed #f0e4dc;padding-top:11px}
#home .hm-archivehead{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;margin-bottom:7px}
#home .hm-archivehead b{font-size:12px;color:#4a372e;font-weight:750}
#home .hm-archivehead small{font-size:10.5px;color:#a08c82}
#home .hm-archlist{display:flex;flex-direction:column;gap:5px}
#home .hm-archrow{display:grid;grid-template-columns:56px 66px minmax(0,1fr);align-items:center;gap:8px;font-size:11px;color:#7f6b61;padding:2px 0}
#home .hm-archname{font-weight:700;color:#4a372e;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#home .hm-archspark{display:block;width:66px;height:22px}
#home .hm-archspark svg{width:100%;height:100%}
#home .hm-archmeta{color:#8a766c;line-height:1.6;min-width:0}
#home .hm-archmeta b{color:#d84914;font-weight:750}
#home .hm-topicnote{font-size:10.8px;line-height:1.7;color:#9c8a80;margin-top:9px}
#home .hm-topicfoot{display:flex;justify-content:flex-end;margin-top:11px}

/* ---------- 番茄榜 ---------- */
#home .hm-seg{display:inline-flex;background:#f8f4f1;border-radius:10px;padding:2px;gap:2px;flex:0 0 auto}
#home .hm-seg button{font-size:11.5px;font-weight:650;padding:5px 11px;border-radius:8px;color:#8a766c;line-height:1.4}
#home .hm-seg button[aria-pressed="true"]{background:#fff;color:#d84914;font-weight:750;box-shadow:0 2px 7px -3px rgba(120,60,30,.35)}
#home .hm-fqlist{display:flex;flex-direction:column;gap:1px;margin-top:8px}
#home .hm-fqrow{display:grid;grid-template-columns:22px minmax(0,1fr) auto;align-items:center;gap:8px;padding:7px 5px;border-radius:10px;text-align:left;transition:background .14s ease}
#home .hm-fqrow:hover{background:#fff8f4}
#home .hm-fqrow:active{background:#fff2e9}
#home .hm-fqrank{width:20px;height:20px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;background:#f8f4f1;color:#a08c82;font-variant-numeric:tabular-nums}
#home .hm-fqrow.top .hm-fqrank{background:linear-gradient(135deg,#ff5a2d,#ff8d3c);color:#fff;box-shadow:0 4px 8px -5px rgba(230,80,25,.75)}
#home .hm-fqrow.top2 .hm-fqrank{background:#ffeadb;color:#d84914}
#home .hm-fqmain{min-width:0;display:flex;flex-direction:column;gap:1px}
#home .hm-fqname{font-size:12.8px;font-weight:700;color:#33241d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#home .hm-fqauth{font-size:10.5px;color:#a08c82;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#home .hm-fqtags{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:2px;min-width:0}
#home .hm-fqtag{font-size:9.5px;font-weight:650;padding:1px 5px;border-radius:5px;background:#fff3ea;color:#c4652c;white-space:nowrap;max-width:120px;overflow:hidden;text-overflow:ellipsis;line-height:1.7}
#home .hm-fqtagnote{font-size:9.5px;color:#b7a69c;white-space:nowrap}
#home .hm-fqread{display:flex;flex-direction:column;align-items:flex-end;gap:0;flex:0 0 auto}
#home .hm-fqread small{font-size:9.5px;color:#b09d93;line-height:1.4}
#home .hm-fqread b{font-size:12px;font-weight:750;color:#3a2a22;line-height:1.35;white-space:nowrap}
#home .hm-skelrows{display:flex;flex-direction:column;gap:10px;margin-top:11px}
#home .hm-skelrow{display:flex;align-items:center;gap:9px}
#home .hm-skel{background:linear-gradient(90deg,#f5efeb 25%,#fbf8f6 37%,#f5efeb 63%);background-size:400% 100%;animation:hmHomeShimmer 1.5s ease infinite;border-radius:7px;height:11px;flex:0 0 auto}
#home .hm-skel.circle{width:22px;height:22px;border-radius:8px}
#home .hm-skel.grow{flex:1;min-width:0;height:13px}
#home .hm-skel.w40{width:40%}
#home .hm-skel.w24{width:24%}
#home .hm-skel.w60{width:60%}
#home .hm-footline{display:flex;align-items:flex-end;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:9px;border-top:1px dashed #f1e6df}
#home .hm-footline .hm-note{border:0;padding:0;margin:0;flex:1 1 180px;min-width:0}

/* ---------- 最近报告与项目 ---------- */
#home .hm-recentwrap{display:flex;flex-direction:column;gap:2px}
#home .hm-subhead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:11px}
#home .hm-subhead:first-child{margin-top:6px}
#home .hm-subhead h3{font-size:13px;font-weight:800;color:#3a2a22;display:flex;align-items:center;gap:6px}
#home .hm-subhead h3::before{content:"";width:3px;height:12px;border-radius:2px;background:linear-gradient(180deg,#ff5a2d,#ffa152)}
#home .hm-list{display:flex;flex-direction:column;gap:1px;margin-top:2px}
#home .hm-item{display:flex;align-items:center;gap:9px;padding:7px 6px;border-radius:10px;text-align:left;transition:background .14s ease;min-width:0}
#home .hm-item:hover{background:#fff8f4}
#home .hm-item:active{background:#fff2e9}
#home .hm-itemico{width:32px;height:32px;border-radius:10px;background:#fff3ea;color:#e2511c;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
#home .hm-itemico svg{width:16px;height:16px}
#home .hm-itemico.book{background:#eef8f2;color:#1f9a63}
#home .hm-itemico.proj{background:#f2efff;color:#7455d6}
#home .hm-itemmain{min-width:0;flex:1;display:flex;flex-direction:column;gap:1px}
#home .hm-itemtitle{font-size:12.8px;font-weight:650;color:#33241d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#home .hm-itemmeta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:10.5px;color:#a08c82;min-width:0;line-height:1.5}
#home .hm-kindtag{font-size:9.5px;font-weight:700;padding:0 5px;border-radius:4px;background:#f8f4f1;color:#8a6e60;line-height:1.7;white-space:nowrap;flex:0 0 auto}
#home .hm-kindtag.stage{background:#f2efff;color:#6a4bc9}
#home .hm-itemgo{flex:0 0 auto;color:#c4b2a8;display:flex}
#home .hm-itemgo svg{width:14px;height:14px}
#home .hm-inlineempty{padding:9px 5px 3px;font-size:11.5px;color:#a08c82;display:flex;align-items:center;gap:8px;flex-wrap:wrap;line-height:1.6}

/* ---------- 搜索结果 ---------- */
#home.hm-searching .hm-actions,#home.hm-searching .hm-grid{display:none}
#home .hm-results{margin-top:14px;background:#fff;border:1px solid var(--hm-line);border-radius:18px;padding:16px 18px;box-shadow:0 14px 34px -30px rgba(90,40,15,.55)}
#home .hm-resultshead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px}
#home .hm-resultshead h2{font-size:17px;font-weight:800}
#home .hm-resultsq{font-size:12.5px;font-weight:750;color:#d84914;background:#fff1e7;padding:2px 9px;border-radius:8px;max-width:min(100%,420px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#home .hm-resultshead .hm-btn{margin-left:auto}
#home .hm-searchstatus{font-size:11.5px;color:#8a766c;margin:2px 0 11px;line-height:1.6}
#home .hm-srcgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
#home .hm-src{border:1px solid #f5eae4;border-radius:14px;padding:11px 12px 9px;background:#fffdfc;min-width:0}
#home .hm-srchead{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:5px}
#home .hm-srchead h3{font-size:12.5px;font-weight:800;color:#3a2a22;display:flex;align-items:center;gap:5px}
#home .hm-srchead h3 svg{width:14px;height:14px;color:#e2511c}
#home .hm-srcsub{font-size:10px;color:#b09d93}
#home .hm-srcbadge{margin-left:auto;font-size:9.5px;font-weight:700;padding:1px 6px;border-radius:999px;background:#f8f4f1;color:#8a766e;white-space:nowrap;line-height:1.7}
#home .hm-srcbadge.ok{background:#fff1e7;color:#d84914}
#home .hm-srcbadge.err{background:#fff0ee;color:#b3341a}
#home .hm-srcbadge.off{background:#f6f1ee;color:#8a766e}
#home .hm-srcloading{display:flex;align-items:center;gap:6px;padding:7px 2px;font-size:11.5px;color:#a08c82}
#home .hm-srcloading .hm-spinner{width:13px;height:13px;border-width:2px}
#home .hm-srcempty{font-size:11.5px;color:#a08c82;padding:6px 2px;line-height:1.65}
#home .hm-srcempty .hm-btn{height:30px;padding:0 10px;font-size:11px;margin-left:4px}
#home .hm-srcerr{font-size:11.5px;color:#b3341a;background:#fff5f3;border-radius:8px;padding:7px 9px;line-height:1.6;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#home .hm-srcitem{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:2px;padding:7px 6px;border-radius:9px;text-align:left;width:100%;transition:background .14s ease}
#home .hm-srcitem:hover{background:#fff6f1}
#home .hm-srcitem:active{background:#ffefe6}
#home .hm-srcitem-title{font-size:12.5px;font-weight:700;color:#33241d;display:flex;align-items:center;gap:5px;min-width:0;width:100%}
#home .hm-srcitem-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:0 1 auto}
#home .hm-srcitem-go{font-size:10px;color:#d84914;font-weight:700;white-space:nowrap;margin-left:auto;flex:0 0 auto}
#home .hm-srcitem-desc{font-size:11px;color:#8a766c;line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
#home .hm-srcitem-meta{font-size:10px;color:#b09d93;display:flex;gap:5px;flex-wrap:wrap;line-height:1.5}
#home .hm-bookcard{display:flex;flex-direction:column;gap:4px;padding:6px 4px}
#home .hm-booktitle{font-size:13.5px;font-weight:800;color:#33241d;overflow-wrap:anywhere}
#home .hm-bookmeta{font-size:11px;color:#8a766c;display:flex;gap:6px;flex-wrap:wrap;line-height:1.5}
#home .hm-booktags{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:1px}
#home .hm-booktags .hm-fqtag{font-size:10px;padding:1px 6px}

/* ---------- Toast ---------- */
#home .hm-toast{position:fixed;left:50%;bottom:30px;transform:translateX(-50%);z-index:90;max-width:min(88vw,440px);background:rgba(38,24,18,.94);color:#fff;font-size:12.5px;line-height:1.5;padding:9px 15px;border-radius:12px;box-shadow:0 12px 28px -12px rgba(0,0,0,.5);text-align:center}

@keyframes hmHomeSpin{to{transform:rotate(360deg)}}
@keyframes hmHomeShimmer{0%{background-position:100% 0}100%{background-position:0 0}}

/* ---------- 响应式 ---------- */
@media (max-width:1080px){
  #home .hm-grid{grid-template-columns:1fr}
  #home .hm-top3{grid-template-columns:1.2fr 1fr 1fr}
}
@media (max-width:720px){
  #home{padding-top:7px}
  #home .hm-hero{border-radius:12px;padding:12px 13px 11px}
  #home .hm-brandrow{gap:7px}
  #home .hm-logo{width:26px;height:26px;border-radius:8px}
  #home .hm-logo svg{width:15px;height:15px}
  #home .hm-brand{font-size:13px}
  #home .hm-brandtag{font-size:10px;padding:2px 7px}
  #home .hm-herohint{display:none}
  #home .hm-hero h1{font-size:14px;line-height:1.5;margin-top:0;font-weight:600}
  #home .hm-searchform{margin-top:9px;border-radius:9px;padding:3px 3px 3px 10px;gap:5px}
  #home .hm-searchicon svg{width:16px;height:16px}
  #home .hm-searchform input{height:34px;font-size:13px}
  #home .hm-search-btn{height:34px;padding:0 14px;font-size:12.5px;border-radius:7px;gap:0}
  #home .hm-search-btn svg{display:none}
  #home .hm-hotrow{margin-top:7px;flex-wrap:nowrap;overflow-x:auto;gap:6px;padding-bottom:2px;scrollbar-width:none;-webkit-overflow-scrolling:touch;-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 16px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 16px),transparent)}
  #home .hm-hotrow::-webkit-scrollbar{display:none}
  #home .hm-hotlabel{font-size:10.5px}
  #home .hm-hotchips{flex-wrap:nowrap;gap:5px;overflow:visible}
  #home .hm-chip-hot{font-size:11px;padding:3px 9px;flex:0 0 auto}
  #home .hm-stats{flex-wrap:nowrap;overflow-x:auto;gap:16px;margin-top:8px;padding-top:8px;padding-bottom:2px;scrollbar-width:none}
  #home .hm-stats::-webkit-scrollbar{display:none}
  #home .hm-stat{gap:4px;flex:0 0 auto}
  #home .hm-stat b{font-size:14px}
  #home .hm-stat span{font-size:10px}
  #home .hm-actions{margin-top:9px;border-radius:15px;padding:6px 4px 4px;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px}
  #home .hm-action{min-height:64px;padding:5px 2px 4px;gap:3px;border-radius:12px}
  #home .hm-ico{width:32px;height:32px;border-radius:10px}
  #home .hm-ico svg{width:17px;height:17px}
  #home .hm-action b{font-size:11.5px}
  #home .hm-action small{display:none}
  #home .hm-grid{gap:9px;margin-top:9px}
  #home .hm-col{gap:9px}
  #home .hm-card{border-radius:15px;padding:11px 10px 10px}
  #home .hm-card h2{font-size:15.5px}
  #home .hm-sub{font-size:10.5px;margin-top:2px}
  #home .hm-chips{flex-wrap:nowrap;overflow-x:auto;gap:5px;margin:7px 0 6px;padding-bottom:2px;scrollbar-width:none;-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 16px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 16px),transparent)}
  #home .hm-chips::-webkit-scrollbar{display:none}
  #home .hm-chip{font-size:11.5px;padding:3px 10px;flex:0 0 auto}
  #home .hm-top3{grid-template-columns:1fr 1fr;gap:6px;margin-bottom:5px}
  #home .hm-topcard.is-first{grid-column:1/-1;padding:9px 10px 8px}
  #home .hm-topcard{padding:7px 8px 7px;border-radius:11px;gap:3px}
  #home .hm-toprow{gap:4px}
  #home .hm-rankpill{font-size:10px;padding:1px 7px}
  #home .hm-delta{font-size:10px;padding:1px 6px}
  #home .hm-topicchip{font-size:10px;padding:1px 5px}
  #home .hm-topcard.is-first .hm-top-title{font-size:14.5px;line-height:1.34}
  #home .hm-top-title{font-size:12px;line-height:1.34}
  #home .hm-tope{display:none}
  #home .hm-heatline b{font-size:15px}
  #home .hm-topcard.is-first .hm-heatline b{font-size:21px}
  #home .hm-go{font-size:10px}
  #home .hm-topspark,#home .hm-topspark-note{display:none}
  #home .hm-row{grid-template-columns:20px minmax(0,1fr) auto;gap:6px;padding:5px 2px;min-height:40px}
  #home .hm-rowspark,#home .hm-spark-none{display:none}
  #home .hm-rowmain{flex-direction:column;align-items:flex-start;gap:1px}
  #home .hm-rowtitle{font-size:11.8px;max-width:100%}
  #home .hm-rowend{flex-direction:column;align-items:flex-end;gap:0}
  #home .hm-rowheat{font-size:12px;min-width:0}
  #home .hm-rowdelta{font-size:10px;min-width:0}
  #home .hm-archrow{grid-template-columns:50px 56px minmax(0,1fr);gap:6px}
  #home .hm-archspark{width:56px;height:20px}
  #home .hm-results{padding:12px 11px;border-radius:15px;margin-top:9px}
  #home .hm-resultshead h2{font-size:15px}
  #home .hm-srcgrid{grid-template-columns:1fr;gap:8px}
  #home .hm-src{padding:10px 10px 8px;border-radius:12px}
  #home .hm-fqrow{grid-template-columns:20px minmax(0,1fr) auto;gap:6px;padding:6px 3px}
  #home .hm-fqtag{max-width:86px}
  #home .hm-item{padding:6px 3px;gap:7px}
  #home .hm-toast{bottom:86px}
}
@media (max-width:380px){
  #home .hm-hero h1{font-size:18px}
  #home .hm-searchform input{font-size:12.5px}
  #home .hm-search-btn{padding:0 11px}
  #home .hm-row{grid-template-columns:18px minmax(0,1fr) auto;gap:5px}
}
@media (prefers-reduced-motion:reduce){
  #home *{transition:none!important;animation:none!important}
}
`;

  // ==========================================================================
  // 2. 基础工具
  // ==========================================================================
  function byId(id) { try { return document.getElementById(id); } catch (e) { return null; } }
  function str(v) { return v == null ? '' : String(v).trim(); }
  function isAbort(err) { return !!(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')); }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }
  function svgEl(tag, attrs, children) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k) && attrs[k] != null) node.setAttribute(k, String(attrs[k]));
      }
    }
    if (children) {
      for (var i = 0; i < children.length; i++) { if (children[i] != null) node.append(children[i]); }
    }
    return node;
  }
  function clearNode(node) { if (node && node.replaceChildren) node.replaceChildren(); }

  // 静态内联 SVG 图标（不来自外部数据）
  var ICON_PATHS = {
    search: [['circle', { cx: 11, cy: 11, r: 6.6 }], ['path', { d: 'm16.1 16.1 4.3 4.3' }]],
    arrow: [['path', { d: 'M4.5 12h14' }], ['path', { d: 'm13 6.5 5.5 5.5-5.5 5.5' }]],
    chevron: [['path', { d: 'm9 5.5 6.5 6.5L9 18.5' }]],
    watch: [['rect', { x: 2.8, y: 4.2, width: 18.4, height: 14, rx: 3.4 }], ['path', { d: 'm10 8.4 5 3.6-5 3.6z', fill: 'currentColor', stroke: 'none' }]],
    upload: [['path', { d: 'M12 16.2V4.6' }], ['path', { d: 'm7.2 9 4.8-4.6L16.8 9' }], ['path', { d: 'M4.2 15.4v3.2a1.6 1.6 0 0 0 1.6 1.6h12.4a1.6 1.6 0 0 0 1.6-1.6v-3.2' }]],
    hits: [['path', { d: 'M5 4.6A1.6 1.6 0 0 1 6.6 3H19v14.4H6.6A1.6 1.6 0 0 0 5 19z' }], ['path', { d: 'M5 19a1.6 1.6 0 0 0 1.6 1.6H19V17.4' }], ['path', { d: 'M9 7.6h6M9 11h4' }]],
    logic: [['path', { d: 'M9.2 17.6h5.6' }], ['path', { d: 'M10.2 20.6h3.6' }], ['path', { d: 'M12 3.2a6.4 6.4 0 0 0-4 11.4c.7.6 1.1 1.4 1.1 2.4h5.8c0-1 .4-1.8 1.1-2.4a6.4 6.4 0 0 0-4-11.4z' }], ['path', { d: 'M12 7.2v4.2' }]],
    spark: [['path', { d: 'm12 3.4 1.9 5.1 5.1 1.9-5.1 1.9L12 17.4l-1.9-5.1L5 10.4l5.1-1.9z' }], ['path', { d: 'M18.8 15.2v3.4M17.1 16.9h3.4' }]],
    book: [['path', { d: 'M12 6.4C10 4.9 7.3 4.3 4 4.3v13.6c3.3 0 6 .6 8 2.1 2-1.5 4.7-2.1 8-2.1V4.3c-3.3 0-6 .6-8 2.1z' }], ['path', { d: 'M12 6.4V20' }]],
    check: [['rect', { x: 5, y: 4.2, width: 14, height: 16.6, rx: 2.4 }], ['path', { d: 'M9 4.2V3.2h6v1' }], ['path', { d: 'm8.8 12.2 2.2 2.2 4.2-4.4' }]],
    sliders: [['path', { d: 'M4 7.4h9.4M18.2 7.4H20M4 16.6h1.8M10.6 16.6H20' }], ['circle', { cx: 16, cy: 7.4, r: 2.2 }], ['circle', { cx: 8, cy: 16.6, r: 2.2 }]],
    flame: [['path', { d: 'M12 21c3.7 0 6.3-2.4 6.3-5.7 0-2.6-1.6-4.3-3.3-5.9-.3 1.2-1 1.8-1.7 2.2.1-2.6-1.4-5.2-3.8-7.6-.2 2.8-1.4 4.2-2.6 5.7C5.2 11.3 5.8 12.4 6 13.3c.1 4 2.6 7.7 6 7.7z' }]],
    refresh: [['path', { d: 'M20 6.2v4.8h-4.8' }], ['path', { d: 'M4.4 17.8V13h4.8' }], ['path', { d: 'M5.6 9.2A7.2 7.2 0 0 1 19.6 10M4.4 14a7.2 7.2 0 0 0 14 1.8' }]],
    doc: [['path', { d: 'M6.4 3.4h7.2l4 4v13.2H6.4z' }], ['path', { d: 'M13.6 3.4v4h4' }], ['path', { d: 'M9.2 12h5.6M9.2 15.6h5.6' }]],
    folder: [['path', { d: 'M3.4 7.2a2 2 0 0 1 2-2h4l2 2.4h7.2a2 2 0 0 1 2 2v8.2a2 2 0 0 1-2 2H5.4a2 2 0 0 1-2-2z' }]],
    radar: [['circle', { cx: 12, cy: 12, r: 8.4 }], ['circle', { cx: 12, cy: 12, r: 4.6 }], ['path', { d: 'M12 12 18.6 5.4' }], ['circle', { cx: 12, cy: 12, r: 1.2, fill: 'currentColor', stroke: 'none' }]],
    film: [['rect', { x: 3.2, y: 4.6, width: 17.6, height: 14.8, rx: 2.6 }], ['path', { d: 'M8 4.6v14.8M16 4.6v14.8M3.2 9.6h4.8M3.2 14.4h4.8M16 9.6h4.8M16 14.4h4.8' }]],
    trophy: [['path', { d: 'M7.4 4h9.2v4.6a4.6 4.6 0 0 1-9.2 0z' }], ['path', { d: 'M7.4 5.6H4.8v1.6a3 3 0 0 0 2.9 3M16.6 5.6h2.6v1.6a3 3 0 0 1-2.9 3' }], ['path', { d: 'M12 13.2v3.4M8.6 20h6.8M9.8 16.6h4.4' }]],
    tomato: [['path', { d: 'M12 7.4c-2.7-2.2-6.5-.9-7.4 2.3-1.1 4 1.4 8.3 4.8 9.2 1.5.4 2.8.4 4.3 0 3.4-.9 5.9-5.2 4.8-9.2-.9-3.2-4.7-4.5-7.4-2.2z', fill: 'currentColor', stroke: 'none' }], ['path', { d: 'M12 7.2c0-2 1.4-3.6 3.6-4' }], ['path', { d: 'M12 7.4c-1.6-1.4-3.5-1.6-5-.9' }]],
    info: [['circle', { cx: 12, cy: 12, r: 8.6 }], ['path', { d: 'M12 10.6v5.2' }], ['circle', { cx: 12, cy: 7.6, r: 1, fill: 'currentColor', stroke: 'none' }]]
  };
  function icon(name, size) {
    var s = size || 18;
    var svg = svgEl('svg', {
      viewBox: '0 0 24 24', width: s, height: s, fill: 'none', stroke: 'currentColor',
      'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      'aria-hidden': 'true', focusable: 'false'
    });
    var paths = ICON_PATHS[name] || [];
    for (var i = 0; i < paths.length; i++) svg.append(svgEl(paths[i][0], paths[i][1]));
    return svg;
  }

  // ==========================================================================
  // 3. 纯函数（可测试；全部不触碰 DOM / 网络）
  // ==========================================================================
  function routeSearch(raw) {
    var q = str(raw).slice(0, 80);
    var isBook = /^\d{8,22}$/.test(q);
    return { query: q, bookId: isBook ? q : null, isBook: isBook };
  }

  function trimNum(x, digits) { return String(Number(Number(x).toFixed(digits))); }

  // 热度：≥1亿 => X.XX亿（去尾零）；≥1万 => ≥1000万时取整、否则 1 位小数；其余千分位。
  function fmtHeat(n) {
    if (!Number.isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e8) return trimNum(n / 1e8, 2) + '亿';
    if (a >= 1e4) {
      var w = n / 1e4;
      return (Math.abs(w) >= 1000 ? Math.round(w) : trimNum(w, 1)) + '万';
    }
    return Math.round(n).toLocaleString('zh-CN');
  }
  function fmtSignedHeat(d) {
    if (!Number.isFinite(d)) return '—';
    return (d > 0 ? '+' : d < 0 ? '-' : '') + fmtHeat(Math.abs(d));
  }
  // 涨跌文本：无上一观测 => 首日；0 => 持平；否则带符号。
  function fmtDeltaText(d) {
    if (!Number.isFinite(d)) return '首日';
    if (d === 0) return '持平';
    return fmtSignedHeat(d);
  }
  // 阅读数/计数：≥1亿 => X亿；≥1万 => X.X万；其余千分位。
  function fmtCount(n) {
    if (!Number.isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e8) return trimNum(n / 1e8, 2) + '亿';
    if (a >= 1e4) return trimNum(n / 1e4, 1) + '万';
    return Math.round(n).toLocaleString('zh-CN');
  }
  function fmtYi(n) { return Number.isFinite(n) ? (n / 1e8).toFixed(2) + '亿' : '—'; }
  function fmtShare(share) { return Number.isFinite(share) ? (share * 100).toFixed(1) + '%' : '—'; }
  function fmtPp(delta) {
    if (!Number.isFinite(delta)) return '—';
    var v = delta * 100;
    var abs = Math.abs(v);
    if (abs < 0.05) return '0.0 pp';
    return (v > 0 ? '+' : '-') + abs.toFixed(1) + ' pp';
  }
  function bjDate(iso) {
    var t = Date.parse(String(iso == null ? '' : iso));
    if (!Number.isFinite(t)) return null;
    return new Date(t + 8 * 3600 * 1000);
  }
  function fmtDateShort(iso) {
    var d = bjDate(iso);
    return d ? d.toISOString().slice(5, 10) : '—';
  }
  function fmtDateTime(iso) {
    var d = bjDate(iso);
    return d ? d.toISOString().slice(5, 16).replace('T', ' ') : '—';
  }

  // 当前在榜剧目：按 rank 升序（排除掉榜/无排名）。
  function rankedRows(state) {
    var rows = state && Array.isArray(state.rows) ? state.rows : [];
    return rows.filter(function (r) {
      return r && r.title && r.onChart !== false && Number.isFinite(r.rank);
    }).sort(function (a, b) { return a.rank - b.rank; });
  }

  // 热榜视图模型：题材筛选只作用于在榜列表；Top3 取筛选后前 3，列表取第 4–10。
  function buildBoardModel(state, topic) {
    var rows = rankedRows(state);
    var topics = (state && Array.isArray(state.topics) ? state.topics : []).map(function (t) { return str(t && t.name); }).filter(Boolean);
    var filters = topics.slice(0, 8);
    var filter = topic && filters.indexOf(topic) >= 0 ? topic : '';
    var filtered = filter ? rows.filter(function (r) { return r.topic === filter; }) : rows;
    return {
      total: rows.length,
      filter: filter,
      filters: filters,
      filteredCount: filtered.length,
      top3: filtered.slice(0, 3),
      rest: filtered.slice(3, 10),
      more: Math.max(0, filtered.length - 10)
    };
  }

  // 迷你走势数据源：本机日线 → 公开档案 → 本机日内；返回 {source,label,points:[{v,label}]}。
  function pickSeries(row) {
    var r = row || {};
    function pts(list, key) {
      return (Array.isArray(list) ? list : []).filter(function (p) { return p && Number.isFinite(p.heat); })
        .slice(-12).map(function (p) { var o = {}; o.v = p.heat; o.label = str(p[key]); return o; });
    }
    var hist = pts(r.history, 'date');
    if (hist.length >= 2) return { source: 'history', label: '本机日线', points: hist };
    var arch = pts(r.archive, 'date');
    if (arch.length >= 2) return { source: 'archive', label: '公开档案', points: arch };
    var intra = pts(r.intraday, 'time');
    if (intra.length >= 2) return { source: 'intraday', label: '本机日内', points: intra };
    return { source: 'none', label: '', points: [] };
  }
  function seriesTitle(series) {
    if (!series || series.source === 'none' || !series.points.length) return '';
    var label = series.source === 'history' ? '本机日线' : series.source === 'archive' ? '公开档案（非本机热度）' : '本机日内';
    return '走势：' + label + ' · ' + series.points.map(function (p) { return p.label + ' ' + fmtHeat(p.v); }).join(' → ');
  }

  // 题材趋势模型：今日占比（topics）与公开档案（archiveTopics，仅用 avg/n，绝不用原始热度和当占比）。
  function buildTopicModel(state) {
    var st = state || {};
    var rows = (Array.isArray(st.topics) ? st.topics : []).slice(0, 6).map(function (t) {
      return {
        name: str(t && t.name),
        count: Number.isFinite(t && t.count) ? t.count : null,
        share: Number.isFinite(t && t.share) ? t.share : 0,
        delta: Number.isFinite(t && t.delta) ? t.delta : null
      };
    }).filter(function (t) { return t.name; });
    var days = Number.isFinite(st.days) ? st.days : 0;
    var useArchive = days < 2;
    var archive = (Array.isArray(st.archiveTopics) ? st.archiveTopics : []).slice(0, 6).map(function (t) {
      var hs = Array.isArray(t && t.history) ? t.history : [];
      var points = hs.map(function (p) {
        return { date: str(p && p.date), avg: Number.isFinite(p && p.avg) ? p.avg : null, n: Number.isFinite(p && p.n) ? p.n : 0 };
      });
      var last = points.length ? points[points.length - 1] : null;
      return {
        name: str(t && t.name), points: points, days: points.length,
        avg: last && Number.isFinite(last.avg) ? last.avg : null,
        n: last ? last.n : 0
      };
    }).filter(function (t) { return t.name && t.points.length; });
    var range = Array.isArray(st.daySampleRange) && st.daySampleRange.length === 2 ? st.daySampleRange : null;
    return {
      rows: rows, days: days, useArchive: useArchive, archive: archive,
      coverage: {
        onChart: rankedRows(st).length,
        dramaCount: Number.isFinite(st.dramaCount) ? st.dramaCount : null,
        todayDramas: Number.isFinite(st.todayDramas) ? st.todayDramas : null,
        dayRange: range,
        topicsWithHistory: Number.isFinite(st.topicsWithHistory) ? st.topicsWithHistory : null
      }
    };
  }
  function archiveNote(model) {
    var c = (model && model.coverage) || {};
    var bits = [];
    if (c.dramaCount != null) bits.push('已补录 ' + c.dramaCount + ' 部');
    if (c.todayDramas != null) bits.push('当日 ' + c.todayDramas + ' 部有档案');
    if (c.dayRange) bits.push('每日覆盖 ' + c.dayRange[0] + '–' + c.dayRange[1] + ' 部（逐日不同）');
    if (c.onChart) bits.push('当前在榜 ' + c.onChart + ' 部');
    var cov = bits.length ? '公开档案覆盖：' + bits.join('，') + '。' : '';
    return cov + '折线为每部已补录剧平均热度（avg），不是占比走势，不代表全榜；仅样本内参考，本机连续 ≥2 天后切换为本机样本内占比变化。';
  }
  function archiveTitle(t) {
    if (!t) return '';
    var parts = (t.points || []).map(function (p) {
      return (p.date ? p.date.slice(5) : '—') + ' ' + (p.avg != null ? fmtYi(p.avg) + '/部' : '无样本') + '（覆盖 ' + (p.n || 0) + ' 部）';
    }).join('、');
    return t.name + ' · 每部已补录剧平均热度（非全榜、非占比；逐日覆盖部数不同）逐日：' + parts;
  }

  // 番茄分类：仅取 male/female 数量；若接口未来带 total/totals 则兼容展示总本数。
  function parseCategories(payload) {
    if (!payload || typeof payload !== 'object') return null;
    var male = Array.isArray(payload.male) ? payload.male.length : 0;
    var female = Array.isArray(payload.female) ? payload.female.length : 0;
    var total = null;
    var t = Number(payload.total != null ? payload.total : payload.bookTotal != null ? payload.bookTotal : payload.booksTotal != null ? payload.booksTotal : NaN);
    if (Number.isFinite(t) && t > 0) total = Math.round(t);
    if (total == null && payload.totals && typeof payload.totals === 'object') {
      var m = Number(payload.totals.male), f = Number(payload.totals.female);
      if (Number.isFinite(m) && Number.isFinite(f) && m + f > 0) total = Math.round(m + f);
      else if (Number.isFinite(Number(payload.totals.total)) && Number(payload.totals.total) > 0) total = Math.round(Number(payload.totals.total));
    }
    if (!male && !female) return null;
    return { male: male, female: female, categories: male + female, total: total };
  }

  function hitKindLabel(kind) {
    var map = { breakdown: '拆解', script: '试读', method: '方法论', rank: '榜单', opensource: '开源剧本', index: '索引' };
    return map[kind] || str(kind) || '条目';
  }

  // 本地报告检索：标题/来源包含关键词（不区分大小写），最多 limit 条。
  function matchReports(items, query, limit) {
    var q = str(query).toLowerCase();
    if (!q) return [];
    var max = Number.isFinite(limit) ? limit : 5;
    return (Array.isArray(items) ? items : []).filter(function (it) {
      return it && it.kind === 'report';
    }).filter(function (it) {
      var hay = (str(it.title) + '\n' + str(it.source)).toLowerCase();
      return hay.indexOf(q) >= 0;
    }).slice(0, max);
  }

  function stageLabel(stage) {
    var s = str(stage);
    if (!s) return '';
    var map = {
      plan: '策划', planning: '策划', idea: '策划', concept: '策划', '策划': '策划',
      outline: '集纲', episode_outline: '集纲', episodes: '集纲', '集纲': '集纲',
      draft: '正文', script: '正文', writing: '正文', '正文': '正文',
      review: '审稿', '审稿': '审稿', done: '完成', completed: '完成'
    };
    return map[s.toLowerCase()] || map[s] || s.slice(0, 12);
  }
  function progressLabel(p) {
    if (p == null) return '';
    if (typeof p === 'number' && Number.isFinite(p)) return p <= 1 ? Math.round(p * 100) + '%' : Math.round(p) + '%';
    if (typeof p === 'string') return p.slice(0, 20);
    if (typeof p === 'object') {
      var c = Number(p.current != null ? p.current : p.step != null ? p.step : p.done != null ? p.done : p.completed);
      var tt = Number(p.total != null ? p.total : p.count != null ? p.count : p.steps != null ? p.steps : p.of);
      if (Number.isFinite(c) && Number.isFinite(tt) && tt > 0) return c + '/' + tt;
      if (Number.isFinite(Number(p.percent))) return Math.round(Number(p.percent)) + '%';
    }
    return '';
  }
  function projectFields(p) {
    var o = p && typeof p === 'object' ? p : {};
    var bookTitle = str(o.bookTitle) || str(o.book && o.book.title) || '';
    var title = str(o.title);
    var main = bookTitle || title || '未命名项目';
    var author = str(o.author);
    var subs = [];
    if (author) subs.push('作者：' + author);
    if (bookTitle && title && title !== bookTitle) subs.push(title);
    return {
      id: str(o.id != null ? o.id : o.projectId),
      bookId: str(o.bookId != null ? o.bookId : o.book_id != null ? o.book_id : o.fanqieId != null ? o.fanqieId : (o.book && o.book.id)),
      bookTitle: bookTitle,
      title: main,
      subtitle: subs.join(' · '),
      stage: stageLabel(o.stage != null ? o.stage : o.phase != null ? o.phase : o.step),
      updatedAt: str(o.updatedAt != null ? o.updatedAt : o.updated_at != null ? o.updated_at : o.at != null ? o.at : o.modifiedAt != null ? o.modifiedAt : o.createdAt),
      progress: progressLabel(o.progress)
    };
  }

  // 搜索汇总（纯函数）：输入各来源块状态，输出顶部状态文案。
  function summarizeSearch(blocks, opts) {
    var b = blocks || {};
    var query = str(opts && opts.query);
    var offline = !!(opts && opts.offline);
    var pending = ['theater', 'hits', 'fanqie', 'reports'].filter(function (k) { return b[k] && b[k].status === 'loading'; });
    if (pending.length) return { pending: true, total: 0, text: '正在搜索「' + query + '」…（短剧、爆款库、番茄、本地报告并行加载）' };
    function count(k) { var s = b[k]; return s && s.status === 'ok' && Array.isArray(s.items) ? s.items.length : 0; }
    var c = { theater: count('theater'), hits: count('hits'), fanqie: count('fanqie'), reports: count('reports') };
    var total = c.theater + c.hits + c.fanqie + c.reports;
    var errors = ['theater', 'hits', 'fanqie', 'reports'].filter(function (k) { return b[k] && b[k].status === 'error'; }).length;
    var suffix = offline ? '（页面离线：已跳过短剧与番茄联网搜索）' : '';
    if (total > 0) {
      var parts = [];
      if (c.theater) parts.push('短剧 ' + c.theater + ' 条');
      if (c.hits) parts.push('爆款库 ' + c.hits + ' 条');
      if (c.fanqie) parts.push('番茄 ' + c.fanqie + ' 本');
      if (c.reports) parts.push('本地报告 ' + c.reports + ' 条');
      return { pending: false, total: total, text: '找到 ' + total + ' 条相关内容：' + parts.join(' · ') + suffix };
    }
    if (offline) return { pending: false, total: 0, text: '页面离线：已跳过短剧与番茄联网搜索；本地报告与爆款库中没有找到「' + query + '」相关内容。' };
    if (errors) return { pending: false, total: 0, text: '没有找到「' + query + '」的相关内容（部分来源读取失败，可稍后重试）。' };
    return { pending: false, total: 0, text: '没有找到与「' + query + '」相关的内容；试试更短的关键词，番茄书可输入 8–22 位书号查询。' };
  }

  // 仅保留首页需要的字段；避免把接口里的多余字段带入 DOM。
  function normalizeBookDetail(data, fallbackId) {
    if (!data || typeof data !== 'object') return null;
    var title = str(data.title) || str(data.name);
    if (!title) return null;
    var val = Number(data.value);
    return {
      id: str(data.id) || str(fallbackId),
      title: title,
      author: str(data.author),
      category: str(data.category),
      chapters: Array.isArray(data.chapters) ? data.chapters.length : 0,
      tags: Array.isArray(data.tags) ? data.tags.map(String).slice(0, 3) : [],
      value: Number.isFinite(val) ? val : null
    };
  }

  var PURE = {
    routeSearch: routeSearch,
    fmtHeat: fmtHeat,
    fmtSignedHeat: fmtSignedHeat,
    fmtDeltaText: fmtDeltaText,
    fmtCount: fmtCount,
    fmtYi: fmtYi,
    fmtShare: fmtShare,
    fmtPp: fmtPp,
    fmtDateShort: fmtDateShort,
    fmtDateTime: fmtDateTime,
    rankedRows: rankedRows,
    buildBoardModel: buildBoardModel,
    pickSeries: pickSeries,
    seriesTitle: seriesTitle,
    buildTopicModel: buildTopicModel,
    archiveNote: archiveNote,
    archiveTitle: archiveTitle,
    parseCategories: parseCategories,
    hitKindLabel: hitKindLabel,
    matchReports: matchReports,
    stageLabel: stageLabel,
    progressLabel: progressLabel,
    projectFields: projectFields,
    summarizeSearch: summarizeSearch,
    normalizeBookDetail: normalizeBookDetail
  };

  // ==========================================================================
  // 4. 运行状态
  // ==========================================================================
  var S = {
    inited: false,
    root: null,
    refs: {},
    refreshing: null,
    loadedOnce: false,
    state: null,
    stateError: null,
    stateLoaded: false,
    stateLoading: true,
    hitsTotal: null,
    fanqieMeta: null,
    fanqieMetaLoaded: false,
    library: { loaded: false, loading: true, error: null, items: [], reports: [], promise: null },
    projects: { available: false, loading: false, items: [], error: null },
    fanqieGender: 'female',
    fanqie: { status: 'loading', data: null, error: null },
    fanqieSeq: 0,
    fanqieCtrl: null,
    topicFilter: '',
    search: { active: false, query: '', seq: 0, ctrl: null, route: null, blocks: {} },
    offlineEl: null,
    toastTimer: null
  };

  // ==========================================================================
  // 5. 样式注入与通用小部件
  // ==========================================================================
  function ensureStyle() {
    if (byId(STYLE_ID)) return;
    var style = el('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    var host = document.head || document.documentElement || document.body;
    if (host) host.appendChild(style);
  }

  function toast(message) {
    var t = S.refs && S.refs.toast;
    if (!t) return;
    t.textContent = str(message);
    t.hidden = false;
    if (S.toastTimer) clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(function () { t.hidden = true; S.toastTimer = null; }, 2600);
  }

  function loadingLine(message) {
    var box = el('div', 'hm-loading');
    box.append(el('span', 'hm-spinner'), el('span', '', message || '正在读取…'));
    return box;
  }
  function errorBox(message, onRetry) {
    var box = el('div', 'hm-srcerr');
    box.append(el('span', '', message || '读取失败'));
    if (typeof onRetry === 'function') {
      var retry = el('button', 'hm-mini-link', '重试');
      retry.type = 'button';
      retry.addEventListener('click', onRetry);
      box.append(retry);
    }
    return box;
  }
  function inlineEmpty(message, actions) {
    var box = el('div', 'hm-inlineempty');
    box.append(el('span', '', message || ''));
    var list = Array.isArray(actions) ? actions : [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || !a.label) continue;
      var b = el('button', 'hm-btn ' + (a.kind || 'soft'), a.label);
      b.type = 'button';
      if (typeof a.onClick === 'function') b.addEventListener('click', a.onClick);
      box.append(b);
    }
    return box;
  }
  function emptyBox(opts) {
    var o = opts || {};
    var box = el('div', 'hm-empty');
    var ico = el('span', 'hm-empty-ico');
    ico.append(icon(o.icon || 'flame', 26));
    box.append(ico, el('h3', '', o.title || '暂无数据'));
    if (o.text) box.append(el('p', '', o.text));
    var btns = el('div', 'hm-emptybtns');
    var actions = Array.isArray(o.actions) ? o.actions : [];
    for (var i = 0; i < actions.length; i++) {
      var a = actions[i];
      if (!a || !a.label) continue;
      var b = el('button', 'hm-btn ' + (a.kind || 'soft'), a.label);
      b.type = 'button';
      if (typeof a.onClick === 'function') b.addEventListener('click', a.onClick);
      btns.append(b);
    }
    if (actions.length) box.append(btns);
    return box;
  }
  function skeletonRows(n) {
    var rows = el('div', 'hm-skelrows');
    for (var i = 0; i < n; i++) {
      var r = el('div', 'hm-skelrow');
      r.append(el('span', 'hm-skel circle'), el('span', 'hm-skel grow'), el('span', 'hm-skel w24'));
      rows.append(r);
    }
    return rows;
  }

  // 纯 SVG 迷你折线（支持 null 断点；viewBox 100×36，约 2.78:1，匹配 62×22 行内尺寸）
  function sparkLine(values, opts) {
    var o = opts || {};
    var w = 100, h = 36, padX = 5, padY = 7;
    var vals = Array.isArray(values) ? values.map(function (v) { return Number.isFinite(v) ? v : null; }) : [];
    var good = vals.filter(function (v) { return v != null; });
    var svg = svgEl('svg', { viewBox: '0 0 ' + w + ' ' + h, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
    if (good.length < 2) return svg;
    var min = Math.min.apply(null, good), max = Math.max.apply(null, good);
    var span = max - min;
    var xs = function (i) { return vals.length <= 1 ? w / 2 : padX + (i / (vals.length - 1)) * (w - 2 * padX); };
    var ys = function (v) { return span <= 0 ? h / 2 : padY + (1 - ((v - min) / span)) * (h - 2 * padY); };
    var segs = [], cur = [];
    for (var i = 0; i < vals.length; i++) {
      if (vals[i] == null) { if (cur.length) segs.push(cur); cur = []; }
      else cur.push({ x: xs(i), y: ys(vals[i]) });
    }
    if (cur.length) segs.push(cur);
    for (var s = 0; s < segs.length; s++) {
      var seg = segs[s];
      if (seg.length >= 2) {
        var base = h - 2;
        var areaD = 'M' + seg[0].x.toFixed(1) + ',' + base.toFixed(1) + ' ' + seg.map(function (p) { return 'L' + p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ') + ' L' + seg[seg.length - 1].x.toFixed(1) + ',' + base.toFixed(1) + ' Z';
        svg.append(svgEl('path', { d: areaD, fill: o.fill || 'rgba(255,106,47,.10)', stroke: 'none' }));
        var d = seg.map(function (p, j) { return (j ? 'L' : 'M') + p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ');
        svg.append(svgEl('path', { d: d, fill: 'none', stroke: o.stroke || '#ff6a2f', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' }));
      }
      var last = seg[seg.length - 1];
      if (last && o.dot !== false) svg.append(svgEl('circle', { cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: '2.6', fill: o.stroke || '#ff6a2f' }));
    }
    return svg;
  }

  // ==========================================================================
  // 6. 静态骨架（全部在 #home 内构建；不拼 innerHTML）
  // ==========================================================================
  function buildHero() {
    var hero = el('section', 'hm-hero');
    hero.setAttribute('aria-label', '红果研究台首页');
    var brandrow = el('div', 'hm-brandrow');
    var logo = el('span', 'hm-logo');
    logo.append(icon('tomato', 21));
    brandrow.append(
      logo,
      el('span', 'hm-brand', '红果研究台'),
      el('span', 'hm-brandtag', '短剧研究台'),
      el('span', 'hm-herohint', '看热榜 · 拆爆款 · 找番茄灵感')
    );
    var h1 = el('h1');
    h1.append('看热榜、拆爆款、找番茄灵感，', el('em', '', '把好故事做成剧本'));

    var form = el('form', 'hm-searchform');
    form.id = 'homeSearchForm';
    form.setAttribute('role', 'search');
    form.setAttribute('aria-label', '首页统一搜索');
    var sicon = el('span', 'hm-searchicon');
    sicon.append(icon('search', 18));
    var input = el('input');
    input.id = 'homeSearchInput';
    input.type = 'search';
    input.placeholder = '搜短剧、爆款拆解、番茄书号或报告…';
    input.setAttribute('aria-label', '搜短剧、爆款拆解、番茄书号或报告');
    input.autocomplete = 'off';
    input.maxLength = 80;
    input.setAttribute('enterkeyhint', 'search');
    var btn = el('button', 'hm-search-btn');
    btn.id = 'homeSearchBtn';
    btn.type = 'submit';
    btn.append(icon('search', 16), el('span', '', '搜索'));
    form.append(sicon, input, btn);

    var hotrow = el('div', 'hm-hotrow');
    hotrow.id = 'hmHotRow';
    var hotchips = el('span', 'hm-hotchips');
    hotchips.id = 'hmHotChips';
    hotrow.append(el('span', 'hm-hotlabel', '热门：'), hotchips);

    var stats = el('div', 'hm-stats');
    stats.id = 'hmStats';
    stats.hidden = true;

    hero.append(brandrow, h1, form, hotrow, stats);
    S.refs.form = form;
    S.refs.input = input;
    S.refs.searchBtn = btn;
    S.refs.hotChips = hotchips;
    S.refs.stats = stats;
    return hero;
  }

  function buildResults() {
    var sec = el('section', 'hm-results');
    sec.id = 'homeResults';
    sec.hidden = true;
    sec.setAttribute('aria-labelledby', 'hmResultsTitle');
    var head = el('div', 'hm-resultshead');
    var h2 = el('h2', '', '搜索结果');
    h2.id = 'hmResultsTitle';
    var q = el('span', 'hm-resultsq');
    q.id = 'hmResultsQuery';
    var clear = el('button', 'hm-btn soft', '清除搜索');
    clear.id = 'hmClearSearch';
    clear.type = 'button';
    head.append(h2, q, clear);
    var status = el('p', 'hm-searchstatus');
    status.id = 'hmSearchStatus';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    var grid = el('div', 'hm-srcgrid');
    grid.id = 'hmSrcGrid';
    var blocks = {};
    for (var i = 0; i < SEARCH_ORDER.length; i++) {
      var name = SEARCH_ORDER[i];
      var def = SEARCH_BLOCKS[name];
      var b = el('section', 'hm-src');
      b.setAttribute('data-src', name);
      var bhead = el('div', 'hm-srchead');
      var bh3 = el('h3');
      bh3.append(icon(def.icon, 14), el('span', '', def.title));
      var bsub = el('span', 'hm-srcsub', def.sub);
      var bbadge = el('span', 'hm-srcbadge');
      bhead.append(bh3, bsub, bbadge);
      var bbody = el('div', 'hm-srcbody');
      b.append(bhead, bbody);
      grid.append(b);
      blocks[name] = { badge: bbadge, body: bbody, sec: b };
    }
    sec.append(head, status, grid);
    S.refs.results = sec;
    S.refs.resultsQuery = q;
    S.refs.clearSearch = clear;
    S.refs.searchStatus = status;
    S.refs.searchBlocks = blocks;
    return sec;
  }

  function buildActions() {
    var sec = el('section', 'hm-actions');
    sec.setAttribute('aria-label', '快捷入口');
    for (var i = 0; i < ACTIONS.length; i++) {
      (function (a) {
        var b = el('button', 'hm-action');
        b.type = 'button';
        b.setAttribute('data-action', a.key);
        b.title = a.label + ' · ' + a.sub;
        var ico = el('span', 'hm-ico ' + a.tint);
        ico.append(icon(a.icon, 22));
        b.append(ico, el('b', '', a.label), el('small', '', a.sub));
        b.addEventListener('click', function () { handleAction(a.key); });
        sec.append(b);
      })(ACTIONS[i]);
    }
    return sec;
  }

  function buildBoardCard() {
    var card = el('section', 'hm-card hm-board');
    card.setAttribute('aria-labelledby', 'hmBoardTitle');
    var head = el('div', 'hm-head');
    var hl = el('div', 'hm-headl');
    var title = el('div', 'hm-title');
    var h2 = el('h2', '', '短剧热榜');
    h2.id = 'hmBoardTitle';
    title.append(h2, el('span', 'hm-badge', '红果热播榜'));
    var sub = el('p', 'hm-sub');
    sub.id = 'hmBoardSub';
    sub.textContent = '本机快照 · 正在读取…';
    hl.append(title, sub);
    var radar = el('button', 'hm-link', '查看完整数据雷达 →');
    radar.id = 'hmBoardRadar';
    radar.type = 'button';
    radar.addEventListener('click', function () { openRadar(); });
    head.append(hl, radar);
    var chips = el('div', 'hm-chips');
    chips.id = 'hmBoardChips';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', '按题材筛选');
    var notice = el('div', 'hm-notice error');
    notice.id = 'hmBoardNotice';
    notice.hidden = true;
    var body = el('div');
    body.id = 'hmBoardBody';
    var note = el('p', 'hm-note');
    note.id = 'hmBoardNote';
    note.textContent = BASE_BOARD_NOTE;
    card.append(head, chips, notice, body, note);
    S.refs.boardChips = chips;
    S.refs.boardNotice = notice;
    S.refs.boardBody = body;
    S.refs.boardSub = sub;
    S.refs.boardNote = note;
    S.refs.boardRadar = radar;
    return card;
  }

  function buildTopicsCard() {
    var card = el('section', 'hm-card hm-topics');
    card.setAttribute('aria-labelledby', 'hmTopicsTitle');
    var head = el('div', 'hm-head');
    var hl = el('div', 'hm-headl');
    var title = el('div', 'hm-title');
    var h2 = el('h2', '', '题材热度趋势');
    h2.id = 'hmTopicsTitle';
    var badge = el('span', 'hm-badge soft', '今日占比');
    badge.id = 'hmTopicsBadge';
    title.append(h2, badge);
    var sub = el('p', 'hm-sub');
    sub.id = 'hmTopicsSub';
    sub.textContent = '在榜样本内占比 · 占比变化单位 pp';
    hl.append(title, sub);
    head.append(hl);
    var body = el('div');
    body.id = 'hmTopicsBody';
    var foot = el('div', 'hm-topicfoot');
    var radar = el('button', 'hm-btn soft', '查看完整数据雷达 →');
    radar.id = 'hmTopicsRadar';
    radar.type = 'button';
    radar.addEventListener('click', function () { openRadar(); });
    foot.append(radar);
    card.append(head, body, foot);
    S.refs.topicsBody = body;
    S.refs.topicsBadge = badge;
    S.refs.topicsSub = sub;
    S.refs.topicsRadar = radar;
    return card;
  }

  function buildFanqieCard() {
    var card = el('section', 'hm-card hm-fanqie');
    card.setAttribute('aria-labelledby', 'hmFanqieTitle');
    var head = el('div', 'hm-head');
    var hl = el('div', 'hm-headl');
    var title = el('div', 'hm-title');
    var h2 = el('h2', '', '番茄小说热榜');
    h2.id = 'hmFanqieTitle';
    title.append(h2, el('span', 'hm-badge', '公开阅读榜'));
    var sub = el('p', 'hm-sub');
    sub.id = 'hmFanqieSub';
    sub.textContent = '女频 · 前 10 名 · 正在读取…';
    hl.append(title, sub);
    var seg = el('div', 'hm-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '番茄榜单频道');
    var female = el('button', '', '女频');
    female.id = 'hmFqFemale';
    female.type = 'button';
    female.setAttribute('aria-pressed', 'true');
    female.addEventListener('click', function () { switchFanqie('female'); });
    var male = el('button', '', '男频');
    male.id = 'hmFqMale';
    male.type = 'button';
    male.setAttribute('aria-pressed', 'false');
    male.addEventListener('click', function () { switchFanqie('male'); });
    seg.append(female, male);
    head.append(hl, seg);
    var body = el('div');
    body.id = 'hmFanqieBody';
    var foot = el('div', 'hm-footline');
    var note = el('p', 'hm-note', '阅读数为榜单 read_count（非实时在读人数）；标签由简介自动提取（非官网标签，可能不全或误提）。点击书目去番茄灵感阅读。');
    var more = el('button', 'hm-link', '去番茄灵感 →');
    more.id = 'hmFanqieMore';
    more.type = 'button';
    more.addEventListener('click', function () { nav('inspire'); });
    foot.append(note, more);
    card.append(head, body, foot);
    S.refs.fanqieBody = body;
    S.refs.fanqieSub = sub;
    S.refs.fqFemale = female;
    S.refs.fqMale = male;
    return card;
  }

  function buildRecentCard() {
    var card = el('section', 'hm-card hm-recent');
    card.setAttribute('aria-labelledby', 'hmRecentTitle');
    var head = el('div', 'hm-head');
    var hl = el('div', 'hm-headl');
    var title = el('div', 'hm-title');
    var h2 = el('h2', '', '最近报告与创作项目');
    h2.id = 'hmRecentTitle';
    title.append(h2);
    var sub = el('p', 'hm-sub', '本机剧本库报告 · 番茄灵感创作项目');
    hl.append(title, sub);
    head.append(hl);
    var wrap = el('div', 'hm-recentwrap');
    var sh1 = el('div', 'hm-subhead');
    var h3a = el('h3', '', '最近报告');
    var moreReports = el('button', 'hm-link', '全部报告 →');
    moreReports.id = 'hmMoreReports';
    moreReports.type = 'button';
    moreReports.addEventListener('click', function () { nav('me', 'library'); });
    sh1.append(h3a, moreReports);
    var reportsBody = el('div');
    reportsBody.id = 'hmReportsBody';
    var pblock = el('div');
    pblock.id = 'hmProjectsBlock';
    pblock.hidden = true;
    var sh2 = el('div', 'hm-subhead');
    var h3b = el('h3', '', '创作项目');
    var moreProjects = el('button', 'hm-link', '去番茄灵感 →');
    moreProjects.id = 'hmMoreProjects';
    moreProjects.type = 'button';
    moreProjects.addEventListener('click', function () { nav('inspire'); });
    sh2.append(h3b, moreProjects);
    var projectsBody = el('div');
    projectsBody.id = 'hmProjectsBody';
    pblock.append(sh2, projectsBody);
    wrap.append(sh1, reportsBody, pblock);
    card.append(head, wrap);
    S.refs.reportsBody = reportsBody;
    S.refs.projectsBlock = pblock;
    S.refs.projectsBody = projectsBody;
    return card;
  }

  function buildStatic() {
    var root = S.root;
    root.replaceChildren();
    root.classList.remove('hm-searching');
    root.setAttribute('data-home-ready', '1');

    var hero = buildHero();
    var results = buildResults();
    var actions = buildActions();
    var grid = el('div', 'hm-grid');
    var colL = el('div', 'hm-col');
    colL.append(buildBoardCard(), buildTopicsCard());
    var colR = el('div', 'hm-col');
    colR.append(buildFanqieCard(), buildRecentCard());
    grid.append(colL, colR);
    var toastEl = el('div', 'hm-toast');
    toastEl.id = 'hmToast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    toastEl.hidden = true;
    S.refs.toast = toastEl;

    root.append(hero, results, actions, grid, toastEl);

    if (S.refs.form) S.refs.form.addEventListener('submit', onSearchSubmit);
    if (S.refs.clearSearch) S.refs.clearSearch.addEventListener('click', clearSearch);

    // 初始形态（随后 refresh() 会立即进入真实加载态）
    renderHotChips();
    renderStats();
    renderBoard();
    renderTopics();
    renderFanqie();
    renderReports();
    renderProjects();
  }

  // ==========================================================================
  // 7. 网络与错误文案
  // ==========================================================================
  function isOffline() { var o = byId('offline'); return !!(o && o.checked); }
  function humanError(err) {
    var m = err && err.message ? String(err.message) : '';
    if (!m) return '请求失败，请稍后重试。';
    if (/Failed to fetch|NetworkError|Load failed|fetch failed|network/i.test(m)) return '无法连接本机服务，请确认研究台正在运行。';
    return m;
  }
  function getJSON(path, params, opts) {
    var url = '/api/' + path;
    if (params) {
      var qs = new URLSearchParams();
      for (var k in params) {
        if (Object.prototype.hasOwnProperty.call(params, k) && params[k] != null && params[k] !== '') qs.set(k, String(params[k]));
      }
      var q = qs.toString();
      if (q) url += '?' + q;
    }
    var init = { cache: 'no-store', headers: { Accept: 'application/json' } };
    if (opts && opts.signal) init.signal = opts.signal;
    return fetch(url, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
        if (!res.ok || (data && data.error)) throw new Error((data && data.error) || ('请求失败（' + res.status + '）'));
        if (data == null) throw new Error('未收到有效数据，请检查本机服务。');
        return data;
      });
    });
  }

  // ==========================================================================
  // 8. 热词 / 统计条
  // ==========================================================================
  function hotKeywords() {
    var out = [];
    function add(w) {
      var s = str(w).slice(0, 14);
      if (!s) return;
      for (var i = 0; i < out.length; i++) { if (out[i] === s || out[i].indexOf(s) >= 0 || s.indexOf(out[i]) >= 0) return; }
      out.push(s);
    }
    var st = S.state;
    if (st) {
      if (Array.isArray(st.topics)) for (var i = 0; i < Math.min(2, st.topics.length); i++) add(st.topics[i] && st.topics[i].name);
      var rows = rankedRows(st);
      for (var j = 0; j < Math.min(3, rows.length); j++) {
        var title = str(rows[j].title);
        if (title.length >= 4 && title.length <= 8) add(title);
      }
    }
    for (var k = 0; k < FIXED_HOT.length; k++) add(FIXED_HOT[k]);
    return out.slice(0, 9);
  }

  function renderHotChips() {
    var wrap = S.refs.hotChips;
    if (!wrap) return;
    wrap.replaceChildren();
    var list = hotKeywords();
    for (var i = 0; i < list.length; i++) {
      (function (kw) {
        var b = el('button', 'hm-chip-hot', kw);
        b.type = 'button';
        b.setAttribute('aria-label', '搜索热门词：' + kw);
        b.addEventListener('click', function () {
          if (S.refs.input) { try { S.refs.input.value = kw; } catch (e) {} }
          runSearch(kw);
        });
        wrap.append(b);
      })(list[i]);
    }
  }

  function renderStats() {
    var box = S.refs.stats;
    if (!box) return;
    var items = [];
    var st = S.state;
    if (st) {
      var ranked = rankedRows(st);
      if (ranked.length) items.push({ label: '在榜短剧', value: String(ranked.length), unit: '', title: '红果热播榜当前在榜剧目数' });
      if (Number.isFinite(st.dramaCount)) items.push({ label: '补录档案', value: String(st.dramaCount), unit: '部', title: '当前在榜剧目中已补录公开历史档案的部数' });
    }
    if (Number.isFinite(S.hitsTotal)) items.push({ label: '爆款库', value: String(S.hitsTotal), unit: '篇', title: '爆款库全部条目数（拆解 / 试读 / 方法论 / 榜单 / 开源剧本等）' });
    if (S.fanqieMeta) {
      var m = S.fanqieMeta;
      if (Number.isFinite(m.total) && m.total > 0) {
        items.push({ label: '番茄榜', value: String(m.total), unit: '本', title: '番茄公开榜单分类合计（按分类汇总，可能跨分类重复）' });
      } else if (Number.isFinite(m.categories) && m.categories > 0) {
        items.push({ label: '番茄榜', value: String(m.categories), unit: '个分类', title: '番茄公开榜单覆盖 ' + m.categories + ' 个分类（男频 + 女频），每榜最多 100 名；总本数未汇总' });
      }
    }
    box.replaceChildren();
    if (!items.length) { box.hidden = true; return; }
    box.hidden = false;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var s = el('span', 'hm-stat');
      s.append(el('span', '', it.label), el('b', '', it.value));
      if (it.unit) s.append(el('span', '', it.unit));
      if (it.title) s.title = it.title;
      box.append(s);
    }
  }

  // ==========================================================================
  // 9. 短剧热榜
  // ==========================================================================
  function deltaClass(d) {
    if (!Number.isFinite(d)) return 'flat';
    return d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
  }
  function rankPillText(rank) { return rank <= 3 ? 'TOP ' + rank : '第 ' + rank + ' 名'; }

  function topCard(row, index) {
    var isFirst = index === 0;
    var card = el('button', 'hm-topcard' + (isFirst ? ' is-first' : '') + (row.rank === 2 ? ' rank-2' : row.rank === 3 ? ' rank-3' : ''));
    card.type = 'button';
    card.setAttribute('data-drama', str(row.title));
    card.title = '点击去「边看边拆」自动搜索：' + str(row.title);
    card.addEventListener('click', function () { openDrama(row.title); });
    var toprow = el('span', 'hm-toprow');
    toprow.append(el('span', 'hm-rankpill', rankPillText(row.rank)));
    var meta = el('span', 'hm-topmeta');
    if (row.topic) meta.append(el('span', 'hm-topicchip', str(row.topic)));
    var eps = Number(row.episodeCount);
    if (Number.isFinite(eps) && eps > 0) meta.append(el('span', 'hm-tope', Math.round(eps) + ' 集'));
    toprow.append(meta);
    var d = Number.isFinite(row.delta) ? row.delta : null;
    var pill = el('span', 'hm-delta ' + deltaClass(d), fmtDeltaText(d));
    pill.title = d == null ? '本机暂无上一观测日，首日不计算涨跌' : '较本机上一观测日 ' + (d > 0 ? '+' : '') + fmtHeat(Math.abs(d));
    toprow.append(pill);
    card.append(toprow);
    var titleEl = el('span', 'hm-top-title', str(row.title));
    titleEl.title = str(row.title);
    card.append(titleEl);
    var heat = el('span', 'hm-heatline');
    heat.append(el('span', 'hm-heatlab', '热度'), el('b', '', fmtHeat(row.heat)), el('span', 'hm-go', '去拆解 →'));
    card.append(heat);
    if (isFirst) {
      var series = pickSeries(row);
      if (series.points.length >= 2) {
        var sp = el('span', 'hm-topspark');
        sp.title = seriesTitle(series);
        sp.append(sparkLine(series.points.map(function (p) { return p.v; }), { dot: false, fill: 'rgba(255,106,47,.12)' }));
        card.append(sp);
        card.append(el('span', 'hm-topspark-note', '走势：' + (series.source === 'history' ? '本机日线' : series.source === 'archive' ? '公开档案（非本机热度）' : '本机日内')));
      }
    }
    return card;
  }

  function boardRow(row) {
    var btn = el('button', 'hm-row');
    btn.type = 'button';
    btn.setAttribute('data-drama', str(row.title));
    btn.title = '点击去「边看边拆」自动搜索：' + str(row.title);
    btn.addEventListener('click', function () { openDrama(row.title); });
    btn.append(el('span', 'hm-rowrank', String(row.rank)));
    var main = el('span', 'hm-rowmain');
    var title = el('span', 'hm-rowtitle', str(row.title));
    title.title = str(row.title);
    main.append(title);
    var sub = el('span', 'hm-rowsub');
    if (row.topic) sub.append(el('span', 'hm-rowtopic', str(row.topic)));
    var eps = Number(row.episodeCount);
    if (Number.isFinite(eps) && eps > 0) sub.append(el('span', 'hm-rowep', Math.round(eps) + ' 集'));
    main.append(sub);
    btn.append(main);
    var series = pickSeries(row);
    if (series.points.length >= 2) {
      var sp = el('span', 'hm-rowspark');
      sp.title = seriesTitle(series);
      sp.append(sparkLine(series.points.map(function (p) { return p.v; })));
      btn.append(sp);
    } else {
      btn.append(el('span', 'hm-spark-none', '—'));
    }
    var end = el('span', 'hm-rowend');
    end.append(el('b', 'hm-rowheat', fmtHeat(row.heat)));
    var d = Number.isFinite(row.delta) ? row.delta : null;
    var de = el('span', 'hm-rowdelta ' + deltaClass(d), fmtDeltaText(d));
    de.title = d == null ? '本机暂无上一观测日，首日不计算涨跌' : '较本机上一观测日 ' + (d > 0 ? '+' : '') + fmtHeat(Math.abs(d));
    end.append(de);
    btn.append(end);
    return btn;
  }

  function boardSkeleton() {
    var box = el('div');
    box.append(loadingLine('正在读取本机热榜快照…'), skeletonRows(4));
    return box;
  }
  function boardEmpty(err) {
    var actions = [];
    if (err) actions.push({ label: '重试读取', kind: 'primary', onClick: function () { refresh(); } });
    else actions.push({ label: '去刷新热榜', kind: 'primary', onClick: goRefreshRadar });
    if (err) actions.push({ label: '去刷新热榜', kind: 'soft', onClick: goRefreshRadar });
    actions.push({ label: '打开完整数据雷达', kind: 'soft', onClick: openRadar });
    return emptyBox({
      icon: 'flame',
      title: err ? '热榜快照读取失败' : '还没有热榜快照',
      text: err ? (err + ' 可重试读取；也可去完整数据雷达刷新热榜。') : '本机尚未采集到红果热播榜。先刷新热榜，或在完整数据雷达中查看与刷新。',
      actions: actions
    });
  }
  function renderBoardChips(model) {
    var wrap = S.refs.boardChips;
    if (!wrap) return;
    wrap.replaceChildren();
    function add(label, value) {
      var b = el('button', 'hm-chip', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String((model.filter || '') === value));
      b.addEventListener('click', function () {
        S.topicFilter = value;
        renderBoard();
      });
      wrap.append(b);
    }
    add('全部', '');
    for (var i = 0; i < model.filters.length; i++) add(model.filters[i], model.filters[i]);
  }
  function renderBoardSub(model) {
    var sub = S.refs.boardSub;
    if (!sub) return;
    var bits = [];
    var at = S.state && S.state.at;
    bits.push('本机快照 ' + (at ? fmtDateTime(at) : '—'));
    bits.push('在榜 ' + model.total + ' 部');
    if (model.filter) bits.push('已筛选「' + model.filter + '」' + model.filteredCount + ' 部');
    sub.textContent = bits.join(' · ');
  }

  function renderBoard() {
    var body = S.refs.boardBody;
    if (!body) return;
    var chips = S.refs.boardChips, notice = S.refs.boardNotice, sub = S.refs.boardSub, note = S.refs.boardNote;
    if (notice) { notice.replaceChildren(); notice.hidden = true; }
    if (note) note.textContent = BASE_BOARD_NOTE + (S.state && S.state.warning ? ' 提示：' + S.state.warning : '');
    if (!S.state) {
      if (chips) chips.replaceChildren();
      if (sub) sub.textContent = S.stateLoading ? '本机快照 · 正在读取…' : (S.stateError ? '本机快照读取失败' : '本机快照 · 暂无数据');
      if (S.stateLoading) body.replaceChildren(boardSkeleton());
      else body.replaceChildren(boardEmpty(S.stateError || ''));
      return;
    }
    var model = buildBoardModel(S.state, S.topicFilter);
    if (model.filter !== S.topicFilter) S.topicFilter = model.filter;
    if (!model.total) {
      if (chips) chips.replaceChildren();
      if (sub) sub.textContent = '本机快照 · 暂无在榜剧目';
      body.replaceChildren(boardEmpty(S.stateError || ''));
      return;
    }
    if (S.stateError && notice) {
      notice.hidden = false;
      notice.replaceChildren(el('span', '', '刷新失败，展示上次数据：' + S.stateError));
      var retry = el('button', 'hm-mini-link', '重试');
      retry.type = 'button';
      retry.addEventListener('click', function () { refresh(); });
      notice.append(retry);
    }
    renderBoardChips(model);
    renderBoardSub(model);
    body.replaceChildren();
    if (!model.top3.length) {
      body.append(emptyBox({
        icon: 'flame', title: '没有匹配的剧目', text: '该题材当前没有在榜剧目，换一个题材或查看完整数据雷达。',
        actions: [{ label: '查看完整数据雷达', kind: 'soft', onClick: openRadar }]
      }));
      return;
    }
    var top = el('div', 'hm-top3');
    for (var i = 0; i < model.top3.length; i++) top.append(topCard(model.top3[i], i));
    body.append(top);
    if (model.rest.length) {
      var rows = el('div', 'hm-rows');
      for (var j = 0; j < model.rest.length; j++) rows.append(boardRow(model.rest[j]));
      body.append(rows);
    }
    if (model.more > 0) {
      body.append(el('p', 'hm-note', (model.filter ? '已筛选「' + model.filter + '」共 ' + model.filteredCount + ' 部' : '当前在榜 ' + model.total + ' 部') + '，这里展示前 10 部；其余 ' + model.more + ' 部请到「完整数据雷达」查看。'));
    }
  }

  // ==========================================================================
  // 10. 题材热度趋势
  // ==========================================================================
  function renderTopics() {
    var box = S.refs.topicsBody;
    if (!box) return;
    var badge = S.refs.topicsBadge, sub = S.refs.topicsSub;
    box.replaceChildren();
    if (badge) badge.textContent = '今日占比';
    if (!S.state) {
      if (sub) sub.textContent = S.stateLoading ? '正在读取本机题材数据…' : '本机题材数据暂不可用';
      if (S.stateLoading) box.append(loadingLine('正在读取题材数据…'));
      else box.append(inlineEmpty((S.stateError ? '题材数据读取失败：' + S.stateError + ' ' : '暂无题材数据。') + '可打开完整数据雷达查看。', []));
      return;
    }
    var m = buildTopicModel(S.state);
    if (!m.rows.length) {
      if (sub) sub.textContent = '本机快照暂无题材统计';
      box.append(inlineEmpty('暂无题材数据，可打开完整数据雷达查看。', []));
      return;
    }
    if (sub) sub.textContent = '今日在榜 ' + (m.coverage.onChart || 0) + ' 部样本内占比（题材热度和 ÷ 在榜总热度）';
    if (badge) badge.textContent = m.useArchive ? '占比 + 档案参考' : '今日占比';

    var list = el('div', 'hm-topiclist');
    for (var i = 0; i < m.rows.length; i++) {
      var t = m.rows[i];
      var row = el('div', 'hm-topic');
      var head = el('div', 'hm-topichead');
      head.append(el('span', 'hm-topicname', t.name));
      if (t.count != null) head.append(el('span', 'hm-topiccount', t.count + ' 部'));
      head.append(el('span', 'hm-topicval', fmtShare(t.share)));
      var de = el('span', 'hm-topicdelta ' + deltaClass(t.delta), t.delta == null ? '—' : fmtPp(t.delta));
      de.title = t.delta == null ? '本机日线不足 2 天，暂无占比变化' : '较上一观测日份额变化 ' + fmtPp(t.delta);
      head.append(de);
      var bar = el('div', 'hm-topicbar');
      var fill = el('i');
      try { fill.style.width = Math.max(0, Math.min(100, t.share * 100)).toFixed(1) + '%'; } catch (e) {}
      bar.append(fill);
      row.append(head, bar);
      list.append(row);
    }
    box.append(list);

    if (m.useArchive) {
      var arch = el('div', 'hm-archive');
      var ah = el('div', 'hm-archivehead');
      ah.append(el('b', '', '公开档案参考 · 每部平均热度'), el('small', '', '本机日线不足 2 天，趋势参考公开档案'));
      arch.append(ah);
      if (m.archive.length) {
        var al = el('div', 'hm-archlist');
        for (var j = 0; j < m.archive.length; j++) {
          var at = m.archive[j];
          var ar = el('div', 'hm-archrow');
          ar.append(el('span', 'hm-archname', at.name));
          var sp = el('span', 'hm-archspark');
          var vals = at.points.map(function (p) { return Number.isFinite(p.avg) ? p.avg : null; });
          if (vals.filter(function (v) { return v != null; }).length >= 2) sp.append(sparkLine(vals, { stroke: '#ff7a3d', fill: 'rgba(255,122,61,.10)' }));
          else sp.append(el('span', 'hm-spark-none', '—'));
          sp.title = archiveTitle(at);
          ar.append(sp);
          var am = el('span', 'hm-archmeta');
          am.append(el('b', '', '均热 ' + (at.avg != null ? fmtYi(at.avg) + '/部' : '—')), ' · 覆盖 ' + (at.n || '—') + ' 部');
          if (at.days) am.append(' · ' + at.days + ' 天');
          ar.append(am);
          al.append(ar);
        }
        arch.append(al);
      } else {
        arch.append(el('p', 'hm-topicnote', '当前暂无公开档案数据；本机日线积累后将显示占比变化。'));
      }
      arch.append(el('p', 'hm-topicnote', archiveNote(m)));
      box.append(arch);
    } else {
      box.append(el('p', 'hm-topicnote', '本机日线 ' + m.days + ' 天，占比变化按相邻观测日份额差（pp）计算，仅代表本机在榜样本内；日线不足 2 天时参考公开档案。'));
    }
  }

  // ==========================================================================
  // 11. 番茄小说热榜
  // ==========================================================================
  function fanqieRow(b, index) {
    var row = el('button', 'hm-fqrow' + (index === 0 ? ' top' : index === 1 ? ' top2' : ''));
    row.type = 'button';
    var name = str(b.name) || str(b.title) || '未命名';
    var id = str(b.id);
    row.setAttribute('data-book-id', id);
    row.title = '点击去番茄灵感阅读：' + name;
    row.addEventListener('click', function () { openBook(id); });
    row.append(el('span', 'hm-fqrank', String(Number.isFinite(b.rank) ? b.rank : index + 1)));
    var main = el('span', 'hm-fqmain');
    var t = el('span', 'hm-fqname', name);
    t.title = name;
    main.append(t);
    main.append(el('span', 'hm-fqauth', str(b.author) || '作者未知'));
    var tags = Array.isArray(b.tags) ? b.tags.map(String).filter(Boolean) : [];
    if (tags.length) {
      var trow = el('span', 'hm-fqtags');
      for (var i = 0; i < Math.min(2, tags.length); i++) {
        var tg = el('span', 'hm-fqtag', tags[i]);
        tg.title = '简介标签（自动提取，非官网）';
        trow.append(tg);
      }
      trow.append(el('span', 'hm-fqtagnote', '简介标签·自动提取'));
      main.append(trow);
    }
    row.append(main);
    var read = el('span', 'hm-fqread');
    read.append(el('small', '', '阅读数'));
    var rc = b.readCount;
    var hasRc = rc != null && Number.isFinite(Number(rc));
    read.append(el('b', '', hasRc ? fmtCount(Number(rc)) : '—'));
    if (!hasRc) read.title = '榜单未提供阅读数';
    row.append(read);
    return row;
  }

  function renderFanqie() {
    var body = S.refs.fanqieBody;
    if (!body) return;
    var female = S.refs.fqFemale, male = S.refs.fqMale, sub = S.refs.fanqieSub;
    var isF = S.fanqieGender !== 'male';
    if (female) female.setAttribute('aria-pressed', String(isF));
    if (male) male.setAttribute('aria-pressed', String(!isF));
    var label = isF ? '女频' : '男频';
    var st = S.fanqie || { status: 'loading' };
    body.replaceChildren();
    if (st.status === 'offline') {
      if (sub) sub.textContent = label + ' · 页面离线';
      body.append(emptyBox({
        icon: 'book', title: '页面离线',
        text: '番茄榜单需要联网，已跳过加载；关闭「页面离线」后可刷新，或直接去番茄灵感查看。',
        actions: [{ label: '去番茄灵感查看', kind: 'soft', onClick: function () { nav('inspire'); } }]
      }));
      return;
    }
    if (st.status === 'loading' || st.status === 'idle') {
      if (sub) sub.textContent = label + ' · 前 10 名 · 正在读取…';
      var wrap = el('div');
      wrap.append(loadingLine('正在读取番茄榜…'), skeletonRows(4));
      body.append(wrap);
      return;
    }
    if (st.status === 'error') {
      if (sub) sub.textContent = label + ' · 读取失败';
      body.append(emptyBox({
        icon: 'book', title: '番茄榜暂时读取失败',
        text: (st.error || '请稍后重试') + ' 不影响首页其它内容，可去番茄灵感查看。',
        actions: [
          { label: '重试', kind: 'primary', onClick: function () { loadFanqie(); } },
          { label: '去番茄灵感查看', kind: 'soft', onClick: function () { nav('inspire'); } }
        ]
      }));
      return;
    }
    var data = st.data || {};
    var books = Array.isArray(data.books) ? data.books : [];
    var cat = str(data.categoryName);
    var rankName = str(data.rankName) || '阅读榜';
    if (sub) sub.textContent = label + ' · ' + rankName + (cat ? ' · ' + cat : '') + ' · 前 ' + books.length + ' 名';
    if (!books.length) {
      body.append(emptyBox({
        icon: 'book', title: '榜单暂无书目', text: '番茄公开榜单暂时没有返回书目，可稍后重试或去番茄灵感查看。',
        actions: [
          { label: '重试', kind: 'soft', onClick: function () { loadFanqie(); } },
          { label: '去番茄灵感查看', kind: 'soft', onClick: function () { nav('inspire'); } }
        ]
      }));
      return;
    }
    var list = el('div', 'hm-fqlist');
    for (var i = 0; i < books.length && i < 10; i++) list.append(fanqieRow(books[i], i));
    body.append(list);
  }

  function switchFanqie(gender) {
    var g = gender === 'male' ? 'male' : 'female';
    if (S.fanqieGender === g && S.fanqie && S.fanqie.status === 'ok') return;
    S.fanqieGender = g;
    loadFanqie();
  }
  function stopFanqie(offline) {
    S.fanqieSeq++;
    if (S.fanqieCtrl) { try { S.fanqieCtrl.abort(); } catch (e) {} S.fanqieCtrl = null; }
    S.fanqie = { status: offline ? 'offline' : 'idle', data: null, error: null };
    renderFanqie();
  }
  function loadFanqie() {
    var seq = ++S.fanqieSeq;
    if (S.fanqieCtrl) { try { S.fanqieCtrl.abort(); } catch (e) {} S.fanqieCtrl = null; }
    if (isOffline()) {
      S.fanqie = { status: 'offline', data: null, error: null };
      renderFanqie();
      return Promise.resolve();
    }
    var ctrl = new AbortController();
    S.fanqieCtrl = ctrl;
    S.fanqie = { status: 'loading', data: null, error: null };
    renderFanqie();
    var gender = S.fanqieGender;
    return getJSON('fanqieRank/list', { gender: gender, size: 10 }, { signal: ctrl.signal }).then(function (data) {
      if (seq !== S.fanqieSeq) return;
      var books = Array.isArray(data && data.books) ? data.books.filter(function (b) { return b && (b.name || b.title); }) : [];
      S.fanqie = {
        status: 'ok',
        data: { gender: data.gender || gender, categoryName: str(data.categoryName), rankName: str(data.rankName) || '阅读榜', total: data.total, books: books },
        error: null
      };
      renderFanqie();
    }).catch(function (err) {
      if (seq !== S.fanqieSeq || isAbort(err)) return;
      S.fanqie = { status: 'error', data: null, error: humanError(err) };
      renderFanqie();
    }).then(function () {
      if (seq === S.fanqieSeq) S.fanqieCtrl = null;
    });
  }
  function loadFanqieMeta() {
    if (isOffline()) {
      S.fanqieMeta = null;
      S.fanqieMetaLoaded = true;
      renderStats();
      return Promise.resolve();
    }
    return getJSON('fanqieRank/categories').then(function (data) {
      var meta = parseCategories(data);
      if (meta) S.fanqieMeta = meta;
      S.fanqieMetaLoaded = true;
      renderStats();
    }).catch(function () {
      S.fanqieMetaLoaded = true;
      renderStats();
    });
  }

  // ==========================================================================
  // 12. 最近报告与创作项目
  // ==========================================================================
  function reportItem(it) {
    var kind = it.kind === 'book' ? 'book' : 'report';
    var title = str(it.title) || (kind === 'book' ? '未命名小说台本' : '未命名报告');
    var b = el('button', 'hm-item');
    b.type = 'button';
    b.title = (kind === 'report' ? '打开报告：' : '查看小说台本：') + title;
    b.addEventListener('click', function () {
      if (kind === 'report') openReport(it.id);
      else nav('me', 'library');
    });
    var ico = el('span', 'hm-itemico' + (kind === 'book' ? ' book' : ''));
    ico.append(icon(kind === 'book' ? 'book' : 'doc', 16));
    var main = el('span', 'hm-itemmain');
    var tt = el('span', 'hm-itemtitle', title);
    tt.title = title;
    main.append(tt);
    var meta = el('span', 'hm-itemmeta');
    meta.append(el('span', 'hm-kindtag', kind === 'report' ? '拆剧报告' : '小说台本'));
    var src = str(it.source) || (kind === 'book' ? '导入文件' : '素材');
    var srcEl = el('span', '', '来源：' + (src.length > 16 ? src.slice(0, 16) + '…' : src));
    srcEl.title = '来源：' + src;
    meta.append(srcEl);
    var dateEl = el('span', '', it.at ? fmtDateShort(it.at) : '日期未知');
    if (it.at) dateEl.title = '时间：' + fmtDateTime(it.at);
    meta.append(dateEl);
    main.append(meta);
    var go = el('span', 'hm-itemgo');
    go.append(icon('chevron', 14));
    b.append(ico, main, go);
    return b;
  }

  function renderReports() {
    var box = S.refs.reportsBody;
    if (!box) return;
    var lib = S.library;
    box.replaceChildren();
    if (!lib.loaded && lib.loading) { box.append(skeletonRows(2)); return; }
    if (lib.error && !lib.loaded) {
      box.append(errorBox('最近报告读取失败：' + lib.error, function () { loadLibrary(); }));
      return;
    }
    var list = (lib.reports.length ? lib.reports : lib.items).slice(0, 4);
    if (lib.error) {
      var n = el('div', 'hm-notice error');
      n.append(el('span', '', '刷新失败，展示上次报告：' + lib.error));
      var r = el('button', 'hm-mini-link', '重试');
      r.type = 'button';
      r.addEventListener('click', function () { loadLibrary(); });
      n.append(r);
      box.append(n);
    }
    if (!list.length) {
      box.append(inlineEmpty('还没有报告。去「拆爆款」走一遍边看边拆或上传视频后拆，报告会保存在这里。', [{ label: '去拆爆款', kind: 'soft', onClick: function () { nav('break', 'watch'); } }]));
      return;
    }
    var wrap = el('div', 'hm-list');
    for (var i = 0; i < list.length; i++) wrap.append(reportItem(list[i]));
    box.append(wrap);
  }

  function projectItem(pr) {
    var b = el('button', 'hm-item');
    b.type = 'button';
    b.title = '打开创作项目：' + pr.title + (pr.stage ? '（' + pr.stage + '）' : '');
    b.setAttribute('data-project-id', pr.id);
    b.addEventListener('click', function () { openProject(pr); });
    var ico = el('span', 'hm-itemico proj');
    ico.append(icon('folder', 16));
    var main = el('span', 'hm-itemmain');
    var tt = el('span', 'hm-itemtitle', pr.title);
    tt.title = pr.title;
    main.append(tt);
    var meta = el('span', 'hm-itemmeta');
    if (pr.stage) meta.append(el('span', 'hm-kindtag stage', pr.stage));
    if (pr.subtitle) {
      var subEl = el('span', '', pr.subtitle.length > 18 ? pr.subtitle.slice(0, 18) + '…' : pr.subtitle);
      subEl.title = pr.subtitle;
      meta.append(subEl);
    }
    if (pr.progress) meta.append(el('span', '', '进度 ' + pr.progress));
    var upd = el('span', '', '更新 ' + fmtDateTime(pr.updatedAt));
    if (pr.updatedAt) upd.title = '更新时间：' + pr.updatedAt;
    meta.append(upd);
    main.append(meta);
    var go = el('span', 'hm-itemgo');
    go.append(icon('chevron', 14));
    b.append(ico, main, go);
    return b;
  }

  function renderProjects() {
    var block = S.refs.projectsBlock, body = S.refs.projectsBody;
    if (!block || !body) return;
    var p = S.projects;
    var show = p.available || p.items.length > 0;
    block.hidden = !show;
    if (!show) return;
    body.replaceChildren();
    if (!p.items.length) {
      body.append(inlineEmpty('还没有创作项目。去番茄灵感选一本小说，按「策划 → 集纲 → 正文」开始。', [{ label: '去番茄灵感', kind: 'soft', onClick: function () { nav('inspire'); } }]));
      return;
    }
    var list = el('div', 'hm-list');
    for (var i = 0; i < p.items.length; i++) list.append(projectItem(p.items[i]));
    body.append(list);
  }

  // ==========================================================================
  // 13. 数据加载（各区块互不阻塞；失败只影响局部）
  // ==========================================================================
  function loadState() {
    S.stateLoading = true;
    if (!S.state) { renderBoard(); renderTopics(); }
    return getJSON('state').then(function (data) {
      if (!data || typeof data !== 'object') throw new Error('未收到有效快照数据');
      S.state = data;
      S.stateError = null;
    }).catch(function (err) {
      S.stateError = humanError(err);
    }).then(function () {
      S.stateLoading = false;
      S.stateLoaded = true;
      renderBoard();
      renderTopics();
      renderHotChips();
      renderStats();
    });
  }
  function loadHitsTotal() {
    return getJSON('hits/list', { limit: 1 }).then(function (data) {
      var t = Number(data && data.total);
      if (Number.isFinite(t) && t >= 0) S.hitsTotal = Math.round(t);
      renderStats();
    }).catch(function () { renderStats(); });
  }
  function requestLibrary(signal) {
    S.library.loading = true;
    S.library.error = null;
    renderReports();
    return getJSON('library', null, signal ? { signal: signal } : null).then(function (data) {
      var items = Array.isArray(data && data.items) ? data.items.filter(Boolean) : [];
      S.library.items = items;
      S.library.reports = items.filter(function (it) { return it && it.kind === 'report'; });
      S.library.loaded = true;
      S.library.loading = false;
      S.library.error = null;
      renderReports();
      return items;
    }).catch(function (err) {
      S.library.loading = false;
      if (isAbort(err)) { renderReports(); throw err; }
      S.library.error = humanError(err);
      renderReports();
      throw err;
    });
  }
  function loadLibrary(signal) {
    if (signal) return requestLibrary(signal);
    if (S.library.promise) return S.library.promise;
    var p = requestLibrary(null).catch(function () {});
    S.library.promise = p;
    p.then(function () { if (S.library.promise === p) S.library.promise = null; });
    return p;
  }
  function ensureLibrary(signal) {
    if (S.library.loaded) return Promise.resolve(S.library.items);
    if (S.library.promise) {
      return S.library.promise.then(function () {
        if (S.library.loaded) return S.library.items;
        return loadLibrary(signal).then(function () {
          if (S.library.loaded) return S.library.items;
          throw new Error(S.library.error || '本地报告读取失败');
        });
      });
    }
    return loadLibrary(signal).then(function () {
      if (S.library.loaded) return S.library.items;
      throw new Error(S.library.error || '本地报告读取失败');
    });
  }
  function loadProjects() {
    S.projects.loading = true;
    return getJSON('inspire/projects').then(function (data) {
      var raw = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
      var list = [];
      for (var i = 0; i < raw.length; i++) if (raw[i] && typeof raw[i] === 'object') list.push(projectFields(raw[i]));
      list.sort(function (a, b) {
        var ta = Date.parse(a.updatedAt), tb = Date.parse(b.updatedAt);
        return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
      });
      S.projects.items = list.slice(0, 3);
      S.projects.available = true;
      S.projects.error = null;
      S.projects.loading = false;
      renderProjects();
    }).catch(function () {
      S.projects.loading = false;
      if (!S.projects.items.length) S.projects.available = false;
      renderProjects();
    });
  }

  // ==========================================================================
  // 14. 导航（优先 Shell；降级旧页签/提示；节点异步就绪用 150ms 轮询）
  // ==========================================================================
  function waitForNode(id, tries, interval) {
    var total = Number.isFinite(tries) ? tries : 20;
    var gap = Number.isFinite(interval) ? interval : 150;
    return new Promise(function (resolve) {
      var n = 0;
      function tick() {
        var node = byId(id);
        if (node) { resolve(node); return; }
        n++;
        if (n >= total) { resolve(null); return; }
        setTimeout(tick, gap);
      }
      setTimeout(tick, gap);
    });
  }
  function safeScroll(target, block) {
    if (!target) return;
    try {
      if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth', block: block || 'start' });
    } catch (e) {
      try { target.scrollIntoView(); } catch (e2) {}
    }
  }
  function goOldTab(page, sub) {
    var map = {
      home: 'tabRadar',
      break: sub === 'watch' ? 'tabTheater' : sub === 'hits' ? 'tabHits' : 'tabStudio',
      inspire: 'tabFanqie',
      me: sub === 'library' ? 'tabLibrary' : sub === 'coach' ? 'tabCoach' : sub === 'guide' ? 'tabGuide' : 'tabBook'
    };
    var tab = byId(map[page] || '');
    if (tab) { try { tab.click(); return true; } catch (e) {} }
    return false;
  }
  function shellGo(page, sub) {
    var shell = window.Shell;
    if (shell && typeof shell.go === 'function') {
      try { shell.go(page, sub); return true; } catch (e) {}
    }
    return goOldTab(page, sub);
  }
  function navFailed() { toast('页面导航尚未就绪，请稍后重试'); }
  function nav(page, sub) {
    if (shellGo(page, sub)) return true;
    navFailed();
    return false;
  }
  function openRadar() {
    var shell = window.Shell;
    if (shell && typeof shell.openRadar === 'function') {
      try { shell.openRadar(); return true; } catch (e) {}
    }
    var tab = byId('tabRadar');
    if (tab) { try { tab.click(); return true; } catch (e) {} }
    toast('完整数据雷达暂不可用，请确认页面已加载完成');
    return false;
  }
  function goRefreshRadar() {
    if (!openRadar()) return;
    waitForNode('refresh', 10, 150).then(function (btn) {
      if (btn && !btn.disabled) { try { btn.click(); } catch (e) {} }
    });
  }
  function openReport(id) {
    var rid = str(id);
    if (!rid) return;
    var shell = window.Shell;
    if (shell && typeof shell.openReport === 'function') {
      try { shell.openReport(rid); return; } catch (e) {}
    }
    // 旧版降级：在 #reportSelect 里选中并触发 change
    var sel = byId('reportSelect');
    if (sel) {
      try {
        var opts = sel.options ? Array.prototype.slice.call(sel.options) : [];
        var exists = false;
        for (var i = 0; i < opts.length; i++) if (opts[i] && opts[i].value === rid) { exists = true; break; }
        if (!exists && typeof Option === 'function') sel.add(new Option('报告', rid));
        sel.value = rid;
        var tab = byId('tabStudio');
        if (tab) { try { tab.click(); } catch (e) {} }
        if (typeof Event === 'function') sel.dispatchEvent(new Event('change'));
        else if (typeof sel.onchange === 'function') sel.onchange();
        return;
      } catch (e) {}
    }
    toast('报告打开入口尚未就绪，请稍后重试');
  }
  function openBook(id) {
    var bid = str(id);
    if (!bid) return;
    var shell = window.Shell;
    if (shell && typeof shell.openBook === 'function') {
      try { shell.openBook(bid); return; } catch (e) {}
    }
    window.__pendingBookId = bid;
    try {
      if (typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('inspire:open', { detail: { id: bid } }));
      }
    } catch (e) {}
    if (shell && typeof shell.go === 'function') {
      try { shell.go('inspire'); return; } catch (e) {}
    }
    var tab = byId('tabFanqie');
    if (tab) { try { tab.click(); return; } catch (e) {} }
    toast('已记录书号 ' + bid + '，番茄灵感页就绪后可在榜单中打开');
  }
  function openProject(p) {
    var proj = p || {};
    var pid = str(proj.id), bid = str(proj.bookId);
    var shell = window.Shell;
    function tryOpen() {
      var ui = window.InspireUI;
      if (pid && ui && typeof ui.openProject === 'function') {
        try {
          var r = ui.openProject(pid);
          if (r && typeof r.catch === 'function') r.catch(function () {});
          return true;
        } catch (e) {}
      }
      return false;
    }
    function tryBook() {
      if (bid && shell && typeof shell.openBook === 'function') {
        try { shell.openBook(bid); return true; } catch (e) {}
      }
      return false;
    }
    function stayInspire() {
      var flow = byId('inspireFlow');
      if (flow) safeScroll(flow, 'start');
    }
    if (!shell || typeof shell.go !== 'function') {
      if (tryOpen() || tryBook()) return;
      var oldTab = byId('tabFanqie');
      if (oldTab) { try { oldTab.click(); return; } catch (e) {} }
      navFailed();
      return;
    }
    try { shell.go('inspire'); } catch (e) {}
    var tries = 0;
    function attempt() {
      var ui = window.InspireUI;
      if (ui && typeof ui.openProject === 'function') {
        if (tryOpen()) return;
        tries++;
        if (tries >= 20) { if (!tryBook()) stayInspire(); return; }
        setTimeout(attempt, 150);
        return;
      }
      tries++;
      if (tries >= 3) { if (!tryBook()) stayInspire(); return; }
      setTimeout(attempt, 150);
    }
    setTimeout(attempt, 150);
  }

  function openHitsList() {
    if (!shellGo('break', 'hits')) { navFailed(); return; }
    waitForNode('hitsTabList', 20, 150).then(function (tab) {
      if (tab && tab.getAttribute && tab.getAttribute('aria-pressed') !== 'true') { try { tab.click(); } catch (e) {} }
    });
  }
  function openHitsLogic() {
    if (!shellGo('break', 'hits')) { navFailed(); return; }
    waitForNode('hitsTabLogic', 20, 150).then(function (tab) {
      if (tab) { try { tab.click(); } catch (e) {} }
    });
  }
  function openFanqieReader() {
    if (!shellGo('inspire')) { navFailed(); return; }
    waitForNode('fanqie', 20, 150).then(function (node) {
      if (!node) return;
      return sleep(120).then(function () { safeScroll(node, 'start'); });
    });
  }
  function openModelSettings() {
    if (!shellGo('me', 'coach')) { navFailed(); return; }
    waitForNode('coachModelCard', 20, 150).then(function (card) {
      if (card) safeScroll(card, 'center');
    });
  }
  function handleAction(key) {
    if (key === 'watch') { if (!shellGo('break', 'watch')) navFailed(); return; }
    if (key === 'upload') { if (!shellGo('break', 'upload')) navFailed(); return; }
    if (key === 'hits') { openHitsList(); return; }
    if (key === 'logic') { openHitsLogic(); return; }
    if (key === 'inspire') { if (!shellGo('inspire')) navFailed(); return; }
    if (key === 'read') { openFanqieReader(); return; }
    if (key === 'coach') { if (!shellGo('me', 'coach')) navFailed(); return; }
    if (key === 'model') { openModelSettings(); return; }
  }

  // 剧集点击：跳「边看边拆」→ 轮询 #tgQuery/#tgSearchBtn（150ms×20）→ 填值并点击搜索。
  function openDrama(title) {
    var t = str(title);
    if (!t) return;
    if (!shellGo('break', 'watch')) { navFailed(); return; }
    if (isOffline()) toast('页面离线：已跳到「边看边拆」；关闭「页面离线」后可自动搜索该剧');
    waitForNode('tgQuery', 20, 150).then(function (input) {
      if (!input) return;
      var btn = byId('tgSearchBtn');
      var p = btn ? Promise.resolve(btn) : waitForNode('tgSearchBtn', 5, 150);
      return p.then(function (b) {
        if (!b) return;
        try { input.value = t; } catch (e) {}
        try { if (!b.disabled) b.click(); } catch (e) {}
      });
    });
  }
  // 爆款库结果点击：跳爆款库 → 轮询 #hitsQ → 切列表视图 → 设值并点 #hitsSearch。
  function openHits(title) {
    var t = str(title);
    if (!t) return;
    if (!shellGo('break', 'hits')) { navFailed(); return; }
    waitForNode('hitsQ', 20, 150).then(function (input) {
      if (!input) return;
      var listTab = byId('hitsTabList');
      if (listTab && listTab.getAttribute && listTab.getAttribute('aria-pressed') !== 'true') { try { listTab.click(); } catch (e) {} }
      var btn = byId('hitsSearch');
      var p = btn ? Promise.resolve(btn) : waitForNode('hitsSearch', 5, 150);
      return p.then(function (b) {
        if (!b) return;
        try { input.value = t; } catch (e) {}
        try { b.click(); } catch (e) {}
      });
    });
  }

  // ==========================================================================
  // 15. 统一搜索（短剧 / 爆款库 / 番茄书号 / 本地报告；各源独立并发 + AbortController）
  // ==========================================================================
  function theaterItem(it) {
    var title = str(it.title);
    var b = el('button', 'hm-srcitem');
    b.type = 'button';
    b.title = '点击去「边看边拆」自动搜索：' + title;
    b.setAttribute('data-drama', title);
    b.addEventListener('click', function () { openDrama(title); });
    var tr = el('span', 'hm-srcitem-title');
    tr.append(el('span', 'hm-srcitem-name', title), el('span', 'hm-srcitem-go', '去拆解 →'));
    b.append(tr);
    var meta = el('span', 'hm-srcitem-meta');
    var added = 0;
    var eps = Number(it.episodes);
    if (Number.isFinite(eps) && eps > 0) { meta.append(el('span', '', Math.round(eps) + ' 集')); added++; }
    if (str(it.heat)) { meta.append(el('span', '', str(it.heat))); added++; }
    if (it.tags && it.tags.length) { meta.append(el('span', '', it.tags.slice(0, 2).join(' / '))); added++; }
    if (added) b.append(meta);
    if (it.description) {
      var d = el('span', 'hm-srcitem-desc', it.description);
      d.title = it.description;
      b.append(d);
    }
    return b;
  }
  function hitsItem(it) {
    var title = str(it.title);
    var b = el('button', 'hm-srcitem');
    b.type = 'button';
    b.title = '点击去爆款库搜索：' + title;
    b.addEventListener('click', function () { openHits(title); });
    var tr = el('span', 'hm-srcitem-title');
    tr.append(el('span', 'hm-kindtag', hitKindLabel(it.kind)), el('span', 'hm-srcitem-name', title), el('span', 'hm-srcitem-go', '去爆款库 →'));
    b.append(tr);
    if (it.excerpt) {
      var d = el('span', 'hm-srcitem-desc', it.excerpt);
      d.title = it.excerpt;
      b.append(d);
    }
    var meta = el('span', 'hm-srcitem-meta');
    var added = 0;
    if (it.tags && it.tags.length) { meta.append(el('span', '', it.tags.slice(0, 3).join(' · '))); added++; }
    if (Number.isFinite(it.heat)) { meta.append(el('span', '', '热度 ' + fmtHeat(it.heat))); added++; }
    if (added) b.append(meta);
    return b;
  }
  function bookCard(bk) {
    var b = el('button', 'hm-srcitem hm-bookcard');
    b.type = 'button';
    b.title = '去番茄灵感阅读《' + bk.title + '》';
    b.setAttribute('data-book-id', bk.id);
    b.addEventListener('click', function () { openBook(bk.id); });
    b.append(el('span', 'hm-booktitle', bk.title));
    var meta = el('span', 'hm-bookmeta');
    var added = 0;
    if (bk.author) { meta.append(el('span', '', bk.author)); added++; }
    if (bk.category) { meta.append(el('span', '', bk.category)); added++; }
    if (bk.chapters) { meta.append(el('span', '', '共 ' + bk.chapters + ' 章')); added++; }
    if (bk.value != null) { meta.append(el('span', '', '阅读数 ' + fmtCount(bk.value))); added++; }
    if (added) b.append(meta);
    if (bk.tags && bk.tags.length) {
      var trow = el('span', 'hm-booktags');
      for (var i = 0; i < bk.tags.length; i++) {
        var tg = el('span', 'hm-fqtag', bk.tags[i]);
        tg.title = '简介标签（自动提取，非官网）';
        trow.append(tg);
      }
      trow.append(el('span', 'hm-fqtagnote', '简介标签·自动提取'));
      b.append(trow);
    }
    b.append(el('span', 'hm-srcitem-go', '去番茄灵感阅读 →'));
    return b;
  }
  function reportSearchItem(it) {
    var title = str(it.title) || '未命名报告';
    var b = el('button', 'hm-srcitem');
    b.type = 'button';
    b.title = '打开报告：' + title;
    b.addEventListener('click', function () { openReport(it.id); });
    var tr = el('span', 'hm-srcitem-title');
    tr.append(el('span', 'hm-kindtag', '拆剧报告'), el('span', 'hm-srcitem-name', title), el('span', 'hm-srcitem-go', '打开 →'));
    b.append(tr);
    var meta = el('span', 'hm-srcitem-meta');
    meta.append(el('span', '', '来源：' + (str(it.source) || '素材')), el('span', '', it.at ? fmtDateShort(it.at) : '日期未知'));
    b.append(meta);
    return b;
  }

  function prepareSearch(route, offline) {
    var states = {
      theater: offline
        ? { status: 'offline', items: [], message: '页面离线：短剧搜索已跳过。关闭「页面离线」后可搜索红果短剧。' }
        : { status: 'loading', items: [], message: '正在搜索红果短剧…' },
      hits: { status: 'loading', items: [], message: '正在搜索爆款库…' },
      fanqie: route.bookId
        ? (offline ? { status: 'offline', items: [], message: '页面离线：番茄书号查询已跳过。关闭「页面离线」后可联网查询。' } : { status: 'loading', items: [], message: '正在查询番茄书号…' })
        : { status: 'hint', items: [], message: '番茄书请从番茄灵感榜单进入，或输入 8–22 位书号查询。' },
      reports: { status: 'loading', items: [], message: '正在检索本地报告…' }
    };
    S.search.blocks = states;
    for (var i = 0; i < SEARCH_ORDER.length; i++) renderSearchBlock(SEARCH_ORDER[i]);
    updateSearchSummary();
  }

  function renderSearchBlock(name) {
    var ref = S.refs.searchBlocks && S.refs.searchBlocks[name];
    if (!ref) return;
    var def = SEARCH_BLOCKS[name];
    var state = (S.search.blocks && S.search.blocks[name]) || { status: 'loading', items: [] };
    var badgeText = '', badgeCls = 'hm-srcbadge';
    if (state.status === 'loading') badgeText = '搜索中…';
    else if (state.status === 'ok') { badgeText = state.items.length + ' ' + def.unit; badgeCls += ' ok'; }
    else if (state.status === 'error') { badgeText = '失败'; badgeCls += ' err'; }
    else if (state.status === 'offline') { badgeText = '已跳过'; badgeCls += ' off'; }
    else if (state.status === 'hint') badgeText = '书号查询';
    else badgeText = '0 ' + def.unit;
    ref.badge.textContent = badgeText;
    ref.badge.className = badgeCls;
    var body = ref.body;
    body.replaceChildren();
    if (state.status === 'loading') {
      var l = el('div', 'hm-srcloading');
      l.append(el('span', 'hm-spinner'), el('span', '', state.message || '正在搜索…'));
      body.append(l);
      return;
    }
    if (state.status === 'error') {
      body.append(errorBox(state.message || '搜索失败', function () { runSearch(S.search.query || ''); }));
      return;
    }
    if (state.status === 'offline') {
      var off = el('div', 'hm-srcempty');
      off.append(el('span', '', state.message || '页面离线'));
      if (name === 'fanqie') {
        var goFq = el('button', 'hm-btn soft', '去番茄灵感');
        goFq.type = 'button';
        goFq.addEventListener('click', function () { nav('inspire'); });
        off.append(goFq);
      }
      body.append(off);
      return;
    }
    if (state.status === 'hint') {
      var hint = el('div', 'hm-srcempty');
      hint.append(el('span', '', state.message || ''));
      var go = el('button', 'hm-btn soft', '去番茄灵感');
      go.type = 'button';
      go.addEventListener('click', function () { nav('inspire'); });
      hint.append(go);
      body.append(hint);
      return;
    }
    if (state.status === 'empty') {
      body.append(el('div', 'hm-srcempty', state.message || '没有找到相关内容。'));
      return;
    }
    if (state.status === 'ok') {
      var items = Array.isArray(state.items) ? state.items : [];
      if (name === 'fanqie') {
        for (var a = 0; a < items.length; a++) body.append(bookCard(items[a]));
        return;
      }
      if (name === 'theater') {
        for (var b = 0; b < items.length; b++) body.append(theaterItem(items[b]));
        return;
      }
      if (name === 'hits') {
        for (var c = 0; c < items.length; c++) body.append(hitsItem(items[c]));
        return;
      }
      for (var d = 0; d < items.length; d++) body.append(reportSearchItem(items[d]));
    }
  }

  function setSearchBlock(name, state, seq) {
    if (seq !== S.search.seq) return;
    S.search.blocks[name] = state;
    renderSearchBlock(name);
    updateSearchSummary();
  }
  function updateSearchSummary() {
    if (!S.refs.searchStatus) return;
    var out = summarizeSearch(S.search.blocks || {}, { query: S.search.query, offline: isOffline() });
    S.refs.searchStatus.textContent = out.text;
  }

  function searchTheater(route, seq, signal, offline) {
    if (offline) return;
    getJSON('theater/search', { q: route.query }, { signal: signal }).then(function (data) {
      if (seq !== S.search.seq) return;
      var raw = Array.isArray(data && data.items) ? data.items : [];
      var items = [];
      for (var i = 0; i < raw.length && items.length < 5; i++) {
        var it = raw[i];
        if (!it || !str(it.title)) continue;
        items.push({
          id: str(it.id), title: str(it.title), description: str(it.description),
          episodes: Number(it.episodes) || 0, heat: str(it.heat),
          tags: Array.isArray(it.tags) ? it.tags.map(String).filter(Boolean) : []
        });
      }
      if (items.length) setSearchBlock('theater', { status: 'ok', items: items, message: '' }, seq);
      else setSearchBlock('theater', { status: 'empty', items: [], message: '没有找到相关短剧，试试更短的关键词，或去「边看边拆」直接搜索。' }, seq);
    }).catch(function (err) {
      if (seq !== S.search.seq || isAbort(err)) return;
      setSearchBlock('theater', { status: 'error', items: [], message: '短剧搜索失败：' + humanError(err) }, seq);
    });
  }
  function searchHits(route, seq, signal) {
    getJSON('hits/list', { q: route.query, limit: 5 }, { signal: signal }).then(function (data) {
      if (seq !== S.search.seq) return;
      var raw = Array.isArray(data && data.items) ? data.items : [];
      var items = [];
      for (var i = 0; i < raw.length && items.length < 5; i++) {
        var it = raw[i];
        if (!it || !str(it.title)) continue;
        items.push({
          id: str(it.id), kind: str(it.kind), title: str(it.title),
          tags: Array.isArray(it.tags) ? it.tags.map(String).filter(Boolean) : [],
          excerpt: str(it.excerpt), heat: Number.isFinite(it.heat) ? it.heat : null
        });
      }
      if (items.length) setSearchBlock('hits', { status: 'ok', items: items, message: '' }, seq);
      else setSearchBlock('hits', { status: 'empty', items: [], message: '爆款库没有匹配内容，试试换一个关键词（如「闪婚」「逆袭」「重生」）。' }, seq);
    }).catch(function (err) {
      if (seq !== S.search.seq || isAbort(err)) return;
      setSearchBlock('hits', { status: 'error', items: [], message: '爆款库搜索失败：' + humanError(err) }, seq);
    });
  }
  function searchFanqieBook(route, seq, signal, offline) {
    if (offline || !route.bookId) return;
    getJSON('fanqieRank/book', { id: route.bookId }, { signal: signal }).then(function (data) {
      if (seq !== S.search.seq) return;
      var book = normalizeBookDetail(data, route.bookId);
      if (!book) { setSearchBlock('fanqie', { status: 'error', items: [], message: '番茄书目查询失败：未返回有效书目，请核对书号。' }, seq); return; }
      setSearchBlock('fanqie', { status: 'ok', items: [book], message: '' }, seq);
    }).catch(function (err) {
      if (seq !== S.search.seq || isAbort(err)) return;
      setSearchBlock('fanqie', { status: 'error', items: [], message: '番茄书目查询失败：' + humanError(err) }, seq);
    });
  }
  function searchReports(route, seq, signal) {
    ensureLibrary(signal).then(function (items) {
      if (seq !== S.search.seq) return;
      var found = matchReports(items, route.query, 5);
      if (found.length) setSearchBlock('reports', { status: 'ok', items: found, message: '' }, seq);
      else setSearchBlock('reports', { status: 'empty', items: [], message: '本地报告中没有匹配项；报告从「拆爆款」生成后会出现在这里。' }, seq);
    }).catch(function (err) {
      if (seq !== S.search.seq || isAbort(err)) return;
      setSearchBlock('reports', { status: 'error', items: [], message: '本地报告读取失败：' + humanError(err) }, seq);
    });
  }

  function onSearchSubmit(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    var val = S.refs.input ? S.refs.input.value : '';
    runSearch(val);
  }
  function runSearch(raw) {
    var route = routeSearch(raw);
    if (!route.query) {
      if (S.search.active) { clearSearch(); return; }
      toast('请输入搜索关键词：短剧名、爆款主题、番茄书号或报告名');
      try { if (S.refs.input && typeof S.refs.input.focus === 'function') S.refs.input.focus(); } catch (e) {}
      return;
    }
    if (S.search.ctrl) { try { S.search.ctrl.abort(); } catch (e) {} }
    var ctrl = new AbortController();
    S.search.ctrl = ctrl;
    var seq = ++S.search.seq;
    S.search.active = true;
    S.search.query = route.query;
    S.search.route = route;
    if (S.refs.input) { try { S.refs.input.value = route.query; } catch (e) {} }
    if (S.root) S.root.classList.add('hm-searching');
    if (S.refs.results) S.refs.results.hidden = false;
    if (S.refs.resultsQuery) S.refs.resultsQuery.textContent = '「' + route.query + '」';
    var offline = isOffline();
    prepareSearch(route, offline);
    try {
      if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 900px)').matches && S.refs.results && typeof S.refs.results.scrollIntoView === 'function') {
        S.refs.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (e) {}
    var signal = ctrl.signal;
    searchTheater(route, seq, signal, offline);
    searchHits(route, seq, signal);
    searchFanqieBook(route, seq, signal, offline);
    searchReports(route, seq, signal);
  }
  function clearSearch() {
    if (S.search.ctrl) { try { S.search.ctrl.abort(); } catch (e) {} S.search.ctrl = null; }
    S.search.seq++;
    S.search.active = false;
    S.search.query = '';
    S.search.route = null;
    if (S.root) S.root.classList.remove('hm-searching');
    if (S.refs.results) S.refs.results.hidden = true;
    if (S.refs.resultsQuery) S.refs.resultsQuery.textContent = '';
    if (S.refs.searchStatus) S.refs.searchStatus.textContent = '';
    if (S.refs.input) { try { S.refs.input.value = ''; } catch (e) {} }
    try { if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
  }

  // ==========================================================================
  // 16. 离线联动 / 初始化 / 刷新
  // ==========================================================================
  function onOfflineChange() {
    if (isOffline()) {
      stopFanqie(true);
      S.fanqieMeta = null;
      renderStats();
    } else {
      loadFanqieMeta();
      loadFanqie();
    }
    if (S.search.active && S.search.query) runSearch(S.search.query);
  }
  function bindOfflineWatcher() {
    var off = byId('offline');
    if (off && S.offlineEl !== off) {
      S.offlineEl = off;
      off.addEventListener('change', onOfflineChange);
    }
  }
  function ensureInit() {
    var root = byId(HOME_ID);
    if (!root) return false;
    if (S.inited && S.root === root) { bindOfflineWatcher(); return true; }
    S.root = root;
    ensureStyle();
    buildStatic();
    S.inited = true;
    bindOfflineWatcher();
    return true;
  }
  function refresh() {
    if (!ensureInit()) return Promise.resolve(false);
    bindOfflineWatcher();
    if (S.refreshing) return S.refreshing;
    var p = Promise.all([
      loadState(),
      loadHitsTotal(),
      loadFanqieMeta(),
      loadFanqie(),
      loadLibrary(),
      loadProjects()
    ]).then(function () { S.loadedOnce = true; return true; }, function () { S.loadedOnce = true; return false; });
    S.refreshing = p;
    p.then(function () { if (S.refreshing === p) S.refreshing = null; });
    return p;
  }
  function init() {
    if (!ensureInit()) return Promise.resolve(false);
    return S.refreshing || refresh();
  }
  function boot() {
    var ok = false;
    try { ok = ensureInit(); } catch (e) { ok = false; }
    if (ok) {
      try { init(); } catch (e) {}
      return;
    }
    // #home 尚未就绪（极少数异步挂载场景）：150ms×20 轮询，就绪后自动渲染。
    var n = 0;
    var timer = setInterval(function () {
      n++;
      try {
        if (ensureInit()) { clearInterval(timer); init(); }
        else if (n >= 20) clearInterval(timer);
      } catch (e) { clearInterval(timer); }
    }, 150);
  }

  // 供测试与集成使用：HomeUI 只暴露 init/refresh；纯函数挂 HOME_TEST。
  window.HomeUI = { init: init, refresh: refresh, version: '0.6.0', _test: PURE };
  window.HOME_TEST = PURE;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
