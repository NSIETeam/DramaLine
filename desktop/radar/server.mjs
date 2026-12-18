import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {dir,openStore} from './storage.mjs';
import {refresh,lookup,series,comments,follow} from './source.mjs';
import {download,limit} from './media.mjs';
import {createShelf} from './shelf.mjs';
import {insights} from './insights.mjs';
import {syncForecasts} from './forecast.mjs';
const s=openStore(),shelf=createShelf(s);
syncForecasts(s);
const port=Number(process.env.RADAR_PORT||17863);let host,origin;
let updating,busy=false,archiving;
let theater,hitsSvc,fanqieRank,modelSvc,coachSvc,breakdownSvc,inspireSvc;
const update=()=>updating??=refresh(s).then(result=>{syncForecasts(s);return result}).finally(()=>{updating=null});
const server=http.createServer(async(req,res)=>{
 const send=(value,type='application/json; charset=utf-8',name)=>{if(name)res.setHeader('Content-Disposition',`attachment; filename="${name}"`);res.setHeader('Content-Type',type);res.end(type.startsWith('application/json')?JSON.stringify(value):value)};
 const fail=(msg,status=400)=>{res.statusCode=status;send({error:msg})};
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'");
 if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site'||req.method==='POST'&&req.headers.origin!==origin)return fail('仅限本机工作台操作',403);
 const {pathname:p,searchParams:q}=new URL(req.url,origin);const id=q.get('id'),ep=q.get('episode'),file=q.get('file'),offline=q.get('offline')==='1';
 const dynamicPaths=p.startsWith('/api/theater/')||p.startsWith('/api/hits')||p.startsWith('/api/fanqieRank/')||p==='/api/model'||p.startsWith('/api/model/')||p==='/api/coach'||p.startsWith('/api/coach/')||p.startsWith('/api/breakdown')||p==='/api/inspire'||p.startsWith('/api/inspire/');
 const method=['/api/archive','/api/bookImport','/api/bookJob','/api/fanqie','/api/fanqieText','/api/note','/api/noteDelete','/api/check','/api/forecastSync','/api/watch','/api/refresh','/api/comments','/api/download','/api/analyze','/api/extract','/api/research','/api/frames'].includes(p)?'POST':'GET';if(!dynamicPaths&&req.method!==method)return fail('方法不匹配',405);
 async function body(max){let n=0;const chunks=[];for await(const b of req){if((n+=b.length)>max)throw Error('文件超出大小限制');chunks.push(b)}return Buffer.concat(chunks)}
 async function media(){if(!/^[a-f0-9-]{36}\.mp4$/.test(file))throw Error('文件无效');return readFile(join(dir,file))}
 try{
  if(p.startsWith('/api/theater/')){theater??=await import('./theater.mjs').then(m=>m.createTheater({s,dir}));return await theater.handle({req,res,p,q,body,send,fail,offline})}
  if(p.startsWith('/api/hits')){hitsSvc??=await import('./hits.mjs').then(m=>m.createHits({s,dir}));return await hitsSvc.handle({req,res,p,q,body,send,fail,offline})}
  if(p.startsWith('/api/fanqieRank/')){fanqieRank??=await import('./fanqie-rank.mjs').then(m=>m.createFanqieRank({s,dir}));return await fanqieRank.handle({req,res,p,q,body,send,fail,offline})}
  if(p==='/api/model'||p.startsWith('/api/model/')){modelSvc??=await import('./model.mjs').then(m=>m.createModel({s}));return await modelSvc.handle({req,res,p,q,body,send,fail})}
  if(p==='/api/coach'||p.startsWith('/api/coach/')){coachSvc??=await import('./coach.mjs').then(m=>m.createCoach({s}));return await coachSvc.handle({req,res,p,q,body,send,fail})}
  if(p.startsWith('/api/breakdown')){breakdownSvc??=await import('./breakdown.mjs').then(m=>m.createBreakdown({s,dir}));return await breakdownSvc.handle({req,res,p,q,body,send,fail,offline,file,media,limit})}
  if(p==='/api/inspire'||p.startsWith('/api/inspire/')){inspireSvc??=await import('./inspire.mjs').then(m=>m.createInspire({s,dir}));return await inspireSvc.handle({req,res,p,q,body,send,fail,offline})}
  if(p.startsWith('/api/book')||p.startsWith('/api/fanqie'))return await shelf({p,q,body,send,fail});
  if(p==='/desk.js')return send(await readFile(new URL('desk.js',import.meta.url)),'text/javascript; charset=utf-8');
  if(/^\/ui-[a-z][a-z-]*\.js$/.test(p))return send(await readFile(new URL(p.slice(1),import.meta.url)),'text/javascript; charset=utf-8');
  if(p==='/')return send(await readFile(new URL('index.html',import.meta.url)),'text/html; charset=utf-8');
  if(p==='/api/watch'){try{await follow(s,id,q.get('active')==='1');return send(s.state())}catch{return fail('关注未成功，请检查网络、该剧热度是否可用及关注数是否达到 20 部。')}}
  if(p==='/api/archive'){
   if(offline)return fail('请先关闭页面离线');
   if(!s.state().rows.length)return fail('请先刷新热榜');
   archiving??=import('./history.mjs').then(m=>m.backfill(s)).then(result=>{syncForecasts(s);return result}).finally(()=>{archiving=null});
   return send(await archiving);
  }
  if(p==='/api/insights'){const report=insights(s);return q.get('format')==='md'?send(report.markdown,'text/markdown; charset=utf-8',`brief-${report.end}.md`):send(report)}
  if(p==='/api/state')return send(s.state());
  if(p==='/api/refresh'){try{return send(await update())}catch{return fail('本次热播榜数据不完整或网络不可用，已保留上次快照。',503)}}
  if(p==='/api/search')return send(await lookup(s,(q.get('q')||'').trim().slice(0,80),offline));
  if(p==='/api/series'){try{return send(await series(s,id,offline))}catch(e){if(e?.message==='请先搜索剧名')return fail('请先搜索剧名',400);throw e}}
  if(p==='/api/media'){
   if(!/^[a-f0-9-]{36}\.mp4$/.test(file))return fail('文件无效',400);
   const path=join(dir,file);const stat=await import('node:fs/promises').then(m=>m.stat(path)).catch(()=>null);
   if(!stat)return fail('文件不存在',404);
   const size=stat.size,range=req.headers.range;
   const badRange=()=>{res.setHeader('Content-Range',`bytes */${size}`);return fail('范围无效',416)};
   if(range){
    // RFC 7233 单段 Range：bytes=start-end / bytes=start- / bytes=-suffix；多段、空范围、start>end、越界一律 416。
    const m=/^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if(!m||(!m[1]&&!m[2])||size<=0)return badRange();
    let start,end;
    if(!m[1]){ // 后缀区间：取末尾 N 字节（N 大于文件长度时返回整个文件），N<=0 不可满足。
     const suffix=Number(m[2]);
     if(!Number.isFinite(suffix)||suffix<=0)return badRange();
     start=Math.max(0,size-suffix);end=size-1;
    }else{
     const s=Number(m[1]),e=m[2]?Number(m[2]):size-1;
     if(!Number.isSafeInteger(s)||s>=size||!Number.isFinite(e)||s>e)return badRange();
     start=s;end=Math.min(e,size-1);
    }
    if(start<0||start>end||end>=size)return badRange();
    res.writeHead(206,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':end-start+1});
    return (await import('node:fs')).createReadStream(path,{start,end}).pipe(res);
   }
   res.writeHead(200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':size});
   return (await import('node:fs')).createReadStream(path).pipe(res);
  }
  if(p==='/api/extract'){
   if(busy)return fail('已有媒体任务');busy=true;
   const job={id:/^[a-f0-9-]{36}$/.test(q.get('job')??'')?q.get('job'):randomUUID(),status:'running',startedAt:new Date().toISOString(),steps:[],segments:[]};
   const step=(name,status='running',detail='')=>{job.steps.push({name,status,detail,at:new Date().toISOString()});s.put('job',job.id,job)};
   (async()=>{try{
    step('读取素材');const bytes=file?await media():await body(limit);step('读取素材','done',`${(bytes.length/1048576).toFixed(1)} MB`);
    const {extractLive}=await import('./extract.mjs');
    await extractLive(bytes,{onSegment:seg=>{job.segments.push(seg);s.put('job',job.id,job)},onStep:(n,d)=>step(n,'done',d)});
    job.status='done';s.put('job',job.id,job);
   }catch(e){job.status='error';job.error=/[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,180):'提取失败，请检查媒体';s.put('job',job.id,job)}finally{busy=false}})();
   return send({jobId:job.id});
  }
  if(p==='/api/report'){const r=s.get('report',id);if(!r)return fail('未找到报告',404);const fmt=q.get('format');if(['srt','md'].includes(fmt))return send(fmt==='srt'?r.srt:r.markdown,'text/plain; charset=utf-8',`script-${id}.${fmt}`);return send(r)}
  if(p==='/api/download'){if(busy)return fail('已有媒体任务');busy=true;try{return send(await download(JSON.parse(await body(8192)).url,dir))}catch{return fail('未能下载，请提供有下载权、不跳转、未加密的公网 HTTPS MP4 直链（≤250 MiB）。')}finally{busy=false}}
  const meta=s.get('series',id),episode=s.get('episodes',id)?.find(x=>x.id===ep),sample=s.get('comments',`${id}:${ep}`);
  if(p==='/api/comments'||p==='/api/material'){
   if(!episode)return fail('请先选择已缓存的分集');
   if(p==='/api/comments')return send(await comments(s,id,ep));
   return send({series:meta,episode,sample},'application/json',`episode-${ep}.json`);
  }
  if(p==='/api/job')return send(s.get('job',id)??{steps:[],status:'unknown'});
  if(p==='/api/library'){
   const notes=s.all('note'),count=(kind,target)=>notes.filter(n=>n.targetKind===kind&&n.targetId===target).length;
   const reports=s.all('report').map(r=>({kind:'report',id:r.id,title:r.title,at:r.jobLog?.[0]?.at??null,source:(/来源：([^；\n]+)/.exec(r.markdown??'')?.[1]??'素材').trim(),notes:count('report',r.id)}));
   const books=s.all('bookMeta').map(b=>({kind:'book',id:b.id,title:b.title,at:b.at??null,source:b.provenance?.source??'导入文件',total:b.total,done:b.done,status:b.status,notes:count('book',b.id)}));
   return send({items:[...reports,...books].sort((a,b)=>String(b.at??'').localeCompare(String(a.at??'')))});
  }
  if(p==='/api/notes'){const kind=q.get('kind'),target=q.get('target');return send({notes:s.all('note').filter(n=>(!kind||n.targetKind===kind)&&(!target||n.targetId===target))})}
  if(p==='/api/note'){
   let o;try{o=JSON.parse((await body(65536)).toString()||'{}')}catch{return fail('批注格式错误')}
   const text=String(o.text??'').trim().slice(0,2000);if(!text)return fail('批注内容为空');
   const store2=o.targetKind==='report'?'report':o.targetKind==='book'?'bookMeta':null;if(!store2||!s.get(store2,String(o.targetId??'')))return fail('批注目标不存在');
   const note={id:randomUUID(),targetKind:o.targetKind,targetId:String(o.targetId),anchor:String(o.anchor??'').slice(0,120),text,at:new Date().toISOString()};s.put('note',note.id,note);return send(note);
  }
  if(p==='/api/noteDelete'){
   let o;try{o=JSON.parse((await body(8192)).toString()||'{}')}catch{return fail('请求格式错误')}
   if(!s.get('note',String(o.id??'')))return fail('批注不存在');s.db.prepare("DELETE FROM docs WHERE kind='note' AND k=?").run(String(o.id));return send({deleted:true});
  }
  if(p==='/api/check/rules'){
   const {CHECK_RULES}=await import('./check.mjs');
   return send({rules:CHECK_RULES,
    bands:[{id:'',name:'不查单集字数'},{id:'outline',name:'提纲口径 · 每集不少于 100 字（可见汉字，与检查纠正同源）'},{id:'draft',name:'正文口径 · 每集 800–1200 字（可见汉字，与检查纠正同源）'}],
    w7Note:'单集字数口径：按「第N集」分集（无「第N集」时按场头「场 X-Y」的 X 归集）；每集字数=对白+动作/叙述+集内正文行的可见汉字（不含标点、空白、场头行、集标题行、说话人前缀与标记；「第1集：正文」冒号后的内容计入）。与「检查纠正」同一算法。'});
  }
  if(p==='/api/check'){
   let o;try{o=JSON.parse((await body(2*1024*1024)).toString()||'{}')}catch{return fail('请求格式错误')}
   let text=String(o.text??''),target={kind:'text'};
   if(o.kind==='report'){const r=s.get('report',String(o.id??''));if(!r)return fail('报告不存在');text=r.markdown.split('## 时间轴\n').at(-1).split('## 未匹配片段的弹幕')[0].split('\n').map(v=>/^\s+- 弹幕 /.test(v)?'':v).join('\n');target={kind:'report',id:r.id,title:r.title}}
   if(o.kind==='book'){const n=Number(o.n??0),key=`${o.id}:${n}`;const d=s.get('draft',key),c=s.get('chapter',key);if(!c&&!d)return fail('章节不存在');text=d?.markdown??(await import('./book.mjs')).adaptChapter(c,n).markdown;target={kind:'book',id:String(o.id),n,title:`${s.get('bookMeta',String(o.id??''))?.title??''} 第${n+1}章`}}
   if(o.kind&&!['text','book','report'].includes(o.kind))return fail('检查类型不支持');
   const {checkScript}=await import('./check.mjs');const banned=Array.isArray(o.banned)?o.banned.map(x=>String(x).slice(0,40)).slice(0,50):[];
   const wordBand={outline:{min:100},draft:{min:800,max:1200}}[String(o.band??'')]??null;
   return send({...checkScript(text,{banned,wordBand}),target});
  }
  if(p==='/api/forecast'||p==='/api/forecastSync'){
   const mod=await import('./forecast.mjs');const sync=p==='/api/forecastSync'?mod.syncForecasts(s):null;return send({sync,...mod.listForecasts(s)});
  }
  if(p==='/api/frames'){
   if(busy)return fail('已有媒体任务');busy=true;
   try{const {extractFrames}=await import('./frames.mjs');const bytes=file?await media():await body(limit);
    const frames=await extractFrames(bytes,{everySec:Math.max(2,Math.min(60,Number(q.get('every')||10))),max:Math.max(1,Math.min(80,Number(q.get('max')||60)))});
    return send({count:frames.length,frames});
   }catch(e){return fail(/[\u4e00-\u9fff]/.test(e.message)?e.message:'抽帧失败')}finally{busy=false}
  }
  if(p==='/api/research'){
   if(offline)return fail('请先关闭页面离线');
   if(busy)return fail('已有媒体任务');busy=true;
   const job={id:randomUUID(),status:'running',startedAt:new Date().toISOString(),steps:[]};
   const step=(name,status='running',detail='')=>{job.steps.push({name,status,detail,at:new Date().toISOString()});s.put('job',job.id,job)};
   (async()=>{try{
    step('读取剧目与原著');const {gather,buildNote}=await import('./research.mjs');
    const data=await gather(s,id,{episodes:Math.min(4,Number(q.get('episodes')||2))});
    step('读取剧目与原著','done',`${data.series?.title} · ${data.novel?`原著《${data.novel.title}》`:'无关联原著'}`);
    const markdown=buildNote({...data,note:''});
    const title=`研究笔记：${data.series?.title??id}`;
    const r={id:randomUUID(),jobId:job.id,title,jobLog:job.steps,markdown:`${markdown}\n\n> 资料来源：红果公开榜单与弹幕样本、番茄公开章节。仅供研究，不构成爆款判断。`,srt:''};
    step('研究笔记生成','done','已存入共享剧本库');s.put('report',r.id,r);job.status='done';job.reportId=r.id;s.put('job',job.id,job);return job.id;
   }catch(e){job.status='error';job.error=/[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,180):'研究笔记生成失败';s.put('job',job.id,job)}finally{busy=false}})();
   return send({jobId:job.id});
  }
  if(p==='/api/analyze'){
   if(busy)return fail('已有媒体任务');busy=true;
   const job={id:/^[a-f0-9-]{36}$/.test(q.get('job')??'')?q.get('job'):randomUUID(),status:'running',startedAt:new Date().toISOString(),steps:[]};
   const step=(name,status='running',detail='')=>{job.steps.push({name,status,detail,at:new Date().toISOString()});s.put('job',job.id,job)};
   try{const {analyze}=await import('./episode.mjs');const name=file||q.get('name')||'素材';
    step('读取素材');const bytes=file?await media():await body(limit);step('读取素材','done',`${name} · ${(bytes.length/1048576).toFixed(1)} MB`);
    const result=await analyze({name,bytes,consent:q.get('consent')==='1'&&!offline,comments:sample?.comments??[],onStep:(n,d)=>step(n,'done',d)});
    const title=episode?`${meta.title} 第${episode.number}集`:name;
    const r={id:randomUUID(),jobId:job.id,title,jobLog:job.steps,markdown:`# ${title}\n\n来源：${/\.(srt|vtt)$/i.test(name)?'导入字幕':'音频识别'}；非原始拍摄剧本。${sample?`已采样弹幕 ${sample.comments.length} 条${sample.partial?'（不完整）':''}，未校验片源版本。`:'未加载弹幕。'}\n\n${result.markdown}`,srt:result.srt};
    step('报告生成','done','已保存到本机');s.put('report',r.id,r);job.status='done';job.reportId=r.id;s.put('job',job.id,job);return send(r)
   }catch(e){job.status='error';job.error=/[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,180):'分析失败，请检查媒体和转写配置';s.put('job',job.id,job);return fail(job.error)}finally{busy=false}
  }
  return fail('未找到',404);
 }catch{return fail('服务暂不可用，请检查网络或尝试离线模式',503)}
});
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'端口已占用，请检查已打开的研究台。':e.message);process.exitCode=1});
server.listen(port,'127.0.0.1',()=>{
 host=`127.0.0.1:${server.address().port}`;origin=`http://${host}`;console.log(origin);
 if(process.argv.includes('--open')){
  const win=process.platform==='win32';execFile(win?'rundll32.exe':process.platform==='darwin'?'open':'xdg-open',win?['url.dll,FileProtocolHandler',origin]:[origin],()=>{});
 }
});
for(const ev of ['exit','SIGTERM','SIGINT'])process.on(ev,()=>{try{theater?.stop?.()}catch{}if(ev!=='exit')process.exit(0)});
if(process.argv.includes('--child')){process.stdin.resume();process.stdin.on('end',()=>process.exit(0))}
