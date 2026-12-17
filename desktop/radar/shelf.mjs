import {unzipSync} from 'fflate';
import {posix} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {readPublicText} from './public-text.mjs';
import {getBookMeta,getChapterHtml} from './fanqie.mjs';
import {splitBook,adaptChapter} from './book.mjs';
import {day} from './radar.mjs';
import {publicFile} from './media.mjs';


const MAX=16*1024*1024;
function decode(bytes){
 if(bytes[0]===255&&bytes[1]===254)return new TextDecoder('utf-16le').decode(bytes);
 if(bytes[0]===254&&bytes[1]===255)return new TextDecoder('utf-16be').decode(bytes);
 try{return new TextDecoder('utf8',{fatal:true}).decode(bytes)}catch{return new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
}
// Extract text tokens, never construct HTML or evaluate book markup.
function epubText(html){
 const tokens=html.match(/<[^>]*>|[^<]+/g)??[],out=[];
 let body=false,skip=0;
 for(const token of tokens){
  if(token.startsWith('<')){
   const tag=/^<(\/?)\s*([\w:-]+)/.exec(token);if(!tag)continue;
   const name=tag[2].toLowerCase(),end=!!tag[1];
   if(name==='body'){if(end)break;body=true;continue}
   if(!body)continue;
   if(['script','style','svg','iframe','object','template'].includes(name)){
    if(!token.endsWith('/>'))skip=Math.max(0,skip+(end?-1:1));continue;
   }
   if(!skip&&/^(p|div|br|h[1-6]|li)$/.test(name))out.push('\n');
  }else if(body&&!skip){
   out.push(token.replace(/&(nbsp|quot|lt|gt|amp|apos|#x[\da-f]+|#\d+);/gi,(_,key)=>{
    const k=key.toLowerCase();if(k[0]!=='#')return {nbsp:' ',quot:'"',lt:'<',gt:'>',amp:'&',apos:"'"}[k];
    const cp=Number(k.slice(1).replace(/^x/,'0x'));return cp>0&&cp<=0x10ffff?String.fromCodePoint(cp):'�';
   }));
  }
 }
 return out.join('').trim();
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
  const text=epubText(decode(files[key]));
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
   if(q.get('authorized')!=='1')return fail('请先确认有权使用这些公开章节');
   const start=Number(q.get('start')),count=Number(q.get('count'));
   if(!/^\d{8,22}$/.test(id)||!Number.isInteger(start)||start<0||!Number.isInteger(count)||count<1||count>20)return fail('请选择 1 至 20 章');
   fanqieBusy=true;
   const job={id:randomUUID(),status:'running',startedAt:new Date().toISOString(),steps:[]};
   const step=(name,status,detail)=>{job.steps.push({name,status,detail,at:new Date().toISOString()});s.put('job',job.id,job)};
   step('读取目录','running','仅核验官网公开章节');
   (async()=>{
    try{
     const meta=await getBookMeta(id),selected=meta.chapters.slice(start,start+count);
     const free=selected.filter(c=>!c.locked);if(!free.length)throw Error('范围内没有可读的免费章节');
     job.skippedLocked=selected.length-free.length;job.failed=[];
     const batch=[];
     for(const c of free){
      const cacheKey=id+':'+c.itemId;
      try{
       let ch=s.get('publicChapter',cacheKey);
       if(!ch){
        const html=await getChapterHtml(c.itemId);
        if(!html.includes('href="https://fanqienovel.com/reader/'+c.itemId+'"'))throw Error('章节号不一致');
        const text=await readPublicText(html);
        if(text.length>100000)throw Error('章节超长');
        ch={title:c.title,text,itemId:c.itemId,order:c.order};s.put('publicChapter',cacheKey,ch);
        if(free.length>1)await new Promise(resolve=>setTimeout(resolve,500));
       }
       batch.push(ch);step(c.title,'done',`已核验 ${ch.text.length} 字符`);
      }catch(e){job.failed.push(c.order);step(c.title,'error','未能确认全文或字体，未入库');if(/HTTP (403|429)/.test(e.message))break}
     }
     if(!batch.length)throw Error('该范围未取得可靠公开正文，请换章或导入授权文件');
     const bookKey='fq-'+id+'-'+createHash('sha256').update(batch.map(x=>x.itemId).join(',')).digest('hex').slice(0,16);
     if(!get(bookKey)){
      s.db.exec('BEGIN IMMEDIATE');try{
       batch.forEach((c,i)=>s.put('chapter',key(bookKey,i),c));
       save({id:bookKey,title:`${meta.title} · ${batch[0].order}–${batch.at(-1).order} 章（实收 ${batch.length} 章）`,total:batch.length,done:0,status:'idle',at:new Date().toISOString(),provenance:{source:'番茄公开章节',fanqieId:id,orders:batch.map(x=>x.order),skippedLocked:job.skippedLocked}});
       s.db.exec('COMMIT');
      }catch(e){s.db.exec('ROLLBACK');throw e}
     }
     job.bookKey=bookKey;job.fetched=batch.length;job.missing=free.length-batch.length;job.status='done';step('入库','done',`已收 ${batch.length} 章`);
    }catch(e){job.status='error';job.error=/[一-龥]/.test(e.message)?e.message.slice(0,130):'正文获取失败，请稍后重试';s.put('job',job.id,job)}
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
