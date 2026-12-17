// theater.mjs — 红果剧场：内置 hongguo-web 后端代理、播放/下载、弹幕与下载后本机转写。
//
// 设计要点：
//  - 随包的 hgweb/ 可能在只读安装目录（线上 /opt 下的 runtime），而 hongguo-web 的密钥
//    (server/config/apikeys.json)、stream-cache、下载目录都要写盘；因此首次启动把 hgweb/
//    复制到可写数据目录 <dir>/hgweb-app/（版本一致则复用），从副本 spawn 子进程。
//  - 子进程端口用临时空闲端口；启动后 GET /api-key 取本地链路密钥；退出自动清理并重启一次。
//  - 所有 hgweb 请求都走 127.0.0.1 + x-api-key，不暴露到外网。
//  - handle() 自行发响应，返回 true 表示已处理；非 /api/theater/* 路径返回 false。
//  - 报告构建、任务归一化、弹幕采集、范围规划等都是可单测的纯函数（见 theater.test.mjs）。

import http from 'node:http';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {cp, mkdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join, resolve, dirname, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {extractLive, resolveExtractPaths} from './extract.mjs';

const HERE=dirname(fileURLToPath(import.meta.url));
const BUNDLED_HGWEB=join(HERE,'hgweb');
// 包内 hgweb 内容变更时递增；与 package.json 的 version 一起决定是否复用 <dir>/hgweb-app。
const BUNDLE_REV='1';
const HGWEB_FALLBACK_VERSION='1.4.2';
const DANMAKU_TTL_MS=10*60*1000;
const DANMAKU_MAX_PAGES=4;
const DANMAKU_MAX_ITEMS=360;
const PARSE_DEFAULT_EPISODES=3;
const PARSE_MAX_EPISODES=5;
const DOWNLOAD_TIMEOUT_MS=15*60*1000;
const OFFLINE_MSG='请先关闭页面离线，再使用红果剧场。';

// ==================== 纯工具函数（可单测） ====================

class TheaterError extends Error{
 constructor(message,status=400){super(message);this.name='TheaterError';this.status=status;}
}
const bad=(message,status=400)=>new TheaterError(message,status);

/** 数字展示：与前端 short() 同口径，用于“万/亿”热度或播放数。 */
function formatCount(n){
 const v=Number(n);
 if(!Number.isFinite(v)||v<=0)return '';
 if(Math.abs(v)>=1e8)return +(v/1e8).toFixed(2)+'亿';
 if(Math.abs(v)>=1e4)return +(v/1e4).toFixed(2)+'万';
 return String(Math.round(v));
}

/** 剧名 -> 下载目录名。与 hongguo-web server/src/service/download.js 的 seriesDirName 保持一致。 */
export function sanitizeDirName(title,seriesId=''){
 const clean=v=>String(v??'').replace(/[\\/:*?"<>|]/g,'_').trim();
 let name=clean(title);
 if(name.length>60)name=name.slice(0,60);
 name=name.replace(/^\.+|[. ]+$/g,'').replace(/^[. ]+|[. ]+$/g,'');
 if(name==='')name=clean(seriesId);
 if(name==='')name='未命名';
 return name;
}

/** 统一搜索/榜单条目形状：{id,title,description,episodes,cover,heat} + 少量透明附加字段。 */
export function normalizeSeriesItem(raw,{rank=null}={}){
 const r=raw&&typeof raw==='object'?raw:{};
 const hot=String(r.hot??'').trim();
 const play=Number(r.play_cnt??r.playCount);
 const heat=hot||(Number.isFinite(play)&&play>0?formatCount(play)+'播放':'');
 const item={
  id:String(r.series_id??r.id??'').trim(),
  title:String(r.title??''),
  description:String(r.abstract??r.description??''),
  episodes:Number(r.episode_cnt??r.episodes??0)||0,
  cover:String(r.cover??''),
  heat,
  tags:Array.isArray(r.tags)?r.tags.map(String):[],
  score:String(r.score??''),
  playCount:Number.isFinite(play)?play:null,
 };
 if(rank!==null)item.rank=Number(rank)||null;
 return item;
}

/** 代理 /search 的响应归一化；只保留短剧条目并限制条数。 */
export function normalizeSearch(data,{limit=12}={}){
 const raw=Array.isArray(data?.results)?data.results:Array.isArray(data?.items)?data.items:Array.isArray(data)?data:[];
 return {query:String(data?.query??''),items:raw.map(x=>normalizeSeriesItem(x)).filter(x=>x.id).slice(0,Math.max(1,limit))};
}

/** 代理 /rank 的响应归一化。 */
export function normalizeRank(data,{limit=30}={}){
 const raw=Array.isArray(data?.items)?data.items:Array.isArray(data?.results)?data.results:[];
 return {board:String(data?.board??''),name:String(data?.name??''),items:raw.map((x,i)=>normalizeSeriesItem(x,{rank:Number(x?.rank)||i+1})).filter(x=>x.id).slice(0,Math.max(1,limit))};
}

/** 代理 /episodes 的响应归一化：剔除 celebrities 等臃肿字段。 */
export function normalizeEpisodes(data){
 const meta=data?.meta&&typeof data.meta==='object'?data.meta:{};
 const episodes=(Array.isArray(data?.episodes)?data.episodes:[]).map(e=>({
  index:Number(e?.index)||0,
  vid:String(e?.vid??''),
  title:String(e?.title??''),
  duration:Number(e?.duration)||0,
  comment_count:Number(e?.comment_count)||0,
  cover:String(e?.cover??''),
 })).filter(e=>e.index>0&&e.vid).sort((a,b)=>a.index-b.index);
 return {
  meta:{
   title:String(meta.title??''),
   abstract:String(meta.abstract??''),
   category:Array.isArray(meta.category)?meta.category.map(String):[],
   episode_cnt:Number(meta.episode_cnt)||episodes.length,
   cover:String(meta.cover??''),
  },
  episodes,
 };
}

/**
 * hongguo-web 下载任务快照归一化。
 * 输入既可以是 {ok,task} 外壳，也可以是 task 本身；状态统一为 running|done|error。
 */
export function normalizeTask(raw){
 const t=raw&&typeof raw==='object'?(raw.task&&typeof raw.task==='object'?raw.task:raw):{};
 const status=t.status==='done'?'done':(t.status==='failed'||t.status==='error')?'error':'running';
 const total=Math.max(0,Number(t.total)||0);
 const done=Math.max(0,Math.min(total||Number.MAX_SAFE_INTEGER,Number(t.done)||0));
 const failed=(Array.isArray(t.failed)?t.failed:[]).map(f=>({
  index:Number(f?.index)||0,
  error:String(f?.error??'下载失败'),
  retries:Number(f?.retries)||0,
 })).filter(f=>f.index>0);
 const error=String(t.error??'')||(status==='error'?'下载失败':failed.length?`第 ${failed.map(f=>f.index).join('、')} 集下载失败`:'');
 return {
  id:String(t.id??''),
  seriesId:String(t.series_id??t.seriesId??''),
  title:String(t.title??''),
  dir:String(t.dir??''),
  total,
  done,
  failed,
  status,
  rawStatus:String(t.status??'running'),
  error,
  reused:!!t.reused,
  progress:total>0?Math.min(1,done/total):0,
  startedAt:t.started_at??null,
  finishedAt:t.finished_at??null,
 };
}

/** 任务/解析范围规划：起止集号 + 单任务最多 N 集（默认 3、上限 5）。 */
export function planParseRange({start,end,maxEpisodes}={}){
 const toInt=(v,def)=>{if(v===undefined||v===null||v==='')return def;const n=Number(v);return Number.isInteger(n)?n:NaN};
 const s=toInt(start,1);
 if(!Number.isInteger(s)||s<1||s>10000)throw bad('起始集号需为 1–10000 的整数');
 const reqCap=toInt(maxEpisodes,PARSE_DEFAULT_EPISODES);
 if(!Number.isInteger(reqCap))throw bad('maxEpisodes 需为整数');
 const cap=Math.max(1,Math.min(reqCap,PARSE_MAX_EPISODES));
 let e=toInt(end,s);
 if(!Number.isInteger(e)||e<1||e>10000)throw bad('结束集号需为 1–10000 的整数');
 if(e<s)throw bad('结束集号不能小于起始集号');
 let clamped=false;
 if(e-s+1>cap){e=s+cap-1;clamped=true;}
 return {start:s,end:e,maxEpisodes:cap,clamped};
}

/** 解析 hgweb 下载落盘路径：优先任务给出的 dir，其次 downloadRoot/<剧名>/第N集.mp4。 */
export function episodeFilePath({taskDir=null,downloadRoot,title='',seriesId='',index=1}){
 const root=resolve(String(downloadRoot));
 let dir=null;
 if(taskDir){
  const resolved=resolve(String(taskDir));
  // 只信任位于下载根目录内的路径，避免异常任务把读取带到别处。
  if(resolved===root||resolved.startsWith(root+sep))dir=resolved;
 }
 if(!dir)dir=join(root,sanitizeDirName(title,seriesId));
 return join(dir,`第${Number(index)||1}集.mp4`);
}

/** 10 秒桶弹幕峰值：按条数降序、同数按时间升序，取前 top 个。 */
export function buildPeaks(danmaku,{bucketMs=10000,top=8}={}){
 const map=new Map();
 for(const d of Array.isArray(danmaku)?danmaku:[]){
  const t=Number(d?.offset_ms);
  if(!Number.isFinite(t)||t<0)continue;
  const start=Math.floor(t/bucketMs)*bucketMs;
  if(!map.has(start))map.set(start,[]);
  map.get(start).push(d);
 }
 const peaks=[...map.entries()].map(([start,items])=>{
  const sorted=[...items].sort((a,b)=>(Number(b.likes)||0)-(Number(a.likes)||0)||(Number(a.offset_ms)||0)-(Number(b.offset_ms)||0));
  return {startMs:start,endMs:start+bucketMs,count:items.length,samples:sorted.slice(0,3)};
 }).sort((a,b)=>b.count-a.count||a.startMs-b.startMs);
 return peaks.slice(0,Math.max(0,top));
}

const pad=(n,w=2)=>String(Math.floor(Math.abs(n))).padStart(w,'0');
/** 00:00:00,000 风格时间码（SRT / 时间轴）。 */
export function formatTimecode(ms){
 const t=Math.max(0,Math.round(Number(ms)||0));
 return `${pad(t/3600000)}:${pad((t/60000)%60)}:${pad((t/1000)%60)},${pad(t%1000,3)}`;
}
/** 00:00 或 0:00:00 风格短时间。 */
export function formatClock(ms){
 const t=Math.max(0,Math.round(Number(ms)||0));
 return t>=3600000?`${Math.floor(t/3600000)}:${pad((t/60000)%60)}:${pad((t/1000)%60)}`:`${pad(t/60000)}:${pad((t/1000)%60)}`;
}

const flatText=(v,max=Infinity)=>{const s=String(v??'').replace(/\s+/g,' ').trim();return s.length>max?s.slice(0,max)+'…':s};

/** 归一化台词片段：去掉空文本，修正非法/零长时间码，按起点排序。 */
function cleanSegments(segments){
 return (Array.isArray(segments)?segments:[]).map(s=>{
  const startMs=Math.round(Number(s?.startMs));
  if(!Number.isFinite(startMs)||startMs<0)return null;
  let endMs=Math.round(Number(s?.endMs));
  if(!Number.isFinite(endMs)||endMs<=startMs)endMs=startMs+1000;
  const text=flatText(s?.text);
  return text?{startMs,endMs,text}:null;
 }).filter(Boolean).sort((a,b)=>a.startMs-b.startMs);
}

function cleanDanmaku(danmaku){
 return (Array.isArray(danmaku)?danmaku:[]).map(d=>{
  const offset=Number(d?.offset_ms);
  if(!Number.isFinite(offset)||offset<0)return null;
  return {id:String(d?.id??''),text:flatText(d?.text),offset_ms:Math.round(offset),likes:Number.isFinite(Number(d?.likes))?Number(d.likes):0};
 }).filter(d=>d.text).sort((a,b)=>a.offset_ms-b.offset_ms||b.likes-a.likes);
}

/** 纯函数：生成单集 SRT（只含转写台词）。 */
export function buildSrt(segments){
 return cleanSegments(segments).map((s,i)=>`${i+1}\n${formatTimecode(s.startMs)} --> ${formatTimecode(s.endMs)}\n${s.text}`).join('\n\n')+(cleanSegments(segments).length?'\n':'');
}

/**
 * 纯函数：构建单集报告（Markdown + SRT）。
 * 参数：{title(剧名),ep(集号),segments,danmaku,peaks?,commentCount?,danmakuTotal?,partial?,generatedAt?,windowSec?}
 * 结构：标题 / 来源 / 元信息 / 弹幕共振峰值（10 秒桶） / 口径说明 / 时间轴（含逐段弹幕） / 未匹配片段的弹幕。
 * 时间轴格式与 check.mjs 的拆剧报告口径兼容（- HH:MM:SS,mmm --> HH:MM:SS,mmm：台词；弹幕行以 "  - 弹幕 " 开头）。
 */
export function buildEpisodeReport({title,ep,segments=[],danmaku=[],peaks=null,commentCount=null,danmakuTotal=null,partial=false,generatedAt=new Date().toISOString(),windowSec=30}={}){
 const seriesTitle=flatText(title)||'未命名短剧';
 const n=Math.max(1,Math.round(Number(ep)||1));
 const reportTitle=`红果剧场：${seriesTitle} 第${n}集`;
 const segs=cleanSegments(segments);
 const dm=cleanDanmaku(danmaku);
 const pk=Array.isArray(peaks)?peaks:buildPeaks(dm,{bucketMs:10000,top:8});
 const bucketCount=new Set(dm.map(d=>Math.floor(d.offset_ms/10000))).size;
 const cc=Number.isFinite(Number(commentCount))&&Number(commentCount)>0?Math.round(Number(commentCount)):null;
 const total=Number.isFinite(Number(danmakuTotal))&&Number(danmakuTotal)>0?Math.round(Number(danmakuTotal)):null;
 const dmNote=dm.length
  ? `${dm.length} 条${partial?'（样本不完整）':''}${total!==null?`；弹幕接口统计 ${total} 条`:''}${cc!==null?`；本集评论数 ${cc} 条`:''}`
  : '未采到带时间码的弹幕样本';

 // 弹幕落到台词片段：[startMs, endMs)；落不进去的单列在文末。
 const perSeg=segs.map(()=>[]);
 const orphan=[];
 for(const d of dm){
  let hit=-1;
  for(let i=0;i<segs.length;i++){const s=segs[i];if(d.offset_ms>=s.startMs&&d.offset_ms<s.endMs){hit=i;break}}
  if(hit>=0)perSeg[hit].push(d);else orphan.push(d);
 }

 const L=[];
 L.push(`# ${reportTitle}`,'');
 L.push('来源：红果剧场（公开播放下载）· 本机转写；非原始拍摄剧本，时间轴与台词由本机语音识别自动生成，可能存在错字、漏字与断句偏差。','');
 L.push(`- 剧名：${seriesTitle}`);
 L.push(`- 集号：第 ${n} 集`);
 L.push(`- 生成时间：${flatText(generatedAt)}`);
 L.push('- 视频来源：红果剧场公开播放/下载（本机 hongguo-web 解密后落盘的正片）');
 L.push(`- 转写方式：本机 sherpa-onnx zh-zipformer · 16 kHz 单声道 · ${Number(windowSec)||30} 秒分段`);
 L.push(`- 台词片段：${segs.length} 段`);
 L.push(`- 弹幕样本：${dmNote}`);
 L.push('');

 L.push('## 弹幕共振峰值（10 秒桶）','');
 if(!pk.length){
  L.push(dm.length?'弹幕样本过少，未能形成峰值桶。':'暂无带时间码的弹幕，未统计峰值。','');
 }else{
  const listed=Math.min(pk.length,8);
  L.push(`共 ${bucketCount} 个非空 10 秒桶；按样本条数取前 ${listed} 个（桶内条数仅代表可采集样本，不代表全量观众）。`,'');
  L.push('| 时间窗 | 弹幕数 | 代表弹幕（按赞数） |','| --- | ---: | --- |');
  for(const p of pk.slice(0,8)){
   const reps=p.samples.map(x=>flatText(x.text,26).replace(/\|/g,'｜')).join('；')||'—';
   L.push(`| ${formatClock(p.startMs)}–${formatClock(p.endMs)} | ${p.count} | ${reps} |`);
  }
  L.push('');
 }

 L.push('## 口径说明','');
 L.push('- 本报告不是原始拍摄剧本：台词来自对已下载公开正片的本机语音识别（ASR），不是平台字幕或拍摄台本；仅供研究学习，不可作为版权素材传播。');
 L.push(`- 时间轴：音轨按 ${Number(windowSec)||30} 秒窗口切片送入识别器，时间码由窗口起点加识别器给出的窗内时间得到，精度约 ±1–2 秒；长静音、音乐或多人抢话处可能漏句、并句或错字。`);
 L.push(`- 弹幕：来自 openhongguo 匿名弹幕接口，按时间游标最多取 ${DANMAKU_MAX_PAGES} 页 / 约 ${DANMAKU_MAX_ITEMS} 条；接口只下发精选样本，非全量。${cc!==null?`平台本集评论数为 ${cc} 条（分集元数据 comment_count，评论口径）；`:'平台评论数未取到；'}${total!==null?`弹幕接口统计 ${total} 条；`:''}评论数、弹幕接口统计与可采集样本三者不是同一口径，均不能当作全量弹幕/评论总数。`);
 L.push('- 弹幕共振峰值：按弹幕 offset_ms 归入 10 秒桶计数，只说明“样本中弹幕最密集的 10 秒”，不代表全量观众情绪强度；样本不完整时仅供参考。');
 L.push('- 逐段弹幕：按弹幕时间落入对应台词片段（片段起点 ≤ t < 片段终点）；未落入任何片段的弹幕单列在文末（若有）。');
 L.push('');

 L.push('## 时间轴','');
 if(!segs.length){
  L.push('未识别到台词。','');
 }else{
  segs.forEach((s,i)=>{
   L.push(`- ${formatTimecode(s.startMs)} --> ${formatTimecode(s.endMs)}：${s.text}`);
   for(const d of perSeg[i])L.push(`  - 弹幕 ${formatTimecode(d.offset_ms)}：${d.text}${d.likes>0?`（赞 ${d.likes}）`:''}`);
  });
  L.push('');
 }

 if(orphan.length){
  L.push('## 未匹配片段的弹幕','');
  for(const d of orphan)L.push(`- 弹幕 ${formatTimecode(d.offset_ms)}：${d.text}${d.likes>0?`（赞 ${d.likes}）`:''}`);
  L.push('');
 }

 const srt=buildSrt(segs);
 return {title:reportTitle,markdown:L.join('\n'),srt,peaks:pk,segmentCount:segs.length,danmakuCount:dm.length,orphanCount:orphan.length};
}

/** 把识别/抽取异常收敛成中文短句（用于 job.error）。 */
export function mapExtractFailure(err){
 const m=String(err?.message??err??'');
 if(/本机识别环境未配置|未找到 ffmpeg|未找到语音识别 Python|未安装本机中文识别模型|ENOENT/i.test(m))return '本机识别环境未配置';
 if(/音频提取失败/.test(m))return '音频提取失败';
 if(/本机识别失败|无法解析的结果/.test(m))return '本机识别失败';
 if(/素材过长/.test(m))return '素材过长，无法解析';
 if(/[\u4e00-\u9fff]/.test(m))return m.slice(0,40);
 return '本机识别失败';
}

/** 收集一集弹幕：按 cursor 翻页，最多 4 页 / 360 条；partial 表示样本可能不完整。 */
export async function collectDanmaku({client,seriesId,episodeId,maxPages=DANMAKU_MAX_PAGES,maxItems=DANMAKU_MAX_ITEMS,minDelayMs=0}={}){
 if(!client||typeof client.listDanmaku!=='function')throw Error('弹幕客户端不可用');
 const items=[],seen=new Set();
 let cursor=null,total=null,hasMore=false,pages=0,stopped=false;
 for(let page=0;page<maxPages;page++){
  const data=await client.listDanmaku(String(seriesId),String(episodeId),cursor?{cursor}:{});
  pages++;
  for(const it of Array.isArray(data?.items)?data.items:[]){
   if(items.length>=maxItems){stopped=true;break}
   const id=String(it?.id??'');
   if(id&&seen.has(id))continue;
   if(id)seen.add(id);
   const off=Number(it?.offset_ms);
   items.push({
    id,
    text:flatText(it?.text),
    offset_ms:Number.isFinite(off)?Math.max(0,Math.round(off)):0,
    likes:Number.isFinite(Number(it?.likes))?Number(it.likes):0,
   });
  }
  if(Number.isFinite(Number(data?.total))&&Number(data.total)>=0)total=Number(data.total);
  hasMore=!!data?.has_more;
  cursor=data?.cursor??null;
  if(stopped||!hasMore||!cursor)break;
  if(minDelayMs>0)await new Promise(r=>setTimeout(r,minDelayMs));
 }
 items.sort((a,b)=>a.offset_ms-b.offset_ms||b.likes-a.likes);
 const partial=hasMore||stopped||(total!==null&&total>items.length);
 return {items,total,pages,partial:!!partial,truncated:stopped};
}

/** 随包 hgweb 副本是否可直接复用：版本号 + 包修订号都一致才复用。 */
export function appReusable(marker,expected){
 if(!marker||typeof marker!=='object'||!expected)return false;
 return String(marker.version??'')===String(expected.version??'')&&String(marker.rev??'')===String(expected.rev??'');
}

/** 构造 hgweb 子进程环境变量（纯函数）：只写可写数据目录，不依赖安装目录可写。 */
export function buildHgwebEnv({baseEnv=process.env,port,dataDir,downloadDir,appDir}={}){
 const env={...baseEnv};
 // 继承来的缓存覆盖会绕过 HONGGUO_DATA_DIR，统一清掉，让缓存落在数据目录下。
 delete env.HONGGUO_STREAM_CACHE;
 env.PORT=String(port);
 env.BIND_HOST='127.0.0.1';
 env.HG_OPEN_BROWSER='false';
 env.HONGGUO_DATA_DIR=resolve(String(dataDir));
 env.HONGGUO_DOWNLOAD_DIR=resolve(String(downloadDir));
 env.HONGGUO_CONFIG=join(resolve(String(appDir)),'server','config','config.json');
 return env;
}

/** 构造 hgweb spawn 参数（纯逻辑，便于测试）：node 用当前进程的 process.execPath。 */
export function buildHgwebSpawnSpec({node=process.execPath,appDir,port,dataDir,downloadDir,baseEnv=process.env}={}){
 const env=buildHgwebEnv({baseEnv,port,dataDir,downloadDir,appDir});
 return {
  command:node,
  args:[join(appDir,'server','src','main.js')],
  options:{cwd:appDir,env,stdio:['ignore','pipe','pipe'],windowsHide:true},
 };
}

// ==================== 主体：createTheater ====================

/**
 * 创建红果剧场处理器。
 * @param {{s:object,dir:string}} opts s = 共享存储（storage.mjs/radar.mjs 的 store）；dir = 可写数据目录
 * @returns {{handle:Function,stop:Function}}
 */
export function createTheater({s,dir}={}){
 if(!s||typeof s.put!=='function'||typeof s.get!=='function')throw Error('createTheater 需要共享存储 s');
 if(!dir||typeof dir!=='string')throw Error('createTheater 需要数据目录 dir');
 const root=resolve(dir);
 const appDir=join(root,'hgweb-app');
 const dataDir=join(root,'hgweb-data');
 const downloadDir=join(root,'hgweb-downloads');
 const downloadRoot=resolve(downloadDir);

 let child=null,port=null,key=null,starting=null,stopping=false,autoRestarts=0,stderrTail='',appReady=null;
 let parseBusy=false;
 let dmClientPromise=null;
 const dmCache=new Map();

 // ---------- 可写副本 ----------

 async function ensureHgwebApp(){
  if(appReady)return appReady;
  appReady=(async()=>{
   let version=HGWEB_FALLBACK_VERSION;
   try{version=JSON.parse(await readFile(join(BUNDLED_HGWEB,'package.json'),'utf8')).version||version}catch{throw Error('未找到内置剧场后端（hgweb/）')}
   const expected={version,rev:BUNDLE_REV};
   const main=join(appDir,'server','src','main.js');
   const markerPath=join(appDir,'.hgweb-bundle.json');
   let marker=null;
   try{marker=JSON.parse(await readFile(markerPath,'utf8'))}catch{}
   if(appReusable(marker,expected)&&existsSync(main))return appDir;
   // 兼容没有标记文件但版本一致的旧副本（仍要求核心文件齐备）。
   if(!marker&&existsSync(main)){
    try{const pkg=JSON.parse(await readFile(join(appDir,'package.json'),'utf8'));if(appReusable({version:pkg.version,rev:BUNDLE_REV},expected)){await writeFile(markerPath,JSON.stringify({...expected,copiedAt:new Date().toISOString()},null,2)).catch(()=>{});return appDir}}catch{}
   }
   if(!existsSync(join(BUNDLED_HGWEB,'server','src','main.js')))throw Error('未找到内置剧场后端（hgweb/server）');
   await mkdir(root,{recursive:true});
   const tmp=`${appDir}.tmp-${process.pid}-${Date.now().toString(36)}`;
   await rm(tmp,{recursive:true,force:true});
   await mkdir(tmp,{recursive:true});
   try{
    for(const name of ['package.json','LICENSE','README.md']){
     try{await cp(join(BUNDLED_HGWEB,name),join(tmp,name))}catch(e){if(name!=='README.md'&&name!=='LICENSE')throw e}
    }
    await cp(join(BUNDLED_HGWEB,'server'),join(tmp,'server'),{recursive:true});
    await writeFile(join(tmp,'.hgweb-bundle.json'),JSON.stringify({...expected,copiedAt:new Date().toISOString()},null,2));
    const old=`${appDir}.old-${process.pid}`;
    await rm(old,{recursive:true,force:true});
    let hadOld=false;
    try{await rename(appDir,old);hadOld=true}catch(e){if(e.code!=='ENOENT')throw e}
    try{await rename(tmp,appDir)}catch(e){if(hadOld)await rename(old,appDir).catch(()=>{});throw e}
    if(hadOld)await rm(old,{recursive:true,force:true}).catch(()=>{});
   }catch(e){
    await rm(tmp,{recursive:true,force:true}).catch(()=>{});
    throw Error('剧场服务初始化失败：'+(e?.code==='EACCES'||e?.code==='EROFS'?'数据目录不可写':(e?.message||'复制失败')));
   }
   return appDir;
  })().catch(e=>{appReady=null;throw e});
  return appReady;
 }

 // ---------- 子进程管理 ----------

 function getFreePort(){
  return new Promise((resolvePort,reject)=>{
   const srv=net.createServer();
   srv.unref();
   srv.once('error',reject);
   srv.listen(0,'127.0.0.1',()=>{const p=srv.address().port;srv.close(()=>resolvePort(p))});
  });
 }

 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 function waitExit(proc,ms){
  return new Promise(resolveWait=>{
   if(!proc||proc.exitCode!==null)return resolveWait(true);
   let timer=null;
   const done=()=>{if(timer)clearTimeout(timer);resolveWait(true)};
   proc.once('exit',done);
   timer=setTimeout(()=>{proc.removeListener('exit',done);resolveWait(proc.exitCode!==null)},ms);
  });
 }

 /** 清掉旧子进程状态并（必要时）重启一次。 */
 function onChildExit(proc,code,signal){
  if(proc._stopping||proc._failedStart)return;
  if(child!==proc)return;
  child=null;key=null;port=null;
  if(stopping)return;
  if(autoRestarts<1){
   autoRestarts++;
   start().catch(()=>{});
  }else{
   autoRestarts++;
  }
 }

 function rawRequest(targetPort,path,{method='GET',headers={},body=null,timeout=30000}={}){
  return new Promise((resolveReq,reject)=>{
   let data=null;
   if(body!==null&&body!==undefined){
    data=Buffer.isBuffer(body)?body:Buffer.from(typeof body==='string'?body:JSON.stringify(body));
   }
   const h={...headers};
   if(data){if(!h['content-type'])h['content-type']='application/json';h['content-length']=String(data.length)}
   const req=http.request({host:'127.0.0.1',port:targetPort,path,method,headers:h,timeout},res=>{
    const chunks=[];res.on('data',c=>chunks.push(c));
    res.on('end',()=>resolveReq({status:res.statusCode??0,headers:res.headers,body:Buffer.concat(chunks)}));
    res.on('error',reject);
   });
   req.on('timeout',()=>req.destroy(Error('剧场服务请求超时')));
   req.on('error',reject);
   if(data)req.write(data);
   req.end();
  });
 }

 async function refreshKey(){
  if(!child||!port||child.exitCode!==null)return;
  try{
   const r=await rawRequest(port,'/api-key',{timeout:3000});
   if(r.status===200){const d=JSON.parse(r.body.toString('utf8'));if(d?.api_key)key=d.api_key}
  }catch{}
 }

 async function start(){
  if(starting)return starting;
  starting=(async()=>{
   stopping=false;
   const app=await ensureHgwebApp();
   const p=await getFreePort();
   await mkdir(dataDir,{recursive:true});
   await mkdir(downloadDir,{recursive:true});
   const spec=buildHgwebSpawnSpec({node:process.execPath,appDir:app,port:p,baseEnv:process.env,dataDir,downloadDir});
   let proc;
   try{proc=spawn(spec.command,spec.args,spec.options)}catch(e){throw Error('剧场服务未就绪')}
   proc._ready=false;proc._stopping=false;proc._failedStart=false;
   child=proc;port=p;key=null;stderrTail='';
   let spawnError=null;
   proc.stderr?.on('data',d=>{stderrTail=(stderrTail+String(d)).slice(-4000);if(process.env.RADAR_THEATER_DEBUG)process.stderr.write(d)});
   proc.stdout?.on('data',d=>{if(process.env.RADAR_THEATER_DEBUG)process.stderr.write(d)});
   proc.on('error',e=>{spawnError=e;if(child===proc){child=null;key=null;port=null}});
   proc.on('exit',(code,signal)=>onChildExit(proc,code,signal));
   const deadline=Date.now()+25000;
   let lastErr=null;
   while(Date.now()<deadline){
    if(stopping){lastErr=Error('剧场服务已停止');break}
    if(spawnError){lastErr=spawnError;break}
    if(proc.exitCode!==null){lastErr=Error('剧场服务提前退出');break}
    try{
     const r=await rawRequest(p,'/api-key',{timeout:1500});
     if(r.status===200){
      const d=JSON.parse(r.body.toString('utf8'));
      if(d?.api_key){
       if(stopping){lastErr=Error('剧场服务已停止');break}
       key=d.api_key;proc._ready=true;
       return {port:p,key};
      }
     }
    }catch(e){lastErr=e}
    await sleep(150);
   }
   // 启动失败：清理，不触发自动重启。
   proc._failedStart=true;
   if(child===proc){child=null;key=null;port=null}
   try{proc.kill('SIGKILL')}catch{}
   await waitExit(proc,800);
   const tail=stderrTail.split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0,160);
   const err=Error('剧场服务未就绪'+(tail?`：${tail}`:''));
   err.cause=lastErr;
   throw err;
  })().finally(()=>{starting=null});
  return starting;
 }

 async function ensure(){
  if(child&&key&&port&&child.exitCode===null)return {port,key};
  if(starting)return starting;
  // 显式 ensure 开启新一轮：清零自动重启计数（自动重启本身走 start()，不经过这里）。
  if(autoRestarts>0)autoRestarts=0;
  return start();
 }

 async function stop(){
  stopping=true;
  // 先同步给已 spawn 的子进程发 SIGTERM：上层 server 的 SIGTERM/exit 钩子不会 await stop()，
  // 若启动尚未完成就退出，也不能把 hgweb 子进程留成孤儿。
  if(child&&child.exitCode===null){try{child._stopping=true;child.kill('SIGTERM')}catch{}}
  if(starting){try{await starting}catch{}}
  const proc=child;
  child=null;key=null;port=null;autoRestarts=0;
  if(proc){
   proc._stopping=true;
   if(proc.exitCode===null){
    try{proc.kill('SIGTERM')}catch{}
    await waitExit(proc,1500);
    if(proc.exitCode===null){try{proc.kill('SIGKILL')}catch{};await waitExit(proc,800)}
   }
  }
  stopping=false;
 }

 // ---------- hgweb JSON 请求 ----------

 function hgError(message,status){const e=Error(String(message||'剧场服务暂不可用'));e.status=status;return e}

 async function hgJson(path,{method='GET',body=null,timeout=45000,retry=true}={}){
  let lastErr=null;
  for(let attempt=0;attempt<(retry?2:1);attempt++){
   let state;
   try{state=await ensure()}catch(e){lastErr=e;break}
   try{
    const r=await rawRequest(state.port,path,{method,body,headers:{'x-api-key':state.key},timeout});
    if(r.status===401&&attempt===0){
     // 密钥可能被重建/轮换：刷新一次再试。
     await refreshKey();
     const next=await ensure();
     if(next.key===state.key&&next.port===state.port)lastErr=hgError('剧场服务鉴权失败',502);
     continue;
    }
    let data=null;
    try{data=JSON.parse(r.body.toString('utf8'))}catch{}
    if(r.status>=200&&r.status<300&&data!==null)return data;
    const msg=data?.detail||data?.error||data?.message||`剧场服务返回 ${r.status}`;
    lastErr=hgError(String(msg),Number.isInteger(r.status)?r.status:502);
    if(r.status>=400&&r.status<500)break;
   }catch(e){
    lastErr=e;
    if(e?.name==='TheaterError')break;
   }
   if(attempt===0)await sleep(250);
  }
  throw lastErr||hgError('剧场服务暂不可用',502);
 }

 async function getDanmakuClient(){
  if(!dmClientPromise){
   dmClientPromise=(async()=>{
    const mod=await import('openhongguo');
    return mod.createClient({profile:mod.memoryProfileStore()});
   })().catch(e=>{dmClientPromise=null;throw e});
  }
  return dmClientPromise;
 }

 function cachedDanmaku(seriesId,episodeId){
  const k=`${seriesId}:${episodeId}`;
  const hit=dmCache.get(k);
  if(!hit)return null;
  if(Date.now()-hit.at>DANMAKU_TTL_MS){dmCache.delete(k);return null}
  return hit.data;
 }
 function putDanmakuCache(seriesId,episodeId,data){
  const k=`${seriesId}:${episodeId}`;
  dmCache.set(k,{at:Date.now(),data});
  if(dmCache.size>120){const now=Date.now();for(const [kk,v] of dmCache){if(now-v.at>DANMAKU_TTL_MS)dmCache.delete(kk)}}
 }

 // ---------- 请求体解析 ----------

 async function readJsonBody(body,req,max=32768){
  if(body&&typeof body==='object'&&!Buffer.isBuffer(body)&&!(body instanceof Uint8Array))return body;
  let raw=null;
  if(typeof body==='function'){
   raw=await body(max);
  }else if(typeof body==='string'){
   raw=Buffer.from(body);
  }else if(Buffer.isBuffer(body)||body instanceof Uint8Array){
   raw=Buffer.from(body);
  }else{
   const chunks=[];let n=0;
   for await(const c of req){n+=c.length;if(n>max)throw bad('请求体过大');chunks.push(c)}
   raw=Buffer.concat(chunks);
  }
  if(!raw||!raw.length)return {};
  if(raw.length>max)throw bad('请求体过大');
  let obj;
  try{obj=JSON.parse(raw.toString('utf8'))}catch{throw bad('请求格式错误')}
  if(!obj||typeof obj!=='object'||Array.isArray(obj))throw bad('请求格式错误');
  return obj;
 }

 // ---------- 路由实现 ----------

 const INT_RE=/^\d{1,24}$/;
 const strParam=(q,k,max=200)=>String(q?.get?.(k)??'').trim().slice(0,max);

 function requireOnline(offline){
  if(offline)throw bad(OFFLINE_MSG);
 }

 async function searchRoute(q,offline){
  requireOnline(offline);
  const text=strParam(q,'q',80);
  if(!text)throw bad('请输入剧名');
  let data;
  try{data=await hgJson('/search?q='+encodeURIComponent(text)+'&limit=12')}
  catch(e){throw e?.status>=400&&e.status<500?e:bad('搜索失败，请稍后重试',502)}
  const out=normalizeSearch(data,{limit:12});
  return {items:out.items};
 }

 async function rankRoute(q,offline){
  requireOnline(offline);
  const board=strParam(q,'board',16)||'hot';
  if(!['hot','recommend','new'].includes(board))throw bad('board 必须是 hot|recommend|new');
  let data;
  try{data=await hgJson('/rank?board='+encodeURIComponent(board)+'&limit=30')}
  catch(e){throw e?.status>=400&&e.status<500?e:bad('榜单读取失败，请稍后重试',502)}
  const out=normalizeRank(data,{limit:30});
  return {board:out.board||board,name:out.name,items:out.items};
 }

 async function episodesRoute(q,offline){
  requireOnline(offline);
  const sid=strParam(q,'series_id',64);
  if(!sid)throw bad('缺少 series_id');
  if(!INT_RE.test(sid))throw bad('series_id 格式不正确');
  let data;
  try{data=await hgJson('/episodes?series_id='+encodeURIComponent(sid))}
  catch(e){
   if(e?.status===400)throw bad(e.message||'该剧暂不可用',400);
   throw e?.status>=400&&e.status<500?e:bad('分集读取失败，请稍后重试',502);
  }
  return normalizeEpisodes(data);
 }

 async function streamRoute({req,res,q,offline}){
  requireOnline(offline);
  const vid=strParam(q,'vid',64);
  const sid=strParam(q,'series_id',64);
  const epRaw=strParam(q,'ep',8);
  let path;
  if(vid)path='/stream?vid='+encodeURIComponent(vid);
  else if(sid){
   const ep=INT_RE.test(epRaw)?epRaw:'1';
   path='/stream?series_id='+encodeURIComponent(sid)+'&ep='+ep;
  }else throw bad('缺少 vid 或 series_id+ep');

  let state=await ensure();
  const openUpstream=()=>new Promise((resolveUp,rejectUp)=>{
   const headers={'x-api-key':state.key};
   if(req.headers?.range)headers.range=String(req.headers.range);
   let settled=false;
   const upReq=http.request({host:'127.0.0.1',port:state.port,path,method:'GET',headers,timeout:300000},(response)=>{
    if(settled)return;
    settled=true;
    resolveUp({req:upReq,res:response});
   });
   const onErr=e=>{if(settled)return;settled=true;rejectUp(e)};
   upReq.on('error',onErr);
   upReq.on('timeout',()=>upReq.destroy(Error('播放流请求超时')));
   upReq.end();
  });

  let up;
  try{up=await openUpstream()}
  catch(e){throw bad('播放流暂不可用，请稍后重试',502)}

  if(up.res.statusCode===401){
   up.res.resume();
   await refreshKey();
   state=await ensure();
   try{up=await openUpstream()}catch(e){throw bad('播放流暂不可用，请稍后重试',502)}
  }

  // 非 200/206：读回 JSON 错误（如 415 BVC2_ONLY），转成统一 fail。
  if(up.res.statusCode!==200&&up.res.statusCode!==206){
   const body=await new Promise(resolveBody=>{
    const chunks=[];let n=0;
    up.res.on('data',c=>{if(n<65536){chunks.push(c);n+=c.length}});
    up.res.on('end',()=>resolveBody(Buffer.concat(chunks)));
    up.res.on('error',()=>resolveBody(Buffer.concat(chunks)));
    up.res.on('aborted',()=>resolveBody(Buffer.concat(chunks)));
   });
   let detail='';
   try{const j=JSON.parse(body.toString('utf8'));detail=String(j?.detail||j?.error||j?.message||'')}catch{}
   const st=Number(up.res.statusCode)||502;
   if(st===415)throw bad(detail||'该集仅提供浏览器无法直接播放的编码，请使用「下载本集」后本地播放',415);
   if(st===404)throw bad(detail||'该集暂不可播放',404);
   if(st===401)throw bad('剧场服务鉴权失败，请稍后重试',502);
   throw bad(detail||'播放流暂不可用，请稍后重试',502);
  }

  const headers={};
  for(const k of ['content-type','content-length','content-range','accept-ranges','content-disposition','last-modified','etag']){
   if(up.res.headers[k]!==undefined)headers[k]=up.res.headers[k];
  }
  if(!headers['content-type'])headers['content-type']='video/mp4';
  res.writeHead(up.res.statusCode,headers);

  // 客户端中断 / 服务端断开：都要把上游请求收掉，避免泄漏。
  let done=false;
  const finish=()=>{
   if(done)return;done=true;
   try{up.req.destroy()}catch{}
   try{if(!res.writableEnded)res.destroy()}catch{}
  };
  const onResClose=()=>{if(!res.writableEnded)finish()};
  res.on('close',onResClose);
  res.on('error',finish);
  req.on('aborted',finish);
  up.res.on('error',finish);
  up.res.on('aborted',finish);
  up.res.on('close',()=>{if(!up.res.complete)finish()});
  up.req.on('error',()=>{if(!res.writableEnded)try{res.destroy()}catch{}});
  up.res.pipe(res);
  await new Promise(resolveDone=>{
   up.res.on('end',resolveDone);
   up.res.on('close',resolveDone);
   res.on('close',resolveDone);
  });
  res.removeListener('close',onResClose);
  return true;
 }

 async function videoUrlRoute(q,offline){
  requireOnline(offline);
  const vid=strParam(q,'vid',64);
  if(!vid)throw bad('缺少 vid');
  let data;
  try{data=await hgJson('/video_url?vid='+encodeURIComponent(vid))}
  catch(e){
   if(e?.status===400||e?.status===404)throw bad(e.message||'未找到可播放地址',e.status);
   throw bad('播放地址读取失败，请稍后重试',502);
  }
  if(!data||!data.url)throw bad('该集暂无可用播放地址',404);
  return data;
 }

 async function danmakuRoute(q,offline){
  requireOnline(offline);
  const sid=strParam(q,'series_id',64);
  const episodeId=strParam(q,'episode_id',64)||strParam(q,'vid',64);
  if(!sid||!episodeId)throw bad('缺少 series_id 或 episode_id');
  const cached=cachedDanmaku(sid,episodeId);
  if(cached)return cached;
  let client;
  try{client=await getDanmakuClient()}
  catch{throw bad('弹幕组件不可用，请稍后重试',502)}
  let got;
  try{got=await collectDanmaku({client,seriesId:sid,episodeId,minDelayMs:200})}
  catch(e){
   const detail=e?.message&&/[\u4e00-\u9fff]/.test(e.message)?e.message:'';
   throw bad('弹幕获取失败，请稍后重试'+(detail?`（${detail.slice(0,40)}）`:''),502);
  }
  const data={
   count:got.items.length,
   partial:got.partial,
   items:got.items.map(({id,text,offset_ms,likes})=>({id,text,offset_ms,likes})),
   total:got.total,
   pages:got.pages,
   collectedAt:new Date().toISOString(),
  };
  putDanmakuCache(sid,episodeId,data);
  return data;
 }

 async function imgRoute({q,res}){
  const u=strParam(q,'u',2048);
  if(!u)throw bad('缺少图片地址 u');
  let parsed;
  try{parsed=new URL(u)}catch{throw bad('图片地址不合法')}
  if(parsed.protocol!=='http:'&&parsed.protocol!=='https:')throw bad('图片地址不合法');
  let state=await ensure();
  const fetchImg=()=>rawRequest(state.port,'/img?url='+encodeURIComponent(u),{timeout:30000});
  let r;
  try{r=await fetchImg()}
  catch(e){throw bad('封面读取失败，请稍后重试',502)}
  if(r.status===401){await refreshKey();state=await ensure();try{r=await fetchImg()}catch{throw bad('封面读取失败，请稍后重试',502)}}
  if(r.status!==200){
   let detail='';
   try{detail=String(JSON.parse(r.body.toString('utf8'))?.detail||'')}catch{}
   throw bad(detail||'封面读取失败',r.status===400?400:502);
  }
  const ct=String(r.headers['content-type']||'image/jpeg');
  res.writeHead(200,{'Content-Type':ct,'Content-Length':String(r.body.length),'Cache-Control':'public, max-age=86400'});
  res.end(r.body);
  return true;
 }

 async function downloadRoute(body,req,offline){
  requireOnline(offline);
  let payload;
  try{payload=await readJsonBody(body,req)}catch(e){throw bad(e?.message||'请求格式错误')}
  const sid=String(payload.series_id??'').trim();
  if(!sid)throw bad('缺少 series_id');
  if(!INT_RE.test(sid))throw bad('series_id 格式不正确');
  const toEp=(v,def)=>{if(v===undefined||v===null||v==='')return def;const n=Number(v);return Number.isInteger(n)?n:NaN};
  const start=toEp(payload.start,1),end=toEp(payload.end,start);
  if(!Number.isInteger(start)||start<1||start>10000)throw bad('起始集号需为 1–10000 的整数');
  if(!Number.isInteger(end)||end<1||end>10000)throw bad('结束集号需为 1–10000 的整数');
  if(end<start)throw bad('结束集号不能小于起始集号');
  let data;
  try{data=await hgJson('/download/task',{method:'POST',body:{series_id:sid,start,end},retry:false,timeout:60000})}
  catch(e){
   if(e?.status===400)throw bad(e.message||'下载任务创建失败',400);
   throw bad('下载任务创建失败，请稍后重试',502);
  }
  const task=normalizeTask(data);
  if(!task.id)throw bad('下载任务创建失败，请稍后重试',502);
  return {ok:true,task};
 }

 async function taskRoute(q){
  const id=strParam(q,'id',64);
  if(!id)throw bad('缺少 id');
  let data;
  try{data=await hgJson('/download/task?id='+encodeURIComponent(id))}
  catch(e){
   if(e?.status===404)throw bad('任务不存在或已过期',404);
   if(e?.status===400)throw bad(e.message||'任务查询失败',400);
   throw bad('任务查询失败，请稍后重试',502);
  }
  return {ok:true,task:normalizeTask(data)};
 }

 async function jobRoute(q){
  const id=strParam(q,'id',64);
  if(!id)throw bad('缺少 id');
  const job=s.get('job',id);
  if(!job)return {id,status:'unknown',steps:[],reportIds:[]};
  return job;
 }

 // ---------- 后台解析任务 ----------

 function shortJobError(e,fallback='剧本解析失败'){
  if(e?.jobError)return String(e.jobError).slice(0,40);
  const m=String(e?.message??'');
  if(/[\u4e00-\u9fff]/.test(m)&&m.length<=40)return m;
  return fallback;
 }

 function candidateFiles(task,seriesTitle,fallbackTitle,seriesId,index){
  const titles=[task.title,seriesTitle,fallbackTitle].filter(Boolean);
  const dirs=[];
  for(const t of titles)dirs.push(join(downloadRoot,sanitizeDirName(t,seriesId)));
  const out=[episodeFilePath({taskDir:task.dir,downloadRoot,title:seriesTitle,seriesId,index})];
  for(const d of dirs){const p=join(d,`第${index}集.mp4`);if(!out.includes(p))out.push(p)}
  return out;
 }

 function startParseJob({seriesId,start,end,maxEpisodes,title:reqTitle}){
  const jobId=randomUUID();
  const job={id:jobId,status:'running',steps:[],reportIds:[],seriesId,start,end,maxEpisodes,title:'',createdAt:new Date().toISOString(),startedAt:new Date().toISOString(),finishedAt:null,error:null,failed:[]};
  const persist=()=>s.put('job',jobId,job);
  /** 同名步骤原地更新（下载/转写进度会高频刷新），不同集用不同步骤名。 */
  const step=(name,status='running',detail='')=>{
   const at=new Date().toISOString();
   const found=[...job.steps].reverse().find(x=>x.name===name);
   if(found)Object.assign(found,{status,detail:String(detail??''),at});
   else job.steps.push({name,status:String(status),detail:String(detail??''),at});
   persist();
  };
  const errorStep=detail=>{
   const running=[...job.steps].reverse().find(x=>x.status==='running');
   if(running){running.status='error';running.at=new Date().toISOString();if(detail)running.detail=String(detail).slice(0,200)}
  };
  persist();

  (async()=>{
   try{
    // 1) 识别环境预检：失败快速给出短句，不浪费下载。
    step('检查识别环境','running');
    const env=resolveExtractPaths();
    if(env.problem){
     step('检查识别环境','error',env.problem);
     throw Object.assign(Error(env.problem),{jobError:'本机识别环境未配置'});
    }
    step('检查识别环境','done','FFmpeg + 本机中文识别模型就绪');

    // 2) 分集目录：拿到真实集号与 vid（弹幕 episode_id = vid）。
    step('读取分集目录','running');
    let detail;
    try{detail=await hgJson('/episodes?series_id='+encodeURIComponent(seriesId))}
    catch(e){
     step('读取分集目录','error',e?.message||'分集读取失败');
     throw Object.assign(Error(e?.message||'分集读取失败'),{jobError:'读取分集失败'});
    }
    const {meta,episodes}=normalizeEpisodes(detail);
    const rangeTargets=episodes.filter(e=>e.index>=start&&e.index<=end).slice(0,maxEpisodes);
    if(!rangeTargets.length){
     const valid=episodes.length?`本剧集号 ${episodes[0].index}–${episodes.at(-1).index}`:'该剧暂无可解析分集';
     step('读取分集目录','error',`所选范围内没有可解析的剧集（${valid}）`);
     throw Object.assign(Error('所选范围内没有可解析的剧集'),{jobError:'所选集数不存在'});
    }
    const displayTitle=meta.title||String(reqTitle||'').trim()||'未命名短剧';
    job.title=displayTitle;job.seriesTitle=meta.title||displayTitle;
    job.range={start:rangeTargets[0].index,end:rangeTargets.at(-1).index};
    job.episodes=rangeTargets.map(e=>e.index);
    step('读取分集目录','done',`${displayTitle} · 第 ${job.range.start}–${job.range.end} 集（共 ${rangeTargets.length} 集）`);
    persist();

    // 3) 下载：1..N 集，任务制 + 轮询；同剧已有任务在跑则复用（reused）。
    const dlStart=rangeTargets[0].index,dlEnd=rangeTargets.at(-1).index;
    step('下载剧集','running',`第 ${dlStart}–${dlEnd} 集`);
    let task;
    try{
     const data=await hgJson('/download/task',{method:'POST',body:{series_id:seriesId,start:dlStart,end:dlEnd},retry:false,timeout:60000});
     task=normalizeTask(data);
     if(!task.id)throw Error('下载任务无 id');
    }catch(e){
     const msg=e?.message&&/[\u4e00-\u9fff]/.test(e.message)?e.message:'下载任务创建失败';
     step('下载剧集','error',msg);
     throw Object.assign(Error(msg),{jobError:'下载失败'});
    }
    const dlDeadline=Date.now()+DOWNLOAD_TIMEOUT_MS;
    for(;;){
     if(task.status==='done'){
      step('下载剧集','done',`已落盘 ${task.done}/${task.total} 集${task.failed.length?`；失败 ${task.failed.length} 集（第 ${task.failed.map(f=>f.index).join('、')} 集）`:''}`);
      break;
     }
     if(task.status==='error'){
      const msg=task.error||`成功 ${task.done}/${task.total} 集`;
      step('下载剧集','error',msg);
      throw Object.assign(Error(msg),{jobError:'下载失败'});
     }
     if(Date.now()>dlDeadline){
      step('下载剧集','error','下载超时');
      throw Object.assign(Error('下载超时'),{jobError:'下载超时'});
     }
     step('下载剧集','running',`已下载 ${task.done}/${task.total} 集${task.failed.length?`；失败 ${task.failed.length} 集`:''}${task.reused?'（复用进行中的下载任务）':''}`);
     await sleep(800);
     try{task=normalizeTask(await hgJson('/download/task?id='+encodeURIComponent(task.id),{timeout:30000}))}
     catch(e){
      if(e?.status===404){step('下载剧集','error','下载任务已过期');throw Object.assign(Error('下载任务已过期'),{jobError:'下载失败'})}
      // 瞬时网络错误：继续轮询直到超时。
      if(Date.now()>dlDeadline){step('下载剧集','error','下载超时');throw Object.assign(Error('下载超时'),{jobError:'下载超时'})}
      await sleep(1200);
     }
    }

    if(task.done<=0)throw Object.assign(Error('下载失败'),{jobError:'下载失败'});
    const failedIndexes=new Set(task.failed.map(f=>f.index));

    // 4) 逐集：定位落盘文件 → 本机转写 → 弹幕 → 生成报告入库。
    const failed=[];
    for(const ep of rangeTargets){
     if(failedIndexes.has(ep.index)){
      failed.push({index:ep.index,stage:'download',error:'下载失败'});
      step(`本机转写 · 第${ep.index}集`,'error','下载失败，跳过该集');
      continue;
     }
     const candidates=candidateFiles(task,meta.title||displayTitle,reqTitle||displayTitle,seriesId,ep.index);
     let file=null;
     for(const p of candidates){try{if((await stat(p)).isFile()){file=p;break}}catch{}}
     if(!file){
      failed.push({index:ep.index,stage:'file',error:'未找到下载文件'});
      step(`本机转写 · 第${ep.index}集`,'error','未找到下载文件（第'+ep.index+'集.mp4）');
      continue;
     }

     // 本机转写
     let segments=[];
     let asrOk=false;
     try{
      const bytes=await readFile(file);
      step(`本机转写 · 第${ep.index}集`,'running',`读取视频 ${(bytes.length/1048576).toFixed(1)} MB`);
      await extractLive(bytes,{
       onSegment:seg=>{segments.push(seg)},
       onStep:(name,d)=>{step(`本机转写 · 第${ep.index}集`,'running',d?`${name}：${d}`:String(name||'识别中'))},
      });
      asrOk=true;
      step(`本机转写 · 第${ep.index}集`,'done',`已识别 ${segments.length} 段`);
     }catch(e){
      const short=mapExtractFailure(e);
      const detail=String(e?.message||short).slice(0,160);
      step(`本机转写 · 第${ep.index}集`,'error',detail);
      failed.push({index:ep.index,stage:'asr',error:short});
      if(short==='本机识别环境未配置')throw Object.assign(Error(detail),{jobError:short});
      continue;
     }
     if(!asrOk)continue;

     // 弹幕（尽力而为：失败不拖垮报告）
     let dm={items:[],total:null,partial:false,pages:0};
     let dmNote='';
     try{
      step(`弹幕采集 · 第${ep.index}集`,'running');
      const client=await getDanmakuClient();
      dm=await collectDanmaku({client,seriesId,episodeId:ep.vid,minDelayMs:200});
      dmNote=`${dm.items.length} 条${dm.partial?'（样本不完整）':''}`;
      step(`弹幕采集 · 第${ep.index}集`,'done',`${dmNote}${dm.total!==null?`；平台统计 ${dm.total} 条`:''}`);
     }catch(e){
      const detail=String(e?.message||'弹幕获取失败').slice(0,80);
      step(`弹幕采集 · 第${ep.index}集`,'done',`弹幕不可用，仅生成台词稿（${detail}）`);
     }

     // 生成报告并存入共享剧本库
     let built;
     try{
      built=buildEpisodeReport({
       title:meta.title||displayTitle,
       ep:ep.index,
       segments,
       danmaku:dm.items,
       commentCount:ep.comment_count,
       danmakuTotal:dm.total,
       partial:dm.partial,
       generatedAt:new Date().toISOString(),
       windowSec:30,
      });
      const reportId=randomUUID();
      const report={
       id:reportId,
       jobId,
       title:built.title,
       jobLog:job.steps.map(x=>({...x})),
       markdown:built.markdown,
       srt:built.srt,
       seriesId,
       episode:ep.index,
       createdAt:new Date().toISOString(),
       danmakuCount:built.danmakuCount,
      };
      s.put('report',reportId,report);
      job.reportIds.push(reportId);
      job.reports=[...(job.reports??[]),{id:reportId,title:built.title,episode:ep.index}];
      step(`生成报告 · 第${ep.index}集`,'done',`已存入剧本库 · ${built.segmentCount} 段台词 / ${built.danmakuCount} 条弹幕${dm.partial?'（样本不完整）':''}`);
     }catch(e){
      const detail=String(e?.message||'报告生成失败').slice(0,120);
      step(`生成报告 · 第${ep.index}集`,'error',detail);
      failed.push({index:ep.index,stage:'report',error:'报告生成失败'});
      continue;
     }
    }

    if(!job.reportIds.length){
     const first=failed[0]?.error||'剧本解析失败';
     errorStep(first);
     throw Object.assign(Error(first),{jobError:first});
    }
    job.failed=failed;
    if(failed.length)job.warning=`${failed.length} 集未成功（第 ${failed.map(f=>f.index).join('、')} 集）`;
    step('完成','done',`已生成 ${job.reportIds.length} 份报告并存入剧本库${failed.length?`；${failed.length} 集未成功`:''}`);
    job.status='done';job.finishedAt=new Date().toISOString();persist();
   }catch(e){
    const short=shortJobError(e);
    errorStep(short);
    job.status='error';job.error=short;job.finishedAt=new Date().toISOString();persist();
   }finally{
    parseBusy=false;
   }
  })().catch(()=>{/* 兜底：后台任务不应产生未处理 rejection */});

  return {jobId};
 }

 async function parseRoute(body,req,offline){
  requireOnline(offline);
  let payload;
  try{payload=await readJsonBody(body,req)}catch(e){throw bad(e?.message||'请求格式错误')}
  const sid=String(payload.series_id??'').trim();
  if(!sid)throw bad('缺少 series_id');
  if(!INT_RE.test(sid))throw bad('series_id 格式不正确');
  const range=planParseRange({start:payload.start,end:payload.end,maxEpisodes:payload.maxEpisodes});
  const reqTitle=String(payload.title??'').trim().slice(0,80);
  if(parseBusy)throw bad('已有剧本解析任务进行中',409);
  parseBusy=true;
  try{
   const {jobId}=startParseJob({seriesId:sid,start:range.start,end:range.end,maxEpisodes:range.maxEpisodes,title:reqTitle});
   return {jobId,start:range.start,end:range.end,maxEpisodes:range.maxEpisodes,clamped:range.clamped};
  }catch(e){
   parseBusy=false;
   throw e;
  }
 }

 // ---------- 入口 ----------

 async function handle({req,res,p,q,body,send,fail,offline}={}){
  const pathname=String(p??'');
  if(pathname!=='/api/theater'&&!pathname.startsWith('/api/theater/'))return false;
  const method=String(req?.method||'GET').toUpperCase();
  const urlq=q&&typeof q.get==='function'?q:new URLSearchParams(String(req?.url||'').split('?')[1]||'');
  let fallback='剧场服务暂不可用，请稍后重试';
  const sendJson=v=>{if(typeof send==='function')send(v);else{res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(v))}};
  const failMsg=(message,status=400)=>{if(typeof fail==='function')fail(message,status);else{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify({error:message}))}};
  const route=pathname.replace(/\/+$/,'')||'/api/theater';
  try{
   if(method==='GET'&&route==='/api/theater/search'){fallback='搜索失败，请稍后重试';sendJson(await searchRoute(urlq,offline));return true}
   if(method==='GET'&&route==='/api/theater/rank'){fallback='榜单读取失败，请稍后重试';sendJson(await rankRoute(urlq,offline));return true}
   if(method==='GET'&&route==='/api/theater/episodes'){fallback='分集读取失败，请稍后重试';sendJson(await episodesRoute(urlq,offline));return true}
   if(method==='GET'&&route==='/api/theater/stream'){fallback='播放流暂不可用，请稍后重试';await streamRoute({req,res,q:urlq,offline});return true}
   if(method==='GET'&&route==='/api/theater/video_url'){fallback='播放地址读取失败，请稍后重试';sendJson(await videoUrlRoute(urlq,offline));return true}
   if(method==='GET'&&route==='/api/theater/danmaku'){fallback='弹幕获取失败，请稍后重试';sendJson(await danmakuRoute(urlq,offline));return true}
   if(method==='GET'&&route==='/api/theater/img'){fallback='封面读取失败';await imgRoute({q:urlq,res});return true}
   if(method==='GET'&&route==='/api/theater/task'){fallback='任务查询失败，请稍后重试';sendJson(await taskRoute(urlq));return true}
   if(method==='GET'&&route==='/api/theater/job'){fallback='任务查询失败，请稍后重试';sendJson(await jobRoute(urlq));return true}
   if(method==='POST'&&route==='/api/theater/download'){fallback='下载任务创建失败，请稍后重试';sendJson(await downloadRoute(body,req,offline));return true}
   if(method==='POST'&&route==='/api/theater/parse'){fallback='剧本解析任务创建失败，请稍后重试';sendJson(await parseRoute(body,req,offline));return true}
   // 已知路径但方法不对 → 405；未知路径 → 404。
   const known=['/api/theater/search','/api/theater/rank','/api/theater/episodes','/api/theater/stream','/api/theater/video_url','/api/theater/danmaku','/api/theater/img','/api/theater/task','/api/theater/job','/api/theater/download','/api/theater/parse'];
   failMsg(known.includes(route)?'方法不匹配':'未找到',known.includes(route)?405:404);
   return true;
  }catch(e){
   if(res?.headersSent){try{res.destroy()}catch{};return true}
   const st=Number.isInteger(e?.status)&&e.status>=400&&e.status<500?e.status:502;
   const msg=e?.name==='TheaterError'?String(e.message):(String(e?.message??'')&&/[\u4e00-\u9fff]/.test(String(e.message))?String(e.message).slice(0,140):fallback);
   failMsg(msg||fallback,st);
   return true;
  }
 }

 return {handle,stop};
}
