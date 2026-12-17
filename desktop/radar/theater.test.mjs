// theater.test.mjs — 红果剧场纯逻辑与本机识别环境探测测试（node:test，全部离线）。
// 运行：cd 红果研究台 && ../radar-toolchain/node --test theater.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {join, resolve, isAbsolute, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp, rm} from 'node:fs/promises';

import {
 normalizeSeriesItem,normalizeSearch,normalizeRank,normalizeEpisodes,normalizeTask,
 planParseRange,buildPeaks,buildEpisodeReport,buildSrt,formatTimecode,formatClock,
 mapExtractFailure,collectDanmaku,sanitizeDirName,episodeFilePath,
 appReusable,buildHgwebSpawnSpec,buildHgwebEnv,createTheater,
} from './theater.mjs';
import {
 resolveExtractPaths,decodeAudio,parseWav,wavHeader,ENV_ERROR,SPEECH_PY,
} from './extract.mjs';
import {checkScript} from './check.mjs';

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

 const partial=normalizeTask({task:{id:'dl_2',series_id:'7716',total:3,done:2,status:'done',failed:[{index:2,error:'网络超时',retries:1}]}});
 assert.equal(partial.status,'done');
 assert.deepEqual(partial.failed,[{index:2,error:'网络超时',retries:1}]);
 assert.match(partial.error,/第 2 集下载失败/);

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

test('buildEpisodeReport：标题/来源/口径/峰值表/逐段弹幕/未匹配/时间轴格式',()=>{
 const r=buildEpisodeReport({title:'闪婚老公动了心',ep:1,segments:SEGMENTS,danmaku:DANMAKU,commentCount:1680,danmakuTotal:474,partial:true,generatedAt:'2026-12-17T12:00:00.000Z'});
 assert.equal(r.title,'红果剧场：闪婚老公动了心 第1集');
 assert.equal(r.segmentCount,4);
 assert.equal(r.danmakuCount,6);
 assert.equal(r.orphanCount,1); // 64000 不在任何片段
 const md=r.markdown;
 assert.match(md,/^# 红果剧场：闪婚老公动了心 第1集\n/);
 assert.match(md,/来源：红果剧场（公开播放下载）· 本机转写；非原始拍摄剧本/);
 assert.match(md,/## 弹幕共振峰值（10 秒桶）/);
 assert.match(md,/\| 00:00–00:10 \| 2 \| 为张旋而来\[鼓掌\]；云云好看 \|/);
 assert.match(md,/\| 00:30–00:40 \| 2 \| 名场面；又刷到了 \|/);
 assert.match(md,/## 口径说明/);
 assert.match(md,/不是原始拍摄剧本/);
 assert.match(md,/openhongguo 匿名弹幕接口/);
 assert.match(md,/最多取 4 页 \/ 约 360 条/);
 assert.match(md,/样本不完整/);
 assert.match(md,/弹幕接口统计 474 条/);
 assert.match(md,/本集评论数 1680 条/);
 assert.match(md,/平台本集评论数为 1680 条（分集元数据 comment_count，评论口径）/);
 // 时间轴：台词 + 片段内弹幕；d5(64000) 未匹配
 assert.match(md,/- 00:00:00,000 --> 00:00:04,000：你终于来了\n  - 弹幕 00:00:01,307：为张旋而来\[鼓掌\]（赞 6）/);
 assert.match(md,/- 00:00:04,000 --> 00:00:10,000：我等了你三年\n  - 弹幕 00:00:08,585：云云好看/);
 assert.match(md,/- 00:00:18,000 --> 00:00:20,000：别走\n  - 弹幕 00:00:19,000：这里太甜了（赞 3）/);
 assert.match(md,/- 00:00:30,000 --> 00:00:33,000：我送你\n  - 弹幕 00:00:31,000：名场面（赞 9）\n  - 弹幕 00:00:31,500：又刷到了（赞 2）/);
 assert.match(md,/## 未匹配片段的弹幕\n\n- 弹幕 00:01:04,000：刷到这里了（赞 1）/);
 // 弹幕不进入 SRT
 const srt=r.srt;
 assert.match(srt,/^1\n00:00:00,000 --> 00:00:04,000\n你终于来了\n\n2\n00:00:04,000 --> 00:00:10,000\n我等了你三年\n\n3\n00:00:18,000 --> 00:00:20,000\n别走\n\n4\n00:00:30,000 --> 00:00:33,000\n我送你\n$/);
 assert.doesNotMatch(srt,/云云好看|名场面/);
 // 无台词无弹幕的边界
 const empty=buildEpisodeReport({title:'空剧',ep:2,segments:[],danmaku:[]});
 assert.match(empty.markdown,/未识别到台词/);
 assert.match(empty.markdown,/未采到带时间码的弹幕样本/);
 assert.equal(empty.srt,'');
 assert.equal(empty.title,'红果剧场：空剧 第2集');
});

test('报告与 check.mjs 口径兼容：时间轴可被拆剧报告检查解析，弹幕行不计入台词',()=>{
 const r=buildEpisodeReport({title:'测试剧',ep:3,segments:SEGMENTS,danmaku:DANMAKU});
 // 与 server.mjs /api/check 的 report 分支相同的抽取方式
 const text=r.markdown.split('## 时间轴\n').at(-1).split('## 未匹配片段的弹幕')[0].split('\n').map(v=>/^\s+- 弹幕 /.test(v)?'':v).join('\n');
 const res=checkScript(text);
 assert.equal(res.blocking.length,0);
 assert.deepEqual(res.stats.scenes,0);
 assert.equal(res.stats.lines,4);
 assert.equal(res.stats.dialogueChars,[...'你终于来了'].length+[...'我等了你三年'].length+[...'别走'].length+[...'我送你'].length);
 assert.equal(res.stats.dialogueChars,5+6+2+3);
 // 片段内弹幕不应被当成台词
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
   assert.match(badEp.calls.failed[0].m,/series_id 格式不正确/);

   const badParse=fakeCtx({method:'POST',path:'/api/theater/parse',body:{series_id:'7716027118269778969',start:3,end:2}});
   assert.equal(await t.handle(badParse.ctx),true);
   assert.match(badParse.calls.failed[0].m,/结束集号不能小于起始集号/);

   const badImg=fakeCtx({path:'/api/theater/img',query:'u='});
   assert.equal(await t.handle(badImg.ctx),true);
   assert.match(badImg.calls.failed[0].m,/缺少图片地址/);

   // 未知子路径 / 方法不对
   const unknown=fakeCtx({path:'/api/theater/nope'});
   assert.equal(await t.handle(unknown.ctx),true);
   assert.deepEqual(unknown.calls.failed[0],{m:'未找到',st:404});
   const wrongMethod=fakeCtx({method:'POST',path:'/api/theater/search'});
   assert.equal(await t.handle(wrongMethod.ctx),true);
   assert.deepEqual(wrongMethod.calls.failed[0],{m:'方法不匹配',st:405});

   // job 查询读共享存储；未知 id 返回 status:unknown
   const jobCtx=fakeCtx({path:'/api/theater/job',query:'id=nope'});
   assert.equal(await t.handle(jobCtx.ctx),true);
   assert.deepEqual(jobCtx.calls.sent[0],{id:'nope',status:'unknown',steps:[],reportIds:[]});
  }finally{await t.stop()}
 }finally{await rm(dir,{recursive:true,force:true})}
});
