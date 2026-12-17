import {unzipSync} from 'fflate';
import {posix} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {splitBook,adaptChapter} from './book.mjs';
import {day} from './radar.mjs';
import {publicFile} from './media.mjs';
const glyphmapPath=fileURLToPath(new URL('fanqie-glyphmap.json',import.meta.url));

const MAX=16*1024*1024;
function decode(bytes){
 if(bytes[0]===255&&bytes[1]===254)return new TextDecoder('utf-16le').decode(bytes);
 if(bytes[0]===254&&bytes[1]===255)return new TextDecoder('utf-16be').decode(bytes);
 try{return new TextDecoder('utf8',{fatal:true}).decode(bytes)}catch{return new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
}
function epub(bytes){
 let size=0,count=0;
 const files=unzipSync(bytes,{filter(f){
  if(++count>5000||f.name==='META-INF/encryption.xml')throw Error('不支持加密或过大的 EPUB');
  if(!/\.(?:opf|html?|xhtml|xml)$/i.test(f.name))return false;
  size+=f.originalSize;if(size>32*1024*1024||f.originalSize>4*1024*1024)throw Error('文件过大');return true;
 }});
 const attr=(s,k)=>new RegExp('\\s'+k+'\\s*=\\s*["\']([^"\']+)["\']','i').exec(s)?.[1];
 const path=attr(decode(files['META-INF/container.xml']),'full-path');
 const opf=decode(files[path]),items=new Map();
 for(const [s] of opf.matchAll(/<item\s[^>]+>/gi))items.set(attr(s,'id'),attr(s,'href'));
 const seen=new Set(),chapters=[];
 for(const [s] of opf.matchAll(/<itemref\s[^>]+>/gi)){
  const href=items.get(attr(s,'idref'));if(!href)continue;
  const key=posix.join(posix.dirname(path),decodeURIComponent(href.split('#')[0]));if(seen.has(key)||!files[key])continue;seen.add(key);
  const html=decode(files[key]);const text=(html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1]||'').replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,'').replace(/<\/?(?:p|div|br|h[1-6]|li)\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&(nbsp|quot|lt|gt|amp|apos);/gi,(_,x)=>({nbsp:' ',quot:'"',lt:'<',gt:'>',amp:'&',apos:"'"})[x.toLowerCase()]).replace(/&#(x[\da-f]+|\d+);/gi,(_,x)=>String.fromCodePoint(parseInt(x[0]==='x'?x.slice(1):x,x[0]==='x'?16:10))).trim();
  if(text)chapters.push(text);
 }
 return chapters.join('\n\n');
}
export function importText(name,bytes){
 if(!bytes.length||bytes.length>MAX||! /\.(txt|md|epub)$/i.test(name))throw Error('请选择 16 MiB 以内的 TXT / MD / EPUB');
 const text=/\.epub$/i.test(name)?epub(bytes):decode(bytes);
 if(!text.trim()||text.includes('\0')||/^\s*(<!doctype|<html)/i.test(text)||text.length>8000000)throw Error('空白、网页或过长文本');return text;
}
export function createShelf(s){
 const get=id=>s.get('bookMeta',id), save=m=>s.put('bookMeta',m.id,m);
 const key=(id,n)=>id+':'+n;
 const pending=new Set();let running=false,fanqieBusy=false;
 function chapter(id,n){const c=s.get('chapter',key(id,n));if(!c)throw Error('章节不存在');return c}
 function adapt(id,n){const k=key(id,n);let draft=s.get('draft',k);if(!draft){draft=adaptChapter(chapter(id,n),n);s.put('draft',k,draft)}return draft}
 function cycle(){
  if(!pending.size){running=false;return}running=true;
  const id=pending.values().next().value;pending.delete(id);const m=get(id);
  if(m&&m.status==='running')try{adapt(id,m.done);m.done++;m.status=m.done===m.total?'done':'running';save(m);if(m.status==='running')pending.add(id)}catch{m.status='error';save(m)}
  setImmediate(cycle);
 }
 function enqueue(id){pending.add(id);if(!running){running=true;setImmediate(cycle)}}
 for(const b of s.all('bookMeta'))if(b.status==='running')enqueue(b.id);
 return async function route({p,q,body,send,fail}){
  const id=q.get('id'),n=Number(q.get('n')??0);
  if(p==='/api/books')return send({books:s.all('bookMeta'),titles:s.all('fanqie')});
  if(p==='/api/bookImport'){
   let name=q.get('name')||'未命名.txt',bytes;
   if(q.get('link')==='1'){
    if(q.get('offline')==='1')return fail('离线模式不能下载');
    try{const u=new URL((await body(8192)).toString());name=decodeURIComponent(posix.basename(u.pathname));if(!/\.(txt|md|epub)$/i.test(name))throw Error();bytes=await publicFile(u.href,MAX)}catch{return fail('请提供获授权、不跳转的 HTTPS TXT / MD / EPUB 文件直链')}
   }else bytes=await body(MAX);
   let text,list;try{text=importText(name,bytes);list=splitBook(text);if(!list.length||list.length>12000)throw Error()}catch{return fail('无法识别正文，请使用未加密的 TXT、Markdown 或 EPUB，最多 16 MiB。')}
   const hash=createHash('sha256').update(text).digest('hex');if(get(hash))return send(get(hash));
   const m={id:hash,title:name.replace(/\.[^.]+$/,'').slice(0,140),total:list.length,done:0,status:'idle',at:new Date().toISOString()};
   s.db.exec('BEGIN IMMEDIATE');try{list.forEach((c,i)=>s.put('chapter',key(hash,i),c));save(m);s.db.exec('COMMIT')}catch(e){s.db.exec('ROLLBACK');throw e}return send(m);
  }
  if(p==='/api/fanqie'){
   if(q.get('stop')==='1'){s.db.prepare("DELETE FROM docs WHERE kind='fanqie' AND k=?").run(id);return send({stopped:true})}
   if(q.get('offline')==='1')return fail('请先关闭页面离线');
   const {record}=await import('./novelHeat.mjs');try{return send(await record(s,id))}catch{return fail('未取得番茄公开书目，请核对书号或稍后再试。历史记录已保留。')}
  }
  if(p==='/api/fanqieBook'){
   if(q.get('offline')==='1')return fail('请先关闭页面离线');
   try{const {getBookMeta}=await import('./fanqie.mjs');const meta=await getBookMeta(id);
    return send({id:meta.id,title:meta.title,metric:meta.metric,value:meta.value,chapters:meta.chapters.map((c,i)=>({n:i,title:c.title,locked:c.locked}))});
   }catch{return fail('未取得番茄目录，请核对书号或稍后再试。')}
  }
  if(p==='/api/fanqieText'){
   if(q.get('offline')==='1')return fail('请先关闭页面离线');
   if(fanqieBusy)return fail('已有正文获取任务进行中');
   fanqieBusy=true;
   const job={id:randomUUID(),status:'running',startedAt:new Date().toISOString(),steps:[]};
   const step=(name,status='running',detail='')=>{job.steps.push({name,status,detail,at:new Date().toISOString()});s.put('job',job.id,job)};
   s.put('job',job.id,job);
   (async()=>{
    try{
     step('读取番茄目录');const fanqie=await import('./fanqie.mjs');const meta=await fanqie.getBookMeta(id);
     const free=meta.chapters.filter(c=>!c.locked),lockedCount=meta.chapters.length-free.length;
     if(!free.length)throw Error('该书暂无可获取的公开章节');
     step('读取番茄目录','done',`${meta.title} · 公开 ${free.length} 章 · 锁定 ${lockedCount} 章仅登记不获取`);
     step('准备字形映射');const fmod=await import('./fanqie-font.mjs');
     const glyphmap=JSON.parse(await readFile(glyphmapPath,'utf8'));
     const hash=sig=>createHash('sha256').update(sig).digest('hex').slice(0,16);
     step('准备字形映射','done',`${Object.keys(glyphmap).length} 个轮廓指纹`);
     const fontCache=new Map();
     const decode=async html=>{
      const paras=fanqie.chapterParagraphs(html),url=fanqie.fontUrl(html);let unknown=0;
      if(!url||!paras.some(x=>/[\uE000-\uF8FF]/.test(x)))return {text:paras.join('\n'),unknown};
      let f=fontCache.get(url);
      if(!f){const buf=Buffer.from(await (await fetch(url,{signal:AbortSignal.timeout(15000)})).arrayBuffer());f=fmod.subsetGlyphMap(buf);fontCache.set(url,f)}
      const text=paras.map(line=>line.replace(/[\uE000-\uF8FF]/g,ch=>{
       const gid=f.puaToGid.get(ch.codePointAt(0)),sig=gid!=null&&f.gidSignature.get(gid),cp=sig&&glyphmap[hash(sig)];
       if(cp)return String.fromCodePoint(cp);unknown++;return ch;
      })).join('\n');return {text,unknown};
     };
     const bookKey='fq-'+id;
     for(const [i,c] of free.entries()){
      step(`正文 ${i+1}/${free.length}`,'running',c.title);
      try{const html=await fanqie.getChapterHtml(c.itemId);const {text,unknown}=await decode(html);
       if(!text.trim())throw Error('章节正文为空');s.put('chapter',`${bookKey}:${i}`,{title:c.title,text});
       job.steps.at(-1).status='done';job.steps.at(-1).detail=`${c.title} · ${text.length} 字${unknown?` · 未识别字形 ${unknown}`:''}`;s.put('job',job.id,job);
      }catch(e){job.steps.at(-1).status='error';job.steps.at(-1).detail=String(e.message||e).slice(0,120);s.put('job',job.id,job)}
      await new Promise(r=>setTimeout(r,350));
     }
     const fetched=job.steps.filter(x=>x.name.startsWith('正文')&&x.status==='done').length;
     if(!fetched)throw Error('公开章节获取失败，未写入任何章节');
     s.put('bookMeta',bookKey,{id:bookKey,title:meta.title,total:fetched,done:fetched,status:'done',at:new Date().toISOString(),
      provenance:{source:'番茄公开章节',fanqieId:id,skippedLocked:lockedCount,fetched,metric:meta.metric,value:meta.value}});
     step('入库','done',`${meta.title} · ${fetched} 章已存本机，正文来自官网公开章节，仅限有权使用`);
     job.status='done';job.bookKey=bookKey;s.put('job',job.id,job);
    }catch(e){job.status='error';job.error=String(e.message||e).slice(0,180);s.put('job',job.id,job)}
    finally{fanqieBusy=false}
   })();
   return send({jobId:job.id});
  }
  const m=get(id);if(!m||!Number.isInteger(n)||n<0||n>=m.total)return fail('书目或章节不存在',404);
  if(p==='/api/bookJob'){
   if(m.status!=='done'){m.status=q.get('pause')==='1'?'paused':'running';save(m);if(m.status==='running')enqueue(id)}return send(m);
  }
  if(p==='/api/bookStatus')return send(m);
  if(p==='/api/bookChapter')return send({chapter:chapter(id,n),draft:q.get('read')==='1'?adapt(id,n):s.get('draft',key(id,n)),meta:m});
  if(p==='/api/bookExport'){
   const whole=q.get('all')==='1';if(whole&&m.status!=='done')return fail('请等全书解析完成');
   const parts=[];for(let i=whole?0:n;i<(whole?m.total:n+1);i++){const draft=s.get('draft',key(id,i));if(!draft)return fail('请先解析');parts.push(draft.markdown)}return send(parts.join('\n\n'),'text/markdown; charset=utf-8',`screenplay-${id.slice(0,8)}-${whole?'all':n+1}.md`);
  }
  return fail('未找到',404);
 };
}
