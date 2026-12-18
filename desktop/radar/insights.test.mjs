import test from 'node:test';
import assert from 'node:assert/strict';
import {store} from './radar.mjs';
import {insights,normalize} from './insights.mjs';
import {getBook} from './fanqie.mjs';
const at='2026-12-15T07:00:00Z';
const date=i=>`2026-12-${String(i+1).padStart(2,'0')}`;
function sample(growths,missing=-1,show=false){
 const s=store(':memory:');for(let i=0;i<15;i++)if(i!==missing)s.add(date(i)+'T08:00:00Z',Array.from({length:30},(_,j)=>({id:String(j),title:'剧'+j,topic:j===0?'爱情':'都市',heat:show&&j===0&&i>=7?200:100})));
 for(const [i,g] of growths.entries())s.put('fanqie',String(i),{title:'书'+i,category:'豪门总裁',history:Array.from({length:15},(_,j)=>({date:date(j),heat:j===14?999999:j<7?100:100+g}))});
 const report=insights(s,at);s.db.close();return report;
}
test('主分类取官方标签，不能把其他标签替换成主分类',async t=>{
 const page={bookId:'12345678',bookName:'书',readCount:222,categoryV2:JSON.stringify([{Name:'奇幻'},{MainCategory:true,Name:'传统玄幻'}])};t.mock.method(globalThis,'fetch',async()=>new Response(`<script>window.__INITIAL_STATE__=${JSON.stringify({page})};</script>`));assert.equal(normalize((await getBook(page.bookId)).category),'玄幻');
});
test('小说先升与两端同升明确区分，排除当天数据',()=>{const r=sample([10,12,-3]);assert.equal(r.cards[0].status,'小说先升，短剧待观察');assert.equal(r.cards[0].median,.1);assert.equal(r.cards[0].rising,2);assert.equal(r.end,'2026-12-14');assert.match(r.markdown,/剧0/);assert.equal(sample([10,12,-3],-1,true).cards[0].status,'两端同步升温')});
test('不足三部、单书异常值、缺日不误报',()=>{assert.equal(sample([10,10]).cards[0].status,'积累样本');assert.equal(sample([0,1,500]).cards[0].status,'暂无一致升温');assert.equal(sample([10,20,30],2).cards[0].status,'积累样本')});
