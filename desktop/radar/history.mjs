import {openStore} from './storage.mjs';
import {day} from './radar.mjs';
import {pathToFileURL} from 'node:url';
export function parseArchive(text, asOf) {
 const block=text.split('## 公开热度走势记录')[1]?.split('\n## ')[0]||'';
 const unique=new Map();
 for(const [,date,value] of block.matchAll(/^\|\s*(\d{4}-\d\d-\d\d)\s*\|\s*(\d+(?:\.\d+)?)万\s*\|/gm)){
  if(date<=asOf && !isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date && Number.isSafeInteger(Math.round(Number(value)*10000)))unique.set(date,Math.round(Number(value)*10000));
 }
 return Array.from(unique,([date,heat])=>({date,heat})).sort((a,b)=>a.date.localeCompare(b.date));
}
export async function backfill(s){
 const at=new Date().toISOString(),asOf=day(at);let count=0,points=0;
 for(const {id} of s.state().rows.filter(r=>r.onChart)){
  if(!/^\d{10,22}$/.test(id))continue;
  const source=`https://52juben.com/show/radar/${id}.md`;
  try{
   const r=await fetch(source,{redirect:'error',signal:AbortSignal.timeout(12000)});
   if(r.status===429||r.status===403)break;
   if(!r.ok)continue;
   const text=await r.text();if(!text.includes(`show/radar/${id}`))continue;
   const entries=parseArchive(text,asOf);if(!entries.length)continue;
   const byDate=new Map([...(s.get('archive',id)?.entries??[]),...entries].map(p=>[p.date,p]));s.put('archive',id,{at,source,entries:[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date))});count++;points+=entries.length;
  }catch(e){console.warn(id,e.cause?.code||e.name);if(e.cause?.code==='UNABLE_TO_VERIFY_LEAF_SIGNATURE')break}
  finally {await new Promise(resolve=>setTimeout(resolve,450))}
 }
 return {count,points};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const s=openStore();try{console.log(await backfill(s))}finally{s.db.close()}}
