import {day} from './radar.mjs';
const groups=[
 ['爱情',/言情|豪门总裁|青春甜宠|婚恋|现言|古言|爱情/],['玄幻',/玄幻|修仙|仙侠/],['古装',/古装|历史古代|宫廷|历史脑洞/],['奇幻',/奇幻|异世界/],['都市',/都市/],['家庭',/家庭|家长里短/],['悬疑',/悬疑|推理|探案/],['年代',/年代/],['灾难',/末世|灾难/]
];
export const normalize=tag=>groups.find(([,re])=>re.test(tag||''))?.[0]||tag||'未分类';
const dateAt=(end,offset)=>new Date(Date.parse(end)+86400000*offset).toISOString().slice(0,10);
const average=a=>a.reduce((s,x)=>s+x,0)/a.length;
const pct=v=>v==null?'暂无':`${v>0?'+':''}${(v*100).toFixed(1)}%`;
function lastPerDay(records){const map=new Map();for(const p of records)if(Number.isFinite(p.heat)&&p.heat>=0)map.set(p.date,p.heat);return map}
function change(history,end){
 const values=lastPerDay(history);const points=Array.from({length:14},(_,i)=>({date:dateAt(end,i-13),heat:values.get(dateAt(end,i-13))})).filter(p=>p.heat!=null);
 const result={points,change:null,recent:null,prior:null};if(points.length!==14)return result;
 result.prior=average(points.slice(0,7).map(p=>p.heat));result.recent=average(points.slice(7).map(p=>p.heat));if(result.prior>0)result.change=(result.recent-result.prior)/result.prior;return result;
}
export function insights(s,at=new Date().toISOString()){
 const today=day(at),end=dateAt(today,-1),start=dateAt(end,-13);
 const charts=s.db.prepare('SELECT d,rows FROM charts WHERE at IN (SELECT MAX(at) FROM charts GROUP BY d) ORDER BY d DESC LIMIT 16').all().map(x=>({date:x.d,list:JSON.parse(x.rows)})).filter(x=>x.list.length===30&&x.list.every(r=>r.topic&&r.topic!=='未分类')&&x.list.some(r=>r.heat>0));
 const latest=charts[0],books=s.all('fanqie'),topics=[...new Set(books.map(x=>normalize(x.category)))];
 const cards=topics.map(topic=>{
  const matched=topic!=='未分类';const novels=books.filter(b=>normalize(b.category)===topic).map(b=>({id:b.id,title:b.title,category:b.category??'待更新',value:b.value,...change(b.history,end)}));
  const valid=novels.filter(b=>b.change!==null),rising=valid.filter(b=>b.change>0),rates=valid.map(b=>b.change).sort((a,b)=>a-b);
  const median=rates.length?(rates[Math.floor((rates.length-1)/2)]+rates[Math.floor(rates.length/2)])/2:null;
  const same=r=>normalize(r.topic)===topic;
  const series=matched?charts.map(({date,list})=>({date,heat:list.filter(same).reduce((n,x)=>n+x.heat,0)/list.reduce((n,x)=>n+x.heat,0)})).reverse():[];
  const drama=change(series,end);const shift=drama.recent==null?null:drama.recent-drama.prior;
  const examples=latest&&matched?latest.list.filter(same).sort((a,b)=>b.heat-a.heat).map(r=>r.title):[];
  const latestShare=series.at(-1)?.heat??null;
  let status='积累样本',reason=`至少需要 3 部同题材小说及红果榜单连续 14 个完整日。已满足小说 ${valid.length} 部，榜单 ${drama.points.length}/14 天。`;
  if(!matched){status='待归类';reason='未获取到小说主分类，请联网更新书目。'}
  else if(valid.length>=3&&valid.length===novels.length&&shift!==null){
   const growing=median>=.05&&rising.length*3>=valid.length*2;
   status=growing?(shift<=0?'小说先升，短剧待观察':'两端同步升温'):'暂无一致升温';
   reason=`小说阅读数周均变化中位数 ${pct(median)}，${rising.length}/${valid.length} 部上升；红果榜内周均份额变动 ${(shift*100).toFixed(2)} 个百分点。`;
  }else if(valid.length>=3&&valid.length<novels.length){reason+=` 另有 ${novels.length-valid.length} 部观察不完整。`}
  return {topic,novels,valid:valid.length,rising:rising.length,median,drama,shift,latestShare,examples,status,reason};
 });
 const lines=['# 选题观察简报',`生成时间：${at} · 比较窗口：${start} 至 ${end}（北京时间，不含今天）`,`红果最近完整榜单：${latest?.date??'未采集'}。跟踪 ${books.length} 部小说。`, ''];
 for(const c of cards){lines.push(`## ${c.topic}｜${c.status}`,c.reason,`番茄样本：${c.novels.map(n=>`《${n.title}》${n.category}，${n.points.length}/14 日，周均变化 ${pct(n.change)}`).join('；')}`,`红果：${c.latestShare==null?'暂无有效对照':c.examples.length+' 部进入前 30，热度份额 '+(c.latestShare*100).toFixed(1)+'%。'+c.examples.slice(0,3).map(x=>'《'+x+'》').join('、')}`,'')}
 lines.push('口径：在跟踪书目内比较最近两个完整七日均值，变化中位数至少 5%、至少三分之二上升才标记升温。红果仅看热播前 30 的首分类。两端按粗分类对应，不代表改编关系。阅读数不代表实时在读，榜内占比不代表全市场供给。观察信号未经预测回测，不代表爆款概率。');
 return {cards,start,end,latest:latest?.date??null,markdown:lines.join('\n\n')};
}
