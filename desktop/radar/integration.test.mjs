import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,chmod,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {store,day} from './radar.mjs';

test('打包接口：首屏自动预测、跨会话批注、报告和章节检查', {timeout:20000},async()=>{
 const db=await mkdtemp(join(tmpdir(),'radar-team-')),s=store(join(db,'radar.sqlite'));
 const today=day(new Date().toISOString());
 for(let i=14;i>0;i--)s.add(new Date(Date.parse(today)-86400000*i).toISOString(),[{id:'test',heat:150-i,title:'示例',topic:'奇幻'}]);s.db.close();
 // 媒体文件位于数据目录，用于验证 /api/media 的 Range 解析。
 const MEDIA='00000000-0000-4000-8000-000000000000.mp4';
 const mediaBytes=Buffer.alloc(1000);for(let i=0;i<mediaBytes.length;i++)mediaBytes[i]=i%251;
 await writeFile(join(db,MEDIA),mediaBytes);
 // 故意放松已存在目录与 DB 的权限，验证服务启动后 storage.openStore 收紧为 0700 / 0600。
 await chmod(db,0o755);await chmod(join(db,'radar.sqlite'),0o644);
 const p=spawn(process.env.TEST_NODE||process.execPath,['server.mjs','--child'],{cwd:process.env.TEST_ROOT||process.cwd(),env:{...process.env,RADAR_DATA:db,RADAR_PORT:'0'},stdio:['pipe','pipe','inherit']});
 try{
  const origin=(await once(p.stdout,'data'))[0].toString().trim();
  const api=async(path,body,status=200)=>{const response=await fetch(origin+'/api/'+path,body===undefined?{}:{method:'POST',headers:{origin},body:typeof body==='string'?body:JSON.stringify(body)});assert.equal(response.status,status,path);return response.json()};
  const first=await api('forecast');assert.equal(first.pending.length,1);assert.equal(first.pending[0].basis.points.length,14);assert.equal((await api('forecastSync',{})).sync.issued,0);
  assert.equal((await api('check/rules')).rules.length,13);assert.ok((await api('check/rules')).rules.some(r=>r.rule==='LIMIT'));assert.equal((await api('check',{text:''})).blocking[0].rule,'B1');
  const r=await api('analyze?offline=1&name=review.srt','1\n00:00:00,000 --> 00:00:02,000\n待定');const report=await api('check',{kind:'report',id:r.id});assert.equal(report.stats.lines,1);assert.ok(report.warnings.some(x=>x.rule==='W3'));
  const book=await api('bookImport?name=sample.txt','第一章 下雨\n林晚说：“走。”');await api('bookChapter?read=1&id='+book.id);const checked=await api('check',{kind:'book',id:book.id,n:0,band:'draft'});assert.ok(checked.warnings.some(x=>x.rule==='W7'));
  const note=await api('note',{targetKind:'report',targetId:r.id,text:'再核实',anchor:'第1场'});assert.equal((await api('library')).items.find(x=>x.id===r.id).notes,1);assert.equal((await api('notes?target='+r.id)).notes[0].anchor,'第1场');await api('noteDelete',{id:note.id});assert.equal((await api('notes?target='+r.id)).notes.length,0);
  await api('fanqieText?id=123456789&start=0&count=1',{},400);await api('fanqieText?offline=1&authorized=1&id=123456789&start=0&count=1',{},400);

  // /api/media：后缀 Range（bytes=-500）取末尾 500 字节，不再误当 0-500；越界/逆序 416。
  const media=async(range)=>{const res=await fetch(origin+'/api/media?file='+MEDIA,range?{headers:{Range:range}}:{});return {status:res.status,headers:res.headers,buf:Buffer.from(await res.arrayBuffer())}};
  const full=await media();assert.equal(full.status,200);assert.equal(full.headers.get('accept-ranges'),'bytes');assert.equal(full.headers.get('content-length'),'1000');assert.deepEqual(full.buf,mediaBytes);
  const suffix=await media('bytes=-500');assert.equal(suffix.status,206);assert.equal(suffix.headers.get('content-range'),'bytes 500-999/1000');assert.equal(suffix.headers.get('content-length'),'500');assert.deepEqual(suffix.buf,mediaBytes.subarray(500));
  const suffixLong=await media('bytes=-5000');assert.equal(suffixLong.status,206);assert.equal(suffixLong.headers.get('content-range'),'bytes 0-999/1000');assert.deepEqual(suffixLong.buf,mediaBytes);
  const open=await media('bytes=900-');assert.equal(open.status,206);assert.equal(open.headers.get('content-range'),'bytes 900-999/1000');assert.deepEqual(open.buf,mediaBytes.subarray(900));
  const head=await media('bytes=0-99');assert.equal(head.status,206);assert.equal(head.headers.get('content-range'),'bytes 0-99/1000');assert.deepEqual(head.buf,mediaBytes.subarray(0,100));
  const clamped=await media('bytes=0-99999');assert.equal(clamped.status,206);assert.equal(clamped.headers.get('content-range'),'bytes 0-999/1000');assert.deepEqual(clamped.buf,mediaBytes);
  for(const range of ['bytes=1000-','bytes=5-3','bytes=0-1,3-4','bytes=-0','bytes=-','bytes=abc','bytes=999999999999999999999-']){
   const res=await fetch(origin+'/api/media?file='+MEDIA,{headers:{Range:range}});assert.equal(res.status,416,range);assert.equal(res.headers.get('content-range'),'bytes */1000',range);await res.arrayBuffer();
  }

  // /api/series：未缓存的未知剧集返回 400 中文提示，而不是 503 通用错误。
  const missingSeries=await fetch(origin+'/api/series?id=00000000-0000-4000-8000-000000000000&offline=1');
  assert.equal(missingSeries.status,400);
  assert.equal((await missingSeries.json()).error,'请先搜索剧名');

  // storage.mjs：已存在数据目录收紧为 0700；DB 及 WAL/SHM 为 0600（只改权限，不改数据）。
  if(process.platform!=='win32'){
   assert.equal((await stat(db)).mode&0o777,0o700,'data dir 0700');
   assert.equal((await stat(join(db,'radar.sqlite'))).mode&0o777,0o600,'db 0600');
   for(const name of ['radar.sqlite-wal','radar.sqlite-shm']){
    const info=await stat(join(db,name)).catch(()=>null);
    assert.ok(info,name+' 应存在（WAL 模式）');
    assert.equal(info.mode&0o777,0o600,name+' 0600');
   }
  }
  // 确认数据仍可读：状态接口与数据库内容未因权限调整损坏。
  assert.equal((await api('state')).days,14);
 }finally{p.stdin.end();if(p.exitCode===null)await once(p,'exit')}
});
