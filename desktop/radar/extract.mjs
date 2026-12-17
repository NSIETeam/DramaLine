import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
const FFMPEG=join(homedir(),'.local/bin/ffmpeg');
const SPEECH_PY=fileURLToPath(new URL('./speech.py',import.meta.url));
const MODELS=['Library/Application Support/HongguoRadar/models/zh-zipformer'].map(p=>join(homedir(),p));

/** Decode any supported local/authorized media to 16 kHz mono PCM WAV. */
export async function decodeAudio(bytes,format='mp4'){
 const dir=await mkdtemp(join(tmpdir(),'radar-extract-'));
 try{
  const src=join(dir,'input.bin'),wav=join(dir,'audio.wav');
  await writeFile(src,bytes);
  const proc=spawn(FFMPEG,['-nostdin','-v','error','-i',src,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],{timeout:240000,killSignal:'SIGKILL'});
  let err='';proc.stderr.on('data',d=>err+=d);
  const [code]=await once(proc,'close');
  if(code!==0)throw Error('音频提取失败：'+(err.slice(0,120)||'FFmpeg 退出码 '+code));
  return {wav,dir};
 }catch(e){await rm(dir,{recursive:true,force:true}).catch(()=>{});throw e}
}

function modelDir(){return MODELS.find(p=>existsSync(join(p,'model.int8.onnx'))&&existsSync(join(p,'tokens.txt')))??null}

/** Local sherpa-onnx speech for one window; returns [{startMs,endMs,text}] (times relative to window). */
const DEFAULT_PY=process.env.RADAR_SPEECH_PYTHON||'python3';
export async function transcribeWindow(wavFile,{python=DEFAULT_PY,model=null,timeout=180000}={}){
 const m=model??modelDir();if(!m)throw Error('未安装本机中文识别模型');
 const proc=spawn(python,[SPEECH_PY,m,wavFile],{stdio:['ignore','pipe','pipe'],timeout,killSignal:'SIGKILL'});
 let out='',err='';proc.stdout.on('data',d=>out+=d);proc.stderr.on('data',d=>err+=d);
 const [code]=await once(proc,'close');
 if(code!==0)throw Error('本机识别失败：'+(err.slice(0,160)||'退出码 '+code));
 const segs=JSON.parse(out||'[]');return Array.isArray(segs)?segs:[];
}

/** Split a WAV into `windowSec` windows and transcribe sequentially, emitting each
 *  completed segment so callers can show the script while the media is still playing. */
export async function extractLive(bytes,{windowSec=30,onSegment=()=>{},onStep=()=>{},engine='local',format='mp4',python=DEFAULT_PY}={}){
 const {wav,dir}=await decodeAudio(bytes,format);
 try{
  const pcm=await readFile(wav);const channels=pcm.readUInt16LE(22),rate=pcm.readUInt32LE(24),bits=pcm.readUInt16LE(34),block=pcm.readUInt16LE(32);
  if(channels!==1||rate!==16000||bits!==16)throw Error('音频解码结果不符合识别要求');
  const data=pcm.subarray(44),win=Math.round(rate*windowSec)*block,total=Math.ceil(data.length/win);
  if(total>120)throw Error('素材过长，请截取后处理');
  onStep('分段识别',`${total} 段 · ${windowSec} 秒/段`);
  for(let i=0;i<total;i++){
   const part=data.subarray(i*win,Math.min((i+1)*win,data.length));
   const tmp=join(dir,`w${i}.wav`);await writeFile(tmp,Buffer.concat([pcm.subarray(0,44),part]));
   const segs=await transcribeWindow(tmp,{python});
   for(const s of segs){const seg={startMs:i*windowSec*1000+Math.round(s.startMs||0),endMs:i*windowSec*1000+Math.round(s.endMs||0),text:String(s.text||'').trim()};if(seg.text){await onSegment(seg)}}
   onStep('分段识别',`${i+1}/${total} 段已出稿`);
  }
  return true;
 }finally{await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
