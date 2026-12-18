import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,strToU8} from 'fflate';
import {createShelf,importText} from './shelf.mjs';
import {record} from './novelHeat.mjs';
import {store} from './radar.mjs';
import {setImmediate as tick} from 'node:timers/promises';
test('社区文件兼容：EPUB 按书脊顺序只取文本',()=>{
 const z={'META-INF/container.xml':'<rootfile full-path="O/content.opf"/>','O/content.opf':'<item id="c2" href="b.xhtml"/><item id="c1" href="a.xhtml"/><itemref idref="c1"/><itemref idref="c2"/>','O/b.xhtml':'<body><p>第二章 雨夜</p><p>雨停了。</p></body>','O/a.xhtml':'<body><script>external()</script><p>第一章 傍晚</p><p>铃响。</p></body>'};const make=()=>Buffer.from(zipSync(Object.fromEntries(Object.entries(z).map(([k,v])=>[k,strToU8(v)]))));const text=importText('test.epub',make());assert.match(text,/第一章[\s\S]*第二章/);assert.doesNotMatch(text,/external/);z['META-INF/encryption.xml']='x';assert.throws(()=>importText('test.epub',make()));assert.equal(importText('书.txt',Buffer.from([196,227,186,195])),'你好');
});
test('跟读仅处理当前章节，静默任务可暂停、续跑、去重、全书导出',async()=>{
 const s=store(':memory:'),route=createShelf(s),input=Buffer.from('第一章 入夜\n林晚说：“等我。”\n第二章 来客\n门开了。');
 const call=(p,args)=>route({p:'/api/'+p,q:new URLSearchParams(args),send:x=>x,fail:m=>{throw Error(m)},body:async()=>input});
 const {id,total}=await call('bookImport',{name:'小雨.txt'});assert.equal(total,2);assert.equal((await call('bookImport',{name:'副本.txt'})).id,id);assert.equal(s.all('bookMeta').length,1);
 assert.equal((await call('bookChapter',{id,n:1})).draft,null);assert.match((await call('bookChapter',{id,n:0,read:1})).draft.markdown,/林晚/);assert.equal((await call('bookChapter',{id,n:1})).draft,null);
 await call('bookJob',{id});await call('bookJob',{id,pause:1});await tick();assert.equal(s.get('bookMeta',id).status,'paused');await call('bookJob',{id});for(let i=0;i<4;i++)await tick();assert.equal(s.get('bookMeta',id).status,'done');assert.match(await call('bookExport',{id,all:1}),/林晚[\s\S]*门开了/);s.db.close();
});
test('小说阅读数与热度分离，缺失不补零',async()=>{const s=store(':memory:');const id='1234567890';for(const value of [50,null,70])await record(s,id,async()=>({id,value}));assert.deepEqual(s.get('fanqie',id).history.map(p=>p.heat),[50,70]);assert.equal(s.state().rows.length,0);s.db.close()});
