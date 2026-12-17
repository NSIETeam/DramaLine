import {homedir} from 'node:os';
import {join} from 'node:path';
import {mkdirSync,chmodSync} from 'node:fs';
import {store} from './radar.mjs';
const root = process.platform==='darwin' ? join(homedir(),'Library','Application Support') : process.platform==='win32' ? process.env.LOCALAPPDATA || join(homedir(),'AppData','Local') : process.env.XDG_DATA_HOME || join(homedir(),'.local','share');
export const dir=process.env.RADAR_DATA || join(root,'HongguoRadar');

// 只收紧权限，不改内容：数据目录 0700（含已存在目录，mkdir 的 mode 不会修改旧目录），
// radar.sqlite 及 WAL/SHM 0600。Windows/不支持权限位的文件系统不因此阻断启动。
function tighten(path,mode){
 try{chmodSync(path,mode)}catch(e){
  if(e?.code==='ENOENT')return;
  if(process.platform==='win32'||e?.code==='ENOTSUP'||e?.code==='EOPNOTSUPP')return;
  throw e;
 }
}

const DB_FILES=['radar.sqlite','radar.sqlite-wal','radar.sqlite-shm'];
export function openStore(){
 mkdirSync(dir,{recursive:true,mode:0o700});
 tighten(dir,0o700);
 // 先收紧已存在的 DB/WAL/SHM，再打开；打开后新建的文件也补收紧。
 for(const f of DB_FILES)tighten(join(dir,f),0o600);
 const s=store(join(dir,'radar.sqlite'));
 for(const f of DB_FILES)tighten(join(dir,f),0o600);
 return s;
}
