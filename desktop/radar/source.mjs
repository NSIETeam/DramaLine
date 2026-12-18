import {day} from './radar.mjs';
export async function follow(s,id,active,c){
 const meta=s.get('series',id);if(!meta)throw Error('请先搜索');const prev=s.get('watch',id);
 if(!active){s.put('watch',id,{...prev,id,active:false});return}
 if(!prev?.active&&s.all('watch').filter(x=>x.active).length>=20)throw Error('最多关注20部');
 const a=await (c??await sdk()).getSeries(id);if(!Number.isFinite(a.heat)||a.heat<0)throw Error('该剧暂无数值热度');
 const at=new Date().toISOString(),date=day(at),history=(prev?.history??[]).filter(x=>x.date!==date);
 s.db.prepare('INSERT OR IGNORE INTO watched VALUES(?,?,?,?)').run(id,at,date,a.heat);
 history.push({date,heat:a.heat});s.put('watch',id,{id,title:a.title,active:true,at,topic:a.rows?.find(x=>x.kind===3)?.text??'未分类',history:history.slice(-120)});
}
let client;
export async function sdk(){
 if(!client) client=import('openhongguo').then(m=>m.createClient({profileStore:m.memoryProfileStore()})).catch(e=>{client=null;throw e});return client;
}
export const brief=x=>({id:x.id,title:x.title,description:x.description??'',episodeCount:x.episode_count??null});
export async function refresh(s,c){
 c??=await sdk();const at=new Date().toISOString();let cursor;const items=new Map();
 for(let i=0;i<5&&items.size<30;i++){
  const r=await c.shortRank({content:'all',board:'ranklist_hot_play_sc',cursor});if(r.board!=='ranklist_hot_play_sc')throw Error('榜单口径改变');
  for(const x of r.items){const m=/^([\d.]+)(万|亿)?热度$/.exec(x.score);if(m&&x.series_id&&x.rank>0&&!items.has(x.series_id)&&items.size<30)items.set(x.series_id,{id:x.series_id,title:x.title,rank:x.rank,heat:Math.round(Number(m[1])*({'万':1e4,'亿':1e8}[m[2]]??1)),episodeCount:x.episode_count})}
  if(!r.has_more||!r.cursor||cursor===r.cursor)break;cursor=r.cursor;
 }
 if(items.size!==30)throw Error('未取到 30 条有效热度，未替换旧榜');
 const rows=[...items.values()];for(const x of rows){let meta=s.get('series',x.id);if(!meta?.tags){try{const a=await c.getSeries(x.id);meta={...brief(a),tags:a.rows?.filter(t=>t.kind===3).map(t=>t.text).filter(Boolean)??[]};s.put('series',x.id,meta)}catch{if(!meta)s.put('series',x.id,x)}}
 x.topic=meta?.tags?.[0]??'未分类';}
 s.add(at,rows);let missed=0;for(const w of s.all('watch').filter(w=>w.active))try{await follow(s,w.id,true,c)}catch{missed++}const result=s.state();if(missed)result.warning+=` ${missed} 部关注剧未能更新，保留原记录。`;return result;
}
export async function getSeriesDetail(s,id){
 const c=await sdk();const a=await c.getSeries(id);
 const detail={id,title:a.title,heat:Number.isFinite(a.heat)?a.heat:null,description:a.description??'',episodeCount:a.episode_count??null,
  novel:{book_id:a.novel?.book_id??a.related_novel_book_id??null,title:a.novel?.title??null}};
 s.put('series',id,{...s.get('series',id),...detail});return detail;
}
export async function lookup(s,q,offline){
 let warning='';if(!offline)try{const r=await (await sdk()).search(q);const items=r.items.map(brief);for(const x of items)s.put('series',x.id,{...s.get('series',x.id),...x});return {items}}catch{warning='在线搜索失败，已切换到缓存。'}
 return {items:s.all('series').filter(t=>t.title.includes(q)).sort((a,b)=>Number(!!s.get('episodes',b.id))-Number(!!s.get('episodes',a.id))||a.title.length-b.title.length).slice(0,80),warning};
}
export async function series(s,id,offline){const info=s.get('series',id);if(!info)throw Error('请先搜索剧名');let warning='';let episodes=s.get('episodes',id);
 if(!offline&&(!episodes?.length||Date.now()-(s.get('episodeTime',id)||0)>21600000))try{const c=await sdk();const list=[];let cursor;for(let i=0;i<25;i++){const r=await c.listEpisodes(id,{cursor});list.push(...r.items.map(({id,number,title})=>({id,number,title})));if(!r.has_more)break;if(!r.cursor||r.cursor===cursor||i===24)throw Error();cursor=r.cursor}if(list.length){episodes=[...new Map(list.map(x=>[x.id,x])).values()].sort((a,b)=>a.number-b.number);s.put('episodes',id,episodes);s.put('episodeTime',id,Date.now());s.put('series',id,{...info,episodeCount:episodes.length})}}catch{warning=episodes?.length?'联网更新失败，正在使用已缓存目录。':'分集查询失败，请稍后重试。'}
 return {title:info.title,episodes:episodes??[],warning:warning||(!episodes?.length?(offline?'尚未缓存分集，可点击联网获取。':'平台未返回可用目录，请重试。'):'')};}
export async function comments(s,id,ep){const c=await sdk();const set=new Map();let cursor,partial=false;for(let i=0;i<40;i++){
 const r=await c.listDanmaku(id,ep,{cursor});for(const {id,text,offset_ms} of r.items??[])set.set(id||`${offset_ms}:${text}`,{id,text,offset_ms});if(!r.has_more)break;if(!r.cursor||cursor===r.cursor||i===39){partial=true;break}cursor=r.cursor}
 const obj={at:new Date().toISOString(),partial,comments:[...set.values()]};s.put('comments',`${id}:${ep}`,obj);return {count:set.size,partial}}
export async function prefetchEpisodes(s,limit=30){
 let done=0;
 for(const r of s.state().rows.filter(x=>x.onChart&&!s.get('episodes',x.id))){
  if(done>=limit)break;
  try{if((await series(s,r.id,false)).episodes.length)done++}catch{/* 保留未缓存状态，下轮再试。 */}
  await new Promise(resolve=>setTimeout(resolve,300));
 }
 return done;
}
