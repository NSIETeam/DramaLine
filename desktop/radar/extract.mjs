import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir,homedir} from 'node:os';
import {join,delimiter,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';

// 本机识别（FFmpeg 抽音频 + sherpa-onnx 中文识别）的可执行文件/模型探测。
// 路径优先级：显式 env（RADAR_FFMPEG / RADAR_SPEECH_PYTHON / RADAR_SPEECH_MODEL）
//  > 常见安装位置（~/.local/bin、/opt/homebrew/bin、/usr/local/bin、/usr/bin、PATH 等）
//  > 模型目录兼容 RADAR_DATA/models/zh-zipformer 与 /opt/radar-asr/model。
// 所有探测都只读文件系统，不触发子进程；便于单测与启动前预检。
export const SPEECH_PY=fileURLToPath(new URL('./speech.py',import.meta.url));
export const ENV_ERROR='本机识别环境未配置';

const COMMON_BIN=['/opt/radar-asr/bin','/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'];

function pathDirs(pathEnv,platform){
 return String(pathEnv||'').split(platform==='win32'?';':delimiter).map(x=>x.trim()).filter(Boolean);
}

function uniq(list){return [...new Set(list.filter(Boolean))]}

/**
 * 解析可执行文件：显式 env 优先（绝对路径要求存在；裸命令名按 PATH 解析），
 * 其次常见目录与 PATH。
 */
function pickBinary({envValue,names,extra,home,platform,exists,pathEnv,label='环境变量'}){
 const exe=names.map(n=>platform==='win32'?n+'.exe':n);
 const dirs=uniq([
  home?join(home,'.local','bin'):'',
  ...extra,
  ...COMMON_BIN,
  ...pathDirs(pathEnv,platform),
 ]);
 const candidates=dirs.flatMap(d=>exe.map(n=>join(d,n)));
 const raw=String(envValue||'').trim();
 if(raw){
  if(isAbsolute(raw)||raw.includes('/')||raw.includes('\\')){
   if(exists(raw))return {path:raw,from:'env'};
   return {path:null,from:'env',problem:`${label} 指向的路径不存在：${raw}`};
  }
  // 裸命令名（如 python3）：按 PATH 与常见目录解析
  for(const d of dirs){const p=join(d,raw);if(exists(p))return {path:p,from:'env'};}
  return {path:null,from:'env',problem:`${label} 指定的命令未在 PATH 中找到：${raw}`};
 }
 for(const p of candidates){if(exists(p))return {path:p,from:'auto'};}
 return {path:null,from:'auto'};
}

/** 模型目录必须同时含 model.int8.onnx 与 tokens.txt 才算可用。 */
function modelUsable(dir,exists){
 return !!dir&&exists(join(dir,'model.int8.onnx'))&&exists(join(dir,'tokens.txt'));
}

function modelCandidates({home,platform,env}){
 const list=[];
 if(platform==='darwin')list.push(join(home,'Library','Application Support','HongguoRadar','models','zh-zipformer'));
 if(platform==='win32')list.push(join(env.LOCALAPPDATA||join(home,'AppData','Local'),'HongguoRadar','models','zh-zipformer'));
 else list.push(join(env.XDG_DATA_HOME||join(home,'.local','share'),'HongguoRadar','models','zh-zipformer'));
 const data=String(env.RADAR_DATA||'').trim();
 if(data){
  list.push(join(data,'models','zh-zipformer'));
  list.push(join(data,'HongguoRadar','models','zh-zipformer'));
 }
 list.push('/opt/radar-asr/model','/opt/radar-asr/models/zh-zipformer');
 return uniq(list);
}

/**
 * 解析本机识别环境。纯函数式探测（可注入 env/home/platform/exists/PATH），不 spawn。
 * 返回 {ffmpeg,python,model,speechPy,ready,problem,problems,from}；
 * problem 为 null 表示三者齐备，否则是可直接展示给用户的中文短句。
 */
export function resolveExtractPaths({env=process.env,platform=process.platform,home=homedir(),exists=existsSync,pathEnv=env.PATH??env.Path??''}={}){
 const ffmpeg= pickBinary({envValue:env.RADAR_FFMPEG,label:'RADAR_FFMPEG',names:['ffmpeg'],extra:[],home,platform,exists,pathEnv});
 const python= pickBinary({
  envValue:env.RADAR_SPEECH_PYTHON,
  label:'RADAR_SPEECH_PYTHON',
  names:['python3','python'],
  // 本机已知的 sherpa-onnx 虚拟环境优先于系统 python3（系统 python 通常没有 sherpa_onnx）。
  extra:[
   platform==='win32'?'':'/opt/radar-asr/bin',
   join(home,'Desktop','项目','一键短剧流','.venv','bin'),
   join(home,'.venv','bin'),
  ].filter(Boolean),
  home,platform,exists,pathEnv,
 });
 const explicitModel=String(env.RADAR_SPEECH_MODEL||'').trim();
 let model=null,modelProblem=null;
 if(explicitModel){
  if(modelUsable(explicitModel,exists))model=explicitModel;
  else modelProblem=`RADAR_SPEECH_MODEL 指向的目录缺少 model.int8.onnx 或 tokens.txt：${explicitModel}`;
 }
 if(!model)for(const dir of modelCandidates({home,platform,env})){if(modelUsable(dir,exists)){model=dir;break;}}
 const problems=[];
 if(!ffmpeg.path)problems.push(ffmpeg.problem?`${ENV_ERROR}：未找到 ffmpeg（${ffmpeg.problem}）`:`${ENV_ERROR}：未找到 ffmpeg（可设置 RADAR_FFMPEG）`);
 if(!python.path)problems.push(python.problem?`${ENV_ERROR}：未找到语音识别 Python（${python.problem}）`:`${ENV_ERROR}：未找到语音识别 Python（可设置 RADAR_SPEECH_PYTHON）`);
 if(!model)problems.push(modelProblem?`${ENV_ERROR}：${modelProblem}`:`${ENV_ERROR}：未找到中文识别模型 zh-zipformer（可设置 RADAR_SPEECH_MODEL）`);
 return {ffmpeg:ffmpeg.path,python:python.path,model,speechPy:SPEECH_PY,ready:problems.length===0,problem:problems[0]??null,problems,
  from:{ffmpeg:ffmpeg.from,python:python.from,model:model?'auto':null}};
}

/** 统一跑一个子进程：兼容 spawn 失败（ENOENT）与超时，避免未处理的 error 事件或残留句柄。 */
function runProc(cmd,args,{timeout=180000,killSignal='SIGKILL'}={}){
 return new Promise((resolve,reject)=>{
  let proc;
  try{proc=spawn(cmd,args,{stdio:['ignore','pipe','pipe']})}catch(e){reject(e);return}
  let out='',err='',settled=false,timer=null;
  const cleanup=()=>{
   if(timer){clearTimeout(timer);timer=null}
   try{proc.stdout?.destroy()}catch{}
   try{proc.stderr?.destroy()}catch{}
  };
  const finish=(fn,v)=>{if(settled)return;settled=true;cleanup();fn(v)};
  proc.stdout?.on('data',d=>{out+=d});
  proc.stderr?.on('data',d=>{err+=d});
  proc.on('error',e=>{finish(reject,e);try{proc.kill(killSignal)}catch{}});
  proc.on('close',(code,signal)=>finish(resolve,{code,signal,stdout:out,stderr:err}));
  if(timeout>0){
   timer=setTimeout(()=>{
    try{proc.kill(killSignal)}catch{}
    finish(reject,Object.assign(Error('处理超时'),{code:'ETIMEDOUT'}));
   },timeout);
   timer.unref?.();
  }
 });
}

function missingFfmpeg(){return Error(`${ENV_ERROR}：未找到 ffmpeg（可设置 RADAR_FFMPEG）`)}
function missingPython(){return Error(`${ENV_ERROR}：未找到语音识别 Python（可设置 RADAR_SPEECH_PYTHON）`)}

/** Decode any supported local/authorized media to 16 kHz mono PCM WAV. */
export async function decodeAudio(bytes,format='mp4',opts={}){
 const ffmpeg=opts.ffmpeg??resolveExtractPaths().ffmpeg;
 if(!ffmpeg)throw missingFfmpeg();
 const dir=await mkdtemp(join(tmpdir(),'radar-extract-'));
 try{
  const src=join(dir,'input.bin'),wav=join(dir,'audio.wav');
  await writeFile(src,bytes);
  let res;
  try{
   res=await runProc(ffmpeg,['-nostdin','-v','error','-i',src,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],{timeout:240000});
  }catch(e){
   if(e?.code==='ENOENT')throw missingFfmpeg();
   throw Error('音频提取失败：'+(e?.message||'FFmpeg 无法启动'));
  }
  if(res.code!==0)throw Error('音频提取失败：'+(res.stderr.slice(0,120)||'FFmpeg 退出码 '+res.code));
  return {wav,dir};
 }catch(e){await rm(dir,{recursive:true,force:true}).catch(()=>{});throw e}
}

/** Local sherpa-onnx speech for one window; returns [{startMs,endMs,text}] (times relative to window). */
export async function transcribeWindow(wavFile,{python=null,model=null,timeout=180000}={}){
 const cfg=resolveExtractPaths();
 const m=model??cfg.model;
 if(!m)throw Error('未安装本机中文识别模型（可设置 RADAR_SPEECH_MODEL）');
 const py=python??cfg.python;
 if(!py)throw missingPython();
 let res;
 try{
  res=await runProc(py,[SPEECH_PY,m,wavFile],{timeout});
 }catch(e){
  if(e?.code==='ENOENT')throw missingPython();
  throw Error('本机识别失败：'+(e?.message||'Python 无法启动'));
 }
 if(res.code!==0)throw Error('本机识别失败：'+(res.stderr.slice(0,160)||'退出码 '+res.code));
 let segs;
 try{segs=JSON.parse(res.stdout||'[]')}catch{throw Error('本机识别返回了无法解析的结果')}
 return Array.isArray(segs)?segs:[];
}

/**
 * 解析 RIFF/WAVE：ffmpeg 写出的 wav 可能带 LIST/INFO 等附加块，data 不一定从 44 字节开始。
 * 返回 PCM 数据本体与格式；固定按 chunk 遍历，找不到 data 或缺 fmt 时抛出可读错误。
 */
export function parseWav(buf){
 if(!Buffer.isBuffer(buf)||buf.length<12||buf.toString('ascii',0,4)!=='RIFF'||buf.toString('ascii',8,12)!=='WAVE')throw Error('音频解码结果不符合识别要求');
 let off=12,fmt=null,data=null;
 while(off+8<=buf.length){
  const id=buf.toString('ascii',off,off+4);
  const size=buf.readUInt32LE(off+4);
  const body=off+8;
  if(id==='fmt '&&body+16<=buf.length){
   fmt={format:buf.readUInt16LE(body),channels:buf.readUInt16LE(body+2),rate:buf.readUInt32LE(body+4),byteRate:buf.readUInt32LE(body+8),blockAlign:buf.readUInt16LE(body+12),bits:buf.readUInt16LE(body+14)};
  }else if(id==='data'){
   const len=Math.min(size,buf.length-body);
   data=buf.subarray(body,body+len);
   break;
  }
  off=body+size+(size%2);
 }
 if(!fmt||!data)throw Error('音频解码结果不符合识别要求');
 if(fmt.format!==1||fmt.channels!==1||fmt.rate!==16000||fmt.bits!==16||fmt.blockAlign!==2)throw Error('音频解码结果不符合识别要求');
 return {channels:fmt.channels,rate:fmt.rate,bits:fmt.bits,blockAlign:fmt.blockAlign,data};
}

/** 生成标准 44 字节 WAV 头（只含 fmt + data，不含 LIST 等附加块），供分段识别使用。 */
export function wavHeader(dataLen,{channels=1,rate=16000,bits=16}={}){
 const b=Buffer.alloc(44);
 const blockAlign=channels*bits/8;
 b.write('RIFF',0,'ascii');b.writeUInt32LE(36+dataLen,4);b.write('WAVE',8,'ascii');
 b.write('fmt ',12,'ascii');b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(channels,22);
 b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*blockAlign,28);b.writeUInt16LE(blockAlign,32);b.writeUInt16LE(bits,34);
 b.write('data',36,'ascii');b.writeUInt32LE(dataLen,40);
 return b;
}

/** Split a WAV into `windowSec` windows and transcribe sequentially, emitting each
 *  completed segment so callers can show the script while the media is still playing. */
export async function extractLive(bytes,{windowSec=30,onSegment=()=>{},onStep=()=>{},engine='local',format='mp4',python=null,ffmpeg=null,model=null}={}){
 // 预检：先给出可读的中文错误，避免下载/抽音频进行到一半才失败。
 const cfg=resolveExtractPaths();
 if(!ffmpeg&&!cfg.ffmpeg)throw missingFfmpeg();
 if(!python&&!cfg.python)throw missingPython();
 if(!model&&!cfg.model)throw Error('未安装本机中文识别模型（可设置 RADAR_SPEECH_MODEL）');
 const {wav,dir}=await decodeAudio(bytes,format,{ffmpeg:ffmpeg??cfg.ffmpeg});
 try{
  // 注意：ffmpeg 产出的 wav 常带 LIST/INFO 块，data 不一定在 44 字节处；必须按 chunk 解析，
  // 并给每个窗口写干净的标准 44 字节头，否则第 2 个窗口起 wave.open 会因 seek 越界失败。
  const {rate,blockAlign:block,data}=parseWav(await readFile(wav));
  const win=Math.round(rate*windowSec)*block,total=Math.ceil(data.length/win);
  if(!data.length)throw Error('音频解码结果不符合识别要求');
  if(total>120)throw Error('素材过长，请截取后处理');
  onStep('分段识别',`${total} 段 · ${windowSec} 秒/段`);
  for(let i=0;i<total;i++){
   const part=data.subarray(i*win,Math.min((i+1)*win,data.length));
   const tmp=join(dir,`w${i}.wav`);await writeFile(tmp,Buffer.concat([wavHeader(part.length,{channels:1,rate,bits:16}),part]));
   const segs=await transcribeWindow(tmp,{python:python??cfg.python,model:model??cfg.model});
   for(const s of segs){const seg={startMs:i*windowSec*1000+Math.round(s.startMs||0),endMs:i*windowSec*1000+Math.round(s.endMs||0),text:String(s.text||'').trim()};if(seg.text){await onSegment(seg)}}
   onStep('分段识别',`${i+1}/${total} 段已出稿`);
  }
  return true;
 }finally{await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
