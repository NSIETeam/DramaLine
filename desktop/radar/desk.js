'use strict';
const strokes=['','9 5','2 5'], lines=['━','┅','┈'];
const svgEl=(tag,attrs,text)=>{const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);if(text!=null)el.textContent=text;return el};
const stepDay=86400000;
function plot(root,sets,readout,intra=false,mini=false){
 root.replaceChildren();const raw=sets.flatMap(s=>s.points);if(!raw.length){root.textContent='暂无观测';return}
 const stamp=p=>intra?p.time:p.date;
 const tick=p=>intra?Date.parse('2000-01-01T'+p.time+':00Z'):Date.parse(p.date);
 const times=[...new Set(raw.map(tick))].sort((a,b)=>a-b);
 const w=mini?106:Math.max(290,root.clientWidth||760),h=mini?35:w<540?220:265,l=mini?4:64,r=mini?3:25,t=mini?4:18,b=mini?3:33;
 const v=raw.map(p=>p.heat),hi=Math.max(...v),lo=Math.min(...v),pad=Math.max(1,(hi-lo)*.1,hi*.002),bottom=Math.max(0,lo-pad),top=hi+pad;
 const x=time=>l+(w-l-r)*(times.length>1?(time-times[0])/(times.at(-1)-times[0]):.5),y=value=>t+(h-t-b)*(top-value)/(top-bottom);
 const svg=svgEl('svg',{viewBox:`0 0 ${w} ${h}`,role:'img','aria-label':sets.map(s=>s.title+' '+s.points.map(p=>stamp(p)+':'+p.heat).join('，')).join('；')});if(mini)svg.classList.add('spark');root.append(svg);
 if(!mini){
  for(let i=0;i<=4;i++){const val=bottom+(top-bottom)*i/4;svg.append(svgEl('line',{x1:l,x2:w-r,y1:y(val),y2:y(val),stroke:'#ddd'}),svgEl('text',{x:l-8,y:y(val)+4,'text-anchor':'end','font-size':11},short(Math.round(val))))}
  let last=-100;times.forEach((time,i)=>{if(i===0||i===times.length-1||(x(time)-last>62&&x(times.at(-1))-x(time)>60)){svg.append(svgEl('text',{x:x(time),y:h-8,'text-anchor':'middle','font-size':11},stamp(raw.find(p=>tick(p)===time)).slice(-5)));last=x(time)}})
 }
 sets.forEach(({points,title},j)=>{if(!points.length)return;let prior;const d=points.map(p=>{const cmd=!prior||!intra&&tick(p)-tick(prior)!==stepDay?'M':'L';prior=p;return `${cmd}${x(tick(p))},${y(p.heat)}`}).join(' ');
  svg.append(svgEl('path',{d,fill:'none',stroke:['#111','#555','#777'][j],'stroke-width':mini?1.8:2.6,'stroke-dasharray':strokes[j],'stroke-linecap':'round','stroke-linejoin':'round'}));
  for(const p of points){const dot=svgEl('circle',{cx:x(tick(p)),cy:y(p.heat),r:mini?1.6:3.4,stroke:'#111','stroke-width':1.4,fill:j?'white':'black'});dot.append(svgEl('title',{},`${title} · ${stamp(p)} · ${num(p.heat)}`));svg.append(dot)}
 });
 if(mini)return;
 const cursor=svgEl('line',{y1:t,y2:h-b,stroke:'#888','stroke-dasharray':'3 4'});svg.append(cursor);let idx=times.length-1;
 function show(i){idx=i;const time=times[i];cursor.setAttribute('x1',x(time));cursor.setAttribute('x2',x(time));readout.textContent=stamp(raw.find(p=>tick(p)===time))+'　'+sets.map(({points,title},j)=>{const p=points.find(p=>tick(p)===time),v=points.find(p=>tick(p)===time-stepDay);return lines[j]+' '+title+' '+(p?short(p.heat)+(v?'（'+signed(p.heat-v.heat)+'）':''):'缺测')}).join('　')}
 svg.onpointermove=e=>{const pos=(e.clientX-svg.getBoundingClientRect().left)*w/svg.clientWidth;show(times.reduce((best,z,i)=>Math.abs(x(z)-pos)<Math.abs(x(times[best])-pos)?i:best,0))};svg.setAttribute('tabindex',0);svg.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();show(Math.max(0,Math.min(times.length-1,idx+(e.key==='ArrowLeft'?-1:1))))}};show(idx);
}
window.spark=(cell,r)=>{const field=r.history.length>1?'history':r.archive?.length>=2?'archive':'intraday';const p=r[field]||[];if(p.length<2){cell.textContent='待采样';return}const btn=node('button');btn.title=({history:'按日',archive:'公开历史',intraday:'日内'})[field]+' · 点击查看';btn.onclick=()=>{period=field;graph(r);$('trend').scrollIntoView({block:'center'})};cell.append(btn);plot(btn,[{title:r.title,points:p.slice(-14)}],null,field==='intraday',true)};
let chosen=[],auto=true;
window.renderCompare=()=>{
 const rows=state.rows.filter(r=>r.onChart);$('chartCard').hidden=!rows.length;if(!rows.length)return;
 if(auto){$('compareSource').value=rows.some(r=>r.history.length>1)?'history':rows.some(r=>r.archive.length>1)?'archive':'intraday';auto=false}
 const field=$('compareSource').value,intra=field==='intraday',range=Number($('span').value);$('span').disabled=intra;
 const latest=Math.max(...rows.flatMap(r=>r[field].map(p=>Date.parse(p.date))).filter(Number.isFinite));
 const data=rows.map(r=>({...r,points:r[field].filter(p=>intra||latest-Date.parse(p.date)<range*stepDay)})).filter(x=>x.points.length);
 const diff=r=>r.points.at(-1).heat-r.points[0].heat;
 const useful=data.filter(r=>r.points.length>=Math.min(5,range));const sorted=(useful.length>=3?useful:data).sort((a,b)=>diff(b)-diff(a));
 if(!chosen.length){const recent=sorted.filter(r=>intra||Date.parse(r.points.at(-1).date)===latest);const pool=recent.length>=3?recent:sorted;chosen=[...new Set([pool[0]?.id,pool.at(-1)?.id,...[...pool].sort((a,b)=>b.points.length-a.points.length).map(r=>r.id)].filter(Boolean))].slice(0,3)}
 const root=$('selectors');root.replaceChildren();for(let i=0;i<3;i++){const pick=node('select');pick.setAttribute('aria-label','比较剧目 '+(i+1));pick.add(new Option(lines[i]+' 添加对比',''));for(const r of data){const option=new Option(lines[i]+' '+r.title+' · '+r.points.length+'点',r.id);option.disabled=chosen.includes(r.id)&&chosen[i]!==r.id;pick.add(option)}pick.value=chosen[i]||'';pick.onchange=()=>{chosen[i]=pick.value;renderCompare()};root.append(pick)}
 const sets=chosen.map(id=>data.find(r=>r.id===id)||{title:'未选择',points:[]});$('ruler').textContent='';plot($('featurePlot'),sets,$('ruler'),intra);
 $('chartSummary').textContent=sets.filter(s=>s.points.length>1).map(r=>{const d=diff(r),a=r.points[0],b=r.points.at(-1);return `《${r.title}》${(a.time||a.date).slice(-5)} 至 ${(b.time||b.date).slice(-5)} ${d>0?'涨':d<0?'跌':'持平'}${d?short(Math.abs(d)):''}`}).join('；')||'仅有一个观测点，暂时不能判断变化。';
 $('basis').textContent=({archive:'我爱剧本公开档案 · 单日记录',history:'本机每日末次观测',intraday:'本机最近采样日 · 北京时间'})[field]+'。移动指针或用方向键逐点查看，缺日断线。各剧起止日期可能不同。';
};
$('compareSource').onchange=$('span').onchange=()=>{chosen=[];renderCompare()};
let activeBook='',chapterIndex=0,reading=false,currentStatus=null,heartbeat=null,books=[],titles=[],chapterSeq=0;
function note(error){msg('bookMsg',error.message,'error')}
function options(id,items,label,selected){const el=$(id);el.replaceChildren(new Option(label,''));items.forEach(b=>el.add(new Option(b.title,b.id)));el.value=selected||''}
function bookControls(){const off=offline();for(const id of ['fqFetch','fqUpdate','linkBook','fqText','fqImport'])$(id).disabled=off;}
$('offline').addEventListener('change',bookControls);
async function library(){const data=await api('books');books=data.books;titles=data.titles;options('library',books,'选择已导入的书',activeBook);options('fqBooks',titles,'选择已跟踪小说',$('fqBooks').value||titles[0]?.id);drawNovel();bookControls()}
$('tabBook').onclick=()=>{if(window.Shell&&window.Shell.go){window.Shell.go('me','more');return}page(false);$('radar').hidden=true;$('shelf').hidden=false;$('tabBook').setAttribute('aria-pressed','true');$('tabRadar').setAttribute('aria-pressed','false');library().catch(note)};
function drawNovel(){const x=titles.find(t=>t.id===$('fqBooks').value);$('bookPlot').replaceChildren();$('fqInfo').textContent='';$('fqNote').textContent='';if(!x)return;
 $('fqInfo').textContent=`${x.title} · ${x.author}　${x.metric} ${num(x.value)}`;
 const days=[...new Map(x.history.map(p=>[p.date,p])).values()];const intra=days.length===1;const pts=intra?x.history.map(p=>({...p,time:new Date(Date.parse(p.at)+28800000).toISOString().slice(11,16)})):days;
 if(pts.length>1)plot($('bookPlot'),[{title:x.title,points:pts}],$('fqNote'),intra);else $('fqNote').textContent=pts.length?'已记录第一个观测点，下一次更新后可查看趋势。':'暂无公开数值。';
 msg('fqMsg',`番茄官网 · ${x.at.slice(0,10)} · readCount 统计周期未公开，不等同于实时在读人数。`)
}
$('fqBooks').onchange=drawNovel;
async function track(id,stop=false){if(!/^\d{8,22}$/.test(id))return msg('fqMsg','请输入有效书号或选择书籍。','error');try{msg('fqMsg','正在处理…');await api('fanqie',{id,...local(),stop:stop?1:0},post);await library();$('fqBooks').value=stop?'':id;drawNovel();if(stop)msg('fqMsg','已停止跟踪。')}catch(e){msg('fqMsg',e.message,'error')}}
$('fqFetch').onclick=()=>track($('fqID').value.trim().match(/^(?:https:\/\/fanqienovel\.com\/page\/)?(\d{8,22})(?:[/?#].*)?$/)?.[1]||'');$('fqUpdate').onclick=()=>track($('fqBooks').value);$('fqStop').onclick=()=>track($('fqBooks').value,true);
function progress(m){currentStatus=m;$('progress').textContent=({idle:'点击边读边拆，仅处理当前章；或选静默解析全书。',running:'后台解析中，切换页面不影响进度。',done:'全书处理完成。',paused:'已暂停。',error:'解析中断，可重试。'})[m.status]+` 全书任务 ${m.done}/${m.total} 章 · 本地规则粗稿，非原作剧本。`;$('pauseBook').hidden=m.status!=='running';$('silentMode').disabled=m.status==='running'||m.status==='done';$('exportAll').hidden=m.status!=='done';$('exportAll').href=url('bookExport',{id:m.id,all:1});clearTimeout(heartbeat);if(m.status==='running')heartbeat=setTimeout(async()=>{if(activeBook!==m.id)return;try{const r=await api('bookStatus',{id:m.id});if(activeBook!==m.id)return;progress(r);if(r.status==='done'&&!reading)await readChapter()}catch(e){note(e)}},450)}
async function readChapter(){const seq=++chapterSeq;if(!activeBook)return;const id=activeBook,n=chapterIndex;try{const {chapter,draft,meta}=await api('bookChapter',{id,n,read:reading?1:0});if(seq!==chapterSeq)return;progress(meta);$('chapterTitle').textContent=chapter.title;$('chapterN').value=n+1;$('chapterN').max=meta.total;$('chapterTotal').textContent='/ '+meta.total;$('prev').disabled=n===0;$('next').disabled=n+1===meta.total;$('exportChapter').hidden=!draft;$('exportChapter').href=url('bookExport',{id,n});$('readMode').textContent=reading?'停止跟读解析':'边读边拆';const view=$('parallelText');view.replaceChildren();if(!draft){view.append(node('p','当前章节尚未解析。'));return}const header=node('div',null,'pair');header.append(node('strong','小说原文'),node('strong','剧本粗稿 · 逐段核对'));view.append(header);for(const b of draft.blocks){const line=node('div',null,'pair');line.append(node('div',b.source),node('div',b.script.replace(/^### /,'')));view.append(line)}}catch(e){note(e)}}
async function chooseBook(id){clearTimeout(heartbeat);activeBook=id;chapterIndex=0;reading=false;$('reader').hidden=!id;$('library').value=id;if(id)await readChapter()}
$('library').onchange=()=>chooseBook($('library').value);
async function putBook(body,name,link=false){try{msg('bookMsg','正在分章…');const m=await api('bookImport',{name,...local(),link:link?1:0},{...post,body});await library();await chooseBook(m.id);msg('bookMsg',`${m.title} · ${m.total} 章，已存入工作台。`,'ok')}catch(e){note(e)}}
$('bookFile').onchange=()=>{const f=$('bookFile').files[0];if(f)putBook(f,f.name)};$('pasteBook').onclick=()=>putBook($('bookText').value,'粘贴稿-'+new Date().toLocaleTimeString()+'.txt');$('linkBook').onclick=()=>putBook($('bookUrl').value,'',true);
$('readMode').onclick=()=>{reading=!reading;readChapter()};$('prev').onclick=()=>{chapterIndex--;readChapter()};$('next').onclick=()=>{chapterIndex++;readChapter()};$('chapterN').onchange=()=>{chapterIndex=Math.max(0,Math.min(currentStatus.total-1,Math.floor(Number($('chapterN').value)||1)-1));readChapter()};
async function job(pause){const id=activeBook;try{const m=await api('bookJob',{id,pause:pause?1:0},post);if(activeBook===id)progress(m)}catch(e){note(e)}}
$('silentMode').onclick=()=>job(false);$('pauseBook').onclick=()=>job(true);
function archiveControls(){$('fillHistory').disabled=offline()||$('fillHistory').dataset.busy==='1'}
$('offline').addEventListener('change',archiveControls);archiveControls();
$('fillHistory').onclick=async()=>{if(offline())return;const b=$('fillHistory');b.dataset.busy='1';archiveControls();$('archiveStatus').textContent='正在按剧目核对公开历史记录…';try{const r=await api('archive',{},post);$('archiveStatus').textContent=`本轮读取 ${r.count} 部，共 ${r.points} 个观测点。没有档案的剧不补值。`;auto=true;chosen=[];await load()}catch(e){$('archiveStatus').textContent=e.message}finally{b.dataset.busy='0';archiveControls()}};
$('addTitle').onclick=()=>{if(window.Shell&&window.Shell.go)window.Shell.go('me','more');else $('tabBook').click()};
$('tabInsight').onclick=async()=>{
 if(window.Shell&&window.Shell.go){window.Shell.go('me','more');return}
 page(false);$('tabRadar').setAttribute('aria-pressed','false');$('radar').hidden=true;$('insight').hidden=false;$('tabInsight').setAttribute('aria-pressed','true');
 await loadInsight();
};
async function loadInsight(){
 const root=$('briefs');root.replaceChildren();
 try{
  const result=await api('insights');$('briefDate').textContent=`对照 ${result.start} 至 ${result.end} · 不含今天　｜　最新热榜 ${result.latest||'未采集'}`;
  if(!result.cards.length)root.append(node('p','先到「小说拆本」输入番茄书号并跟踪，回到这里查看同题材短剧。','card'));
  for(const c of result.cards){
   const card=node('section',null,'card'),head=node('div',null,'line'),grid=node('div',null,'grid'),left=node('div'),right=node('div');head.append(node('h2',c.topic),node('span',c.status,'badge'));card.append(head,node('p',c.reason,'evidence'),grid);grid.append(left,right);root.append(card);
   left.append(node('h3',`番茄 · ${c.novels.length} 部跟踪书目`));
   const titlePicker=node('select');titlePicker.setAttribute('aria-label','查看小说日线');c.novels.forEach(n=>titlePicker.add(new Option(n.title,n.id)));const novelChart=node('div'),novelNote=node('small'),bookDetails=node('p');left.append(titlePicker,bookDetails,novelChart,novelNote);
   titlePicker.onchange=()=>{const n=c.novels.find(n=>n.id===titlePicker.value);bookDetails.textContent=`原分类：${n.category} · 最近阅读数 ${num(n.value)} · 完整日 ${n.points.length}/14`;novelNote.textContent='';novelChart.replaceChildren();if(n.points.length)plot(novelChart,[{title:n.title,points:n.points}],novelNote);else novelNote.textContent='尚无完整日记录。当天多次采样不作为多日趋势。'};titlePicker.onchange();
   right.append(node('h3','红果 · 同题材短剧'),node('p',c.latestShare==null?'暂无有效榜单或主分类。':`前 30 里有 ${c.examples.length} 部，热度占比 ${pct(c.latestShare)}。`));
   for(const title of c.examples.slice(0,3)){const b=node('button',title,'quiet');b.onclick=()=>{if(window.Shell&&window.Shell.openRadar)window.Shell.openRadar();else page(false);$('filter').value=title;$('topicFilter').value='';renderRows();$('trend').scrollIntoView({block:'center'})};right.append(b)}
   if(c.drama.points.length){const chart=node('div'),tip=node('small');right.append(chart,tip);plot(chart,[{title:'榜内份额（%）',points:c.drama.points.map(p=>({...p,heat:+(100*p.heat).toFixed(2)}))}],tip)}
   card.append(node('small','两端刻度独立。只看同类变化，不表示同名改编或市场缺口。'));
  }
 }catch(e){root.append(node('p',e.message,'notice error'))}
}
window.loadInsight=loadInsight;
// —— 预测与凭据 ——
function renderForecasts(d){const root=$('forecastList');root.replaceChildren();const rows=[...(d.pending||[]),...(d.settled||[])].sort((a,b)=>String(b.targetDate).localeCompare(String(a.targetDate)));
 if(!rows.length){root.append(node('p','暂无预测记录。连续 14 天数据达标后可生成。','empty'));return}
 for(const f of rows){const b=f.basis||{},title=f.title||state.rows.find(r=>r.id===f.subjectId)?.title||f.subjectId||'未命名';
  const wrap=node('div',null,'subpanel'),head=node('div',null,'line');
  const verdict=f.settled?({hit:'命中',miss:'偏差',insufficient:'数据不足'})[f.settled]||f.settled:`待对账 · 预测 ${num(Math.round(f.predicted))}`;
  head.append(node('strong',`${f.scope==='archive'?'公开档案':'本机'} · ${title} → ${f.targetDate}`),node('span',verdict,'badge'));wrap.append(head);
  const det=node('details'),sum=node('summary',`凭据 · ${b.model||'—'} · 窗口 ${b.windowStart??'?'} ~ ${b.windowEnd??'?'} · ${b.samples??'?'}/14 点 · ${b.source||'—'}`);
  const lines=(b.points||[]).map(p=>`${p.date}  ${p.heat==null?'缺测':num(p.heat)}`);
  lines.push('',`近 7 日均值 ${b.meanRecent==null?'—':num(Math.round(b.meanRecent))}　前 7 日均值 ${b.meanPrior==null?'—':num(Math.round(b.meanPrior))}　趋势 ${b.trendPerDay==null?'—':(b.trendPerDay>=0?'+':'')+num(Math.round(b.trendPerDay))}/日`);
  lines.push(`预测 ${num(Math.round(f.predicted))} → ${f.targetDate}（发出 ${f.issuedDate||'—'}）`);
  const change=b.meanRecent-b.meanPrior;
  lines.push(`依据：最近一周比前一周${change>0?'升高':change<0?'下降':'持平'} ${short(Math.abs(change))}，基线只延续差额的一半。结果是未来七日平均热度，不是单日峰值。`);
  const st=f.settlement;if(st?.missingDates?.length)lines.push('待补齐：'+st.missingDates.join('、'));
  if(st?.points)lines.push('实际窗口：'+st.points.map(p=>p.date+' '+(p.heat==null?'缺测':num(p.heat))).join('；'));
  if(st&&st.actual!=null)lines.push(`实际 ${num(Math.round(st.actual))}　误差 ${st.errorPct==null?'无可比分母':(st.errorPct*100).toFixed(1)+'%'}　方向 ${typeof st.direction==='object'?(st.direction?.verdict??'已记录'):st.direction??'—'}`);
  det.append(sum,node('pre',lines.join('\n')));wrap.append(det);root.append(wrap)}
}
$('forecastSync').onclick=async()=>{$('forecastSync').disabled=true;try{renderForecasts(await api('forecastSync',{},post))}catch(e){$('forecastList').textContent=e.message}finally{$('forecastSync').disabled=false}};
async function loadForecasts(){try{renderForecasts(await api('forecast'))}catch(e){$('forecastList').textContent=e.message}}
// —— 团队共享剧本库与批注 ——
let noteTarget=null,lastReportId=null;
function showReportHook(data){lastReportId=data?.id??null;$('checkReport').disabled=!lastReportId;$('checkPanel').hidden=true}
$('tabLibrary').onclick=()=>{if(window.Shell&&window.Shell.go){window.Shell.go('me','library');return}page(false);$('radar').hidden=true;$('tabRadar').setAttribute('aria-pressed','false');$('tabLibrary').setAttribute('aria-pressed','true');$('libraryPage').hidden=false;renderLibrary()};
$('libraryRefresh').onclick=renderLibrary;
let checkSeq=0,checkArgs,checkLabel;
$('closeCheck').onclick=()=>{$('checkPanel').hidden=true};
$('recheck').onclick=()=>runCheck(checkArgs,checkLabel);
$('checkBand').onchange=$('recheck').onclick;
function openNotes(it){$('noteAnchor').value='';$('noteText').value='';noteTarget={kind:it.kind,targetId:it.id};$('notePanel').hidden=false;$('noteTitle').textContent=`批注 · ${it.title||'(未命名)'}`;refreshNotes();$('notePanel').scrollIntoView({block:'center'})}
async function refreshNotes(){if(!noteTarget)return;try{const d=await api('notes',{kind:noteTarget.kind,target:noteTarget.targetId});const root=$('noteList');root.replaceChildren();
 if(!d.notes.length){root.append(node('p','还没有批注。','empty'))}
 for(const n of d.notes){const row=node('div',null,'dayline');row.append(node('b',(n.anchor||'全文')+' · '+(n.at||'').slice(0,10)),node('small',n.text));const del=node('button','删除');del.onclick=async()=>{if(!confirm('确定删除这条批注？'))return;await api('noteDelete',{},{...post,headers:{'Content-Type':'application/json'},body:JSON.stringify({id:n.id})});refreshNotes();renderLibrary()};row.append(del);root.append(row)}}catch(e){$('noteList').textContent=e.message}}
$('noteAdd').onclick=async()=>{const text=$('noteText').value.trim();if(!noteTarget||!text)return;try{await api('note',{},{...post,headers:{'Content-Type':'application/json'},body:JSON.stringify({targetKind:noteTarget.kind,targetId:noteTarget.targetId,anchor:$('noteAnchor').value.trim(),text})});$('noteText').value='';refreshNotes();renderLibrary()}catch(e){$('noteList').textContent=e.message}};
$('noteClose').onclick=()=>{$('notePanel').hidden=true};
async function runCheck(args,label){const seq=++checkSeq;checkArgs=args;checkLabel=label;const box=$('checkPanel');box.hidden=false;box.scrollIntoView({block:'center'});$('checkTarget').textContent=label||'';const root=$('checkResults');root.replaceChildren(node('p','检查中…'));
 try{const r=await api('check',{},{...post,headers:{'Content-Type':'application/json'},body:JSON.stringify({...args,band:$('checkBand').value,banned:$('banned').value.split(/[，,]/).map(x=>x.trim()).filter(Boolean)})});if(checkSeq!==seq)return;root.replaceChildren();
  const stats=node('p',`场景 ${r.stats.scenes} · 行 ${r.stats.lines} · 对白 ${r.stats.dialogueChars} 字 · 估算 ${Math.round(r.stats.estimatedSeconds)} 秒`);
  root.append(stats);
  const items=[...(r.blocking||[]).map(x=>({...x,lv:'阻断'})),...(r.warnings||[]).map(x=>({...x,lv:'提醒'}))];
  if(!items.length)root.append(node('p','未发现阻断或提醒问题。','ok'));
  for(const x of items){const row=node('div',null,'dayline');row.append(node('b',`${x.lv} ${x.rule}`),node('small',`第 ${x.line} 行 · ${x.message}　「${(x.sample||'').slice(0,30)}」`));root.append(row)}
 }catch(e){root.replaceChildren(node('p',e.message,'error'))}}
$('checkChapter').onclick=()=>runCheck({kind:'book',id:activeBook,n:chapterIndex},`第 ${chapterIndex+1} 章`);
$('checkReport').onclick=()=>{if(lastReportId)runCheck({kind:'report',id:lastReportId},'拆剧报告')};
async function renderLibrary(){const root=$('libraryList');try{const d=await api('library');root.replaceChildren();
 if(!d.items.length){root.append(node('p','尚无已解析内容。在「搜剧拆剧」或「小说拆本」生成后会出现在这里。','empty'));return}
 const t=node('table'),head=t.createTHead().insertRow(),tbody=t.createTBody();for(const x of ['类型','标题','来源','更新','批注','操作'])head.append(node('th',x));
 for(const it of d.items){const tr=tbody.insertRow();tr.insertCell().textContent=it.kind==='report'?'拆剧报告':'小说台本';tr.insertCell().textContent=it.title||'(未命名)';tr.insertCell().textContent=it.source||'—';
  tr.insertCell().textContent=it.at?new Date(it.at).toLocaleString('zh-CN',{hour12:false}).slice(5,16):'—';tr.insertCell().textContent=String(it.notes??0);
  const cell=tr.insertCell();const open=node('button','打开');open.onclick=async()=>{
   if(it.kind==='book'){
    if(window.Shell&&window.Shell.openShelfBook){await window.Shell.openShelfBook(it.id,{done:!!it.done});return}
    page(false);$('shelf').hidden=false;$('tabRadar').setAttribute('aria-pressed','false');$('tabBook').setAttribute('aria-pressed','true');await library();await chooseBook(it.id);if(it.done) {reading=true;await readChapter()}$('reader').scrollIntoView()
   }else{
    if(window.Shell&&window.Shell.openReport){await window.Shell.openReport(it.id);return}
    page(true);$('tabStudio').setAttribute('aria-pressed','true');$('tabRadar').setAttribute('aria-pressed','false');const r=await api('report',{id:it.id});reportSeq++;if(!state.reports.some(x=>x.id===it.id))state.reports.unshift(it);reportOptions(it.id);showReport(r);$('reports').scrollIntoView()
   }};cell.append(open);
  const nb=node('button','批注');nb.onclick=()=>openNotes(it);cell.append(nb);
  {const cb=node('button',it.kind==='book'?'检查首章':'检查');cb.onclick=()=>runCheck({kind:it.kind,id:it.id,n:0},it.title);cell.append(cb)}}
 root.append(t)}catch(e){root.replaceChildren(node('p',e.message,'error'))}}
async function pollJob(id,el,onDone){const timer=setInterval(async()=>{try{const j=await api('job',{id});const last=j.steps?.at(-1);el.textContent=(last?`${last.name} ${last.status==='done'?'✓':last.status==='error'?'✗':'…'} ${last.detail||''}`:'')+'　'+j.status;
 if(j.status!=='running'){clearInterval(timer);onDone?.(j)}}catch(e){clearInterval(timer);el.textContent=e.message}},800)}
let selectedBook=null;
function resetPick(){selectedBook=null;$('chapterPick').hidden=true;$('fqConsent').checked=false}
$('fqBooks').addEventListener('change',resetPick);
$('fqText').onclick=async()=>{resetPick();const id=$('fqBooks').value;if(!id||offline())return msg('fqMsg','请先联网选择一部已跟踪的小说。','error');try{msg('fqMsg','读取公开目录…');const d=await api('fanqieBook',{id});if(id!==$('fqBooks').value)return;selectedBook=d;const sel=$('fqStart');sel.replaceChildren();for(const c of d.chapters){const o=new Option(c.title+(c.locked?' · 锁定':''),c.n);o.disabled=c.locked;sel.add(o)}const first=d.chapters.find(c=>!c.locked);if(!first)return msg('fqMsg','没有可读取的公开章节。');sel.value=String(first.n);$('chapterPick').hidden=false;msg('fqMsg',`${d.title} · 共 ${d.chapters.length} 章；只导入选定范围内可核验的公开正文。`)}catch(e){msg('fqMsg',e.message,'error')}};
$('fqImport').onclick=async()=>{if(!selectedBook||selectedBook.id!==$('fqBooks').value||offline()||!$('fqConsent').checked)return msg('fqMsg','请确认篇目和使用授权。','error');const id=selectedBook.id;$('fqImport').disabled=true;try{const r=await api('fanqieText',{id,authorized:1,start:$('fqStart').value,count:$('fqCount').value},post);resetPick();pollJob(r.jobId,$('fqMsg'),async j=>{bookControls();if(j.status==='done'){await library();await chooseBook(j.bookKey);msg('fqMsg',`已收 ${j.fetched} 章，跳过锁定 ${j.skippedLocked} 章，未取得 ${j.missing} 章。${j.missing?'可按原范围重试。':''}`,'ok');$('reader').scrollIntoView()}else msg('fqMsg',j.error||'获取失败','error')})}catch(e){bookControls();msg('fqMsg',e.message,'error')}};

load();
if(location.pathname.endsWith('/studio'))$('tabStudio').click();