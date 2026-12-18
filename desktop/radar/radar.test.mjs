import {test} from 'node:test';import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {store,estimate,day,explain} from './radar.mjs';import {refresh,series,lookup} from './source.mjs';import {publicIP} from './media.mjs';
const iso=i=>new Date(Date.UTC(2026,0,i)).toISOString();
const chart=i=>Array.from({length:30},(_,j)=>({id:String(j),title:'样本'+j,heat:j?30-j:50+i,topic:j<5?'奇幻':'家庭',rank:j%10+1}));
test('重复刷新不凑天数，跨页重排，缺日不填零',()=>{const s=store(':memory:');s.add(iso(1),chart(1));s.add(iso(1).replace('00:00','01:00'),chart(2));let a=s.state();assert.equal(a.days,1);assert.equal(a.rows[0].heat,52);assert.equal(a.rows[11].rank,12);assert.equal(a.rows[0].delta,null);s.add(iso(3),chart(3));a=s.state();assert.equal(a.rows[0].delta,null);assert.equal(day('2026-12-16T16:00:00Z'),'2026-12-17');
 assert.equal(a.digest.length,0);
 assert.equal(a.rows[0].forecast7,null);assert.equal(a.rows[0].forecast7Why.value,null);assert.equal(a.rows[0].forecast7Why.need,14);
 s.put('archive','0',{entries:[{date:day(iso(1)),heat:100},{date:day(iso(3)),heat:140}]});s.put('archive','1',{entries:[{date:day(iso(1)),heat:50},{date:day(iso(3)),heat:30}]});a=s.state();
 assert.equal(a.archiveDigest.length,0);s.add(iso(2),chart(2));for(const [k,h] of [['0',100],['1',50]]){const v=s.get('archive',k);v.entries[0].date=day(iso(2));s.put('archive',k,v)}a=s.state();assert.equal(a.digest[0].movers[0].delta,1);assert.equal(a.archiveDigest.length,1);assert.equal(a.archiveDigest[0].date,day(iso(3)));assert.deepEqual(a.archiveDigest[0].movers[0],{title:'样本0',delta:40});assert.equal(a.archiveDigest[0].sample,2);s.db.close()});
test('预测门槛、日期与份额归一',()=>{const s=store(':memory:');for(let i=1;i<=56;i++){s.add(iso(i),chart(i));if(i===13)assert.equal(s.state().rows[0].forecast7,null);if(i===14)assert.ok(s.state().rows[0].forecast7>0);if(i===55)assert.equal(s.state().topics[0].forecast28,null)}const a=s.state();assert.ok(Math.abs(a.topics.reduce((n,t)=>n+t.forecast28,0)-1)<1e-10);assert.equal(a.rows[0].delta,1);assert.equal(estimate([],7),null);
 assert.equal(a.digest.length,55);assert.equal(a.digest[0].date,day(iso(56)));assert.equal(a.rows[0].forecast7Why.value,a.rows[0].forecast7);assert.equal(a.rows[0].forecast7Why.samples,14);assert.equal(a.rows[0].forecast7Why.trendPerDay,1);assert.ok(Math.abs(a.topics[0].why7.meanRecent-a.topics[0].why7.meanPrior)<1);s.db.close()});
test('预测依据公式与连续性缺口',()=>{const pts=n=>Array.from({length:n},(_,i)=>({date:day(new Date(Date.UTC(2026,0,1+i)).toISOString()),heat:100+i*2}));
 const w=explain(pts(14),7);assert.equal(w.value,127);assert.equal(w.meanRecent,120);assert.equal(w.meanPrior,106);assert.equal(w.trendPerDay,2);assert.equal(w.samples,14);assert.equal(w.missingDates,0);
 const gap=[...pts(13),{date:day(new Date(Date.UTC(2026,0,16)).toISOString()),heat:130}];const g=explain(gap,7);assert.equal(g.value,null);assert.equal(g.samples,14);assert.equal(g.missingDates,2);assert.equal(estimate(pts(13),7),null)});
test('离线搜索与分集、入口校验、失败仍能读旧榜',async()=>{const s=store(':memory:');s.add(iso(2),chart(2));s.put('series','a',{id:'a',title:'短剧'});s.put('episodes','a',[{number:1}]);assert.equal((await lookup(s,'短',true)).items.length,1);assert.equal((await series(s,'a',true)).episodes[0].number,1);await assert.rejects(refresh(s,{shortRank:async()=>({board:'ranklist_hot_play_sc',items:[]})}));assert.equal(s.state().rows.length,30);for(const ip of ['127.0.0.1','169.254.169.254','10.1.0.1','192.168.1.1','::1'])assert.equal(publicIP(ip),false);s.db.close()});

test('公开档案题材：逐日样本 n、每部均热 avg、样本内 share 与覆盖统计（不把热度和当占比）',()=>{
 const s=store(':memory:');
 // 第 1 天的 30 部第二天全部掉榜；它们即使有 archive 也不计入「当前在榜」公开档案统计。
 const off=Array.from({length:30},(_,j)=>({id:'off-'+j,title:'掉榜'+j,heat:999-j,topic:'奇幻',rank:j+1}));
 s.add(iso(1),off);s.put('archive','off-0',{entries:[{date:day(iso(1)),heat:9999}]});
 s.add(iso(2),chart(2));s.add(iso(3),chart(3));
 // 当前在榜剧的档案：奇幻 id0/id1，家庭 id5；每日覆盖剧数分别为 1 / 3 / 1，且奇幻 12-16 式的覆盖差可复算。
 s.put('archive','0',{entries:[{date:day(iso(1)),heat:100},{date:day(iso(2)),heat:200},{date:day(iso(3)),heat:400}]});
 s.put('archive','1',{entries:[{date:day(iso(2)),heat:300}]});
 s.put('archive','5',{entries:[{date:day(iso(2)),heat:50}]});
 const a=s.state();
 // 顶层覆盖统计：当前 30 部中 3 部已补录；当日（第 3 天）1 部；逐日覆盖 1–3 部；2 个题材有档案。
 assert.equal(a.rows.filter(r=>r.onChart).length,30);
 assert.equal(a.dramaCount,3);
 assert.equal(a.todayDramas,1);
 assert.deepEqual(a.daySampleRange,[1,3]);
 assert.equal(a.topicsWithHistory,2);
 assert.deepEqual(a.archiveTopics.map(t=>t.name),['奇幻','家庭']);
 const qh=a.archiveTopics[0],jt=a.archiveTopics[1];
 assert.equal(qh.samples,3);assert.equal(qh.last,400);
 assert.deepEqual(qh.history.map(p=>p.date),[day(iso(1)),day(iso(2)),day(iso(3))]);
 // 逐点 n / avg / share 与独立复算一致；share 是样本内份额（当日题材和÷当日已补录剧总和），不是原始热度和。
 assert.deepEqual(qh.history.map(p=>({date:p.date,n:p.n,avg:p.avg,share:p.share})),[
  {date:day(iso(1)),n:1,avg:100,share:1},
  {date:day(iso(2)),n:2,avg:250,share:500/550},
  {date:day(iso(3)),n:1,avg:400,share:1},
 ]);
 assert.deepEqual(jt.history,[{date:day(iso(2)),heat:50,n:1,avg:50,share:50/550}]);
 // 原始热度和仍保留在 heat 中（用于核对/展示），但 avg 与 share 分开给出。
 assert.deepEqual(qh.history.map(p=>p.heat),[100,500,400]);
 // 掉榜剧的档案不进入公开档案题材与覆盖统计。
 assert.ok(!a.archiveTopics.some(t=>t.history.some(p=>p.heat===9999)));
 // 本机日线题材 history 仍是本机份额口径，未混入公开档案。
 const liveQh=a.topics.find(t=>t.name==='奇幻');
 assert.equal(liveQh.history.length,3);
 assert.ok(Math.abs(liveQh.history[0].share-1)<1e-12);
 assert.ok(Math.abs(liveQh.history[1].share-162/487)<1e-12);
 assert.ok(Math.abs(liveQh.history[2].share-163/488)<1e-12);
 // 预测门槛仍按本机连续日点计算，公开档案字段不影响。
 assert.equal(a.rows.find(r=>r.id==='0').delta,1);
 s.db.close();
});

test('题材趋势 UI 回归：公开档案画每部均热而非原始热度和，本机≥2天仍画占比',()=>{
 const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
 const start=html.indexOf('function renderTopicTrend'),end=html.indexOf('let chartRow=null');
 assert.ok(start>=0&&end>start,'renderTopicTrend 应存在');
 const trend=html.slice(start,end);
 // 公开档案分支：绝不把原始热度和映射成 share；用 avg 画线，并标出 n / 覆盖。
 assert.ok(!/share:\s*p\.heat/.test(trend),'不得把公开档案原始热度和当占比/份额');
 assert.ok(trend.includes('每部已补录剧平均热度'));
 assert.ok(trend.includes('公开档案参考走势 · 每部已补录剧平均热度（非全榜；覆盖部数每日不同）'));
 assert.ok(trend.includes('本机连续≥2天后切换为本机样本内占比视图（非全榜）'));
 assert.ok(trend.includes("当日已补录 ${n||'—'} 部剧的平均热度"));
 assert.ok(trend.includes('vals=hs.map(p=>Number.isFinite(p.n)&&p.n>0&&Number.isFinite(p.avg)?p.avg:null)'));
 assert.ok(trend.includes('个题材有档案 / ${currentCount} 部中 ${dramaCount} 部已补录 / 当日 ${todayDramas} 部 / 每日 ${range[0]'));
 // 本机连续≥2天分支：仍画本机样本内题材占比（share）。
 assert.ok(trend.includes('本机日线 · 题材占比'));
 assert.ok(trend.includes('本机样本内题材占比走势'));
 assert.ok(trend.includes('ys(p.share)'));
 // 公开档案行 tooltip 不再写“占比走势”，改为当日已补录 n 部剧的平均热度。
 const m=/row\.title=`\$\{t\.name\} · 均热[\s\S]*?`;/.exec(trend);
 assert.ok(m,'公开档案行 tooltip 应存在');
 assert.ok(!m[0].includes('占比走势'),'公开档案行 tooltip 不得写占比走势');
 assert.ok(m[0].includes('当日已补录'));
 // 「每日动态」把 archiveDigest 的逐日可比样本部数暴露给 UI。
 assert.ok(html.includes("if(d.sample!=null)parts.push('同日可比样本 '+d.sample+' 部')"));
});
