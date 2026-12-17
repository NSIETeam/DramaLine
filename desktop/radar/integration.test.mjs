import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {store,day} from './radar.mjs';

test('打包接口：首屏自动预测、跨会话批注、报告和章节检查', {timeout:20000},async()=>{
 const db=await mkdtemp(join(tmpdir(),'radar-team-')),s=store(join(db,'radar.sqlite'));
 const today=day(new Date().toISOString());
 for(let i=14;i>0;i--)s.add(new Date(Date.parse(today)-86400000*i).toISOString(),[{id:'test',heat:150-i,title:'示例',topic:'奇幻'}]);s.db.close();
 const p=spawn(process.env.TEST_NODE||process.execPath,['server.mjs','--child'],{cwd:process.env.TEST_ROOT||process.cwd(),env:{...process.env,RADAR_DATA:db,RADAR_PORT:'0'},stdio:['pipe','pipe','inherit']});
 try{
  const origin=(await once(p.stdout,'data'))[0].toString().trim();
  const api=async(path,body,status=200)=>{const response=await fetch(origin+'/api/'+path,body===undefined?{}:{method:'POST',headers:{origin},body:typeof body==='string'?body:JSON.stringify(body)});assert.equal(response.status,status,path);return response.json()};
  const first=await api('forecast');assert.equal(first.pending.length,1);assert.equal(first.pending[0].basis.points.length,14);assert.equal((await api('forecastSync',{})).sync.issued,0);
  assert.equal((await api('check/rules')).rules.length,12);assert.equal((await api('check',{text:''})).blocking[0].rule,'B1');
  const r=await api('analyze?offline=1&name=review.srt','1\n00:00:00,000 --> 00:00:02,000\n待定');const report=await api('check',{kind:'report',id:r.id});assert.equal(report.stats.lines,1);assert.ok(report.warnings.some(x=>x.rule==='W3'));
  const book=await api('bookImport?name=sample.txt','第一章 下雨\n林晚说：“走。”');await api('bookChapter?read=1&id='+book.id);const checked=await api('check',{kind:'book',id:book.id,n:0,band:'draft'});assert.ok(checked.warnings.some(x=>x.rule==='W7'));
  const note=await api('note',{targetKind:'report',targetId:r.id,text:'再核实',anchor:'第1场'});assert.equal((await api('library')).items.find(x=>x.id===r.id).notes,1);assert.equal((await api('notes?target='+r.id)).notes[0].anchor,'第1场');await api('noteDelete',{id:note.id});assert.equal((await api('notes?target='+r.id)).notes.length,0);
  await api('fanqieText?id=123456789&start=0&count=1',{},400);await api('fanqieText?offline=1&authorized=1&id=123456789&start=0&count=1',{},400);
 }finally{p.stdin.end();if(p.exitCode===null)await once(p,'exit')}
});
