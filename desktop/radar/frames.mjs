import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {resolveExtractPaths} from './extract.mjs';

function ffmpegNotFound(){return Error('本机识别环境未配置：未找到 ffmpeg（可设置 RADAR_FFMPEG 或安装到 PATH/常见目录）')}

/** 抽帧复用「本机识别环境」的 ffmpeg 探测（RADAR_FFMPEG > 常见目录 > PATH），不再硬编码 ~/.local/bin。 */
function ffmpegPath(){
 const cfg=resolveExtractPaths();
 if(!cfg.ffmpeg)throw Error(cfg.problem||ffmpegNotFound().message);
 return cfg.ffmpeg;
}

/** 播放时抽帧：按时间间隔截取关键画面，供研究笔记引用。 */
export async function extractFrames(bytes,{everySec=10,max=60,onStep=()=>{},format='mp4',ffmpeg=null}={}){
 const bin=ffmpeg||ffmpegPath();
 const dir=await mkdtemp(join(tmpdir(),'radar-frames-'));
 try{
  const src=join(dir,'input.bin');await writeFile(src,bytes);
  const pattern=join(dir,'f-%04d.jpg');
  // 不依赖 spawn 的 timeout 选项：它有已知问题——命令不存在（ENOENT）时会遗留计时器，使进程不退出。
  const proc=spawn(bin,['-nostdin','-v','error','-i',src,'-vf',`fps=1/${everySec}`,'-frames:v',String(max),'-q:v','4',pattern]);
  let err='';
  const done=new Promise((resolve,reject)=>{
   let settled=false;let timer=null;
   const finish=(fn,v)=>{if(settled)return;settled=true;if(timer)clearTimeout(timer);fn(v)};
   timer=setTimeout(()=>{try{proc.kill('SIGKILL')}catch{}finish(reject,Error('抽帧超时'))},180000);
   timer.unref?.();
   proc.stderr.on('data',d=>err+=d);
   proc.on('error',e=>finish(reject,e));
   proc.on('close',(code,signal)=>finish(resolve,{code,signal}));
  });
  let code;
  try{({code}=await done)}catch(e){
   if(e?.code==='ENOENT')throw ffmpegNotFound();
   throw Error('抽帧失败：'+((e?.message??'').slice(0,120)||'无法启动 FFmpeg'));
  }
  if(code!==0)throw Error('抽帧失败：'+(err.slice(0,120)||'FFmpeg 退出码 '+code));
  const names=(await readdir(dir)).filter(x=>x.endsWith('.jpg')).sort();
  const frames=[];
  for(const [i,name] of names.entries()){
   const img=await readFile(join(dir,name));
   frames.push({index:i,timeMs:Math.round(i*everySec*1000),jpeg:Buffer.from(img).toString('base64')});
  }
  onStep('抽帧完成',`${frames.length} 张 · ${everySec} 秒/张`);
  return frames;
 }finally{await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
