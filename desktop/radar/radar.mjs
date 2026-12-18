import {DatabaseSync} from 'node:sqlite';
export const day = iso=> new Date(Date.parse(iso)+28800000).toISOString().slice(0,10);
const deltaDays=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
export function explain(points,h){
  const n=2*h,a=points.slice(-n);
  const gap=a.length?new Set(a.map(p=>p.date)).size:0;
  const span=a.length?deltaDays(a.at(-1).date,a[0].date)+1:0;
  const missingDates=Math.max(0,span-gap);
  if(a.length!==n||gap!==n||span!==n||a.some(p=>!Number.isFinite(p.heat)))
    return {value:null,samples:a.length,need:n,missingDates,meanRecent:null,meanPrior:null,trendPerDay:null};
  const mean=rows=>rows.reduce((s,p)=>s+p.heat,0)/h;
  const recent=mean(a.slice(h)),prior=mean(a.slice(0,h)),trendPerDay=(recent-prior)/h;
  return {value:Math.max(0,recent+.5*(recent-prior)),samples:n,need:n,missingDates:0,meanRecent:recent,meanPrior:prior,trendPerDay};
}
export function estimate(points,h){return explain(points,h).value}
export function store(path){
 const db=new DatabaseSync(path);db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS watched(id TEXT,at TEXT,d TEXT,heat REAL,PRIMARY KEY(id,at)); CREATE TABLE IF NOT EXISTS docs (kind TEXT,k TEXT,v TEXT, PRIMARY KEY(kind,k)); CREATE TABLE IF NOT EXISTS charts (at TEXT PRIMARY KEY, d TEXT, rows TEXT);`);
 const get=(kind,k)=>JSON.parse(db.prepare('SELECT v FROM docs WHERE kind=? AND k=?').get(kind,k)?.v??'null');
 const put=(kind,k,v)=>db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run(kind,k,JSON.stringify(v));
 const all=kind=>db.prepare('SELECT v FROM docs WHERE kind=? ORDER BY rowid DESC').all(kind).map(x=>JSON.parse(x.v));
 function add(at,rows){
  if(!rows.length||new Set(rows.map(x=>x.id)).size!==rows.length||rows.some(x=>!Number.isFinite(x.heat)||x.heat<0))throw Error('热度数据无效，保留上次快照');
  db.prepare('INSERT OR IGNORE INTO charts VALUES(?,?,?)').run(at,day(at),JSON.stringify(rows));
 }
 function state(){
  const history=db.prepare('SELECT at,d,rows FROM charts WHERE at IN (SELECT MAX(at) FROM charts GROUP BY d) ORDER BY at DESC LIMIT 120').all().reverse();
  const byId=new Map(),topics=new Map(),topicHeat=new Map(),daily=[];let top=[],total=0;
  for(const {rows,d} of history){
   top=JSON.parse(rows).sort((a,b)=>b.heat-a.heat).map((x,i)=>({...x,rank:i+1})); total=top.reduce((s,x)=>s+x.heat,0);const sums=new Map();
   for(const x of top){const y=byId.get(x.id);byId.set(x.id,{...x,history:[...(y?.history??[]),{date:d,heat:x.heat,rank:x.rank}]});
    const t=sums.get(x.topic)??{name:x.topic,count:0,heat:0};t.count++;t.heat+=x.heat;sums.set(x.topic,t)}
   if(total>0&&top.length===30)for(const t of sums.values()){
    const series=topics.get(t.name)??[];series.push({date:d,heat:t.heat/total});topics.set(t.name,series);
    const hs=topicHeat.get(t.name)??[];hs.push({date:d,heat:t.heat});topicHeat.set(t.name,hs);
   }
   daily.push({d,list:top});
  }
  const digest=[];
  for(let i=1;i<daily.length;i++){
   if(deltaDays(daily[i].d,daily[i-1].d)!==1)continue;
   const prev=new Map(daily[i-1].list.map(x=>[x.id,x])),curIds=new Set(daily[i].list.map(x=>x.id));
   const entered=daily[i].list.filter(x=>!prev.has(x.id)).map(x=>({title:x.title,rank:x.rank}));
   const left=daily[i-1].list.filter(x=>!curIds.has(x.id)).map(x=>({title:x.title,rank:x.rank}));
   const movers=daily[i].list.map(x=>({title:x.title,delta:x.heat-prev.get(x.id)?.heat})).filter(x=>Number.isFinite(x.delta)).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,4);
   const curT=new Map(),prevT=new Map();
   for(const [list,map] of [[daily[i].list,curT],[daily[i-1].list,prevT]])for(const x of list)map.set(x.topic,(map.get(x.topic)??0)+x.heat);
   const totalOf=m=>[...m.values()].reduce((a,b)=>a+b,0);const shareOf=(m,k)=>totalOf(m)?(m.get(k)??0)/totalOf(m):0;
   let topicShift=null;for(const k of new Set([...curT.keys(),...prevT.keys()])){const ds=shareOf(curT,k)-shareOf(prevT,k);if(!topicShift||Math.abs(ds)>Math.abs(topicShift.deltaShare))topicShift={topic:k,deltaShare:ds}}
   digest.push({date:daily[i].d,entered,left,movers,topicShift});
  }
  digest.reverse();
  const at=history.at(-1)?.at??null, today=history.at(-1)?.d;
  const changes=a=>a.length>1&&a.at(-1).date===today&&deltaDays(today,a.at(-2).date)===1?a.at(-1).heat-a.at(-2).heat:null;
  const summary=new Map();for(const x of top){const t=summary.get(x.topic)??{name:x.topic,count:0,heat:0};t.count++;t.heat+=x.heat;summary.set(t.name,t)}
  const overview=[...summary.values()].map(t=>{const a=topics.get(t.name)??[]; const pred=h=>a.at(-1)?.date===today?estimate(a,h):null;return {...t,share:total?t.heat/total:0,delta:changes(a),forecast7:pred(7),forecast28:pred(28),why7:explain(a,7),why28:explain(a,28),history:a.map(p=>({date:p.date,share:p.heat})),heatHistory:(topicHeat.get(t.name)??[]).map(p=>({date:p.date,heat:p.heat}))}}).sort((a,b)=>b.heat-a.heat);
  for(const h of [7,28]){const k='forecast'+h;const sum=overview.reduce((s,t)=>s+(t[k]??0),0);if(overview.some(t=>t[k]==null)||!sum)overview.forEach(t=>t[k]=null);else overview.forEach(t=>t[k]/=sum)}
  const rows=[...byId.values()].map(x=>{const onChart=x.history.at(-1).date===today; return {...x,onChart,rank:onChart?x.rank:null,delta:changes(x.history),forecast7:onChart?estimate(x.history,7):null,forecast7Why:explain(x.history,7)}}).sort((a,b)=>(a.rank??999)-(b.rank??999));
  const warnings=[];if(!at)warnings.push('尚无热播榜快照，请联网刷新。');else{if(Date.now()-Date.parse(at)>86400000)warnings.push('缓存超过 24 小时，不代表实时热度。');if(top.length<30)warnings.push('榜单不足 30 条，暂停题材增量比较。');if(history.length<2)warnings.push('只有一天记录，尚不能计算日涨幅。')}
  const watches=all('watch').filter(x=>x.active).map(x=>{const a=x.history;return {...x,heat:a.at(-1).heat,delta:changes(a),forecast7:estimate(a,7),forecast7Why:explain(a,7)}});
  for(const r of [...rows,...watches]){const a=r.history;r.acceleration=a.length>=3&&r.delta!==null&&deltaDays(today,a.at(-3).date)===2?r.delta-(a.at(-2).heat-a.at(-3).heat):null;}
  const clock=at=>new Date(Date.parse(at)+28800000).toISOString().slice(11,16);
  const points=db.prepare('SELECT at,rows FROM charts WHERE d=? ORDER BY at').all(today??'');
  const intraday=new Map();for(const point of points) for(const x of JSON.parse(point.rows)){
    if(!intraday.has(x.id))intraday.set(x.id,[]);
    intraday.get(x.id).push({time:clock(point.at),heat:x.heat});
  }
  for(const r of rows){r.intraday=intraday.get(r.id)??[];r.archive=get('archive',r.id)?.entries??[];r.archiveDelta=changes(r.archive);}
  for(const r of watches)r.intraday=db.prepare('SELECT at,heat FROM watched WHERE id=? AND d=? ORDER BY at').all(r.id,today??'').map(p=>({time:clock(p.at),heat:p.heat}));
  // 公开档案只汇总当前仍在榜的剧目（archiveTopics / archiveDigest 同源）。
  const current=rows.filter(r=>r.onChart);
  const byDate=new Map();
  for(const r of current)for(const p of r.archive??[]){if(!byDate.has(p.date))byDate.set(p.date,new Map());byDate.get(p.date).set(r.id,{title:r.title,heat:p.heat})}
  const aDates=[...byDate.keys()].sort(),archiveDigest=[];
  for(let i=1;i<aDates.length;i++){
   if(deltaDays(aDates[i],aDates[i-1])!==1)continue;
   const prev=byDate.get(aDates[i-1]),cur=byDate.get(aDates[i]);
   const comparable=[...cur].filter(([id])=>prev.has(id));const movers=comparable.map(([id,x])=>({title:x.title,delta:x.heat-prev.get(id).heat})).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,5);
   if(movers.length>=2)archiveDigest.push({date:aDates[i],movers,sample:comparable.length});
  }
  archiveDigest.reverse();
  // 逐日覆盖剧数不同（历史观测从 1 部逐步补录到 20+ 部），因此公开档案不能把
  // 原始热度和当“占比”或直接当趋势。每个题材历史点同时给出：
  //   n    当日该题材有档案的剧数；
  //   avg  当日原始热度和 ÷ n（每部已补录剧平均热度，跨日可比性优于热度和，但仍受覆盖影响）；
  //   share 当日该题材热度和 ÷ 当日全部已补录剧热度和（样本内份额，仅作参考/核对）；
  // 顶层给出题材数、有档案剧数、当日覆盖与逐日覆盖范围，供 UI 如实标注样本。
  const archTopics=new Map(),dayStats=new Map();
  for(const r of current)for(const p of r.archive??[]){
   const m=archTopics.get(r.topic)??new Map();const e=m.get(p.date)??{heat:0,n:0};e.heat+=p.heat;e.n++;m.set(p.date,e);archTopics.set(r.topic,m);
   const ds=dayStats.get(p.date)??{heat:0,n:0};ds.heat+=p.heat;ds.n++;dayStats.set(p.date,ds);
  }
  const archiveTopics=[...archTopics].map(([name,m])=>{
   const hist=[...m].sort((a,b)=>String(a[0]).localeCompare(String(b[0]))).map(([date,e])=>{const total=dayStats.get(date)?.heat??0;return {date,heat:e.heat,n:e.n,avg:e.n?e.heat/e.n:null,share:total?e.heat/total:0}});
   return {name,history:hist,last:hist.at(-1)?.heat??0,samples:hist.length};
  }).filter(t=>t.history.length).sort((a,b)=>b.last-a.last);
  const dayCounts=[...dayStats.values()].map(d=>d.n).filter(n=>n>0);
  const daySampleRange=dayCounts.length?[Math.min(...dayCounts),Math.max(...dayCounts)]:[0,0];
  const dramaCount=current.filter(r=>(r.archive??[]).length>0).length;
  const todayDramas=today?dayStats.get(today)?.n??0:0;
  return {at,samplesToday:points.length,days:history.length,digest,archiveDigest,topics:overview,archiveTopics,
   dramaCount,todayDramas,daySampleRange,topicsWithHistory:archiveTopics.length,
   rows,watches,reports:all('report').map(({id,title})=>({id,title})),warning:warnings.join(' ')};
 }
 return {db,get,put,all,add,state};
}
