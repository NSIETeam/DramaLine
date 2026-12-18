// theater.mjs — 红果剧场：内置 hongguo-web 后端代理、播放/下载、弹幕与下载后本机转写。
//
// 设计要点：
//  - 随包的 hgweb/ 可能在只读安装目录（线上 /opt 下的 runtime），而 hongguo-web 的密钥
//    (server/config/apikeys.json)、stream-cache、下载目录都要写盘；因此首次启动把 hgweb/
//    复制到可写数据目录 <dir>/hgweb-app/（版本一致则复用），从副本 spawn 子进程。
//  - 子进程端口用临时空闲端口；启动后 GET /api-key 取本地链路密钥；退出自动清理并重启一次。
//  - 所有 hgweb 请求都走 127.0.0.1 + x-api-key，不暴露到外网。
//  - 安全白名单：进入 hgweb 的 vid/series_id/episode_id 必须 8–30 位纯数字，ep 1–4 位数字，
//    page 仅 1–2，task/job id 仅 [A-Za-z0-9_-]{1,64}；不合法先返回中文 400，不触达 hgweb 或文件。
//    可写副本排除运行期文件，apikeys.json 收紧 0600、hgweb-app/config 等目录 0700。
//  - 可播性：/video_url 仅作可选预检（有超时/失败静默回退）；BVC2-only 不设 <video>.src 并给明确提示，
//    编码/清晰度可得时才在 UI 标注；播放失败优先展示上游 detail/BVC2 文案，否则给 HEVC/BVC2 兼容性提示。
//  - handle() 自行发响应，返回 true 表示已处理；非 /api/theater/* 路径返回 false。
//  - 报告构建、任务归一化、弹幕采集、范围规划、可播性/失败文案等都是可单测的纯函数（见 theater.test.mjs）。
//  - 剧集评论列表（GET /api/theater/comments）直连红果公开匿名评论接口（group_type=1 /
//    comment_type=2，按“剧集/作品条目”聚合，不是分集弹幕）。签名复用随包 hgweb 的
//    hgweb/server/src/core/thl-sign.js（该文件头部标注 GPL-3.0-only，其余 MIT）；本模块
//    不修改该文件，只在内存中补挂它内部已存在的 buildAccountRequest 导出，未改动算法与常量。

import http from 'node:http';
import net from 'node:net';
import Module from 'node:module';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmod, cp, mkdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join, resolve, dirname, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {extractLive, resolveExtractPaths} from './extract.mjs';

const HERE=dirname(fileURLToPath(import.meta.url));
const BUNDLED_HGWEB=join(HERE,'hgweb');
// 包内 hgweb 内容变更时递增；与 package.json 的 version 一起决定是否复用 <dir>/hgweb-app。
// rev 2：hgweb 增加 stream 缓存路径兜底、/video_url BVC2/错误映射、keystore 0600、download files；
// 递增后旧数据目录的 hgweb-app 会被重新复制，确保安全补丁覆盖旧副本。
const BUNDLE_REV='2';
const HGWEB_FALLBACK_VERSION='1.4.2';
const DANMAKU_TTL_MS=10*60*1000;
const DANMAKU_MAX_PAGES=4;
const DANMAKU_MAX_ITEMS=360;
// 评论列表：只读公开匿名可见的前 2 页 / 最多 100 条；缓存 10 分钟。
const COMMENT_TTL_MS=10*60*1000;
const COMMENT_MAX_PAGES=2;
const COMMENT_MAX_ITEMS=100;
const COMMENT_PAGE_SIZE=50;
const COMMENT_TIMEOUT_MS=15000;
const COMMENT_SIGNER_PATH=join(BUNDLED_HGWEB,'server','src','core','thl-sign.js');
// 所有进入 hgweb 的 ID 参数白名单（在任何 spawn/文件/网络动作之前校验）：
//  - 分集 vid / 剧集 series_id / 评论 episode_id：8–30 位纯数字（真实 id 为 19 位）；
//  - 分集序号 ep：1–4 位数字；
//  - 评论页码 page：1–2；
//  - 下载任务 id：1–64 位字母/数字/下划线/连字符（本地任务格式 dl_<base36>_<n>）。
// 这样 hgweb 的缓存路径（<vid>_<quality>.mp4）与评论签名 URL 不会被路径/参数注入污染。
const ID_RE=/^\d{8,30}$/;
const EP_RE=/^\d{1,4}$/;
const PAGE_RE=/^\d{1,2}$/;
const TASK_ID_RE=/^[A-Za-z0-9_-]{1,64}$/;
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

// ==================== 可播性 / 编码提示（纯函数，UI 文案同源） ====================
//
// 背景：红果片源多为 HEVC/H.265（hgweb 的 codec 字段可能为 hevc/bytevc1 等），
// 浏览器兼容性因系统与版本而异；ByteVC2（H.266/VVC）浏览器无法直接解码，
// 只能下载后本地播放。`/api/theater/video_url` 只作可选预检（上游直链不稳定），
// 预检结果只用于「更准确提示」，不阻塞 /stream 播放。

/** ByteVC2-only 的明确提示（UI 播放器区域显示；保留『下载本集』字样）。 */
export const BVC2_PLAYBACK_NOTICE='本集仅提供 ByteVC2（H.266/VVC）片源，浏览器无法直接解码；请点『下载本集』后使用本地播放器';
/** 播放器旁固定提示：说明 HEVC 兼容性差异与 BVC2 只能下载播放，不承诺一定能播。 */
export const PLAYBACK_HINT_TEXT='片源多为 HEVC/H.265，浏览器兼容性因系统与版本而异（Mac/Safari 通常可直解）；ByteVC2（H.266/VVC）仅能下载后用支持 VVC 的本地播放器播放，页面不保证一定能播。';
/** 播放失败且无上游 detail 时的补充说明（通用提示必须包含的兼容性结论）。 */
export const PLAYBACK_FALLBACK_HINT='片源可能为 HEVC/H.265 或 ByteVC2 编码；Mac/Safari 通常可直解，其他浏览器可下载后本地播放。';

/** codec 字段 -> 面向用户的短编码名；未知值原样返回，空值返回空串（不编造）。 */
export function codecDisplayName(codec){
 const raw=String(codec??'').trim();
 if(!raw)return '';
 const c=raw.toLowerCase();
 if(['bytevc2','vvc','vvc1','vvi1','h266'].includes(c))return 'ByteVC2';
 if(['hevc','h265','hvc1','hev1','bytevc1'].includes(c))return 'HEVC';
 if(['h264','avc','avc1'].includes(c))return 'H.264';
 return raw;
}

/**
 * 归一化 `/api/theater/video_url` 响应，供 UI/测试判断可播性与编码标注。
 * 只依据上游返回的 playable/codec/definition/detail；取不到就不编造。
 * @returns {{codec:string,codecName:string,quality:string,metaText:string,playable:boolean|null,bvc2Only:boolean,detail:string,notice:string}}
 */
export function describeVideoSource(info){
 const i=info&&typeof info==='object'?info:{};
 const rawCodec=String(i.codec??'').trim();
 const c=rawCodec.toLowerCase();
 const rawQuality=String(i.definition??'').trim();
 const quality=rawQuality==='?'||rawQuality==='？'?'':rawQuality;
 const codecName=codecDisplayName(rawCodec);
 const bvc2=(!!c&&['bytevc2','vvc','vvc1','vvi1','h266'].includes(c))||i.playable===false;
 const playable=bvc2?false:(i.playable===true?true:null);
 const detail=String(i.detail??'').trim();
 return {
  codec:rawCodec,
  codecName,
  quality,
  metaText:[codecName,quality].filter(Boolean).join(' '),
  playable,
  bvc2Only:bvc2,
  detail,
  notice:bvc2?BVC2_PLAYBACK_NOTICE:'',
 };
}

/** `/video_url` 的响应是否可用于预检：有 url，或明确给出 BVC2-only 结论（即使没有 url）。 */
export function videoUrlUsable(data){
 if(!data||typeof data!=='object')return false;
 if(data.url)return true;
 const c=String(data.codec??'').trim().toLowerCase();
 return data.playable===false||['bytevc2','vvc','vvc1','vvi1','h266'].includes(c);
}

/**
 * 归类播放失败并生成提示（纯函数）。
 * - 上游/接口 detail 或预检结论是 BVC2：直接给 ByteVC2-only 明确提示；
 * - 有其它 detail：优先展示 detail，再补兼容性说明与下载/重试引导；
 * - 无 detail：给包含 HEVC/BVC2 兼容性结论的通用提示与下载/重试引导。
 * @param {{code?:number|null, detail?:string, precheck?:object|null}} opts
 * @returns {{kind:'bvc2'|'detail'|'generic', message:string}}
 */
export function describePlaybackFailure({code=null, detail='', precheck=null}={}){
 const src=describeVideoSource(precheck);
 const raw=String(detail??'').trim().replace(/[。；;.\s]+$/,'');
 const hasBvc2=src.bvc2Only||/ByteVC2|H\.266|VVC|BVC2/i.test(raw);
 if(hasBvc2)return {kind:'bvc2',message:BVC2_PLAYBACK_NOTICE};
 const c=Number(code);
 const codeTxt=code!==null&&code!==undefined&&code!==''&&Number.isFinite(c)?`（错误码 ${c}）`:'';
 const tail='可点『下载本集』后使用本地播放器打开，或重试播放。';
 if(raw)return {kind:'detail',message:`播放失败${codeTxt}：${raw}；${PLAYBACK_FALLBACK_HINT}${tail}`};
 return {kind:'generic',message:`播放失败${codeTxt}：片源可能暂不可用，或可能为 HEVC/H.265 或 ByteVC2 编码；Mac/Safari 通常可直解，其他浏览器可下载后本地播放。${tail}`};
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
 // 已成功落盘的分集（hgweb 1.4.2 本地补丁后返回）：UI 据此展示真实文件名「第N集.mp4」。
 const files=(Array.isArray(t.files)?t.files:[]).map(f=>({
  index:Number(f?.index)||0,
  size:Math.max(0,Number(f?.size)||0),
 })).filter(f=>f.index>0);
 // 失败集号优先于笼统的「下载失败」：单集失败时也要带真实失败集号。
 const error=String(t.error??'')||(failed.length?`第 ${failed.map(f=>f.index).join('、')} 集下载失败`:(status==='error'?'下载失败':''));
 return {
  id:String(t.id??''),
  seriesId:String(t.series_id??t.seriesId??''),
  title:String(t.title??''),
  dir:String(t.dir??''),
  total,
  done,
  files,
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

// ==================== 剧集评论列表（公开匿名接口，纯函数 + 签名器适配） ====================
//
// 口径（2026-12-17 实测）：
//  - POST https://reading.snssdk.com/novel/commentapi/comment/list/<series_id>/v1/
//    group_id=series_id、group_type=1、comment_type=2、comment_source=1、server_channel=34。
//    返回的是“剧集/作品条目”的评论/剧评列表（data_list[].comment），按剧集条目的
//    common_list_info.total 计数；与分集弹幕（group_type=30）是两套数据。
//  - group_id 换成单集 vid 时 total=0；其他 group_type/comment_type 组合返回
//    code=103001（参数错误）。因此公开匿名接口只能取剧集级评论，不能按分集取评论，
//    分集元数据 comment_count 与评论列表 total 不是同一口径。
//  - 只取前 2 页 / 最多 100 条，按 id 去重；接口首页可能多返回 1 条置顶/推荐评论；
//    分页顺序由服务端推荐游标决定，翻页偶有重复，去重后如实标注 partial。

const COMMENT_ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ldquo:'“',rdquo:'”',lsquo:'‘',rsquo:'’',hellip:'…',mdash:'—',ndash:'–'};

/**
 * 纯函数：解码评论文本中的 HTML 实体、去掉控制字符并保留换行。
 * 只做文本归一化，不解释/执行任何标签；展示端必须用 textContent 写入。
 */
export function decodeCommentText(raw,max=2000){
 let s=String(raw??'').replace(/\r\n?/g,'\n');
 s=s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,10});/g,(m,body)=>{
  try{
   if(body[0]==='#'){
    const cp=body[1]==='x'||body[1]==='X'?parseInt(body.slice(2),16):parseInt(body.slice(1),10);
    if(!Number.isFinite(cp)||cp<=0||cp>0x10ffff||(cp>=0xd800&&cp<=0xdfff))return m;
    return String.fromCodePoint(cp);
   }
   const key=body.toLowerCase();
   return Object.prototype.hasOwnProperty.call(COMMENT_ENTITIES,key)?COMMENT_ENTITIES[key]:m;
  }catch{return m}
 });
 s=s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g,' ');
 s=s.replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
 const chars=Array.from(s);
 return chars.length>max?chars.slice(0,max).join('').trimEnd()+'…':s;
}

/** 纯函数：从单条评论原始数据提取 {id,text,likes,time,user?}；缺少 id/文本返回 null。 */
export function normalizeCommentItem(raw){
 const c=raw&&typeof raw==='object'?(raw.comment&&typeof raw.comment==='object'?raw.comment:raw):null;
 if(!c)return null;
 const id=String(c.comment_id??'').trim();
 if(!id||id.length>64||!/^[A-Za-z0-9_-]+$/.test(id))return null;
 const text=decodeCommentText(c.common?.content?.text);
 if(!text)return null;
 const toCount=v=>{const n=Number(v);return Number.isFinite(n)&&n>0?Math.round(n):0};
 const likes=toCount(c.stat?.digg_count);
 const ts=Number(c.common?.create_timestamp);
 const time=Number.isFinite(ts)&&ts>0?new Date(ts*1000).toISOString():'';
 const user=flatText(c.common?.user_info?.base_info?.user_name??c.common?.user_info?.user_name??'',40);
 const item={id,text,likes,time};
 if(user)item.user=user;
 return item;
}

/** 纯函数：归一化评论接口响应（data.common_list_info + data.data_list）。 */
export function normalizeCommentPage(json){
 const d=json&&typeof json==='object'&&json.data&&typeof json.data==='object'?json.data:{};
 const list=Array.isArray(d.data_list)?d.data_list:[];
 const info=d.common_list_info&&typeof d.common_list_info==='object'?d.common_list_info:{};
 const rawTotal=Number(info.total);
 const total=Number.isFinite(rawTotal)&&rawTotal>=0?Math.round(rawTotal):null;
 const rawCursor=info.cursor;
 const cursor=rawCursor==null?'':(typeof rawCursor==='string'?rawCursor:JSON.stringify(rawCursor));
 const hasMore=info.has_more===true||Number(info.has_more)===1;
 return {
  items:list.map(x=>normalizeCommentItem(x?.comment??x)).filter(Boolean),
  total,
  hasMore,
  cursor:cursor.length<=2048?cursor:'',
 };
}

/**
 * 纯函数：按页收集评论（最多 maxPages 页 / maxItems 条），按 id 去重。
 * fetchPage({seriesId,cursor,count,page}) => {items,total,hasMore,cursor}。
 * 返回 items 仅为所请求 page 的新增条目；loaded 为累计去重条数。
 */
export async function collectComments({fetchPage,seriesId,page=1,maxPages=COMMENT_MAX_PAGES,maxItems=COMMENT_MAX_ITEMS,pageSize=COMMENT_PAGE_SIZE,firstPage=null}={}){
 if(typeof fetchPage!=='function')throw Error('评论获取器不可用');
 const want=Math.min(Math.max(1,Math.trunc(Number(page)||1)),maxPages);
 const seen=new Set(),collected=[];
 let current=[],total=null,upstreamHasMore=false,cursor='',fetched=0,first=null,stopped=false;
 for(let p=1;p<=want;p++){
  let data;
  if(p===1&&firstPage&&Array.isArray(firstPage.items))data=firstPage;
  else data=await fetchPage({seriesId,cursor,count:pageSize,page:p});
  fetched++;
  const raw=Array.isArray(data?.items)?data.items:[];
  const rawTotal=Number(data?.total);
  if(Number.isFinite(rawTotal)&&rawTotal>=0)total=Math.round(rawTotal);
  upstreamHasMore=!!data?.hasMore;
  cursor=String(data?.cursor??'');
  if(p===1)first={items:raw.slice(0),total,hasMore:upstreamHasMore,cursor};
  const pageItems=[];
  for(const it of raw){
   const id=String(it?.id??'');
   if(!id||seen.has(id))continue;
   if(collected.length>=maxItems){stopped=true;break}
   seen.add(id);collected.push(it);pageItems.push(it);
  }
  if(p===want)current=pageItems;
  if(stopped||!upstreamHasMore||!cursor)break;
 }
 const loaded=collected.length;
 return {
  items:current,
  total,
  loaded,
  hasMore:want<maxPages&&(upstreamHasMore||(total!==null&&total>loaded)),
  partial:stopped||upstreamHasMore||(total!==null&&total>loaded),
  page:want,
  pages:fetched,
  firstPage:first,
  upstreamHasMore,
  cursor,
 };
}

/**
 * 加载随包 hgweb 的签名器，并在内存中补挂其内部已内置的 buildAccountRequest。
 * 磁盘上的 vendor 文件保持原样（GPL-3.0-only 区域）；不修改算法、常量或字符串表。
 * 找不到文件或关键导出标记时抛中文错误，由路由降级为 502，不影响弹幕/播放。
 */
let commentSignerPromise=null;
export async function loadCommentSigner(){
 if(commentSignerPromise)return commentSignerPromise;
 commentSignerPromise=(async()=>{
  let raw;
  try{raw=await readFile(COMMENT_SIGNER_PATH,'utf8')}
  catch{throw Error('评论组件不可用')}
  // Windows 检出可能把换行转为 CRLF；签名器只关心源码结构，匹配/编译前统一成 LF（不改磁盘文件）。
  const src=raw.replace(/\r\n/g,'\n').replace(/\r/g,'\n');
  const returnMark='  return globalThis.__hongguoLocalSign;\n})();';
  const exportMark='module.exports = { sign };';
  if(!src.includes(returnMark)||!src.includes(exportMark))throw Error('评论组件版本不兼容');
  // 上游 go() 返回的对象已含 buildAccountRequest，但外层只保留签名函数；这里只把它挂回该函数。
  let patched=src.replace(returnMark,'  if(typeof HongguoApp==="object"&&HongguoApp)Object.assign(globalThis.__hongguoLocalSign,HongguoApp);\n'+returnMark);
  patched=patched.replace(exportMark,'module.exports = { sign, portableSign };');
  const m=new Module(COMMENT_SIGNER_PATH,null);
  m.filename=COMMENT_SIGNER_PATH;
  m.paths=Module._nodeModulePaths(dirname(COMMENT_SIGNER_PATH));
  m._compile(patched,COMMENT_SIGNER_PATH);
  const portable=m.exports?.portableSign;
  if(typeof portable!=='function'||typeof portable.buildAccountRequest!=='function')throw Error('评论组件不可用');
  // Ht() 在内部通过该全局取签名入口；仅在本机服务进程内设置，不暴露给页面。
  globalThis.__hongguoLocalSign=portable;
  return {buildAccountRequest:portable.buildAccountRequest};
 })().catch(e=>{commentSignerPromise=null;throw e});
 return commentSignerPromise;
}

/** 纯函数：校验签名器产出的评论请求，防止把请求发到非预期主机/路径（SSRF 兜底）。 */
export function validateCommentRequest(req,seriesId){
 if(!req||typeof req!=='object')throw Error('评论接口请求无效');
 let u;
 try{u=new URL(String(req.url??''))}catch{throw Error('评论接口地址异常')}
 if(u.protocol!=='https:'||u.hostname!=='reading.snssdk.com')throw Error('评论接口地址异常');
 if(u.pathname!==`/novel/commentapi/comment/list/${seriesId}/v1/`)throw Error('评论接口地址异常');
 if(String(req.method||'GET').toUpperCase()!=='POST')throw Error('评论接口方法异常');
 if(typeof req.body!=='string'||req.body.length>4096)throw Error('评论接口请求体异常');
 return req;
}

/**
 * 读取一页剧集评论（生产实现）；seriesId 是剧集/作品 id，不是分集 vid。
 * 只读匿名公开数据，不携带账号凭证、不写任何数据。
 */
export async function fetchCommentPage({seriesId,cursor='',count=COMMENT_PAGE_SIZE,sort=1}={},{fetchImpl=globalThis.fetch,timeoutMs=COMMENT_TIMEOUT_MS}={}){
 const sid=String(seriesId??'').trim();
 if(!ID_RE.test(sid))throw Error('剧集编号无效');
 const n=Number(count);
 if(!Number.isInteger(n)||n<1||n>COMMENT_PAGE_SIZE)throw Error('评论分页大小无效');
 const cur=String(cursor??'');
 if(cur.length>2048)throw Error('评论翻页游标无效');
 if(typeof fetchImpl!=='function')throw Error('评论组件不可用');
 const signer=await loadCommentSigner();
 let signed;
 try{signed=await signer.buildAccountRequest('commentList',{bookId:sid,count:n,cursor:cur,sort:sort===0?0:1})}
 catch(e){
  const m=String(e?.message||'');
  throw Error('评论接口请求失败'+(/[\u4e00-\u9fff]/.test(m)&&m.length<=30?`：${m}`:''));
 }
 validateCommentRequest(signed,sid);
 let res;
 try{
  res=await fetchImpl(signed.url,{method:'POST',headers:{...signed.headers,lc:'101'},body:signed.body,signal:AbortSignal.timeout(timeoutMs)});
 }catch(e){
  const name=String(e?.name||'');
  throw Error(name==='TimeoutError'||name==='AbortError'?'评论接口超时':'评论接口网络异常');
 }
 if(!res||typeof res.text!=='function')throw Error('评论接口返回异常');
 let text;
 try{text=await res.text()}catch{throw Error('评论接口读取失败')}
 if(text.length>2*1024*1024)throw Error('评论接口返回过大');
 if(res.ok===false)throw Error(`评论接口返回 HTTP ${Number(res.status)||'错误'}`);
 let json;
 try{json=JSON.parse(text)}catch{throw Error('评论接口返回异常')}
 if(!json||typeof json!=='object')throw Error('评论接口返回异常');
 const code=Number(json.code??0),base=Number(json.BaseResp?.StatusCode??0);
 if(code!==0||base!==0)throw Error(`评论接口返回错误${Number.isFinite(code)?` code=${code}`:''}${json.message?`（${String(json.message).slice(0,30)}）`:''}`);
 return normalizeCommentPage(json);
}

/** 随包 hgweb 副本是否可直接复用：版本号 + 包修订号都一致才复用。 */
export function appReusable(marker,expected){
 if(!marker||typeof marker!=='object'||!expected)return false;
 return String(marker.version??'')===String(expected.version??'')&&String(marker.rev??'')===String(expected.rev??'');
}

/**
 * 复制随包 hgweb 到可写副本时，判断相对路径是否应复制（纯函数，可单测）。
 * 运行期文件（密钥、播放缓存、下载成品）不随源码复制，避免开发机残留被带入数据目录。
 * @param {string} relPath 相对随包 hgweb 根的路径（POSIX 或平台分隔符均可）
 */
export function shouldCopyHgwebPath(relPath){
 const rel=String(relPath??'').replace(/\\/g,'/').replace(/^\.\//,'').replace(/\/+$/,'');
 if(!rel||rel==='.')return true;
 if(rel==='server/config/apikeys.json')return false;
 if(rel==='server/stream-cache'||rel.startsWith('server/stream-cache/'))return false;
 if(rel==='server/download'||rel.startsWith('server/download/'))return false;
 return true;
}

/** 清理可写副本里遗留的运行期缓存/下载目录（不影响 apikeys.json 与代码）；bundle 更新/旧副本复用都调用。 */
async function cleanupHgwebRuntimeFiles(appDir){
 for(const name of ['stream-cache','download']){
  await rm(join(appDir,'server',name),{recursive:true,force:true}).catch(()=>{});
 }
}

/**
 * 把 apikeys.json 权限收紧到 0600（幂等；失败不抛，避免只读/特殊文件系统导致剧场不可用）。
 * 参数可以是 hgweb-app 目录（自动拼 server/config/apikeys.json）或 apikeys.json 本身。
 * @returns {Promise<boolean>} 是否已成功设置 0600
 */
export async function hardenKeyFile(target){
 const raw=resolve(String(target??''));
 const file=/apikeys\.json$/i.test(raw)?raw:join(raw,'server','config','apikeys.json');
 try{await chmod(file,0o600);return true}catch{return false}
}

/**
 * 收紧 hgweb 可写副本的目录与密钥文件权限：
 *  - hgweb-app、server/config（以及传入的 hgweb-data / hgweb-downloads）→ 0700；
 *  - hgweb-app/server/config/apikeys.json（若已存在）→ 0600。
 * 只作用于可写数据副本，不触碰只读安装目录；权限不足/不存在时忽略，不阻断启动。
 * 支持 `hardenDataPerms(appDir)` 或 `hardenDataPerms({appDir,dataDir,downloadDir})`。
 */
export async function hardenDataPerms(appOrOpts,opts={}){
 const o=(appOrOpts&&typeof appOrOpts==='object')?appOrOpts:{appDir:appOrOpts,...opts};
 const appDir=o.appDir?resolve(String(o.appDir)):'';
 const out={appDir:false,configDir:false,keyFile:false,dataDir:false,downloadDir:false};
 const dirs=[];
 if(appDir){
  dirs.push([appDir,'appDir'],[join(appDir,'server','config'),'configDir']);
 }
 if(o.dataDir)dirs.push([resolve(String(o.dataDir)),'dataDir']);
 if(o.downloadDir)dirs.push([resolve(String(o.downloadDir)),'downloadDir']);
 for(const [dir,key] of dirs){
  try{await chmod(dir,0o700);out[key]=true}catch{/* 不存在/权限不足时保持原样 */}
 }
 if(appDir)out.keyFile=await hardenKeyFile(appDir);
 return out;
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
 * @param {{s:object,dir:string,commentFetcher?:Function}} opts s = 共享存储（storage.mjs/radar.mjs 的 store）；
 *   dir = 可写数据目录；commentFetcher 仅用于单测注入评论分页读取器（默认走红果公开接口）。
 * @returns {{handle:Function,stop:Function}}
 */
export function createTheater({s,dir,commentFetcher}={}){
 if(!s||typeof s.put!=='function'||typeof s.get!=='function')throw Error('createTheater 需要共享存储 s');
 if(!dir||typeof dir!=='string')throw Error('createTheater 需要数据目录 dir');
 if(commentFetcher!==undefined&&typeof commentFetcher!=='function')throw Error('commentFetcher 必须是函数');
 const root=resolve(dir);
 const appDir=join(root,'hgweb-app');
 const dataDir=join(root,'hgweb-data');
 const downloadDir=join(root,'hgweb-downloads');
 const downloadRoot=resolve(downloadDir);

 let child=null,port=null,key=null,starting=null,stopping=false,autoRestarts=0,stderrTail='',appReady=null;
 let parseBusy=false;
 let dmClientPromise=null;
 const dmCache=new Map();
 const commentCache=new Map();
 const commentFetch=commentFetcher??(args=>fetchCommentPage(args));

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
   if(appReusable(marker,expected)&&existsSync(main)){
    // 旧副本也清理遗留运行期缓存/下载并收紧权限：已有的 apikeys.json 一律 0600，目录 0700。
    await cleanupHgwebRuntimeFiles(appDir);
    await hardenDataPerms({appDir,dataDir,downloadDir});
    return appDir;
   }
   // 兼容没有标记文件但版本一致的旧副本（仍要求核心文件齐备）。
   if(!marker&&existsSync(main)){
    try{const pkg=JSON.parse(await readFile(join(appDir,'package.json'),'utf8'));if(appReusable({version:pkg.version,rev:BUNDLE_REV},expected)){await writeFile(markerPath,JSON.stringify({...expected,copiedAt:new Date().toISOString()},null,2)).catch(()=>{});await cleanupHgwebRuntimeFiles(appDir);await hardenDataPerms({appDir,dataDir,downloadDir});return appDir}}catch{}
   }
   if(!existsSync(join(BUNDLED_HGWEB,'server','src','main.js')))throw Error('未找到内置剧场后端（hgweb/server）');
   await mkdir(root,{recursive:true,mode:0o700});
   const tmp=`${appDir}.tmp-${process.pid}-${Date.now().toString(36)}`;
   await rm(tmp,{recursive:true,force:true});
   await mkdir(tmp,{recursive:true,mode:0o700});
   try{
    // 许可/说明随副本保留；NOTICE.md / LICENSE-GPL-3.0.txt 缺失时容错（兼容旧包）。
    for(const name of ['package.json','LICENSE','README.md','NOTICE.md','LICENSE-GPL-3.0.txt']){
     try{await cp(join(BUNDLED_HGWEB,name),join(tmp,name))}catch(e){if(name==='package.json'||name==='LICENSE')throw e}
    }
    // 不复制运行期文件：apikeys.json（密钥/管理口令/设备身份）、stream-cache、download。
    await cp(join(BUNDLED_HGWEB,'server'),join(tmp,'server'),{recursive:true,filter:src=>shouldCopyHgwebPath(relative(BUNDLED_HGWEB,src))});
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
   await cleanupHgwebRuntimeFiles(appDir);
   await hardenDataPerms({appDir,dataDir,downloadDir});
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
   if(r.status===200){
    const d=JSON.parse(r.body.toString('utf8'));
    if(d?.api_key){key=d.api_key;await hardenKeyFile(appDir)}
   }
  }catch{}
 }

 async function start(){
  if(starting)return starting;
  starting=(async()=>{
   stopping=false;
   const app=await ensureHgwebApp();
   const p=await getFreePort();
   await mkdir(dataDir,{recursive:true,mode:0o700});
   await mkdir(downloadDir,{recursive:true,mode:0o700});
   // hgweb-app / config / hgweb-data / hgweb-downloads 一律 0700；密钥文件后续在取 key 后再收紧。
   await hardenDataPerms({appDir:app,dataDir,downloadDir});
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
       // hgweb 启动时已生成 apikeys.json：立即收紧到 0600（keystore 自身也按 0600 创建）。
       await hardenKeyFile(app);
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

 // 评论缓存：按 series_id + page 缓存 10 分钟；page=2 时可复用 2 分钟内的 page=1 游标。
 function cachedComment(key){
  const hit=commentCache.get(key);
  if(!hit)return null;
  if(Date.now()-hit.at>COMMENT_TTL_MS){commentCache.delete(key);return null}
  return hit;
 }
 function putCommentCache(key,entry){
  commentCache.set(key,{...entry,at:Date.now()});
  if(commentCache.size>200){
   const now=Date.now();
   for(const [k,v] of commentCache){if(now-v.at>COMMENT_TTL_MS)commentCache.delete(k)}
   while(commentCache.size>200){const k=commentCache.keys().next().value;commentCache.delete(k)}
  }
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

 const strParam=(q,k,max=200)=>String(q?.get?.(k)??'').trim().slice(0,max);
 // 需要整段参与白名单正则的 ID：截到 128 字符仅用于限制超长输入，不做“截断后再通过”的放行
 //（合法 ID ≤64，超长值截断后仍超长→必然校验失败）。
 const rawParam=(q,k)=>String(q?.get?.(k)??'').trim().slice(0,128);

 function requireOnline(offline){
  if(offline)throw bad(OFFLINE_MSG);
 }

 /** 校验分集/剧集/评论 ID（8–30 位纯数字）；失败抛中文 400，不触达 hgweb/文件/网络。 */
 function requireId(value,message){
  if(!ID_RE.test(value))throw bad(message);
  return value;
 }
 function requireSeriesId(value){
  if(!value)throw bad('缺少 series_id');
  return requireId(value,'剧集编号无效');
 }
 function requireVid(value){
  if(!value)throw bad('缺少 vid');
  return requireId(value,'分集编号无效');
 }
 function requireTaskId(value,{missing='缺少 id'}={}){
  if(!value)throw bad(missing);
  if(!TASK_ID_RE.test(value))throw bad('任务编号无效');
  return value;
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
  const sid=requireSeriesId(rawParam(q,'series_id'));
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
  const vid=rawParam(q,'vid');
  const sid=rawParam(q,'series_id');
  const epRaw=rawParam(q,'ep');
  // 所有提供的 ID 参数都先过白名单；不合法直接 400，绝不触达 hgweb/缓存文件。
  if(vid)requireId(vid,'分集编号无效');
  if(sid)requireId(sid,'剧集编号无效');
  if(epRaw&&!EP_RE.test(epRaw))throw bad('集号无效');
  let path;
  if(vid)path='/stream?vid='+encodeURIComponent(vid);
  else if(sid){
   // ep 省略默认第 1 集；提供了就必须是 1–4 位数字（上面已校验）。
   const ep=epRaw||'1';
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
  const vid=requireVid(rawParam(q,'vid'));
  let data;
  try{data=await hgJson('/video_url?vid='+encodeURIComponent(vid))}
  catch(e){
   if(e?.status===400||e?.status===404)throw bad(e.message||'未找到可播放地址',e.status);
   // 上游取流失败（空响应/限流/熔断等）：把 hgweb 的中文 detail 传给 UI 作错误提示；
   // 非中文或“剧场服务返回 N”这类无信息量文案回落到通用提示。
   const detail=String(e?.message||'').trim();
   if(e?.status===502&&detail&&/[\u4e00-\u9fff]/.test(detail)&&!/^剧场服务返回 \d+$/.test(detail))throw bad(detail.slice(0,180),502);
   throw bad('播放地址读取失败，请稍后重试',502);
  }
  // 纯预检：BVC2-only（无 url 但 playable=false/codec=bytevc2）也是有效结论，原样返回；
  // 其它无 url 情况（上游确实没有直链）如实 404。
  if(!videoUrlUsable(data))throw bad('该集暂无可用播放地址',404);
  return data;
 }

 async function danmakuRoute(q,offline){
  requireOnline(offline);
  const sid=rawParam(q,'series_id');
  const episodeId=rawParam(q,'episode_id')||rawParam(q,'vid');
  if(!sid||!episodeId)throw bad('缺少 series_id 或 episode_id');
  requireId(sid,'剧集编号无效');
  requireId(episodeId,'分集编号无效');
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

 async function commentsRoute(q,offline){
  requireOnline(offline);
  // 与分集/剧集同口径：series_id / episode_id 必须 8–30 位纯数字；page 仅 1–2。
  const sid=requireSeriesId(rawParam(q,'series_id'));
  const episodeId=rawParam(q,'episode_id');
  if(episodeId)requireId(episodeId,'分集编号无效');
  const pageRaw=rawParam(q,'page')||'1';
  if(!PAGE_RE.test(pageRaw))throw bad(`page 需为 1–${COMMENT_MAX_PAGES} 的整数`);
  const page=Number(pageRaw);
  if(page<1||page>COMMENT_MAX_PAGES)throw bad(`page 需为 1–${COMMENT_MAX_PAGES} 的整数`);

  // 缓存命中直接返回；episode_id 只是调用方上下文，评论按剧集条目聚合，不参与缓存键。
  const cacheKey=`${sid}:${page}`;
  const hit=cachedComment(cacheKey);
  if(hit)return {...hit.data,episode_id:episodeId||null,cached:true};

  // 第 2 页：2 分钟内缓存过第 1 页则复用其游标与条目（用于去重）；否则静默补取第 1 页。
  let firstPage=null;
  if(page>1){
   const prev=cachedComment(`${sid}:1`);
   if(prev?.firstPage&&Date.now()-prev.at<=2*60*1000)firstPage=prev.firstPage;
  }
  let got;
  try{
   got=await collectComments({
    fetchPage:args=>commentFetch(args),
    seriesId:sid,
    page,
    maxPages:COMMENT_MAX_PAGES,
    maxItems:COMMENT_MAX_ITEMS,
    pageSize:COMMENT_PAGE_SIZE,
    firstPage,
   });
  }catch(e){
   const raw=String(e?.message||'');
   const detail=/[\u4e00-\u9fff]/.test(raw)&&raw.length<=60?raw:'';
   throw bad('评论获取失败，请稍后重试'+(detail?`（${detail}）`:''),502);
  }
  const base={
   count:got.items.length,
   total:got.total,
   partial:!!got.partial,
   items:got.items,
   loaded:got.loaded,
   hasMore:!!got.hasMore,
   page,
   maxPages:COMMENT_MAX_PAGES,
   pageSize:COMMENT_PAGE_SIZE,
   maxItems:COMMENT_MAX_ITEMS,
   pagesFetched:got.pages,
   scope:'series',
   series_id:sid,
   cached:false,
   collectedAt:new Date().toISOString(),
  };
  if(page===1){
   putCommentCache(`${sid}:1`,{data:base,cursor:got.cursor??'',firstPage:got.firstPage??null});
  }else{
   putCommentCache(`${sid}:${page}`,{data:base,cursor:got.cursor??''});
   // 静默补取的第 1 页顺手缓存，后续翻回第 1 页或再次“加载更多”无需重复请求。
   if(!firstPage&&got.firstPage){
    const fp=got.firstPage;
    const fpItems=Array.isArray(fp.items)?fp.items:[];
    const fpTotal=Number.isFinite(Number(fp.total))?Number(fp.total):null;
    const fpMore=!!fp.hasMore;
    const fpPartial=fpMore||(fpTotal!==null&&fpTotal>fpItems.length);
    putCommentCache(`${sid}:1`,{
     data:{count:fpItems.length,total:fpTotal,partial:fpPartial,items:fpItems,loaded:fpItems.length,hasMore:COMMENT_MAX_PAGES>1&&(fpMore||(fpTotal!==null&&fpTotal>fpItems.length)),page:1,maxPages:COMMENT_MAX_PAGES,pageSize:COMMENT_PAGE_SIZE,maxItems:COMMENT_MAX_ITEMS,pagesFetched:1,scope:'series',series_id:sid,cached:false,collectedAt:new Date().toISOString()},
     cursor:fp.cursor??'',
     firstPage:fp,
    });
   }
  }
  return {...base,episode_id:episodeId||null};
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
  // 进入 hgweb 的 series_id 先过 8–30 位数字白名单；非法时 task 不会被创建。
  const sid=requireSeriesId(String(payload.series_id??'').trim());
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
  // 任务 id 只允许字母/数字/下划线/连字符（hgweb 任务格式 dl_<base36>_<n>）；
  // 非法 id 在触达 hgweb 之前直接 400。
  const id=requireTaskId(rawParam(q,'id'));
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
  // 解析任务 id 为本地 UUID（不进入 hgweb）；同样按安全字符集校验，避免任意键查询。
  const id=requireTaskId(rawParam(q,'id'));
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
  // 进入 hgweb 的 series_id 先过 8–30 位数字白名单；非法时不启动解析任务/不下载。
  const sid=requireSeriesId(String(payload.series_id??'').trim());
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
   if(method==='GET'&&route==='/api/theater/comments'){fallback='评论获取失败，请稍后重试';sendJson(await commentsRoute(urlq,offline));return true}
   if(method==='GET'&&route==='/api/theater/img'){fallback='封面读取失败';await imgRoute({q:urlq,res});return true}
   if(method==='GET'&&route==='/api/theater/task'){fallback='任务查询失败，请稍后重试';sendJson(await taskRoute(urlq));return true}
   if(method==='GET'&&route==='/api/theater/job'){fallback='任务查询失败，请稍后重试';sendJson(await jobRoute(urlq));return true}
   if(method==='POST'&&route==='/api/theater/download'){fallback='下载任务创建失败，请稍后重试';sendJson(await downloadRoute(body,req,offline));return true}
   if(method==='POST'&&route==='/api/theater/parse'){fallback='剧本解析任务创建失败，请稍后重试';sendJson(await parseRoute(body,req,offline));return true}
   // 已知路径但方法不对 → 405；未知路径 → 404。
   const known=['/api/theater/search','/api/theater/rank','/api/theater/episodes','/api/theater/stream','/api/theater/video_url','/api/theater/danmaku','/api/theater/comments','/api/theater/img','/api/theater/task','/api/theater/job','/api/theater/download','/api/theater/parse'];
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
