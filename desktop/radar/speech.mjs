import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
const FFMPEG=join(homedir(),'.local/bin/ffmpeg');
const PYTHON=process.env.RADAR_SPEECH_PYTHON||'python3';
const MODEL=process.env.RADAR_SPEECH_MODEL||join(homedir(),'Library/Application Support/HongguoRadar/models/zh-zipformer');
const SCRIPT=new URL('./speech.py',import.meta.url).pathname;

async function toWav(bytes){
 const dir=await mkdtemp(join(tmpdir(),'radar-speech-'));
 try{
  const input=join(dir,'input.bin'),wav=join(dir,'audio.wav');
  await writeFile(input,bytes);
  await run(FFMPEG,['-nostdin','-v','error','-i',input,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],{timeout:240000});
  return {wav,dir};
 }catch{await rm(dir,{recursive:true,force:true});throw Error('音频提取失败，请检查 FFmpeg 与音轨。')}
}

export async function transcribeLocal(bytes,{onStep=()=>{},timeout=600000}={}){
 onStep('提取音频','本机 FFmpeg · 16kHz 单声道');
 const {wav,dir}=await toWav(bytes);
 try{
  onStep('调用本机识别','zh-zipformer · 仅本机处理');
  const proc=spawn(PYTHON,[SCRIPT,MODEL,wav],{stdio:['ignore','pipe','pipe'],timeout,killSignal:'SIGKILL'});
  let out='',err='';
  proc.stdout.on('data',d=>out+=d);proc.stderr.on('data',d=>err+=d);
  const [code]=await once(proc,'close');
  if(code!==0)throw Error('本机识别失败：'+(err.slice(0,120)||'退出码 '+code));
  const segments=JSON.parse(out||'[]');
  if(!Array.isArray(segments)||!segments.length)throw Error('本机识别未返回片段');
  onStep('识别完成',`${segments.length} 段`);
  return segments.map(s=>({startMs:Math.round(s.startMs),endMs:Math.round(s.endMs),text:String(s.text||'').trim()})).filter(s=>s.text);
 }finally{await rm(dir,{recursive:true,force:true})}
}
