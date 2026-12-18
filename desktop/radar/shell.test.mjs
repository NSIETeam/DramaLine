// shell.test.mjs — 0.6 四页签信息架构（index.html + ui-shell.js）静态契约回归。
// 只读源码做结构断言；真实点击/跳转由浏览器 E2E 覆盖。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const HTML = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const SHELL = readFileSync(new URL('./ui-shell.js', import.meta.url), 'utf8');
const HOME = readFileSync(new URL('./ui-home.js', import.meta.url), 'utf8');
const BREAK = readFileSync(new URL('./ui-breakdown.js', import.meta.url), 'utf8');
const INSPIRE = readFileSync(new URL('./ui-inspire.js', import.meta.url), 'utf8');

function hasTag(html, id) {
  return new RegExp(`<[a-z]+[^>]*\\bid="${id}"`).test(html);
}

test('顶层页面容器：只有 4 个 page，均带 data-page 与初始 hidden', () => {
  const pages = [...HTML.matchAll(/<section[^>]*class="page"[^>]*>/g)].map((m) => m[0]);
  assert.equal(pages.length, 4, '顶层 page 数量为 4');
  for (const [id, name] of [['pageHome', 'home'], ['pageBreak', 'break'], ['pageInspire', 'inspire'], ['pageMe', 'me']]) {
    assert.ok(hasTag(HTML, id), '缺少 #' + id);
    const tag = pages.find((t) => t.includes(`id="${id}"`));
    assert.ok(tag, '#' + id + ' 应为 class="page"');
    assert.match(tag, new RegExp(`data-page="${name}"`));
  }
  assert.equal(hasTag(HTML, 'pageRadar'), false, '旧 #pageRadar 不应残留');
});

test('顶部导航 4 项 + 移动底部 4 项：data-nav 与文案齐全', () => {
  const top = ['navHome:home:首页', 'navBreak:break:拆爆款', 'navInspire:inspire:番茄灵感', 'navMe:me:我的'];
  for (const spec of top) {
    const [id, nav, label] = spec.split(':');
    const re = new RegExp(`<button[^>]*id="${id}"[^>]*data-nav="${nav}"[^>]*>[\\s\\S]*?</button>`);
    const m = HTML.match(re);
    assert.ok(m, '缺少 ' + id);
    assert.ok(m[0].includes(label), id + ' 文案应为「' + label + '」');
    assert.match(m[0], /aria-pressed="(true|false)"/);
  }
  assert.match(HTML, /class="mainnav"[^>]*aria-label="主导航"/);
  assert.match(HTML, /id="bottomNav"[^>]*aria-label="主导航（移动端）"/);
  for (const [id, nav] of [['mnavHome', 'home'], ['mnavBreak', 'break'], ['mnavInspire', 'inspire'], ['mnavMe', 'me']]) {
    assert.match(HTML, new RegExp(`<button[^>]*id="${id}"[^>]*data-nav="${nav}"`), '缺少 ' + id);
  }
});

test('拆爆款页：三个子切换 + 三个面板 + 共享报告区（#theater/#studio/#hits/#reports 各在其位）', () => {
  for (const sub of ['watch', 'upload', 'hits']) {
    assert.match(HTML, new RegExp(`<button[^>]*data-break="${sub}"[^>]*aria-pressed="(true|false)"`), '缺少子切换 ' + sub);
  }
  for (const [panel, child] of [['breakWatch', 'theater'], ['breakUpload', 'studio'], ['breakHits', 'hits'], ['breakReports', 'reports']]) {
    assert.ok(hasTag(HTML, panel), '缺少 #' + panel);
    const re = new RegExp(`id="${panel}"[\\s\\S]*?id="${child}"`);
    assert.match(HTML, re, '#' + child + ' 应在 #' + panel + ' 内');
  }
  // #reports 不在 #studio 内（旧结构会把报告卡锁在上传子页里）
  const studioStart = HTML.indexOf('id="studio"');
  const studioEnd = HTML.indexOf('id="breakHits"');
  const reportsAt = HTML.indexOf('id="reports"');
  assert.ok(studioStart > 0 && studioEnd > studioStart && reportsAt > studioStart, '#reports 应在 #studio 之后');
  const studioChunk = HTML.slice(studioStart, studioEnd);
  assert.equal(studioChunk.match(/id="reports"/), null, '#reports 不应嵌在 #studio 内');
  // 共享报告区在 #pageBreak 内（两个拆法都能看到）
  const pageBreak = HTML.slice(HTML.indexOf('id="pageBreak"'), HTML.indexOf('id="pageInspire"'));
  assert.match(pageBreak, /id="breakReports"[\s\S]*id="reports"/);
});

test('番茄灵感页：#fanqie 与 #inspireFlow 都在 #pageInspire 内', () => {
  const page = HTML.slice(HTML.indexOf('id="pageInspire"'), HTML.indexOf('id="pageMe"'));
  assert.match(page, /id="fanqieWrap"[\s\S]*id="fanqie"/);
  assert.match(page, /id="inspireFlow"/);
});

test('我的页：四个子切换与面板一一对应，#insight/#shelf/#reader 归「更多工具」', () => {
  for (const sub of ['library', 'coach', 'guide', 'more']) {
    assert.match(HTML, new RegExp(`<button[^>]*data-me="${sub}"[^>]*aria-pressed="(true|false)"`), '缺少子切换 ' + sub);
  }
  for (const [panel, child] of [['meLibrary', 'libraryPage'], ['meCoach', 'coach'], ['meGuide', 'guide'], ['meMore', 'insight'], ['meMore', 'shelf'], ['meMore', 'reader']]) {
    const re = new RegExp(`id="${panel}"[\\s\\S]*?id="${child}"`);
    assert.match(HTML, re, '#' + child + ' 应在 #' + panel + ' 内');
  }
});

test('旧页签保留在隐藏的 #legacyNav 中，供旧代码 .click() 兼容重定向', () => {
  const nav = HTML.match(/<div id="legacyNav"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(nav, '缺少 #legacyNav');
  assert.match(HTML, /<div id="legacyNav"[^>]*\bhidden\b/);
  for (const id of ['tabRadar', 'tabStudio', 'tabTheater', 'tabHits', 'tabFanqie', 'tabCoach', 'tabLibrary', 'tabGuide', 'tabBook', 'tabInsight']) {
    assert.match(nav[1], new RegExp(`id="${id}"`), '旧页签 ' + id + ' 应在 #legacyNav 中');
    assert.match(SHELL, new RegExp(`${id}:\\s*'`), 'ui-shell.js 缺少 ' + id + ' 的重定向映射');
  }
});

test('脚本顺序：ui-shell → ui-home → ui-breakdown → ui-inspire（都在 ui-coach 之后）', () => {
  const order = ['ui-coach.js', 'ui-shell.js', 'ui-home.js', 'ui-breakdown.js', 'ui-inspire.js'];
  let prev = -1;
  for (const f of order) {
    const at = HTML.indexOf(`<script src="/${f}"></script>`);
    assert.ok(at > prev, f + ' 顺序或引入方式不对');
    prev = at;
  }
});

test('ui-shell.js 契约：不直接隐藏新页面、不使用 innerHTML/eval、暴露完整 Shell API', () => {
  for (const k of ['go', 'current', 'currentSub', 'openRadar', 'openReport', 'openBook', 'openShelfBook', 'ready', 'state', 'refresh']) {
    assert.match(SHELL, new RegExp(`\\b${k}\\b`), 'Shell 缺少 ' + k);
  }
  assert.doesNotMatch(SHELL, /\.innerHTML\b/);
  assert.doesNotMatch(SHELL, /document\.write\s*\(/);
  assert.doesNotMatch(SHELL, /\beval\s*\(/);
  // 离开边看边拆应暂停视频
  assert.match(SHELL, /leavingWatch[\s\S]*?pauseTheater\(\)/);
});

test('四个页面模块无动态 HTML 注入面；ui-inspire 仅允许写入纯静态骨架常量', () => {
  for (const [name, src] of [['ui-shell.js', SHELL], ['ui-home.js', HOME], ['ui-breakdown.js', BREAK], ['ui-inspire.js', INSPIRE]]) {
    assert.doesNotMatch(src, /\.outerHTML\b/, name + ' 使用了 outerHTML');
    assert.doesNotMatch(src, /document\.write\s*\(/, name + ' 使用了 document.write');
    assert.doesNotMatch(src, /\beval\s*\(/, name + ' 使用了 eval');
    assert.doesNotMatch(src, /new Function\s*\(/, name + ' 使用了 new Function');
  }
  assert.doesNotMatch(HOME, /\.innerHTML\b/);
  assert.doesNotMatch(BREAK, /\.innerHTML\b/);
  assert.doesNotMatch(SHELL, /\.innerHTML\b/);
  const assigns = [...INSPIRE.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.deepEqual(assigns, ['SKELETON'], 'ui-inspire 只允许 root.innerHTML = SKELETON');
  const skel = INSPIRE.slice(INSPIRE.indexOf('var SKELETON = ['), INSPIRE.indexOf('].join(', INSPIRE.indexOf('var SKELETON = [')));
  assert.ok(skel.length > 100 && !/\$\{/.test(skel), 'SKELETON 必须是纯静态字符串，不含模板插值');
});

test('ui-inspire.js 阶段提示文案写入真实存在的元素 id（inspPlanMsg / inspOutlineMsg / inspDraftMsg）', () => {
  // 回归：曾经用 byId('inspMsg'+cap(k)) 拼成不存在的 #inspMsgPlan，导致生成失败/检查/确认提示全部静默丢失。
  assert.doesNotMatch(INSPIRE, /byId\('inspMsg'\s*\+/);
  assert.match(INSPIRE, /function stageMsg\(k, text, type, opts\) \{\s*\n\s*var e = byId\('insp' \+ cap\(k\) \+ 'Msg'\);/);
  for (const k of ['Plan', 'Outline', 'Draft']) {
    assert.ok(INSPIRE.includes(`id="insp${k}Msg"`), '骨架缺少 #insp' + k + 'Msg');
  }
});

test('离线提示 #mode 初始 hidden，在线时不占首屏高度', () => {
  assert.match(HTML, /<p class="notice ok" id="mode"[^>]*\bhidden\b/);
});
