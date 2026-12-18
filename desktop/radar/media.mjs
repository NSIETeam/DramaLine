import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIPv4} from 'node:net';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
export const limit=250*1024*1024;
export function publicIP(ip){
 if(!isIPv4(ip))return false;
 const [a,b,c]=ip.split('.').map(Number);
 return !([0,10,127].includes(a)||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===100&&b>=64&&b<=127||a===192&&[0,88,168].includes(b)||a===198&&[18,19,51].includes(b)||a===203&&b===0&&c===113);
}
export async function download(raw,dir){
 const buf=await publicFile(raw,limit);
 if(buf.toString('ascii',4,8)!=='ftyp'||buf.includes(Buffer.from('pssh'))||buf.includes(Buffer.from('encv')))throw Error('仅接收可直接处理的未加密 MP4');
 const file=randomUUID()+'.mp4';await writeFile(join(dir,file),buf,{flag:'wx',mode:0o600});return {file,name:file};
}
export async function publicFile(raw,limit){
 const u=new URL(raw);if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.hostname.includes(':'))throw Error('仅支持公网 HTTPS 视频直链');
 const {address}=await lookup(u.hostname,{family:4});if(!publicIP(address))throw Error('仅支持公网地址');
 const res=await new Promise((resolve,reject)=>https.get(u,{agent:false,family:4,lookup:(_,opt,cb)=>cb(null,address,4),signal:AbortSignal.timeout(120000)},resolve).on('error',reject));
 if(res.statusCode!==200||Number(res.headers['content-length'])>limit){res.destroy();throw Error('请提供无需登录和跳转的 MP4 直链，最大 250 MiB')}
 const chunks=[];let size=0;for await(const b of res){size+=b.length;if(size>limit)throw Error('视频超出 250 MiB');chunks.push(b)}
 return Buffer.concat(chunks);
}
