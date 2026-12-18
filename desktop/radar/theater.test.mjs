// theater.test.mjs — 红果剧场纯逻辑与本机识别环境探测测试（node:test，全部离线）。
// 运行：cd 红果研究台 && ../radar-toolchain/node --test theater.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {join, resolve, isAbsolute, sep, dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp, readFile, rm, mkdir, stat, writeFile, chmod} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';

import {
 normalizeSeriesItem,normalizeSearch,normalizeRank,normalizeEpisodes,normalizeTask,
 planParseRange,buildPeaks,buildEpisodeReport,buildSrt,formatTimecode,formatClock,
 mapExtractFailure,collectDanmaku,sanitizeDirName,episodeFilePath,
 appReusable,buildHgwebSpawnSpec,buildHgwebEnv,createTheater,
 decodeCommentText,normalizeCommentItem,normalizeCommentPage,collectComments,
 loadCommentSigner,validateCommentRequest,
 codecDisplayName,describeVideoSource,describePlaybackFailure,videoUrlUsable,
 BVC2_PLAYBACK_NOTICE,PLAYBACK_HINT_TEXT,PLAYBACK_FALLBACK_HINT,
 shouldCopyHgwebPath,hardenKeyFile,hardenDataPerms,
} from './theater.mjs';
import {
 resolveExtractPaths,decodeAudio,parseWav,wavHeader,ENV_ERROR,SPEECH_PY,
} from './extract.mjs';
import {checkScript} from './check.mjs';

const SID='7716027118269778969';
const EP='7716029213534325784';

// ==================== 1. 任务归一化 ====================

test('normalizeTask：running/done/failed 归一化、进度与失败集号',()=>{
 const running=normalizeTask({ok:true,task:{id:'dl_1',series_id:'7716',title:'闪婚',dir:'/tmp/dl/闪婚',total:3,done:1,failed:[],status:'running',started_at:111}});
 assert.equal(running.id,'dl_1');
 assert.equal(running.seriesId,'7716');
 assert.equal(running.status,'running');
 assert.equal(running.done,1);
 assert.equal(running.total,3);
 assert.equal(running.progress,1/3);
 assert.equal(running.error,'');

 const partial=normalizeTask({task:{id:'dl_2',series_id:'7716',total:3,done:2,status:'done',files:[{index:1,size:100},{index:3,size:300},{index:0,size:9}],failed:[{index:2,error:'网络超时',retries:1}]}});
 assert.equal(partial.status,'done');
 assert.deepEqual(partial.failed,[{index:2,error:'网络超时',retries:1}]);
 assert.deepEqual(partial.files,[{index:1,size:100},{index:3,size:300}]); // 真实落盘分集（供 UI 显示第N集.mp4）
 assert.match(partial.error,/第 2 集下载失败/);

 // 单集失败（hgweb snapshot: status=failed, failed 有集号）→ error 必须带真实失败集号
 const singleFailed=normalizeTask({id:'dl_4',series_id:'7716',total:1,done:0,status:'failed',files:[],failed:[{index:2,error:'无直链'}]});
 assert.equal(singleFailed.status,'error');
 assert.match(singleFailed.error,/第 2 集下载失败/);
 assert.deepEqual(singleFailed.files,[]);

 const failed=normalizeTask({id:'dl_3',series_id:'7716',total:2,done:0,status:'failed',error:'取不到直链',failed:[]});
 assert.equal(failed.status,'error');
 assert.equal(failed.error,'取不到直链');
 assert.equal(failed.progress,0);
 // 直接传 task 本身或带外壳都接受；缺字段有安全默认值
 const empty=normalizeTask(null);
 assert.deepEqual({id:empty.id,total:empty.total,done:empty.done,status:empty.status,error:empty.error},{id:'',total:0,done:0,status:'running',error:''});
 assert.equal(normalizeTask({status:'failed',total:1,done:0}).error,'下载失败');
});

// ==================== 2. 列表 / 分集字段瘦身 ====================

test('normalizeSearch/normalizeRank：统一 {id,title,description,episodes,cover,heat}',()=>{
 const search=normalizeSearch({query:'闪婚',results:[
  {series_id:'7716027118269778969',title:'闪婚老公动了心',episode_cnt:84,cover:'https://c/1.jpg',hot:'6636万热度',abstract:'简介',play_cnt:28417672,tags:['新剧'],vid:'x'},
  {series_id:'',title:'无 id 条目'},
 ]});
 assert.equal(search.query,'闪婚');
 assert.equal(search.items.length,1);
 const a=search.items[0];
 assert.equal(a.id,'7716027118269778969');
 assert.equal(a.description,'简介');
 assert.equal(a.episodes,84);
 assert.equal(a.heat,'6636万热度');
 assert.equal(a.cover,'https://c/1.jpg');
 assert.equal(a.rank,undefined);

 // 榜单 hot 为空时用 play_cnt 生成“播放”口径；rank 保留名次
 const rank=normalizeRank({board:'hot',name:'漫剧热播榜',items:[{rank:1,series_id:'1',title:'甲',episode_cnt:10,play_cnt:5740510,hot:'',cover:'c'},{series_id:'2',title:'乙',play_cnt:0}]});
 assert.equal(rank.board,'hot');
 assert.equal(rank.items[0].rank,1);
 assert.equal(rank.items[0].heat,'574.05万播放');
 assert.equal(rank.items[1].rank,2);
 assert.equal(rank.items[1].heat,'');
 // 限制条数
 const many=normalizeSearch({results:Array.from({length:20},(_,i)=>({series_id:String(i+1),title:'t'+i}))},{limit:12});
 assert.equal(many.items.length,12);
});

test('normalizeEpisodes：剔除 celebrities/tags 等，字段齐全且按集号排序',()=>{
 const out=normalizeEpisodes({
  meta:{title:'闪婚老公动了心',abstract:'简介',category:['爱情','都市'],episode_cnt:84,cover:'https://c/cover.jpg',celebrities:[{演员:'甲'}],tags:['新剧'],copyright:'某公司',play_cnt:1},
  episodes:[
   {index:2,vid:'vid2',title:'第2集',duration:100,comment_count:12,cover:'c2',digged_count:5,extra:'x'},
   {index:1,vid:'vid1',title:'',duration:117,comment_count:1680,cover:'c1',digged_count:118598},
   {index:0,vid:'bad',title:'坏条目'},
  ],
 });
 assert.deepEqual(Object.keys(out.meta).sort(),['abstract','category','cover','episode_cnt','title']);
 assert.equal(out.meta.title,'闪婚老公动了心');
 assert.deepEqual(out.meta.category,['爱情','都市']);
 assert.equal(out.meta.celebrities,undefined);
 assert.equal(out.meta.tags,undefined);
 assert.equal(out.episodes.length,2);
 assert.deepEqual(out.episodes[0],{index:1,vid:'vid1',title:'',duration:117,comment_count:1680,cover:'c1'});
 assert.equal(out.episodes[1].index,2);
 assert.equal(out.episodes[1].vid,'vid2');
 // 缺失 episode_cnt 时回落到实际集数
 assert.equal(normalizeEpisodes({meta:{title:'x'},episodes:[{index:1,vid:'v'}]}).meta.episode_cnt,1);
});

// ==================== 3. 解析范围规划 ====================

test('planParseRange：默认 1..1 / 默认最多 3 集 / 单任务硬上限 5 集',()=>{
 assert.deepEqual(planParseRange({}),{start:1,end:1,maxEpisodes:3,clamped:false});
 assert.deepEqual(planParseRange({start:5}),{start:5,end:5,maxEpisodes:3,clamped:false}); // 只给起始集号时默认只解析该集
 assert.deepEqual(planParseRange({start:5,end:7}),{start:5,end:7,maxEpisodes:3,clamped:false});
 // 请求 1..10，默认最多 3 集 → 截到 1..3 并标记 clamped
 assert.deepEqual(planParseRange({start:1,end:10}),{start:1,end:3,maxEpisodes:3,clamped:true});
 // 显式 maxEpisodes 最多 5 集
 assert.deepEqual(planParseRange({start:1,end:10,maxEpisodes:5}),{start:1,end:5,maxEpisodes:5,clamped:true});
 assert.deepEqual(planParseRange({start:1,end:10,maxEpisodes:99}),{start:1,end:5,maxEpisodes:5,clamped:true});
 assert.deepEqual(planParseRange({start:1,end:10,maxEpisodes:0}),{start:1,end:1,maxEpisodes:1,clamped:true});
 assert.throws(()=>planParseRange({start:0}),/起始集号/);
 assert.throws(()=>planParseRange({start:3,end:2}),/结束集号不能小于起始集号/);
 assert.throws(()=>planParseRange({start:1,maxEpisodes:'x'}),/maxEpisodes/);
});

// ==================== 4. 弹幕峰值 / 报告 / SRT ====================

const SEGMENTS=[
 {startMs:0,endMs:4000,text:'你终于来了'},
 {startMs:4000,endMs:10000,text:'我等了你三年'},
 {startMs:18000,endMs:20000,text:'别走'},
 {startMs:30000,endMs:33000,text:'我送你'},
];
const DANMAKU=[
 {id:'d1',text:'为张旋而来[鼓掌]',offset_ms:1307,likes:6},
 {id:'d2',text:'云云好看',offset_ms:8585,likes:0},
 {id:'d3',text:'这里太甜了',offset_ms:19000,likes:3},
 {id:'d4',text:'名场面',offset_ms:31000,likes:9},
 {id:'d5',text:'刷到这里了',offset_ms:64000,likes:1},
 {id:'d6',text:'又刷到了',offset_ms:31500,likes:2},
];

test('buildPeaks：10 秒桶计数、降序、代表弹幕按赞数取',()=>{
 const peaks=buildPeaks(DANMAKU);
 assert.equal(peaks.length,4);
 assert.deepEqual(peaks.map(p=>p.startMs),[0,30000,10000,60000]);
 assert.equal(peaks[0].count,2); // 0-10s 两条：1307 与 8585
 assert.equal(peaks[0].endMs,10000);
 assert.equal(peaks[0].samples[0].text,'为张旋而来[鼓掌]'); // likes 6 > 0
 assert.equal(peaks[1].startMs,30000); // 31000 与 31500 同桶
 assert.equal(peaks[1].count,2);
 assert.equal(peaks[1].samples[0].text,'名场面'); // likes 9 > 2
 assert.equal(peaks[2].startMs,10000); // 19000 落在 10-20s 桶
 assert.equal(peaks[2].count,1);
 assert.equal(peaks[3].startMs,60000);
 assert.equal(peaks[3].count,1);
 // 只取 top
 assert.equal(buildPeaks(DANMAKU,{top:2}).length,2);
 // 非法时间码忽略
 assert.equal(buildPeaks([{offset_ms:-1,text:'x'},{offset_ms:NaN,text:'y'}]).length,0);
});

test('buildEpisodeReport：纯台词剧本（不混入弹幕）+ 结构化拆解素材',()=>{
 const r=buildEpisodeReport({title:'闪婚老公动了心',ep:1,segments:SEGMENTS,danmaku:DANMAKU,commentCount:1680,danmakuTotal:474,partial:true,generatedAt:'2026-12-17T12:00:00.000Z'});
 assert.equal(r.title,'红果剧场：闪婚老公动了心 第1集');
 assert.equal(r.segmentCount,4);
 assert.equal(r.danmakuCount,6);
 assert.equal(r.orphanCount,1); // 64000 不在任何片段
 const md=r.markdown;
 assert.match(md,/^# 红果剧场：闪婚老公动了心 第1集\n/);
 assert.match(md,/来源：红果剧场（公开播放下载）· 本机转写；非原始拍摄剧本/);
 assert.match(md,/## 口径说明/);
 assert.match(md,/本剧本只含台词时间轴（Markdown 与 SRT 同源），不含弹幕、评论或平台数据/);
 assert.match(md,/不是平台字幕或拍摄台本/);
 // 解析剧本不再把弹幕/评论/峰值混进台词稿
 assert.doesNotMatch(md,/弹幕共振峰值|弹幕样本|弹幕接口统计|本集评论数|样本不完整|未匹配片段的弹幕/);
 assert.doesNotMatch(md,/为张旋而来|云云好看|名场面|又刷到了|刷到这里了|^\s+- 弹幕 /m);
 // 时间轴只有台词，且与 check.mjs 口径兼容
 assert.match(md,/- 00:00:00,000 --> 00:00:04,000：你终于来了\n- 00:00:04,000 --> 00:00:10,000：我等了你三年\n- 00:00:18,000 --> 00:00:20,000：别走\n- 00:00:30,000 --> 00:00:33,000：我送你\n/);
 // 弹幕不进入 SRT
 const srt=r.srt;
 assert.match(srt,/^1\n00:00:00,000 --> 00:00:04,000\n你终于来了\n\n2\n00:00:04,000 --> 00:00:10,000\n我等了你三年\n\n3\n00:00:18,000 --> 00:00:20,000\n别走\n\n4\n00:00:30,000 --> 00:00:33,000\n我送你\n$/);
 assert.doesNotMatch(srt,/云云好看|名场面/);
 // 弹幕样本与峰值仍以结构化字段保留（只供「边看边拆」，不出现在剧本里）
 assert.equal(r.danmakuSamples.length,6);
 assert.equal(r.danmakuSamples[0].timeMs,1307);
 assert.equal(r.danmakuSamples[0].segmentIndex,0);
 assert.equal(r.danmakuSamples[0].likes,6);
 assert.equal(r.danmakuSamples.filter(x=>x.segmentIndex===null).length,1);
 assert.equal(r.peakRows.length,4);
 assert.equal(r.peakRows[0].count,2);
 assert.equal(r.peakRows[0].reps[0],'为张旋而来[鼓掌]');
 assert.equal(r.danmakuTotal,474);
 assert.equal(r.commentCount,1680);
 assert.equal(r.partial,true);
 // 无台词无弹幕的边界
 const empty=buildEpisodeReport({title:'空剧',ep:2,segments:[],danmaku:[]});
 assert.match(empty.markdown,/## 时间轴\n\n未识别到台词/);
 assert.equal(empty.srt,'');
 assert.equal(empty.title,'红果剧场：空剧 第2集');
 assert.equal(empty.danmakuSamples.length,0);
 assert.equal(empty.peakRows.length,0);
});

test('报告与 check.mjs 口径兼容：时间轴可被拆剧报告检查解析，弹幕不再参与台词',()=>{
 const r=buildEpisodeReport({title:'测试剧',ep:3,segments:SEGMENTS,danmaku:DANMAKU});
 // 与 server.mjs /api/check 的 report 分支相同的抽取方式
 const text=r.markdown.split('## 时间轴\n').at(-1).split('## 未匹配片段的弹幕')[0].split('\n').map(v=>/^\s+- 弹幕 /.test(v)?'':v).join('\n');
 const res=checkScript(text);
 assert.equal(res.blocking.length,0);
 assert.deepEqual(res.stats.scenes,0);
 assert.equal(res.stats.lines,4);
 assert.equal(res.stats.dialogueChars,[...'你终于来了'].length+[...'我等了你三年'].length+[...'别走'].length+[...'我送你'].length);
 assert.equal(res.stats.dialogueChars,5+6+2+3);
 assert.equal(res.stats.lines,4);
});

test('buildSrt/formatTimecode/formatClock：边界时间码',()=>{
 assert.equal(formatTimecode(0),'00:00:00,000');
 assert.equal(formatTimecode(3723004),'01:02:03,004');
 assert.equal(formatClock(0),'00:00');
 assert.equal(formatClock(65000),'01:05');
 assert.equal(formatClock(3661000),'1:01:01');
 // 非法/零长片段被修正而不是产生坏 SRT
 const srt=buildSrt([{startMs:1000,endMs:1000,text:'零长'},{startMs:500,endMs:800,text:'早'},{startMs:NaN,endMs:1,text:'坏'}]);
 assert.equal(srt,`1\n00:00:00,500 --> 00:00:00,800\n早\n\n2\n00:00:01,000 --> 00:00:02,000\n零长\n`);
});

// ==================== 5. 弹幕采集：分页 / 上限 / partial ====================

test('collectDanmaku：按 cursor 翻页、去重、排序，4 页/360 条封顶，partial 如实标注',async()=>{
 const mk=(pages)=>({calls:0,async listDanmaku(sid,eid,opts){const p=pages[this.calls++]||{items:[],has_more:false};assert.equal(sid,'S1');assert.equal(eid,'V1');if(this.calls>1)assert.equal(opts.cursor,'c'+(this.calls-1));return p}});
 // 两页共 10 条，平台统计 474、第二页 has_more=false → 样本仍不完整（total > 采集数）
 const client1=mk([
  {items:Array.from({length:7},(_,i)=>({id:'a'+i,text:'弹幕'+i,offset_ms:1000*(7-i),likes:i})),total:474,has_more:true,cursor:'c1'},
  {items:[{id:'a0',text:'重复',offset_ms:1},{id:'b1',text:'新弹幕',offset_ms:500,likes:9}],total:474,has_more:false},
 ]);
 const r1=await collectDanmaku({client:client1,seriesId:'S1',episodeId:'V1'});
 assert.equal(client1.calls,2);
 assert.equal(r1.items.length,8); // 7 + 1（重复 id 去掉）
 assert.equal(r1.total,474);
 assert.equal(r1.pages,2);
 assert.equal(r1.partial,true); // total 474 > 8，接口只下发精选样本
 assert.deepEqual(r1.items.map(x=>x.offset_ms),[...r1.items.map(x=>x.offset_ms)].sort((a,b)=>a-b));
 assert.equal(r1.items[0].offset_ms,500);
 assert.equal(r1.items.at(-1).offset_ms,7000);
 // 恰好采全（total == 条数且 has_more=false）→ 不标 partial
 const client2=mk([{items:[{id:'x',text:'a',offset_ms:10},{id:'y',text:'b',offset_ms:20}],total:2,has_more:false}]);
 const r2=await collectDanmaku({client:client2,seriesId:'S1',episodeId:'V1'});
 assert.equal(r2.partial,false);
 assert.equal(r2.pages,1);
 // 4 页封顶：has_more 一直为真 → 只取 4 页且 partial
 const client3=mk(Array.from({length:10},(_,i)=>({items:[{id:'p'+i,text:'t'+i,offset_ms:i*100}],total:100,has_more:true,cursor:'c'+(i+1)})));
 const r3=await collectDanmaku({client:client3,seriesId:'S1',episodeId:'V1'});
 assert.equal(client3.calls,4);
 assert.equal(r3.pages,4);
 assert.equal(r3.items.length,4);
 assert.equal(r3.partial,true);
 // 360 条封顶（单页超量也不越界）
 const client4=mk([{items:Array.from({length:500},(_,i)=>({id:'z'+i,text:'弹幕',offset_ms:i*10})),total:500,has_more:true,cursor:'c1'}]);
 const r4=await collectDanmaku({client:client4,seriesId:'S1',episodeId:'V1'});
 assert.equal(r4.items.length,360);
 assert.equal(r4.truncated,true);
 assert.equal(r4.partial,true);
 // 客户端异常向上抛出（路由层转中文错误）
 await assert.rejects(()=>collectDanmaku({client:{async listDanmaku(){throw Error('boom')}},seriesId:'S1',episodeId:'V1'}),/boom/);
});

// ==================== 5.5 剧集评论列表（纯函数 + 签名器适配，全部离线） ====================

const rawComment=(id,text,extra={})=>({
 comment:{
  comment_id:id,
  common:{content:{text},create_timestamp:1796887955,user_info:{base_info:{user_name:extra.user??('用户'+id)}}},
  stat:{digg_count:extra.likes??0,reply_count:extra.replies??0},
 },
});

test('decodeCommentText/normalizeCommentItem：解码实体、保留换行、字段映射与非法条目',()=>{
 assert.equal(decodeCommentText('张旋&amp;黄云云 &lt;3 &#39;x&#x1F600; &#128512;'),"张旋&黄云云 <3 'x😀 😀");
 assert.equal(decodeCommentText('a\u0000b\n\n\n\nc'),'a b\n\nc');
 assert.equal(decodeCommentText('  x  y  '),'x y');
 assert.equal(decodeCommentText('x'.repeat(5),3),'xxx…');
 assert.equal(decodeCommentText(null),'');
 // 未识别的实体原样保留，避免误删文本
 assert.equal(decodeCommentText('a&unknown;b'),'a&unknown;b');

 const it=normalizeCommentItem(rawComment('7717545518994801433','张旋&amp;黄云云\n先婚后爱',{likes:'232',user:' 李杨 '}));
 assert.deepEqual(it,{id:'7717545518994801433',text:'张旋&黄云云\n先婚后爱',likes:232,time:'2026-12-10T07:32:35.000Z',user:'李杨'});
 // user 缺省时省略；likes 非法回落 0；空 id/空文本丢弃
 const noUser=normalizeCommentItem({comment:{comment_id:'1',common:{content:{text:'无用户'}},stat:{digg_count:'x'}}});
 assert.deepEqual(noUser,{id:'1',text:'无用户',likes:0,time:''});
 assert.equal('user' in noUser,false);
 assert.equal(normalizeCommentItem({comment:{comment_id:'',common:{content:{text:'x'}}}}),null);
 assert.equal(normalizeCommentItem({comment:{comment_id:'1',common:{content:{text:'  '}}}}),null);
 assert.equal(normalizeCommentItem({comment:{comment_id:'1',common:{content:{text:'',image_data_list:{}}}}}),null);
 assert.equal(normalizeCommentItem(null),null);
});

test('normalizeCommentPage：解析 data_list/common_list_info，跳过坏条目并保留 total/cursor',()=>{
 const page=normalizeCommentPage({code:0,data:{
  common_list_info:{total:397,has_more:true,cursor:'{"session_id":"s","offset":50}'},
  data_list:[rawComment('1','甲',{likes:2}),{comment:{comment_id:'2',common:{content:{text:''}}}},rawComment('3','乙')],
 }});
 assert.deepEqual(page.items.map(x=>x.id),['1','3']);
 assert.equal(page.items[0].likes,2);
 assert.equal(page.total,397);
 assert.equal(page.hasMore,true);
 assert.equal(page.cursor,'{"session_id":"s","offset":50}');
 // 缺字段/异常响应：安全空页，不抛错
 assert.deepEqual(normalizeCommentPage(null),{items:[],total:null,hasMore:false,cursor:''});
 assert.deepEqual(normalizeCommentPage({data:{common_list_info:{total:'x',has_more:1,cursor:null},data_list:'bad'}}),{items:[],total:null,hasMore:true,cursor:''});
});

test('collectComments：按 cursor 翻页、跨页去重、2 页/100 条封顶，partial/loaded 如实标注',async()=>{
 const mk=pages=>({calls:[],async fetchPage(args){this.calls.push(args);return pages[this.calls.length-1]??{items:[],total:null,hasMore:false,cursor:''}}});
 // 第 1 页 a/b，第 2 页 b 重复 + c 新增；平台 total=10 且 has_more 仍为真
 const f1=mk([
  {items:[{id:'a',text:'A'},{id:'b',text:'B'}],total:10,hasMore:true,cursor:'c1'},
  {items:[{id:'b',text:'B dup'},{id:'c',text:'C'}],total:10,hasMore:true,cursor:'c2'},
 ]);
 const r1=await collectComments({fetchPage:f1.fetchPage.bind(f1),seriesId:'S1',page:2});
 assert.equal(f1.calls.length,2);
 assert.deepEqual(f1.calls.map(c=>({cursor:c.cursor,count:c.count,page:c.page})),[{cursor:'',count:50,page:1},{cursor:'c1',count:50,page:2}]);
 assert.deepEqual(r1.items.map(x=>x.id),['c']); // 仅返回第 2 页新增
 assert.equal(r1.loaded,3);
 assert.equal(r1.total,10);
 assert.equal(r1.partial,true);
 assert.equal(r1.hasMore,false); // 已到页上限
 assert.deepEqual(r1.firstPage.items.map(x=>x.id),['a','b']);
 // 已有第 1 页（缓存）时不再补取第 1 页，直接按游标取第 2 页
 const f2=mk([{items:[{id:'b',text:'dup'},{id:'c',text:'C'}],total:3,hasMore:false,cursor:'c2'}]);
 const r2=await collectComments({fetchPage:f2.fetchPage.bind(f2),seriesId:'S1',page:2,firstPage:{items:[{id:'a'},{id:'b'}],total:3,hasMore:true,cursor:'c1'}});
 assert.equal(f2.calls.length,1);
 assert.equal(f2.calls[0].cursor,'c1');
 assert.deepEqual(r2.items.map(x=>x.id),['c']);
 assert.equal(r2.loaded,3);
 assert.equal(r2.partial,false); // total=3 且 has_more=false，已采全
 // 100 条总上限：第 1 页 5 条 + 第 2 页最多 3 条；跨页重复去重
 const f3=mk([
  {items:Array.from({length:5},(_,i)=>({id:'p'+i})),total:100,hasMore:true,cursor:'x1'},
  {items:Array.from({length:5},(_,i)=>({id:'q'+i})),total:100,hasMore:true,cursor:'x2'},
 ]);
 const r3=await collectComments({fetchPage:f3.fetchPage.bind(f3),seriesId:'S1',page:2,maxItems:8});
 assert.equal(f3.calls.length,2);
 assert.equal(r3.items.length,3);
 assert.equal(r3.loaded,8);
 assert.equal(r3.partial,true);
 // 只有一页且已采全 → partial=false；页数上限 clamp 到 2
 const f4=mk([{items:[{id:'x'},{id:'y'}],total:2,hasMore:false,cursor:''}]);
 const r4=await collectComments({fetchPage:f4.fetchPage.bind(f4),seriesId:'S1',page:1});
 assert.equal(r4.items.length,2);
 assert.equal(r4.loaded,2);
 assert.equal(r4.partial,false);
 assert.equal(r4.hasMore,false);
 const f5=mk([
  {items:Array.from({length:2},(_,i)=>({id:'m'+i})),total:7,hasMore:true,cursor:'m1'},
  {items:Array.from({length:2},(_,i)=>({id:'n'+i})),total:7,hasMore:true,cursor:'m2'},
 ]);
 const r5=await collectComments({fetchPage:f5.fetchPage.bind(f5),seriesId:'S1',page:9,maxPages:2});
 assert.equal(r5.page,2);
 assert.equal(f5.calls.length,2);
 assert.equal(r5.hasMore,false);
 assert.equal(r5.partial,true);
 // 异常向上抛出，由路由转中文 502
 await assert.rejects(()=>collectComments({fetchPage:async()=>{throw Error('boom')},seriesId:'S1'}),/boom/);
 await assert.rejects(()=>collectComments({seriesId:'S1'}),/评论获取器不可用/);
});

test('loadCommentSigner/validateCommentRequest：内存补挂评论导出、不改 vendor 文件、请求白名单',async()=>{
 const thl=new URL('./hgweb/server/src/core/thl-sign.js',import.meta.url);
 const before=await readFile(thl,'utf8');
 const signer=await loadCommentSigner();
 assert.equal(typeof signer.buildAccountRequest,'function');
 assert.equal(await loadCommentSigner(),signer); // 单例
 // vendor 文件必须保持原样（算法/常量/许可说明均不改写）
 assert.equal(await readFile(thl,'utf8'),before);
 // 请求白名单：仅允许签名器产出的 reading.snssdk.com 评论列表 POST 请求
 const fake={url:'https://reading.snssdk.com/novel/commentapi/comment/list/7716027118269778969/v1/?a=1',method:'POST',body:'{"book_id":"7716027118269778969"}',headers:{}};
 assert.equal(validateCommentRequest(fake,'7716027118269778969'),fake);
 assert.throws(()=>validateCommentRequest({...fake,url:fake.url.replace('reading.snssdk.com','evil.example')},'7716027118269778969'),/评论接口地址异常/);
 assert.throws(()=>validateCommentRequest({...fake,url:fake.url.replace('7716027118269778969','1')},'7716027118269778969'),/评论接口地址异常/);
 assert.throws(()=>validateCommentRequest({...fake,url:'http://reading.snssdk.com/novel/commentapi/comment/list/7716027118269778969/v1/'},'7716027118269778969'),/评论接口地址异常/);
 assert.throws(()=>validateCommentRequest({...fake,method:'GET'},'7716027118269778969'),/评论接口方法异常/);
 assert.throws(()=>validateCommentRequest({...fake,body:'x'.repeat(5000)},'7716027118269778969'),/评论接口请求体异常/);
 assert.throws(()=>validateCommentRequest(null,'7716027118269778969'),/评论接口请求无效/);
});

// ==================== 6. 落盘路径 / 目录名 ====================

test('sanitizeDirName 与 episodeFilePath：与 hgweb 下载目录口径一致，防路径越界',()=>{
 assert.equal(sanitizeDirName('闪婚老公动了心','7716'),'闪婚老公动了心');
 assert.equal(sanitizeDirName('a/b:c*?"<>|d','7716'),'a_b_c______d');
 // 首尾点与空格被剥掉；全被剥掉时回落到 series_id
 assert.equal(sanitizeDirName('  ..  ','7716'),'7716');
 assert.equal(sanitizeDirName('','7716'),'7716');
 assert.equal(sanitizeDirName('',''),'未命名');
 assert.equal(sanitizeDirName('   ','S9'),'S9');
 const long=sanitizeDirName('长'.repeat(100),'S');
 assert.equal(long.length,60);

 const root=join(tmpdir(),'hgweb-dl-root');
 // 任务给出的 dir 在下载根内 → 直接使用；按真实集号（index）定位
 const p1=episodeFilePath({taskDir:join(root,'闪婚老公动了心'),downloadRoot:root,title:'x',seriesId:'S',index:7});
 assert.equal(p1,join(root,'闪婚老公动了心','第7集.mp4'));
 // 任务 dir 越界（不在下载根内）→ 忽略，回落到 <root>/<剧名>/第N集.mp4
 const p2=episodeFilePath({taskDir:'/etc',downloadRoot:root,title:'闪婚老公动了心',seriesId:'S',index:2});
 assert.equal(p2,join(root,'闪婚老公动了心','第2集.mp4'));
 // 无任务 dir
 const p3=episodeFilePath({taskDir:null,downloadRoot:root,title:'','seriesId':'7716',index:1});
 assert.equal(p3,join(root,'7716','第1集.mp4'));
});

// ==================== 7. hgweb 子进程参数 / 副本复用 ====================

test('buildHgwebSpawnSpec/buildHgwebEnv：使用 process.execPath，端口与绝对数据目录入 env，不写安装目录',()=>{
 const appDir=resolve('/opt/radarapp/runtime/hgweb-app');
 const dataDir=resolve('/var/lib/radar/hgweb-data');
 const dlDir=resolve('/var/lib/radar/hgweb-downloads');
 const base={PATH:'/usr/bin',RADAR_DATA:'/var/lib/radar',PORT:'9999',BIND_HOST:'0.0.0.0',HG_OPEN_BROWSER:'true',HONGGUO_STREAM_CACHE:'/tmp/stale-cache',HONGGUO_DOWNLOAD_DIR:'/tmp/stale-dl'};
 const spec=buildHgwebSpawnSpec({appDir,port:43210,dataDir,downloadDir:dlDir,baseEnv:base});
 assert.equal(spec.command,process.execPath);
 assert.deepEqual(spec.args,[join(appDir,'server','src','main.js')]);
 assert.equal(spec.options.cwd,appDir);
 assert.equal(spec.options.shell,undefined);
 assert.equal(spec.options.windowsHide,true);
 const env=spec.options.env;
 assert.equal(env.PORT,'43210');
 assert.equal(env.BIND_HOST,'127.0.0.1');
 assert.equal(env.HG_OPEN_BROWSER,'false');
 assert.equal(env.HONGGUO_DATA_DIR,resolve(dataDir));
 assert.equal(env.HONGGUO_DOWNLOAD_DIR,resolve(dlDir));
 assert.equal(env.HONGGUO_CONFIG,join(appDir,'server','config','config.json'));
 assert.equal(env.HONGGUO_STREAM_CACHE,undefined); // 继承的缓存覆盖被清掉，缓存落在 HONGGUO_DATA_DIR 下
 assert.equal(env.RADAR_DATA,'/var/lib/radar'); // 其它 env 原样保留
 assert.equal(env.PATH,'/usr/bin');
 // 环境变量构建本身可单独调用；相对目录转绝对
 const e2=buildHgwebEnv({baseEnv:{},port:1,dataDir:'rel-data',downloadDir:'rel-dl',appDir});
 assert.ok(isAbsolute(e2.HONGGUO_DATA_DIR),'data dir 应为绝对路径');
 assert.ok(isAbsolute(e2.HONGGUO_DOWNLOAD_DIR),'download dir 应为绝对路径');
});

test('appReusable：版本号 + 修订号都一致才复用随包 hgweb 副本',()=>{
 assert.equal(appReusable({version:'1.4.2',rev:'1'},{version:'1.4.2',rev:'1'}),true);
 assert.equal(appReusable({version:'1.4.2',rev:1},{version:'1.4.2',rev:'1'}),true);
 assert.equal(appReusable({version:'1.4.1',rev:'1'},{version:'1.4.2',rev:'1'}),false);
 assert.equal(appReusable({version:'1.4.2',rev:'2'},{version:'1.4.2',rev:'1'}),false);
 assert.equal(appReusable(null,{version:'1.4.2',rev:'1'}),false);
 assert.equal(appReusable({version:'1.4.2'},null),false);
});

// ==================== 8. extract.mjs 路径探测与错误文案 ====================

test('resolveExtractPaths：env 优先；常见路径/PATH 兜底；模型兼容 RADAR_DATA 与 /opt/radar-asr',()=>{
 // 跨平台：测试里用 POSIX 写法表达虚拟路径，按当前平台分隔符归一后再与探测结果比较。
 const n=p=>String(p).split('/').join(sep);
 const V=(...parts)=>join(...parts);
 const virtual=new Set([
  n('/opt/radar-asr/bin/python'),
  n('/opt/radar-asr/model/model.int8.onnx'),n('/opt/radar-asr/model/tokens.txt'),
  n('/data/models/zh-zipformer/model.int8.onnx'),n('/data/models/zh-zipformer/tokens.txt'),
  n('/home/u/.local/bin/ffmpeg'),
  n('/usr/local/bin/python3'),
 ]);
 const exists=p=>virtual.has(p);
 // 1) env 全部显式给出 → 一律优先
 const r1=resolveExtractPaths({env:{RADAR_FFMPEG:'/custom/ffmpeg',RADAR_SPEECH_PYTHON:'/custom/py',RADAR_SPEECH_MODEL:'/custom/model'},home:n('/home/u'),platform:'darwin',exists:p=>String(p).replaceAll('\\','/').startsWith('/custom/')||virtual.has(p),pathEnv:''});
 assert.equal(r1.ffmpeg,'/custom/ffmpeg');
 assert.equal(r1.python,'/custom/py');
 assert.equal(r1.model,'/custom/model');
 assert.equal(r1.ready,true);
 assert.equal(r1.problem,null);
 assert.equal(r1.speechPy,SPEECH_PY);
 // 2) 无 env：ffmpeg 走 ~/.local/bin；python 走 /opt/radar-asr；模型走 RADAR_DATA/models/zh-zipformer
 const r2=resolveExtractPaths({env:{RADAR_DATA:'/data'},home:n('/home/u'),platform:'darwin',exists,pathEnv:''});
 assert.equal(r2.ffmpeg,V('/home/u','.local','bin','ffmpeg'));
 assert.equal(r2.python,n('/opt/radar-asr/bin/python'));
 assert.equal(r2.model,V('/data','models','zh-zipformer')); // ~/Library 下没有模型 → RADAR_DATA 兜底
 assert.equal(r2.ready,true);
 // 3) 模型缺失 → 中文可读错误
 const r3=resolveExtractPaths({env:{RADAR_DATA:'/other'},home:n('/home/u'),platform:'darwin',exists:p=>p===V('/home/u','.local','bin','ffmpeg')||p===n('/usr/local/bin/python3'),pathEnv:''});
 assert.equal(r3.ffmpeg,V('/home/u','.local','bin','ffmpeg'));
 assert.equal(r3.python,n('/usr/local/bin/python3'));
 assert.equal(r3.model,null);
 assert.equal(r3.ready,false);
 assert.match(r3.problem,/未找到中文识别模型/);
 assert.match(r3.problem,new RegExp('^'+ENV_ERROR));
 // 4) 完全空环境 → 报未找到 ffmpeg；PATH 中的可执行文件也能被找到
 const r4=resolveExtractPaths({env:{},home:n('/nonexistent'),platform:'linux',exists:()=>false,pathEnv:''});
 assert.equal(r4.ffmpeg,null);
 assert.equal(r4.ready,false);
 assert.match(r4.problem,/未找到 ffmpeg/);
 const r5=resolveExtractPaths({env:{},home:n('/nonexistent'),platform:'linux',exists:p=>p===V('/san/bin','ffmpeg')||p===V('/san/bin','python3')||p===n('/m/model.int8.onnx')||p===n('/m/tokens.txt'),pathEnv:n('/san/bin')});
 assert.equal(r5.ffmpeg,V('/san/bin','ffmpeg'));
 assert.equal(r5.python,V('/san/bin','python3'));
 // RADAR_SPEECH_MODEL 指向缺文件的目录 → 明确报错而不是静默使用
 const r6=resolveExtractPaths({env:{RADAR_SPEECH_MODEL:'/badmodel'},home:n('/home/u'),platform:'darwin',exists:p=>p===V('/home/u','.local','bin','ffmpeg')||p===n('/usr/local/bin/python3')||p===n('/badmodel')||p===n('/opt/radar-asr/model/model.int8.onnx')||p===n('/opt/radar-asr/model/tokens.txt'),pathEnv:''});
 assert.equal(r6.model,'/opt/radar-asr/model'); // 显式目录无效时继续找可用兜底（该候选为字面量，不随平台改分隔符）
 // 5) 显式 env 指到不存在的路径：不回落到系统二进制，直接报错并点出 env 名（避免误用别的版本）
 const r7=resolveExtractPaths({env:{RADAR_FFMPEG:'/no/such/ffmpeg'},home:n('/home/u'),platform:'darwin',exists:p=>p===n('/usr/bin/ffmpeg'),pathEnv:''});
 assert.equal(r7.ffmpeg,null);
 assert.equal(r7.ready,false);
 assert.match(r7.problem,/RADAR_FFMPEG/);
 // 裸命令名（如 python3）按 PATH / 常见目录解析
 const r8=resolveExtractPaths({env:{RADAR_SPEECH_PYTHON:'python3'},home:n('/home/u'),platform:'linux',exists:p=>p===n('/usr/bin/python3')||p===V('/home/u','.local','bin','ffmpeg')||p===n('/m/model.int8.onnx')||p===n('/m/tokens.txt'),pathEnv:n('/usr/bin')});
 assert.equal(r8.python,n('/usr/bin/python3'));
});

test('parseWav/wavHeader：兼容带 LIST/INFO 附加块的 ffmpeg wav，并为每个窗口生成干净 44 字节头',()=>{
 const pcm=Buffer.alloc(3200);
 for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(i/2-800,i);
 // 复刻 ffmpeg 产物：fmt + LIST/INFO + data；直接切前 44 字节会切进 LIST 块，导致第 2 个窗口 wave.open 失败
 const fmt=Buffer.alloc(24);fmt.write('fmt ',0,'ascii');fmt.writeUInt32LE(16,4);fmt.writeUInt16LE(1,8);fmt.writeUInt16LE(1,10);fmt.writeUInt32LE(16000,12);fmt.writeUInt32LE(32000,16);fmt.writeUInt16LE(2,20);fmt.writeUInt16LE(16,22);
 const list=Buffer.alloc(8+24);list.write('LIST',0,'ascii');list.writeUInt32LE(24,4);list.write('INFO',8,'ascii');list.write('ISFT',12,'ascii');
 const dataHdr=Buffer.alloc(8);dataHdr.write('data',0,'ascii');dataHdr.writeUInt32LE(pcm.length,4);
 const riff=Buffer.alloc(12);riff.write('RIFF',0,'ascii');riff.writeUInt32LE(4+(fmt.length+list.length+dataHdr.length+pcm.length),4);riff.write('WAVE',8,'ascii');
 const ffmpegWav=Buffer.concat([riff,fmt,list,dataHdr,pcm]);
 const parsed=parseWav(ffmpegWav);
 assert.equal(parsed.channels,1);
 assert.equal(parsed.rate,16000);
 assert.equal(parsed.bits,16);
 assert.equal(parsed.blockAlign,2);
 assert.equal(parsed.data.length,pcm.length);
 assert.ok(parsed.data.equals(pcm));
 // 用干净头重打包 → 再次解析仍是同一段 PCM
 const clean=Buffer.concat([wavHeader(parsed.data.length,{channels:1,rate:16000,bits:16}),parsed.data]);
 assert.equal(clean.length,44+pcm.length);
 assert.equal(clean.toString('ascii',0,4),'RIFF');
 assert.equal(clean.toString('ascii',36,40),'data');
 assert.ok(parseWav(clean).data.equals(pcm));
 // 非 WAV / 立体声 / 错误采样率 → 可读中文错误
 assert.throws(()=>parseWav(Buffer.from('not a wav')),/音频解码结果不符合识别要求/);
 assert.throws(()=>parseWav(Buffer.concat([wavHeader(100,{channels:2,rate:16000,bits:16}),Buffer.alloc(100)])),/音频解码结果不符合识别要求/);
 assert.throws(()=>parseWav(Buffer.concat([wavHeader(100,{channels:1,rate:44100,bits:16}),Buffer.alloc(100)])),/音频解码结果不符合识别要求/);
});

test('未配置 ffmpeg 时的错误文案：decodeAudio / mapExtractFailure 给出中文短句',async()=>{
 // 直接指定不存在的 ffmpeg → spawn ENOENT 被转成可读中文（不是裸 ENOENT）
 await assert.rejects(
  ()=>decodeAudio(Buffer.from('not-a-real-video'),'mp4',{ffmpeg:'/definitely/not/exist/ffmpeg-xyz'}),
  e=>new RegExp(ENV_ERROR).test(e.message)&&/未找到 ffmpeg/.test(e.message),
 );
 // 若本机确实没有 ffmpeg，默认调用也应报同一类错误；本机有则跳过该分支断言（用显式坏路径已覆盖文案）
 assert.equal(mapExtractFailure(new Error('本机识别环境未配置：未找到 ffmpeg（可设置 RADAR_FFMPEG）')),'本机识别环境未配置');
 assert.equal(mapExtractFailure(new Error('未安装本机中文识别模型（可设置 RADAR_SPEECH_MODEL）')),'本机识别环境未配置');
 assert.equal(mapExtractFailure(new Error('音频提取失败：Invalid data found')),'音频提取失败');
 assert.equal(mapExtractFailure(new Error('本机识别失败：退出码 1')),'本机识别失败');
 assert.equal(mapExtractFailure(new Error('素材过长，请截取后处理')),'素材过长，无法解析');
 assert.equal(mapExtractFailure(new Error('fetch failed')),'本机识别失败');
});

// ==================== 9. handle 路由守卫（不触网、不 spawn） ====================

function fakeCtx({method='GET',path,query='',body=null,offline=false}={}){
 const calls={sent:[],failed:[]};
 const ctx={
  req:{method,url:path+(query?'?'+query:''),headers:{}},
  res:{headersSent:false,setHeader(){},end(){},destroy(){},writeHead(){}},
  p:path,q:new URLSearchParams(query),body,
  offline,
  send:v=>calls.sent.push(v),
  fail:(m,st=400)=>calls.failed.push({m,st}),
 };
 return {ctx,calls};
}

test('handle：非 /api/theater 路径返回 false；离线/参数错误给出中文提示且不触网',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'theater-guard-'));
 try{
  const s={get:()=>null,put:()=>{}};
  const t=createTheater({s,dir});
  try{
   // 非本模块路径 → false，不处理
   const other=fakeCtx({path:'/api/state'});
   assert.equal(await t.handle(other.ctx),false);
   assert.equal(other.calls.sent.length+other.calls.failed.length,0);

   // 离线模式：搜索/榜单/分集/下载/解析/播放/弹幕都被拦截
   for(const [method,path,query,body] of [
    ['GET','/api/theater/search','q=abc',null],
    ['GET','/api/theater/rank','board=hot',null],
    ['GET','/api/theater/episodes','series_id=7716027118269778969',null],
    ['GET','/api/theater/stream','vid=123',null],
    ['GET','/api/theater/danmaku','series_id=1&episode_id=2',null],
    ['GET','/api/theater/comments','series_id=7716027118269778969&episode_id=7716029213534325784',null],
    ['POST','/api/theater/download','',{series_id:'7716027118269778969',start:1,end:1}],
    ['POST','/api/theater/parse','',{series_id:'7716027118269778969',start:1,end:1}],
   ]){
    const {ctx,calls}=fakeCtx({method,path,query,body,offline:true});
    assert.equal(await t.handle(ctx),true,`${method} ${path} 应被处理`);
    assert.equal(calls.failed.length,1,`${method} ${path} 离线应失败`);
    assert.match(calls.failed[0].m,/请先关闭页面离线/);
    assert.equal(calls.failed[0].st,400);
   }

   // 参数校验先于任何网络/文件操作
   const badSearch=fakeCtx({path:'/api/theater/search',query:'q='});
   assert.equal(await t.handle(badSearch.ctx),true);
   assert.match(badSearch.calls.failed[0].m,/请输入剧名/);

   const badRank=fakeCtx({path:'/api/theater/rank',query:'board=weird'});
   assert.equal(await t.handle(badRank.ctx),true);
   assert.match(badRank.calls.failed[0].m,/hot\|recommend\|new/);

   const badEp=fakeCtx({path:'/api/theater/episodes',query:'series_id=abc'});
   assert.equal(await t.handle(badEp.ctx),true);
   assert.match(badEp.calls.failed[0].m,/剧集编号无效/);

   const badParse=fakeCtx({method:'POST',path:'/api/theater/parse',body:{series_id:'7716027118269778969',start:3,end:2}});
   assert.equal(await t.handle(badParse.ctx),true);
   assert.match(badParse.calls.failed[0].m,/结束集号不能小于起始集号/);

   const badImg=fakeCtx({path:'/api/theater/img',query:'u='});
   assert.equal(await t.handle(badImg.ctx),true);
   assert.match(badImg.calls.failed[0].m,/缺少图片地址/);

   // 评论参数校验：全部在触网/加载签名器之前失败（ID 统一 8–30 位纯数字；page 仅 1–2）
   for(const [query,re] of [
    ['episode_id=2',/缺少 series_id/],
    ['series_id=abc',/剧集编号无效/],
    ['series_id=0',/剧集编号无效/],
    ['series_id=7716',/剧集编号无效/],
    [`series_id=${SID}&episode_id=x`,/分集编号无效/],
    [`series_id=${SID}&episode_id=2`,/分集编号无效/],
    [`series_id=${SID}&episode_id=..%2F..%2Fx`,/分集编号无效/],
    [`series_id=${SID}&page=0`,/page 需为 1–2 的整数/],
    [`series_id=${SID}&page=3`,/page 需为 1–2 的整数/],
    [`series_id=${SID}&page=abc`,/page 需为 1–2 的整数/],
   ]){
    const badCom=fakeCtx({path:'/api/theater/comments',query});
    assert.equal(await t.handle(badCom.ctx),true,query);
    assert.equal(badCom.calls.failed.length,1,query);
    assert.match(badCom.calls.failed[0].m,re,query);
    assert.equal(badCom.calls.failed[0].st,400,query);
   }

   // 未知子路径 / 方法不对
   const unknown=fakeCtx({path:'/api/theater/nope'});
   assert.equal(await t.handle(unknown.ctx),true);
   assert.deepEqual(unknown.calls.failed[0],{m:'未找到',st:404});
   const wrongMethod=fakeCtx({method:'POST',path:'/api/theater/search'});
   assert.equal(await t.handle(wrongMethod.ctx),true);
   assert.deepEqual(wrongMethod.calls.failed[0],{m:'方法不匹配',st:405});
   const wrongComments=fakeCtx({method:'POST',path:'/api/theater/comments'});
   assert.equal(await t.handle(wrongComments.ctx),true);
   assert.deepEqual(wrongComments.calls.failed[0],{m:'方法不匹配',st:405});

   // job 查询读共享存储；未知 id 返回 status:unknown
   const jobCtx=fakeCtx({path:'/api/theater/job',query:'id=nope'});
   assert.equal(await t.handle(jobCtx.ctx),true);
   assert.deepEqual(jobCtx.calls.sent[0],{id:'nope',status:'unknown',steps:[],reportIds:[]});
  }finally{await t.stop()}
 }finally{await rm(dir,{recursive:true,force:true})}
});

// ==================== 10. 评论路由（注入 mock 采集器，不触网） ====================

test('handle /api/theater/comments：返回契约、10 分钟缓存、第 2 页去重、空态与失败降级',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'theater-comments-'));
 const SID='7716027118269778969';
 const EP='7716029213534325784';
 const mkItem=(id,text,likes=0,user='')=>({id,text,likes,time:'2026-12-10T07:32:35.000Z',...(user?{user}:{})});
 try{
  const calls=[];
  const pages={
   '':{items:[mkItem('a','甲',2,'甲用户'),mkItem('b','乙')],total:3,hasMore:true,cursor:'c1'},
   'c1':{items:[mkItem('b','乙重复'),mkItem('c','丙',5,'丙用户')],total:3,hasMore:true,cursor:'c2'},
  };
  const s={get:()=>null,put:()=>{}};
  const t=createTheater({s,dir,commentFetcher:async args=>{calls.push(args);return pages[args.cursor]??{items:[],total:0,hasMore:false,cursor:''}}});
  try{
   // 第 1 页：只返回页面；分页参数/上限/口径字段齐全
   let r=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}&episode_id=${EP}`});
   assert.equal(await t.handle(r.ctx),true);
   assert.equal(r.calls.failed.length,0);
   let d=r.calls.sent[0];
   assert.equal(d.count,2);
   assert.equal(d.total,3);
   assert.equal(d.partial,true);
   assert.equal(d.loaded,2);
   assert.equal(d.hasMore,true);
   assert.equal(d.page,1);
   assert.equal(d.maxPages,2);
   assert.equal(d.pageSize,50);
   assert.equal(d.maxItems,100);
   assert.equal(d.scope,'series');
   assert.equal(d.series_id,SID);
   assert.equal(d.episode_id,EP);
   assert.equal(d.cached,false);
   assert.ok(d.collectedAt&&!Number.isNaN(Date.parse(d.collectedAt)));
   assert.deepEqual(d.items.map(x=>x.id),['a','b']);
   assert.deepEqual(Object.keys(d.items[0]).sort(),['id','likes','text','time','user']);
   assert.equal(calls.length,1);
   assert.deepEqual(calls[0],{seriesId:SID,cursor:'',count:50,page:1});

   // 缓存命中：10 分钟内不再请求；episode_id 只是调用上下文，按本次请求回显
   r=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}&episode_id=${EP.replace(/\d$/,'5')}`});
   assert.equal(await t.handle(r.ctx),true);
   d=r.calls.sent[0];
   assert.equal(calls.length,1);
   assert.equal(d.cached,true);
   assert.equal(d.episode_id,EP.replace(/\d$/,'5'));
   assert.deepEqual(d.items.map(x=>x.id),['a','b']);

   // 第 2 页：复用第 1 页缓存游标；与第 1 页按 id 去重，只返回新增的 c
   r=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}&page=2`});
   assert.equal(await t.handle(r.ctx),true);
   d=r.calls.sent[0];
   assert.equal(calls.length,2);
   assert.deepEqual(calls[1],{seriesId:SID,cursor:'c1',count:50,page:2});
   assert.equal(d.page,2);
   assert.equal(d.count,1);
   assert.equal(d.loaded,3);
   assert.equal(d.total,3);
   assert.equal(d.hasMore,false); // 已到 2 页上限
   assert.equal(d.partial,true); // 平台 has_more 仍为 true，样本非全量
   assert.deepEqual(d.items.map(x=>x.id),['c']);

   // 第 2 页也缓存
   r=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}&page=2`});
   assert.equal(await t.handle(r.ctx),true);
   assert.equal(calls.length,2);
   assert.equal(r.calls.sent[0].cached,true);

   // 参数校验不触达采集器（合法 19 位 series_id 不应被新增 ID 校验误伤；非法/过短一律 400）
   for(const [query,re] of [
    ['episode_id=2',/缺少 series_id/],
    ['series_id=abc',/剧集编号无效/],
    ['series_id=0',/剧集编号无效/],
    ['series_id=7716',/剧集编号无效/],
    [`series_id=${SID}&episode_id=x`,/分集编号无效/],
    [`series_id=${SID}&episode_id=2`,/分集编号无效/],
    [`series_id=${SID}&page=0`,/page 需为 1–2 的整数/],
    [`series_id=${SID}&page=3`,/page 需为 1–2 的整数/],
    [`series_id=${SID}&page=abc`,/page 需为 1–2 的整数/],
   ]){
    const b=fakeCtx({path:'/api/theater/comments',query});
    assert.equal(await t.handle(b.ctx),true,query);
    assert.equal(b.calls.failed.length,1,query);
    assert.match(b.calls.failed[0].m,re,query);
    assert.equal(b.calls.failed[0].st,400,query);
   }
   assert.equal(calls.length,2);
  }finally{await t.stop()}

  // 空态：平台 total=0 且无条目属于成功响应，不当作错误
  const tEmpty=createTheater({s,dir,commentFetcher:async()=>({items:[],total:0,hasMore:false,cursor:''})});
  try{
   const r=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}`});
   assert.equal(await tEmpty.handle(r.ctx),true);
   assert.equal(r.calls.failed.length,0);
   const d=r.calls.sent[0];
   assert.equal(d.count,0);
   assert.equal(d.total,0);
   assert.equal(d.partial,false);
   assert.equal(d.hasMore,false);
   assert.deepEqual(d.items,[]);
  }finally{await tEmpty.stop()}

  // 失败降级：采集器抛错 → 502 中文提示；不缓存，重试会重新请求；不泄露堆栈
  const calls2=[];
  const tFail=createTheater({s,dir,commentFetcher:async args=>{calls2.push(args);throw Error('评论接口网络异常')}});
  try{
   const r=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}`});
   assert.equal(await tFail.handle(r.ctx),true);
   assert.equal(r.calls.failed.length,1);
   assert.equal(r.calls.failed[0].st,502);
   assert.match(r.calls.failed[0].m,/评论获取失败，请稍后重试/);
   assert.match(r.calls.failed[0].m,/评论接口网络异常/);
   assert.doesNotMatch(r.calls.failed[0].m,/at |Error:/);
   const r2=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}`});
   assert.equal(await tFail.handle(r2.ctx),true);
   assert.equal(r2.calls.failed[0].st,502);
   assert.equal(calls2.length,2);
  }finally{await tFail.stop()}

  // 第 2 页没有第 1 页缓存：静默补取第 1 页拿游标与去重上下文，并把第 1 页顺手缓存
  const calls3=[];
  const tNoCache=createTheater({s,dir,commentFetcher:async args=>{
   calls3.push(args);
   return args.cursor===''?{items:[mkItem('a','甲'),mkItem('b','乙')],total:2,hasMore:true,cursor:'c1'}:{items:[mkItem('b','乙重复'),mkItem('c','丙')],total:2,hasMore:false,cursor:'c2'};
  }});
  try{
   const r=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}&page=2`});
   assert.equal(await tNoCache.handle(r.ctx),true);
   assert.equal(r.calls.failed.length,0);
   assert.equal(calls3.length,2);
   assert.deepEqual(calls3.map(c=>({cursor:c.cursor,page:c.page})),[{cursor:'',page:1},{cursor:'c1',page:2}]);
   const d=r.calls.sent[0];
   assert.equal(d.page,2);
   assert.equal(d.count,1);
   assert.equal(d.loaded,3);
   assert.deepEqual(d.items.map(x=>x.id),['c']);
   // 第 1 页已被顺手缓存
   const r1=fakeCtx({path:'/api/theater/comments',query:`series_id=${SID}&page=1`});
   assert.equal(await tNoCache.handle(r1.ctx),true);
   assert.equal(calls3.length,2);
   assert.equal(r1.calls.sent[0].cached,true);
   assert.equal(r1.calls.sent[0].page,1);
   assert.deepEqual(r1.calls.sent[0].items.map(x=>x.id),['a','b']);
  }finally{await tNoCache.stop()}
 }finally{await rm(dir,{recursive:true,force:true})}
});

// ==================== 11. 安全白名单：路径穿越/非法 ID 在触达 hgweb 前一律 400 ====================

test('handle 安全白名单：stream/video_url/danmaku/episodes/comments/download/parse/task/job 非法 ID 一律 400 且不触达 hgweb/不读文件',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'theater-idsafe-'));
 try{
  // 诱饵：若校验失效，hgweb 缓存路径穿越会读到该文件（P1-1 复现方式）。
  const decoy=join(dir,'escape_best.play.mp4');
  await writeFile(decoy,'SECRET-ESCAPE-READ-PROOF-1234567890');
  let fetches=0;
  const s={get:()=>null,put:()=>{}};
  const t=createTheater({s,dir,commentFetcher:async()=>{fetches++;throw Error('评论获取器不应被调用')}});
  try{
   const longId='1'.repeat(31);
   const cases=[
    // ---- stream：vid/series_id/ep 白名单 + 路径穿越变体 ----
    {method:'GET',path:'/api/theater/stream',query:'vid=../../escape',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'vid=..%2F..%2Fescape',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'vid=%2e%2e%2f%2e%2e%2fescape',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'vid=/etc/passwd',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'vid=1234567',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:`vid=${longId}`,re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'vid=12345678x',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'vid=12345678%00',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'series_id=../x&ep=1',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'series_id=1234567&ep=1',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:`series_id=${SID}&ep=..%2Fx`,re:/集号无效/},
    {method:'GET',path:'/api/theater/stream',query:`series_id=${SID}&ep=12345`,re:/集号无效/},
    {method:'GET',path:'/api/theater/stream',query:`series_id=${SID}&ep=abcd`,re:/集号无效/},
    {method:'GET',path:'/api/theater/stream',query:'vid=12345678&series_id=../x',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/stream',query:'',re:/缺少 vid 或 series_id\+ep/},
    // ---- video_url ----
    {method:'GET',path:'/api/theater/video_url',query:'vid=../../escape',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/video_url',query:'vid=1234567',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/video_url',query:'vid=12345678%2F..',re:/分集编号无效/},
    {method:'GET',path:'/api/theater/video_url',query:'',re:/缺少 vid/},
    // ---- danmaku ----
    {method:'GET',path:'/api/theater/danmaku',query:'series_id=../x&episode_id=../../x',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/danmaku',query:`series_id=${SID}&episode_id=../../x`,re:/分集编号无效/},
    {method:'GET',path:'/api/theater/danmaku',query:`series_id=${SID}&episode_id=123`,re:/分集编号无效/},
    {method:'GET',path:'/api/theater/danmaku',query:`series_id=123&episode_id=${EP}`,re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/danmaku',query:`series_id=${SID}&vid=../../x`,re:/分集编号无效/},
    {method:'GET',path:'/api/theater/danmaku',query:`series_id=${SID}`,re:/缺少 series_id 或 episode_id/},
    // ---- episodes ----
    {method:'GET',path:'/api/theater/episodes',query:'series_id=../x',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/episodes',query:'series_id=1234567',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/episodes',query:`series_id=${longId}`,re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/episodes',query:'',re:/缺少 series_id/},
    // ---- comments（合法 19 位 series_id/episode_id 不会误伤；非法/过短直接 400 且不触采集器）----
    {method:'GET',path:'/api/theater/comments',query:'series_id=../x',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/comments',query:'series_id=123',re:/剧集编号无效/},
    {method:'GET',path:'/api/theater/comments',query:`series_id=${SID}&episode_id=../x`,re:/分集编号无效/},
    {method:'GET',path:'/api/theater/comments',query:`series_id=${SID}&episode_id=2`,re:/分集编号无效/},
    {method:'GET',path:'/api/theater/comments',query:`series_id=${SID}&page=3`,re:/page 需为 1–2 的整数/},
    {method:'GET',path:'/api/theater/comments',query:`series_id=${SID}&page=1.5`,re:/page 需为 1–2 的整数/},
    // ---- task / job ----
    {method:'GET',path:'/api/theater/task',query:'id=../../x',re:/任务编号无效/},
    {method:'GET',path:'/api/theater/task',query:'id=dl_a%2F..',re:/任务编号无效/},
    {method:'GET',path:'/api/theater/task',query:`id=${'a'.repeat(65)}`,re:/任务编号无效/},
    {method:'GET',path:'/api/theater/task',query:'id=a%20b',re:/任务编号无效/},
    {method:'GET',path:'/api/theater/task',query:'',re:/缺少 id/},
    {method:'GET',path:'/api/theater/job',query:'id=../../x',re:/任务编号无效/},
    {method:'GET',path:'/api/theater/job',query:'',re:/缺少 id/},
    // ---- download / parse POST body ----
    {method:'POST',path:'/api/theater/download',body:{series_id:'../x',start:1,end:1},re:/剧集编号无效/},
    {method:'POST',path:'/api/theater/download',body:{series_id:'1234567',start:1,end:1},re:/剧集编号无效/},
    {method:'POST',path:'/api/theater/download',body:{series_id:'',start:1,end:1},re:/缺少 series_id/},
    {method:'POST',path:'/api/theater/parse',body:{series_id:'../x',start:1,end:1},re:/剧集编号无效/},
    {method:'POST',path:'/api/theater/parse',body:{series_id:'1234567',start:1,end:1},re:/剧集编号无效/},
    {method:'POST',path:'/api/theater/parse',body:{series_id:'',start:1,end:1},re:/缺少 series_id/},
   ];
   for(const c of cases){
    const {ctx,calls}=fakeCtx({method:c.method,path:c.path,query:c.query??'',body:c.body??null});
    assert.equal(await t.handle(ctx),true,`${c.method} ${c.path}?${c.query??''}`);
    assert.equal(calls.failed.length,1,`${c.method} ${c.path}?${c.query??''} 应失败`);
    assert.equal(calls.failed[0].st,400,`${c.method} ${c.path}?${c.query??''} 状态码`);
    assert.match(calls.failed[0].m,c.re,`${c.method} ${c.path}?${c.query??''}`);
    assert.equal(calls.sent.length,0);
   }
   // 任务 POST 非 GET：不进入任务查询/创建，直接 405
   const postTask=fakeCtx({method:'POST',path:'/api/theater/task',body:{id:'../../x'}});
   assert.equal(await t.handle(postTask.ctx),true);
   assert.deepEqual(postTask.calls.failed[0],{m:'方法不匹配',st:405});
   // 全程未 spawn hgweb、未创建数据子目录、未读诱饵文件、未触发评论采集器
   assert.equal(existsSync(join(dir,'hgweb-app')),false,'非法请求不应复制/spawn hgweb');
   assert.equal(existsSync(join(dir,'hgweb-data')),false);
   assert.equal(existsSync(join(dir,'hgweb-downloads')),false);
   assert.equal(await readFile(decoy,'utf8'),'SECRET-ESCAPE-READ-PROOF-1234567890');
   assert.equal(fetches,0);
  }finally{await t.stop()}
 }finally{await rm(dir,{recursive:true,force:true})}
});

// ==================== 12. 副本复制过滤 / apikeys 权限 ====================

test('shouldCopyHgwebPath：复制可写副本时排除 apikeys/stream-cache/download，保留正常代码与配置',()=>{
 assert.equal(shouldCopyHgwebPath('server'),true);
 assert.equal(shouldCopyHgwebPath('server/src/main.js'),true);
 assert.equal(shouldCopyHgwebPath('server/config/config.json'),true);
 assert.equal(shouldCopyHgwebPath('server/src/core/thl-sign.js'),true);
 assert.equal(shouldCopyHgwebPath('package.json'),true);
 assert.equal(shouldCopyHgwebPath('server/config/apikeys.json'),false);
 assert.equal(shouldCopyHgwebPath('server\\config\\apikeys.json'),false);
 assert.equal(shouldCopyHgwebPath('server/stream-cache'),false);
 assert.equal(shouldCopyHgwebPath('server/stream-cache/7716_best.mp4'),false);
 assert.equal(shouldCopyHgwebPath('server/download'),false);
 assert.equal(shouldCopyHgwebPath('server/download/剧/第1集.mp4'),false);
});

test('hardenKeyFile/hardenDataPerms：旧 apikeys.json 0644 → 0600、目录 0700、缺失路径安全忽略',async t=>{
 if(process.platform==='win32')return t.skip('Windows 不支持 POSIX 权限位断言');
 const dir=await mkdtemp(join(tmpdir(),'theater-perm-'));
 try{
  const appDir=join(dir,'hgweb-app');
  const configDir=join(appDir,'server','config');
  const dataDir=join(dir,'hgweb-data');
  const downloadDir=join(dir,'hgweb-downloads');
  await mkdir(configDir,{recursive:true});
  await mkdir(dataDir,{recursive:true});
  await mkdir(downloadDir,{recursive:true});
  const keyFile=join(configDir,'apikeys.json');
  await writeFile(keyFile,'{"keys":[]}');
  await chmod(keyFile,0o644);await chmod(configDir,0o755);await chmod(appDir,0o755);
  await chmod(dataDir,0o755);await chmod(downloadDir,0o755);
  assert.equal((await stat(keyFile)).mode&0o777,0o644);
  // 传 hgweb-app 目录或 apikeys.json 文件路径都支持
  assert.equal(await hardenKeyFile(appDir),true);
  assert.equal((await stat(keyFile)).mode&0o777,0o600);
  await chmod(keyFile,0o644);
  assert.equal(await hardenKeyFile(keyFile),true);
  assert.equal((await stat(keyFile)).mode&0o777,0o600);
  // 目录 0700（含旧 0755 目录）；密钥 0600
  const out=await hardenDataPerms({appDir,dataDir,downloadDir});
  assert.deepEqual({appDir:out.appDir,configDir:out.configDir,keyFile:out.keyFile,dataDir:out.dataDir,downloadDir:out.downloadDir},{appDir:true,configDir:true,keyFile:true,dataDir:true,downloadDir:true});
  for(const p of [appDir,configDir,dataDir,downloadDir])assert.equal((await stat(p)).mode&0o777,0o700,`${p} 应为 0700`);
  assert.equal((await stat(keyFile)).mode&0o777,0o600);
  // 缺失路径返回 false，不抛错（只读/不完整副本不阻断启动）
  assert.equal(await hardenKeyFile(join(dir,'nope')),false);
  const out2=await hardenDataPerms({appDir:join(dir,'nope'),dataDir:join(dir,'nope2')});
  assert.equal(out2.appDir,false);assert.equal(out2.configDir,false);assert.equal(out2.keyFile,false);assert.equal(out2.dataDir,false);
 }finally{await rm(dir,{recursive:true,force:true})}
});

// ==================== 13. hgweb 兜底：cachePaths 数字校验/目录约束、keystore 0600 ====================

test('hgweb 兜底：cachePaths 拒绝路径穿越/非数字并留在缓存目录；keystore 以 0600 写 apikeys.json',async t=>{
 const requireCjs=createRequire(import.meta.url);
 const dir=await mkdtemp(join(tmpdir(),'hgweb-safety-'));
 const oldCache=process.env.HONGGUO_STREAM_CACHE;
 try{
  process.env.HONGGUO_STREAM_CACHE=join(dir,'stream-cache');
  const Stream=requireCjs('./hgweb/server/src/service/stream.js');
  const cacheRoot=resolve(join(dir,'stream-cache'));
  // 正常 vid：缓存路径仍在 cacheDir 内，命名与上游一致
  const p=Stream.cachePaths('7716029213534325784','best');
  assert.equal(resolve(p.play),join(cacheRoot,'7716029213534325784_best.play.mp4'));
  assert.equal(resolve(p.out),join(cacheRoot,'7716029213534325784_best.mp4'));
  assert.equal(resolve(p.raw),join(cacheRoot,'7716029213534325784_best.raw.mp4'));
  assert.ok(resolve(p.play).startsWith(cacheRoot+sep));
  // 3 位数字也兼容（hgweb selftest 用 '999'）
  assert.equal(resolve(Stream.cachePaths('999','1080p').play),join(cacheRoot,'999_1080p.play.mp4'));
  // 非数字 quality 仍按原逻辑清洗（全是非 \w 字符时回落 best；含字母则保留字母，不会带出分隔符）
  assert.equal(resolve(Stream.cachePaths('12345678','../').play),join(cacheRoot,'12345678_best.play.mp4'));
  assert.equal(resolve(Stream.cachePaths('12345678','../x').play),join(cacheRoot,'12345678_x.play.mp4'));
  // 路径穿越/绝对路径/分隔符/空/非数字/超长 → 抛错且不返回任何路径（P1-1 兜底）
  for(const bad of ['../../escape','..%2F..%2Fescape','/tmp/radar-escape-target','12/34','12\\34','..','.','abc','12 34','','1'.repeat(31)]){
   assert.throws(()=>Stream.cachePaths(bad,'best'),/分集编号无效/,`cachePaths(${JSON.stringify(bad)}) 应拒绝`);
   assert.throws(()=>Stream.cachedPath(bad,'best'),/分集编号无效/,`cachedPath(${JSON.stringify(bad)}) 应拒绝`);
  }
  // keystore：直接写 apikeys.json 也是 0600（不只依赖 theater 后置 chmod）
  if(process.platform!=='win32'){
   const {KeyStore}=requireCjs('./hgweb/server/src/core/keystore.js');
   const keyFile=join(dir,'app','server','config','apikeys.json');
   const ks=new KeyStore(keyFile);
   ks.generate('test');
   assert.equal((await stat(keyFile)).mode&0o777,0o600,'KeyStore.save 应创建 0600 的 apikeys.json');
   assert.equal((await stat(dirname(keyFile))).mode&0o777,0o700,'config 目录应尽量收紧为 0700');
   // 已存在的 0644 旧文件再次保存后也收紧
   await chmod(keyFile,0o644);
   ks.ensureAdminToken();
   assert.equal((await stat(keyFile)).mode&0o777,0o600);
  }
 }finally{
  if(oldCache===undefined)delete process.env.HONGGUO_STREAM_CACHE;
  else process.env.HONGGUO_STREAM_CACHE=oldCache;
  await rm(dir,{recursive:true,force:true});
 }
});

// ==================== 14. 可播性/编码提示纯函数与 UI 静态回归 ====================

test('可播性/编码提示：codec 映射、BVC2 预检、video_url 可用性判定、失败文案与兼容性结论',()=>{
 assert.equal(codecDisplayName('bytevc1'),'HEVC');
 assert.equal(codecDisplayName('hev1'),'HEVC');
 assert.equal(codecDisplayName('h265'),'HEVC');
 assert.equal(codecDisplayName('bytevc2'),'ByteVC2');
 assert.equal(codecDisplayName('h264'),'H.264');
 assert.equal(codecDisplayName(''),'');
 assert.equal(codecDisplayName('weird'),'weird'); // 未知原样，不编造

 // 真实抽样：codec=bytevc1、definition=1080p、playable=true → HEVC 1080p
 const hevc=describeVideoSource({codec:'bytevc1',definition:'1080p',playable:true,size:11388735});
 assert.equal(hevc.codecName,'HEVC');
 assert.equal(hevc.quality,'1080p');
 assert.equal(hevc.metaText,'HEVC 1080p');
 assert.equal(hevc.playable,true);
 assert.equal(hevc.bvc2Only,false);
 assert.equal(hevc.notice,'');
 assert.equal(hevc.detail,'');

 // BVC2-only：无 url 也可判定不可播，并给明确提示
 const bvc2=describeVideoSource({codec:'bytevc2',definition:'720p',playable:false,detail:'本集仅提供 ByteVC2（H.266/VVC）片源，浏览器无法解码播放；可下载到本地…'});
 assert.equal(bvc2.bvc2Only,true);
 assert.equal(bvc2.playable,false);
 assert.equal(bvc2.metaText,'ByteVC2 720p');
 assert.equal(bvc2.notice,BVC2_PLAYBACK_NOTICE);
 // 未取到/未知字段不编造
 const unknown=describeVideoSource({});
 assert.equal(unknown.metaText,'');assert.equal(unknown.playable,null);assert.equal(unknown.bvc2Only,false);assert.equal(unknown.codecName,'');
 assert.equal(describeVideoSource({definition:'?'}).metaText,'');
 assert.equal(describeVideoSource({codec:'bytevc2',playable:true}).bvc2Only,true); // codec 优先于 playable 误标
 assert.equal(describeVideoSource({playable:false}).bvc2Only,true); // playable=false 即按不可播处理

 // video_url 响应可用性：有 url 或 BVC2-only 结论可用；其余无 url 为 404
 assert.equal(videoUrlUsable({url:'https://v.example/x.mp4',codec:'bytevc1',playable:true}),true);
 assert.equal(videoUrlUsable({playable:false,codec:'bytevc2',detail:'…'}),true);
 assert.equal(videoUrlUsable({playable:true,codec:'bytevc1'}),false);
 assert.equal(videoUrlUsable(null),false);
 assert.equal(videoUrlUsable({}),false);

 // 失败文案：BVC2 优先；有 detail 优先展示 detail；无 detail 用兼容性兜底；均引导下载+重试
 const f1=describePlaybackFailure({code:4,detail:'本集仅提供 ByteVC2（H.266/VVC）片源，浏览器无法解码播放；可下载到本地，用支持这种编码的播放器观看'});
 assert.equal(f1.kind,'bvc2');
 assert.equal(f1.message,BVC2_PLAYBACK_NOTICE);
 const f2=describePlaybackFailure({code:4,detail:'无直链'});
 assert.equal(f2.kind,'detail');
 assert.match(f2.message,/无直链/);
 assert.match(f2.message,/可能为 HEVC\/H\.265 或 ByteVC2 编码；Mac\/Safari 通常可直解，其他浏览器可下载后本地播放/);
 assert.match(f2.message,/下载本集/);assert.match(f2.message,/重试/);
 const f3=describePlaybackFailure({code:4});
 assert.equal(f3.kind,'generic');
 assert.match(f3.message,/可能为 HEVC\/H\.265 或 ByteVC2 编码；Mac\/Safari 通常可直解，其他浏览器可下载后本地播放/);
 assert.match(f3.message,/下载本集/);assert.match(f3.message,/重试/);
 assert.doesNotMatch(f3.message,/一定能播/);
 const f4=describePlaybackFailure({code:4,precheck:{playable:false,codec:'bytevc2',detail:''}});
 assert.equal(f4.kind,'bvc2');assert.equal(f4.message,BVC2_PLAYBACK_NOTICE);
 // 必需文案逐字保留
 assert.equal(BVC2_PLAYBACK_NOTICE,'本集仅提供 ByteVC2（H.266/VVC）片源，浏览器无法直接解码；请点『下载本集』后使用本地播放器');
 assert.equal(PLAYBACK_FALLBACK_HINT,'片源可能为 HEVC/H.265 或 ByteVC2 编码；Mac/Safari 通常可直解，其他浏览器可下载后本地播放。');
 assert.match(PLAYBACK_HINT_TEXT,/片源多为 HEVC\/H\.265/);
 assert.match(PLAYBACK_HINT_TEXT,/ByteVC2（H\.266\/VVC）仅能下载/);
 assert.match(PLAYBACK_HINT_TEXT,/不保证一定能播/);
});

test('UI 静态回归：编码/错误提示、video_url 预检、真实下载文件名、无字面量「第N集.mp4」与无关占比',async()=>{
 const ui=await readFile(new URL('./ui-theater.js',import.meta.url),'utf8');
 // 文案与纯函数同源
 assert.ok(ui.includes(BVC2_PLAYBACK_NOTICE),'UI 应包含 BVC2 明确提示原文');
 assert.ok(ui.includes('片源多为 HEVC/H.265'),'UI 应包含播放器旁固定提示');
 assert.ok(ui.includes('不保证一定能播'),'UI 不应承诺一定能播');
 assert.ok(ui.includes('可能为 HEVC/H.265 或 ByteVC2 编码；Mac/Safari 通常可直解，其他浏览器可下载后本地播放'),'UI 失败兜底应含兼容性结论');
 assert.ok(ui.includes("call('video_url'"),'UI 应在选集后预检 video_url');
 assert.ok(ui.includes('片源 '),'UI 应在 #tgNowMeta 标注编码/清晰度');
 assert.ok(ui.includes("'bytevc1'")&&ui.includes("'hev1'")&&ui.includes("'HEVC'"),'UI 应把 bytevc1/hevc 归为 HEVC');
 assert.ok(ui.includes("'bytevc2'")&&ui.includes("'ByteVC2'"),'UI 应识别 ByteVC2');
 assert.ok(ui.includes('tgCodecNote')&&ui.includes('tgPlayRetry')&&ui.includes('tgPlayDownload'),'UI 应有固定提示、重试与下载本集引导');
 assert.ok(ui.includes('e.playRetry')&&ui.includes('e.playDownload'),'UI 应绑定重试与下载本集按钮');
 // 下载完成/失败提示使用任务真实 dir/files 与真实失败集号
 assert.ok(ui.includes('task.files')&&ui.includes('taskDirLabel')&&ui.includes('taskFailedIndexes'),'UI 应使用任务真实文件/目录与失败集号');
 assert.doesNotMatch(ui,/['"`]第N集\.mp4['"`]/,'UI 不应再使用字面量「第N集.mp4」');
 assert.doesNotMatch(ui,/该集片源可能暂不可用，或编码无法被浏览器直接解码。/,'旧笼统失败文案应移除');
 assert.ok(!ui.includes('占比'),'UI 不应出现“占比”等无关内容');
 // P2-12：弹幕统计口径措辞与报告统一为「弹幕接口统计」
 assert.ok(ui.includes('弹幕接口统计'),'UI 应使用「弹幕接口统计」口径');
 assert.ok(!ui.includes('平台弹幕统计'),'UI 不应再写「平台弹幕统计」');
 // 评论列表关键契约保留（2 页/100 条、缓存、与分集 comment_count 区分、加载更多/重试/离线/空态）
 assert.ok(ui.includes('loadComments')&&ui.includes('tgCmMore')&&ui.includes('tgCmRetry'),'UI 应保留评论列表加载/加载更多/重试');
 assert.ok(ui.includes('isOfflineBlocked')||ui.includes('页面离线'),'UI 应保留离线态提示');
 assert.ok(ui.includes('分集元数据「分集评论数'),'UI 应保留评论列表与分集 comment_count 的口径区分');
});
