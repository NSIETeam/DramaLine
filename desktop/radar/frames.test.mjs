import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {extractFrames} from './frames.mjs';

const withEnv=async(value,fn)=>{const prev=process.env.RADAR_FFMPEG;if(value===undefined)delete process.env.RADAR_FFMPEG;else process.env.RADAR_FFMPEG=value;try{return await fn()}finally{if(prev===undefined)delete process.env.RADAR_FFMPEG;else process.env.RADAR_FFMPEG=prev}};

test('抽帧复用 resolveExtractPaths：RADAR_FFMPEG 指向的 ffmpeg 可完成抽帧', {skip: process.platform === 'win32'}, async () => {
  const dir=await mkdtemp(join(tmpdir(),'radar-frames-test-'));
  const fake=join(dir,'fake-ffmpeg.sh');
  // 模拟 ffmpeg：取最后一个参数（输出 pattern），写一张最小 JPEG 并成功退出。
  await writeFile(fake,`#!/bin/sh\nfor last; do :; done\nout=$(printf '%s' "$last" | sed 's/%04d/0001/')\nprintf '\\377\\330\\377\\331' > "$out"\n`);
  await chmod(fake,0o755);
  try{
    const frames=await withEnv(fake,()=>extractFrames(Buffer.from('not-a-real-video'),{everySec:10,max:5}));
    assert.equal(frames.length,1);
    assert.equal(frames[0].index,0);
    assert.equal(frames[0].timeMs,0);
    assert.equal(Buffer.from(frames[0].jpeg,'base64').toString('hex'),'ffd8ffd9');
  }finally{await rm(dir,{recursive:true,force:true})}
});

test('抽帧未找到 ffmpeg 时给出清晰中文提示（不再硬编码 ~/.local/bin）', async () => {
  await withEnv('/nonexistent/definitely-no-ffmpeg',async()=>{
    await assert.rejects(extractFrames(Buffer.from('x')),/本机识别环境未配置：未找到 ffmpeg/);
    // 显式传入不存在的可执行文件也走 spawn error 分支，而不是挂起或报泛化错误。
    await assert.rejects(extractFrames(Buffer.from('x'),{ffmpeg:'/nonexistent/definitely-no-ffmpeg'}),/本机识别环境未配置：未找到 ffmpeg/);
  });
});

test('抽帧失败（ffmpeg 非零退出）保留 stderr 摘要', {skip: process.platform === 'win32'}, async () => {
  const dir=await mkdtemp(join(tmpdir(),'radar-frames-test-'));
  const fake=join(dir,'fail-ffmpeg.sh');
  await writeFile(fake,'#!/bin/sh\necho "boom: bad input" >&2\nexit 2\n');
  await chmod(fake,0o755);
  try{
    await withEnv(fake,()=>assert.rejects(extractFrames(Buffer.from('x')),/抽帧失败：boom: bad input/));
  }finally{await rm(dir,{recursive:true,force:true})}
});
