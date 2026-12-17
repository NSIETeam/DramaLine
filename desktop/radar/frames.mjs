import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,readdir,readFile} from 'node:fs/promises';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
const FFMPEG=join(homedir(),'.local/bin/ffmpeg');

/** 播放时抽帧：按时间间隔截取关键画面，供研究笔记引用。 */
export async function extractFrames(bytes,{everySec=10,max=60,onStep=()=>{},format='mp4'}={}){
 const dir=await mkdtemp(join(tmpdir(),'radar-frames-'));
 try{
  const src=join(dir,'input.bin');await writeFile(src,bytes);
  const pattern=join(dir,'f-%04d.jpg');
  const proc=spawn(FFMPEG,['-nostdin','-v','error','-i',src,'-vf',`fps=1/${everySec}`,'-frames:v',String(max),'-q:v','4',pattern],{timeout:180000,killSignal:'SIGKILL'});
  let err='';proc.stderr.on('data',d=>err+=d);
  const [code]=await once(proc,'close');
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
