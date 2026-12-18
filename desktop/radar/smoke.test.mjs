import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {store} from './radar.mjs';

test('冷启动、离线日内曲线、未授权拦截、字幕导出和重启恢复', {timeout:30000}, async()=>{
 const data=await mkdtemp(join(tmpdir(),'radar-smoke-'));
 const s=store(join(data,'radar.sqlite'));const rows=Array.from({length:30},(_,n)=>({title:`样本${n}`,id:`${n}`,heat:n+1,topic:'测试'}));
 s.add('2026-01-01T00:00:00Z',rows);rows[29].heat=60;s.add('2026-01-01T04:00:00Z',rows);s.db.close();
 for(const pass of [0,1]){
  const p=spawn(process.env.TEST_NODE||process.execPath,['server.mjs','--child'],{cwd:process.env.TEST_ROOT||process.cwd(),env:{...process.env,RADAR_PORT:'0',RADAR_DATA:data},stdio:['pipe','pipe','inherit']});
  try{
   const rl=createInterface({input:p.stdout});const [origin]=await once(rl,'line',{signal:AbortSignal.timeout(10000)});rl.close();
   const request=(path,post)=>fetch(origin+path,post);
   const html=await (await request('/')).text();assert.match(html,/红果研究台/);new Function(html.split('<script>')[1].split('</script>')[0]);
   const state=await (await request('/api/state')).json();assert.equal(state.days,1);assert.equal(state.samplesToday,2);assert.equal(state.rows.length,30);assert.equal(state.rows[0].intraday[1].heat,60);assert.equal(state.rows[0].forecast7,null);assert.equal(state.rows[0].forecast7Why.value,null);assert.ok(Array.isArray(state.digest));
   assert.match(html,/选题联动/);assert.match(await (await request('/api/insights?format=md')).text(),/选题观察简报/);assert.deepEqual((await (await request('/api/insights')).json()).cards,[]);
   if(!pass){assert.equal((await request('/api/refresh',{method:'POST'})).status,403);
    const jobId='11111111-1111-4111-8111-111111111111';
    const reply=await request(`/api/analyze?offline=1&name=test.srt&job=${jobId}`,{method:'POST',headers:{origin},body:'1\n00:00:00,100 --> 00:00:01,500\n离线样例'});assert.equal(reply.status,200);const report=await reply.json();assert.match(report.markdown,/离线样例/);
    const job=await (await request(`/api/job?id=${jobId}`)).json();assert.equal(job.status,'done');assert.ok(job.steps.length>=3);assert.deepEqual(report.jobLog,job.steps);
   }else{assert.equal(state.reports.length,1);const full=await (await request(`/api/report?id=${state.reports[0].id}`)).json();assert.ok(full.jobLog.length>=3);assert.match(await (await request(`/api/report?id=${state.reports[0].id}&format=srt`)).text(),/离线样例/)}
  }finally{const done=once(p,'exit');p.stdin.end();if(p.exitCode===null)await done;assert.equal(p.exitCode,0)}
 }
});
