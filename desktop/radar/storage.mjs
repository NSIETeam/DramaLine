import {homedir} from 'node:os';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import {store} from './radar.mjs';
const root = process.platform==='darwin' ? join(homedir(),'Library','Application Support') : process.platform==='win32' ? process.env.LOCALAPPDATA || join(homedir(),'AppData','Local') : process.env.XDG_DATA_HOME || join(homedir(),'.local','share');
export const dir=process.env.RADAR_DATA || join(root,'HongguoRadar');
export function openStore(){mkdirSync(dir,{recursive:true,mode:0o700});return store(join(dir,'radar.sqlite'))}
