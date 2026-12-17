// ui-theater.js — 红果剧场页面（经典脚本，非 module）。
// 加载后定义 window.TheaterUI = { init(), show(), refresh() }。
// 依赖 index.html 中的 #theater 空 section 与 #tabTheater 导航按钮；init() 负责把整页 DOM 建好。
// 所有文本均通过 textContent / createElement 写入，不使用 innerHTML 注入数据。
(function(){
 'use strict';

 const byId=id=>document.getElementById(id);
 const offlineNow=()=>{
  try{if(typeof offline==='function')return !!offline()}catch{}
  const el=byId('offline');
  return !!(el&&el.checked);
 };
 const fmtClock=ms=>{
  try{if(typeof fmtms==='function')return fmtms(ms)}catch{}
  const s=Math.max(0,Number(ms)||0)/1000;
  return String(Math.floor(s/60)).padStart(2,'0')+':'+String(Math.floor(s%60)).padStart(2,'0');
 };
 const fmtCount=n=>{
  try{if(typeof num==='function')return num(n)}catch{}
  return Number.isFinite(Number(n))?Number(n).toLocaleString('zh-CN'):'—';
 };
 const shortCount=n=>{
  try{if(typeof short==='function')return short(n)}catch{}
  const v=Number(n);if(!Number.isFinite(v))return '—';
  return Math.abs(v)>=1e8?+(v/1e8).toFixed(2)+'亿':Math.abs(v)>=1e4?+(v/1e4).toFixed(2)+'万':String(Math.round(v));
 };
 const elapsed=sec=>{const s=Math.max(0,Math.round(Number(sec)||0));return s>=60?`${Math.floor(s/60)} 分 ${s%60} 秒`:`${s} 秒`};
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));

 /** 调用 /api/theater/*；离线由调用方先行拦截。 */
 async function call(path,params={},opts={}){
  const qs=new URLSearchParams();
  for(const [k,v] of Object.entries(params)){if(v!==undefined&&v!==null&&v!=='')qs.set(k,String(v))}
  const url='/api/theater/'+path+(qs.toString()?'?'+qs.toString():'');
  const res=await fetch(url,{cache:'no-store',...opts});
  let data=null;
  try{data=await res.json()}catch{throw Error('未收到有效数据，请检查本机服务。')}
  if(!res.ok||data&&data.error)throw Error((data&&data.error)||('请求失败 '+res.status));
  return data;
 }
 const postJson=(path,payload)=>call(path,{},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});

 // ==================== 状态 ====================

 const st={
  inited:false,
  board:'hot',
  series:null,       // {id,title,cover,heat}
  meta:null,
  episodes:[],
  ep:null,
  danmaku:[],        // [{id,text,offset_ms,likes}]
  danmakuLoaded:false,
  searchSeq:0, seriesSeq:0, dmSeq:0,
  taskTimer:null, jobTimer:null, dmTimer:null,
  jobRunning:false, jobId:null, job:null,
  taskRunning:false,
  shown:new Map(),   // 浮层去重：id -> 过期时间
  lastCur:null,
  els:{},
 };

 const BOARD_NAMES={hot:'热门榜',recommend:'推荐榜',new:'最新榜'};

 // ==================== 样式 ====================

 const CSS=`
#theater .tintro{color:var(--sub);font-size:13px;margin-top:4px}
#theater .tgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:14px;margin-top:12px}
#theater .tcard{display:flex;flex-direction:column;align-items:stretch;text-align:left;gap:0;padding:0;min-height:0;height:auto;overflow:hidden;border:1px solid var(--line);background:#fff;border-radius:3px;font-weight:400}
#theater .tcard:hover:not(:disabled){background:#f7f7f7}
#theater .tcard[aria-pressed=true]{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
#theater .tcover{width:100%;aspect-ratio:3/4;object-fit:cover;background:#eee;display:block}
#theater .tinfo{padding:8px 10px 10px;display:flex;flex-direction:column;gap:3px;min-width:0}
#theater .tinfo b{font-size:14px;line-height:1.45;font-weight:650;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#theater .tinfo small{color:var(--sub);font-size:12px}
#theater .tdesc{font-size:12px;color:var(--sub);line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#theater .teps{display:flex;flex-wrap:wrap;gap:7px;max-height:250px;overflow:auto;padding:10px 2px;border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin:10px 0}
#theater .tep{min-height:34px;padding:5px 10px;font-size:13px;font-weight:500}
#theater .tep[aria-pressed=true]{background:var(--ink);color:#fff;border-color:var(--ink)}
#theater .tstage{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(240px,.85fr);gap:16px;align-items:start;margin:12px 0}
@media(max-width:820px){#theater .tstage{grid-template-columns:1fr}}
#theater .toverlay{position:absolute;inset:0;overflow:hidden;pointer-events:none}
#theater .tfloat{position:absolute;left:100%;white-space:nowrap;font-size:15px;font-weight:650;color:#fff;text-shadow:0 1px 3px #000,0 0 6px #000;animation:tg-float 4.2s linear forwards;will-change:transform}
@keyframes tg-float{from{transform:translateX(0)}to{transform:translateX(calc(-100% - 460px))}}
#theater .tdm{border:1px solid var(--line);border-radius:4px;padding:10px 12px;background:#fff;display:flex;flex-direction:column;min-width:0}
#theater .tdm h3{font-size:15px}
#theater .tdm-list{max-height:330px;overflow:auto;margin-top:8px;padding-right:4px}
#theater .tdm-item{display:flex;gap:8px;padding:5px 4px;border-bottom:1px solid #eee;font-size:13px;line-height:1.5;cursor:pointer;border-radius:3px}
#theater .tdm-item:hover{background:#f5f5f5}
#theater .tdm-item .tt{color:var(--sub);font-variant-numeric:tabular-nums;flex:0 0 auto;font-size:12px;padding-top:1px}
#theater .tdm-item .tx{overflow-wrap:anywhere}
#theater .tdm-item.cur{background:#eee;font-weight:600}
#theater .tbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
#theater .tbar label{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--sub)}
#theater .tbar input[type=number]{width:78px}
#theater .thint{font-size:12px;color:var(--sub);margin:3px 0 0;line-height:1.6}
#theater .tprogress{font-variant-numeric:tabular-nums}
#theater .tnotebar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:4px}
#theater .tsteps{margin:8px 0 0;padding-left:22px;max-height:210px;overflow:auto}
#theater .tsteps li{margin:3px 0;font-variant-numeric:tabular-nums;line-height:1.55}
#theater .tsteps .running{opacity:.6}
#theater .tsteps .error{color:#8a1f1f}
#theater .tsteps .done{color:#1f5c2e}
#theater .tjobmsg{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
#theater .tmode{border:1px solid var(--line);border-left:3px solid var(--ink);padding:8px 12px;font-size:13px;background:#fafafa;margin:10px 0 14px;color:var(--sub)}
#theater .tmode.off{border-left-color:#8a1f1f;background:#fff7f7;color:#6b1f1f}
#theater .tempty{margin:10px 0 0;grid-column:1/-1}
#theater .tloading{opacity:.6}
`;

 // ==================== DOM 构建 ====================

 function el(tag,text,cls){
  const e=document.createElement(tag);
  if(text!==undefined&&text!==null)e.textContent=String(text);
  if(cls)e.className=cls;
  return e;
 }
 function btn(text,cls){const b=el('button',text,cls);b.type='button';return b}
 function notice(id){const p=el('p',null,'notice');p.id=id;p.setAttribute('role','status');p.hidden=true;return p}
 function setNotice(id,text,type){
  const p=byId(id);if(!p)return;
  p.textContent=text||'';
  p.className='notice '+(type||'');
  p.hidden=!text;
 }

 function buildDom(){
  const root=byId('theater');
  if(!root)return false;
  root.replaceChildren();
  const frag=document.createDocumentFragment();

  // 标题
  const head=el('div',null,'line heading');
  const hl=el('div');
  hl.append(el('h1','红果剧场'),el('p','公开播放/下载 · 弹幕对照 · 本机转写剧本；台词为本机语音识别稿，不是原始拍摄剧本，仅供研究。','tintro'));
  head.append(hl);
  frag.append(head);

  // 离线/在线说明
  const mode=el('p',null,'tmode');mode.id='tgMode';mode.setAttribute('role','status');
  frag.append(mode);

  // 搜索 + 榜单
  const searchCard=el('section',null,'card stack');
  const form=el('form',null,'flex');form.id='tgSearchForm';
  const input=el('input');input.id='tgQuery';input.type='search';input.placeholder='搜索剧名，例如：闪婚老公动了心';input.setAttribute('aria-label','搜索剧名');input.className='grow';input.autocomplete='off';
  const submit=el('button','搜索','primary');submit.type='submit';submit.id='tgSearchBtn';
  form.append(input,submit);
  searchCard.append(form);

  const boardBar=el('div',null,'tbar');
  boardBar.append(el('small','榜单：',''));
  const boardBtns={};
  for(const b of ['hot','recommend','new']){
   const button=btn(BOARD_NAMES[b]);button.dataset.board=b;button.setAttribute('aria-pressed',b===st.board?'true':'false');boardBtns[b]=button;boardBar.append(button);
  }
  const boardHint=el('small','榜单为红果公开漫剧榜；点击剧卡查看分集。');
  boardBar.append(boardHint);
  searchCard.append(boardBar);
  searchCard.append(notice('tgListMsg'));
  const list=el('div',null,'tgrid');list.id='tgList';
  searchCard.append(list);
  frag.append(searchCard);

  // 分集
  const seriesCard=el('section',null,'card stack');seriesCard.id='tgSeriesCard';seriesCard.hidden=true;
  const sHead=el('div',null,'line');
  const sTitleWrap=el('div');
  const sTitle=el('h2');sTitle.id='tgSeriesTitle';
  const sMeta=el('small');sMeta.id='tgSeriesMeta';
  sTitleWrap.append(sTitle,sMeta);
  const sClose=btn('收起','quiet');sClose.id='tgSeriesClose';
  sHead.append(sTitleWrap,sClose);
  const sDesc=el('p');sDesc.id='tgSeriesDesc';
  const eps=el('div',null,'teps');eps.id='tgEpisodes';
  seriesCard.append(sHead,sDesc,eps);
  frag.append(seriesCard);

  // 播放器 + 弹幕
  const playerCard=el('section',null,'card stack');playerCard.id='tgPlayerCard';playerCard.hidden=true;
  const pHead=el('div',null,'line');
  const pTitleWrap=el('div');
  const pTitle=el('h2');pTitle.id='tgNowTitle';
  const pMeta=el('small');pMeta.id='tgNowMeta';
  pTitleWrap.append(pTitle,pMeta);
  const pNav=el('div',null,'flex');
  const prev=btn('上一集');prev.id='tgPrev';
  const next=btn('下一集');next.id='tgNext';
  const autoLabel=el('label');autoLabel.style.display='inline-flex';autoLabel.style.alignItems='center';autoLabel.style.gap='6px';autoLabel.style.fontSize='13px';
  const auto=el('input');auto.type='checkbox';auto.id='tgAutoplay';auto.checked=true;
  autoLabel.append(auto,el('span','连播'));
  pNav.append(prev,next,autoLabel);
  pHead.append(pTitleWrap,pNav);
  playerCard.append(pHead);

  const stage=el('div',null,'tstage');
  const wrap=el('div',null,'playerWrap');
  const video=el('video');video.id='tgVideo';video.controls=true;video.preload='metadata';video.playsInline=true;video.setAttribute('playsinline','');
  const overlay=el('div',null,'toverlay');overlay.id='tgOverlay';overlay.setAttribute('aria-hidden','true');
  wrap.append(video,overlay);
  const dm=el('aside',null,'tdm');
  const dmHead=el('div',null,'line');
  dmHead.append(el('h3','弹幕'),(()=>{const s=el('small');s.id='tgDmMeta';return s})());
  const dmNote=el('p',null,'thint');dmNote.id='tgDmNote';
  const dmList=el('div',null,'tdm-list');dmList.id='tgDmList';
  dm.append(dmHead,dmNote,dmList);
  stage.append(wrap,dm);
  playerCard.append(stage);
  playerCard.append(notice('tgPlayMsg'));

  frag.append(playerCard);

  // 下载 / 解析 / 任务进度（选中剧后即可用，不要求先选一集）
  const jobsCard=el('section',null,'card stack');jobsCard.id='tgJobsCard';jobsCard.hidden=true;
  const jHead=el('div',null,'line');
  jHead.append(el('h2','下载与剧本解析'));
  jobsCard.append(jHead);
  const bar1=el('div',null,'tbar');
  const dlOne=btn('下载本集');dlOne.id='tgDownloadOne';
  const startLabel=el('label');startLabel.append(el('span','起始集'));
  const startInput=el('input');startInput.type='number';startInput.id='tgStart';startInput.min='1';startInput.max='9999';startInput.value='1';startInput.setAttribute('aria-label','起始集号');startLabel.append(startInput);
  const endLabel=el('label');endLabel.append(el('span','结束集'));
  const endInput=el('input');endInput.type='number';endInput.id='tgEnd';endInput.min='1';endInput.max='9999';endInput.value='1';endInput.setAttribute('aria-label','结束集号');endLabel.append(endInput);
  const dlRange=btn('下载范围');dlRange.id='tgDownloadRange';
  const parseBtn=el('button','解析剧本','primary');parseBtn.type='button';parseBtn.id='tgParseBtn';
  bar1.append(dlOne,startLabel,endLabel,dlRange,parseBtn);
  const hint=el('p','「下载本集 / 下载范围」把正片解密落盘到数据目录的 hgweb-downloads/<剧名>/第N集.mp4；「解析剧本」会在后台下载所选集数（默认最多 3 集，单任务上限 5 集）→ 本机语音识别台词 → 采集弹幕 → 生成 Markdown + SRT 并存入剧本库。起止集号默认跟随当前选中集，可手动修改；解析期间可继续播放/浏览。','thint');
  const bar2=el('div',null,'tbar');
  const jobMsgWrap=el('div',null,'tjobmsg');jobMsgWrap.style.flex='1';
  const jobMsg=notice('tgTaskMsg');jobMsg.style.margin='0';jobMsg.style.flex='1 1 260px';
  const jobActions=el('div',null,'flex');jobActions.id='tgJobActions';
  jobMsgWrap.append(jobMsg,jobActions);
  bar2.append(jobMsgWrap);
  const steps=el('ol',null,'joblog tsteps');steps.id='tgSteps';
  jobsCard.append(bar1,hint,bar2,steps);
  frag.append(jobsCard);

  root.append(frag);

  // 缓存元素
  Object.assign(st.els,{
   root,mode,form,input,submit,boardBtns,boardHint,list,seriesCard,sTitle,sMeta,sDesc,eps,
   playerCard,jobsCard,pTitle,pMeta,prev,next,auto,video,overlay,dmMeta:byId('tgDmMeta'),dmNote:byId('tgDmNote'),dmList,
   dlOne,startInput,endInput,dlRange,parseBtn,steps,jobMsg,jobActions,sClose,
  });
  injectStyle();
  return true;
 }

 function injectStyle(){
  if(byId('theaterStyle'))return;
  const style=document.createElement('style');style.id='theaterStyle';style.textContent=CSS;
  document.head.append(style);
 }

 // ==================== 提示 / 离线态 ====================

 function clearSeriesSelection({keepPlayer=false}={}){
  st.series=null;st.meta=null;st.episodes=[];st.ep=null;st.danmaku=[];st.danmakuLoaded=false;
  if(st.els.seriesCard)st.els.seriesCard.hidden=true;
  if(st.els.jobsCard)st.els.jobsCard.hidden=!(st.jobRunning||st.taskRunning);
  if(!keepPlayer)closePlayer();
  updateControls();
 }
 function closePlayer(){
  stopDanmakuTimer();
  clearInterval(st.dmTimer);st.dmTimer=null;
  st.ep=null;st.danmaku=[];st.danmakuLoaded=false;st.shown.clear();st.lastCur=null;
  const v=st.els.video;
  if(v){try{v.pause()}catch{};v.removeAttribute('src');try{v.load()}catch{}}
  if(st.els.overlay)st.els.overlay.replaceChildren();
  if(st.els.playerCard)st.els.playerCard.hidden=true;
  updateControls();
 }
 function isOfflineBlocked(){
  if(!offlineNow())return false;
  setNotice('tgListMsg','页面离线：红果剧场需要联网搜索、播放、下载与弹幕。请关闭右上「页面离线」后重试。','error');
  updateMode();
  return true;
 }
 function updateMode(){
  const m=st.els.mode;if(!m)return;
  const off=offlineNow();
  m.className='tmode'+(off?' off':'');
  m.textContent=off
   ?'页面离线：红果剧场需要联网搜索、播放、下载与弹幕。请关闭右上「页面离线」后重试；已加载的页面内容仍可查看。'
   :'本页可联网：搜索、榜单、播放、下载与弹幕均经本机 hongguo-web 访问红果公开接口；解析只对本机已下载视频做本机转写。弹幕为匿名接口精选样本，与平台评论数不是同一口径。';
 }
 function updateControls(){
  const off=offlineNow();
  const hasSeries=!!st.series;
  const hasEp=!!st.ep;
  const els=st.els;
  if(els.input){els.input.disabled=off;els.submit.disabled=off}
  if(els.boardBtns)for(const b of Object.values(els.boardBtns))b.disabled=off;
  if(els.dlOne)els.dlOne.disabled=off||!hasEp||st.taskRunning||st.jobRunning;
  if(els.dlRange)els.dlRange.disabled=off||!hasSeries||st.taskRunning||st.jobRunning;
  if(els.parseBtn){els.parseBtn.disabled=off||!hasSeries||st.jobRunning||st.taskRunning;els.parseBtn.textContent=st.jobRunning?'解析中…':'解析剧本'}
  if(els.startInput)els.startInput.disabled=off||!hasSeries;
  if(els.endInput)els.endInput.disabled=off||!hasSeries;
  if(els.prev)els.prev.disabled=!hasEp||!prevEp();
  if(els.next)els.next.disabled=!hasEp||!nextEp();
 }
 const prevEp=()=>{const i=st.episodes.findIndex(e=>e.index===st.ep?.index);return i>0?st.episodes[i-1]:null};
 const nextEp=()=>{const i=st.episodes.findIndex(e=>e.index===st.ep?.index);return i>=0&&i<st.episodes.length-1?st.episodes[i+1]:null};

 // ==================== 列表渲染 ====================

 function coverUrl(raw){return raw?'/api/theater/img?u='+encodeURIComponent(raw):''}
 function makeCover(raw,title){
  const img=el('img',null,'tcover');img.alt=title||'封面';img.loading='lazy';
  if(!raw){img.style.background='#eee';return img}
  img.src=coverUrl(raw);
  img.addEventListener('error',()=>{
   if(img.dataset.fb==='1'){img.src='';return}
   img.dataset.fb='1';img.src=raw;
  },{once:true});
  return img;
 }
 function heatText(item){
  if(item.heat)return String(item.heat);
  if(Number.isFinite(Number(item.playCount))&&Number(item.playCount)>0)return shortCount(item.playCount)+'播放';
  return '';
 }
 function seriesCardEl(item,rank){
  const card=btn('');card.className='tcard';
  card.setAttribute('aria-pressed',st.series&&st.series.id===item.id?'true':'false');
  card.append(makeCover(item.cover,item.title));
  const info=el('div',null,'tinfo');
  const t=el('b',item.title||'未命名');t.title=item.title||'';
  info.append(t);
  const bits=[];
  if(rank)bits.push('第 '+rank+' 名');
  if(item.episodes)bits.push(item.episodes+' 集');
  const heat=heatText(item);if(heat)bits.push(heat);
  info.append(el('small',bits.join(' · ')||'—'));
  if(item.description){const d=el('span',item.description,'tdesc');d.title=item.description;info.append(d)}
  card.append(info);
  card.addEventListener('click',()=>{loadSeries(item)});
  return card;
 }
 function renderList(items,{emptyText='没有找到相关剧目，换个剧名或少字重试。',title=''}={}){
  const list=st.els.list;list.replaceChildren();
  if(!items.length){
   list.append(el('p',emptyText,'empty tempty'));
   return;
  }
  for(const it of items)list.append(seriesCardEl(it,it.rank));
  if(title)setNotice('tgListMsg',title,'');
 }

 function setListLoading(text){
  const list=st.els.list;list.replaceChildren();
  const p=el('p',text||'读取中…','empty tempty tloading');list.append(p);
 }

 // ==================== 搜索 / 榜单 ====================

 async function doSearch(raw){
  const q=String(raw??'').trim();
  if(!q){setNotice('tgListMsg','请输入剧名再搜索。','error');return}
  if(isOfflineBlocked())return;
  const seq=++st.searchSeq;
  clearSeriesSelection();
  setNotice('tgListMsg','正在搜索「'+q+'」…','');
  setListLoading('正在搜索…');
  try{
   const data=await call('search',{q});
   if(seq!==st.searchSeq)return;
   const items=Array.isArray(data.items)?data.items:[];
   renderList(items,{emptyText:'没有找到相关剧目。可换个更短的剧名，或直接看榜单。',title:items.length?`搜索「${q}」：${items.length} 部`:'搜索「'+q+'」：无结果'});
  }catch(e){
   if(seq!==st.searchSeq)return;
   st.els.list.replaceChildren();
   setNotice('tgListMsg','搜索失败：'+(e.message||'请稍后重试'),'error');
  }
 }

 async function loadBoard(board){
  if(isOfflineBlocked())return;
  st.board=board;
  for(const [b,button] of Object.entries(st.els.boardBtns||{}))button.setAttribute('aria-pressed',b===board?'true':'false');
  const seq=++st.searchSeq;
  clearSeriesSelection();
  setNotice('tgListMsg',`正在读取${BOARD_NAMES[board]||board}…`,'');
  setListLoading('正在读取榜单…');
  try{
   const data=await call('rank',{board});
   if(seq!==st.searchSeq)return;
   const items=Array.isArray(data.items)?data.items:[];
   renderList(items,{emptyText:'榜单暂时没有数据，请稍后重试或搜索剧名。',title:`${data.name||BOARD_NAMES[board]||'榜单'}：${items.length} 部`});
  }catch(e){
   if(seq!==st.searchSeq)return;
   st.els.list.replaceChildren();
   setNotice('tgListMsg','榜单读取失败：'+(e.message||'请稍后重试'),'error');
  }
 }

 // ==================== 分集 ====================

 async function loadSeries(item){
  if(isOfflineBlocked())return;
  const seq=++st.seriesSeq;
  st.series={id:item.id,title:item.title||'',cover:item.cover||'',heat:heatText(item),episodes:item.episodes||0};
  // 高亮选中卡片
  for(const c of st.els.list.children){if(c.classList&&c.classList.contains('tcard'))c.setAttribute('aria-pressed','false')}
  closePlayer();
  st.episodes=[];st.meta=null;
  const card=st.els.seriesCard;card.hidden=false;
  if(st.els.jobsCard)st.els.jobsCard.hidden=false;
  st.els.sTitle.textContent=st.series.title||'未命名短剧';
  st.els.sMeta.textContent='正在读取分集目录…';
  st.els.sDesc.textContent=item.description||'';
  const epsEl=st.els.eps;epsEl.replaceChildren(el('p','正在读取分集…','empty tempty tloading'));
  setNotice('tgListMsg','');
  card.scrollIntoView({block:'nearest'});
  try{
   const data=await call('episodes',{series_id:item.id});
   if(seq!==st.seriesSeq)return;
   const meta=data.meta||{};const eps=Array.isArray(data.episodes)?data.episodes:[];
   st.meta=meta;st.episodes=eps;
   if(meta.title)st.series.title=meta.title;
   st.els.sTitle.textContent=st.series.title||'未命名短剧';
   st.els.sDesc.textContent=meta.abstract||item.description||'';
   const bits=[];
   if(meta.episode_cnt||eps.length)bits.push(`${meta.episode_cnt||eps.length} 集`);
   if(Array.isArray(meta.category)&&meta.category.length)bits.push(meta.category.slice(0,4).join(' / '));
   const heat=heatText(item);if(heat)bits.push(heat);
   st.els.sMeta.textContent=bits.join(' · ')||'—';
   renderEpisodes(eps);
   updateControls();
  }catch(e){
   if(seq!==st.seriesSeq)return;
   st.els.sMeta.textContent='分集读取失败';
   st.els.eps.replaceChildren();
   const msg=el('p','分集读取失败：'+(e.message||'请稍后重试'),'empty error');
   const retry=btn('重新读取分集');retry.onclick=()=>loadSeries({...st.series,description:item.description||st.els.sDesc.textContent});
   st.els.eps.append(msg,retry);
  }
 }

 function renderEpisodes(eps){
  const root=st.els.eps;root.replaceChildren();
  if(!eps.length){root.append(el('p','该剧暂未返回分集目录。','empty tempty'));return}
  for(const ep of eps){
   const b=btn('第 '+ep.index+' 集','tep');
   b.setAttribute('aria-pressed',st.ep&&st.ep.index===ep.index?'true':'false');
   const tips=[];
   if(ep.duration)tips.push('时长约 '+elapsed(ep.duration));
   if(ep.comment_count)tips.push('评论 '+fmtCount(ep.comment_count)+' 条');
   if(ep.title)tips.push(ep.title);
   b.title=tips.join(' · ')||('第 '+ep.index+' 集');
   b.addEventListener('click',()=>{selectEpisode(ep.index)});
   root.append(b);
  }
 }

 // ==================== 播放 / 弹幕 ====================

 function markEpisodeButtons(){
  if(!st.els.eps)return;
  for(const b of st.els.eps.children){
   if(!b.classList||!b.classList.contains('tep'))continue;
   const idx=Number((b.textContent||'').replace(/[^\d]/g,''));
   b.setAttribute('aria-pressed',st.ep&&idx===st.ep.index?'true':'false');
  }
 }

 function selectEpisode(index,{autoplay=false}={}){
  if(isOfflineBlocked())return;
  const ep=st.episodes.find(e=>e.index===Number(index));
  if(!ep){setNotice('tgTaskMsg','没有找到该集。','error');return}
  st.ep=ep;
  markEpisodeButtons();
  const title=`${st.series?.title||'红果剧场'} · 第 ${ep.index} 集`;
  st.els.pTitle.textContent=title;
  const metaBits=[];
  if(ep.duration)metaBits.push('时长约 '+elapsed(ep.duration));
  if(ep.comment_count)metaBits.push('本集评论数 '+fmtCount(ep.comment_count)+' 条');
  metaBits.push('台词为本机转写');
  st.els.pMeta.textContent=metaBits.join(' · ');
  st.els.playerCard.hidden=false;
  // 起止集号默认跟随当前选中集
  if(st.els.startInput)st.els.startInput.value=String(ep.index);
  if(st.els.endInput)st.els.endInput.value=String(ep.index);
  setNotice('tgPlayMsg','');
  setNotice('tgTaskMsg','');
  // 播放源
  const v=st.els.video;
  stopDanmakuTimer();clearInterval(st.dmTimer);st.dmTimer=null;
  st.shown.clear();st.lastCur=null;st.els.overlay.replaceChildren();
  v.src='/api/theater/stream?vid='+encodeURIComponent(ep.vid);
  try{v.load()}catch{}
  if(autoplay){const p=v.play();if(p&&p.catch)p.catch(()=>{})}
  updateControls();
  // 弹幕
  loadDanmaku(ep);
  st.els.playerCard.scrollIntoView({block:'nearest'});
 }

 function renderDanmakuMeta(ep,data,err){
  const meta=st.els.dmMeta;const note=st.els.dmNote;
  if(err){
   if(meta)meta.textContent='弹幕暂不可用';
   if(note)note.textContent='弹幕获取失败：'+(err.message||'请稍后重试')+'。台词与下载不受影响。';
   return;
  }
  const count=Number(data?.count)||0;
  const total=Number.isFinite(Number(data?.total))&&data.total!==null?Number(data.total):null;
  const partial=!!data?.partial;
  const cc=Number(ep.comment_count)||0;
  if(meta)meta.textContent=`样本 ${fmtCount(count)} 条`+(partial?'（不完整）':'');
  const parts=[
   `样本 ${count} 条${partial?'（样本不完整）':''}`,
   total!==null?`平台弹幕统计 ${fmtCount(total)} 条`:'',
   cc?`本集评论数 ${fmtCount(cc)} 条`:'',
  ].filter(Boolean);
  if(note)note.textContent='口径：弹幕来自 openhongguo 匿名接口，最多 4 页 / 约 360 条，平台只下发精选样本，非全量；'+parts.join('，')+'。评论数与弹幕样本不是同一口径，均不代表全量。';
 }

 async function loadDanmaku(ep){
  const seq=++st.dmSeq;
  st.danmaku=[];st.danmakuLoaded=false;st.shown.clear();st.lastCur=null;
  st.els.dmList.replaceChildren(el('p','正在读取弹幕…','hint'));
  renderDanmakuMeta(ep,null,null);
  if(st.els.dmMeta)st.els.dmMeta.textContent='读取中…';
  if(st.els.dmNote)st.els.dmNote.textContent='';
  try{
   const data=await call('danmaku',{series_id:st.series.id,episode_id:ep.vid});
   if(seq!==st.dmSeq||!st.ep||st.ep.index!==ep.index)return;
   st.danmaku=Array.isArray(data.items)?data.items:[];
   st.danmakuLoaded=true;
   renderDanmakuMeta(ep,data,null);
   renderDanmakuList();
   // 只在正在播放时启动 2 秒浮层计时（暂停时不自动冒弹幕）；play 事件里也会启动。
   const v=st.els.video;
   if(st.danmaku.length&&v&&!v.paused&&!st.dmTimer)startDanmakuTimer();
  }catch(e){
   if(seq!==st.dmSeq||!st.ep||st.ep.index!==ep.index)return;
   st.danmaku=[];st.danmakuLoaded=true;
   renderDanmakuMeta(ep,null,e);
   st.els.dmList.replaceChildren(el('p','弹幕加载失败：'+(e.message||'请稍后重试')+'。可继续播放、下载与解析剧本。','hint'));
  }
 }

 function renderDanmakuList(){
  const root=st.els.dmList;root.replaceChildren();
  st.lastCur=null;
  if(!st.danmaku.length){
   root.append(el('p','本集暂无可采集的弹幕样本（该接口只下发精选弹幕，不代表本集没有评论）。','hint'));
   return;
  }
  const frag=document.createDocumentFragment();
  for(const d of st.danmaku){
   const row=el('div',null,'tdm-item');
   row.dataset.id=d.id||'';row.dataset.ms=String(d.offset_ms);
   const t=el('span',fmtClock(d.offset_ms),'tt');
   const tx=el('span',d.text,'tx');
   row.append(t,tx);
   const tip=[fmtClock(d.offset_ms),d.text];
   if(d.likes)tip.push('赞 '+d.likes);
   row.title=tip.join(' · ')+'（点击跳到该时间）';
   row.addEventListener('click',()=>{
    const v=st.els.video;if(!v)return;
    try{v.currentTime=Math.max(0,(Number(d.offset_ms)||0)/1000)}catch{}
    tickDanmaku(true);
   });
   frag.append(row);
  }
  root.append(frag);
 }

 function currentWindow(){const v=st.els.video;const t=v&&Number.isFinite(v.currentTime)?v.currentTime*1000:0;return {t,from:t-2000,to:t+3500}}

 /** 每 2 秒按 currentTime：高亮/滚动侧栏弹幕 + 叠加显示当前时间窗内的弹幕。 */
 function tickDanmaku(force=false){
  if(!st.ep||!st.danmaku.length)return;
  const v=st.els.video;
  if(!v)return;
  const {from,to}=currentWindow();
  const now=Date.now();
  // 侧栏高亮 + 滚动
  const list=st.els.dmList;if(!list)return;
  const closed=list.hidden;
  let curEl=null;
  for(const row of list.children){
   if(!row.dataset||row.dataset.ms===undefined)continue;
   const ms=Number(row.dataset.ms)||0;
   const active=ms>=from&&ms<=to;
   if(active)row.classList.add('cur');else row.classList.remove('cur');
   if(active&&!curEl)curEl=row;
  }
  if(curEl&&(force||st.lastCur!==curEl.dataset.id)){
   st.lastCur=curEl.dataset.id||'';
   const lr=list.getBoundingClientRect(),rr=curEl.getBoundingClientRect();
   if(rr.top<lr.top||rr.bottom>lr.bottom){
    list.scrollTop+=rr.top-lr.top-list.clientHeight/2+rr.height/2;
   }
  }
  if(closed)return;
  // 浮层：当前时间窗内、尚未显示过的弹幕（每次最多补 6 条，总浮层不超过 14 层）
  const box=st.els.overlay;if(!box)return;
  for(const [id,until] of st.shown){if(until<=now)st.shown.delete(id)}
  if(box.children.length>=14)return;
  let lane=0,added=0;
  for(const d of st.danmaku){
   if(added>=6||box.children.length>=14)break;
   if(d.offset_ms<from||d.offset_ms>to)continue;
   const key=String(d.id||d.offset_ms+':'+d.text);
   if(st.shown.has(key))continue;
   st.shown.set(key,now+5000);
   const f=el('div',String(d.text).slice(0,60),'tfloat');
   f.style.top=(6+(lane%4)*22)+'%';
   lane=added+1;
   added++;
   f.addEventListener('animationend',()=>{try{f.remove()}catch{}});
   box.append(f);
  }
 }

 function startDanmakuTimer(){
  stopDanmakuTimer();
  st.dmTimer=setInterval(()=>{try{tickDanmaku()}catch{}},2000);
 }
 function stopDanmakuTimer(){
  if(st.dmTimer){clearInterval(st.dmTimer);st.dmTimer=null}
 }

 // ==================== 下载 ====================

 function readRange(){
  const s=Number(st.els.startInput?.value),e=Number(st.els.endInput?.value);
  if(!Number.isInteger(s)||s<1||s>9999)throw Error('起始集号需为 1–9999 的整数。');
  if(!Number.isInteger(e)||e<1||e>9999)throw Error('结束集号需为 1–9999 的整数。');
  if(e<s)throw Error('结束集号不能小于起始集号。');
  return {start:s,end:e};
 }
 function showJobActions(btns){
  const wrap=st.els.jobActions;if(!wrap)return;
  wrap.replaceChildren(...btns);
 }
 function renderTask(task){
  if(!task)return;
  const bits=[];
  if(task.status==='running')bits.push(`下载中：${task.done}/${task.total} 集`);
  else if(task.status==='done')bits.push(`下载完成：${task.done}/${task.total} 集`);
  else bits.push(`下载失败：${task.done}/${task.total} 集`);
  if(task.failed&&task.failed.length)bits.push(`失败 ${task.failed.length} 集（第 ${task.failed.map(f=>f.index).join('、')} 集：${task.failed[0].error||'下载失败'}）`);
  if(task.reused)bits.push('复用了进行中的下载任务');
  if(task.status==='done')bits.push('已落盘到数据目录 hgweb-downloads/'+(task.title||st.series?.title||'剧名')+'/第N集.mp4');
  const type=task.status==='done'?'ok':task.status==='error'?'error':'';
  setNotice('tgTaskMsg',bits.join('；'),type);
 }
 async function startDownload(start,end,label){
  if(isOfflineBlocked())return;
  if(!st.series)return setNotice('tgTaskMsg','请先搜索并选择一部剧。','error');
  if(st.taskRunning)return setNotice('tgTaskMsg','已有下载任务进行中，请等待完成。','error');
  if(st.jobRunning)return setNotice('tgTaskMsg','剧本解析进行中，请等待完成后再下载。','error');
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start)return setNotice('tgTaskMsg','起止集号无效。','error');
  clearInterval(st.taskTimer);st.taskTimer=null;st._taskErr=0;
  st.taskRunning=true;updateControls();
  showJobActions([]);
  setNotice('tgTaskMsg',`正在创建下载任务：${label||`第 ${start}–${end} 集`}…`,'');
  try{
   const data=await postJson('download',{series_id:st.series.id,start,end});
   const task=data.task||data;
   renderTask(task);
   if(task.status==='done'||task.status==='error'){st.taskRunning=false;updateControls();return}
   st.taskTimer=setInterval(async()=>{
    try{
     const t=(await call('task',{id:task.id})).task;
     renderTask(t);
     if(t.status!=='running'){
      clearInterval(st.taskTimer);st.taskTimer=null;st.taskRunning=false;updateControls();
     }
    }catch(e){
     // 瞬时失败：继续轮询几次再放弃
     st._taskErr=(st._taskErr||0)+1;
     if(st._taskErr>=4){
      clearInterval(st.taskTimer);st.taskTimer=null;st.taskRunning=false;updateControls();
      setNotice('tgTaskMsg','下载进度查询失败：'+(e.message||'请稍后重试'),'error');
     }
    }
   },1200);
  }catch(e){
   st.taskRunning=false;updateControls();
   setNotice('tgTaskMsg','下载失败：'+(e.message||'请稍后重试'),'error');
  }
 }

 // ==================== 解析剧本 ====================

 function renderSteps(job){
  const ol=st.els.steps;if(!ol)return;
  ol.replaceChildren();
  const steps=Array.isArray(job?.steps)?job.steps:[];
  if(!steps.length){ol.append(el('li','等待开始…','running'));return}
  for(const s of steps){
   const cls=s.status==='running'?'running':s.status==='error'?'error':s.status==='done'?'done':'';
   const time=s.at?new Date(s.at).toLocaleTimeString('zh-CN',{hour12:false}):'';
   const mark=s.status==='done'?'✓':s.status==='error'?'✗':'…';
   const li=el('li');
   li.className=cls;
   li.textContent=`${time}  ${mark} ${s.name}${s.detail?'　'+s.detail:''}`;
   ol.append(li);
  }
  ol.scrollTop=ol.scrollHeight;
 }
 function libraryBtn(){
  const b=el('button','去剧本库查看','primary');b.type='button';b.id='tgGoLibrary';
  b.addEventListener('click',goLibrary);
  return b;
 }
 async function goLibrary(){
  // 优先触发既有导航（desk.js 的 tabLibrary 处理器），再刷新共享剧本库。
  try{
   const tab=byId('tabLibrary');
   if(tab)tab.click();
   if(typeof window.library==='function'){try{await window.library()}catch{}}
   if(typeof window.renderLibrary==='function'){try{await window.renderLibrary()}catch{}}
   // 兜底：若既有导航没有把场景切到剧本库，手动切一次。
   const lib=byId('libraryPage'),th=byId('theater');
   if(lib&&lib.hidden){
    if(th)th.hidden=true;
    lib.hidden=false;
    for(const id of ['radar','studio','shelf','insight','guide','theater']){const s=byId(id);if(s&&id!=='libraryPage'&&id!=='theater')s.hidden=true}
    if(tab)tab.setAttribute('aria-pressed','true');
    const tt=byId('tabTheater');if(tt)tt.setAttribute('aria-pressed','false');
    if(typeof window.renderLibrary==='function'){try{await window.renderLibrary()}catch{}}
   }
  }catch(e){setNotice('tgTaskMsg','切换剧本库失败：'+(e.message||'请手动点击「剧本库」'),'error')}
 }
 async function startParse(){
  if(isOfflineBlocked())return;
  if(!st.series)return setNotice('tgTaskMsg','请先搜索并选择一部剧。','error');
  if(st.jobRunning)return setNotice('tgTaskMsg','已有剧本解析任务进行中，请等待完成。','error');
  if(st.taskRunning)return setNotice('tgTaskMsg','下载任务进行中，请等待完成后再解析。','error');
  let range2;try{range2=readRange()}catch(e){return setNotice('tgTaskMsg',e.message,'error')}
  clearInterval(st.taskTimer);st.taskTimer=null;st.taskRunning=false;
  clearInterval(st.jobTimer);st.jobTimer=null;
  st.jobRunning=true;st.job=null;st.jobId=null;
  updateControls();showJobActions([]);
  renderSteps({steps:[]});
  setNotice('tgTaskMsg',`正在创建解析任务：第 ${range2.start}–${range2.end} 集…`,'');
  try{
   const data=await postJson('parse',{series_id:st.series.id,start:range2.start,end:range2.end});
   const jobId=data.jobId;
   if(!jobId)throw Error('未返回任务编号');
   st.jobId=jobId;
   const extra=[];
   if(data.clamped)extra.push(`已按单任务默认上限截取为第 ${data.start}–${data.end} 集`);
   setNotice('tgTaskMsg',`解析任务已开始：第 ${data.start}–${data.end} 集${extra.length?'（'+extra.join('；')+'）':''}。后台进行中，可继续播放或浏览。`,'');
   pollJob(jobId);
  }catch(e){
   st.jobRunning=false;updateControls();
   setNotice('tgTaskMsg','创建解析任务失败：'+(e.message||'请稍后重试'),'error');
  }
 }
 function pollJob(jobId){
  clearInterval(st.jobTimer);
  let misses=0;
  const tick=async()=>{
   try{
    const job=await call('job',{id:jobId});
    misses=0;
    st.job=job;
    renderSteps(job);
    if(job.status==='unknown')return;
    if(job.status==='running'){
     const last=(job.steps||[]).at(-1);
     setNotice('tgTaskMsg',`正在解析${last?`：${last.name}${last.detail?' · '+last.detail:''}`:''}…`,'');
     return;
    }
    clearInterval(st.jobTimer);st.jobTimer=null;st.jobRunning=false;updateControls();
    if(job.status==='done'){
     const ids=Array.isArray(job.reportIds)?job.reportIds:[];
     const titles=(job.reports||[]).map(r=>r.title).filter(Boolean);
     const bits=[`解析完成：已生成 ${ids.length} 份报告，已存入剧本库`];
     if(titles.length)bits.push(titles.join('、'));
     if(job.warning)bits.push(job.warning);
     setNotice('tgTaskMsg',bits.join('；')+'。','ok');
     showJobActions([libraryBtn()]);
    }else{
     const err=job.error||'剧本解析失败';
     const errStep=[...(job.steps||[])].reverse().find(s=>s.status==='error');
     const detail=errStep&&errStep.detail?`（${String(errStep.detail).slice(0,120)}）`:'';
     setNotice('tgTaskMsg',`解析失败：${err}${detail}${job.warning?'；'+job.warning:''}`,'error');
     const retry=btn('重新解析');retry.type='button';retry.onclick=()=>{showJobActions([]);startParse()};
     showJobActions([retry]);
    }
   }catch(e){
    misses++;
    if(misses>=5){
     clearInterval(st.jobTimer);st.jobTimer=null;st.jobRunning=false;updateControls();
     setNotice('tgTaskMsg','解析进度查询失败：'+(e.message||'请稍后重试')+'。可稍后重新解析或查看剧本库。','error');
    }
   }
  };
  st.jobTimer=setInterval(tick,1000);
  tick();
 }

 // ==================== 视频事件 ====================

 function bindVideo(){
  const v=st.els.video;if(!v)return;
  v.addEventListener('loadstart',()=>{
   if(!st.ep||!v.getAttribute('src'))return;
   setNotice('tgPlayMsg','正在加载片源：首次播放需本机下载并解密该集，可能需要数十秒，请稍候…','');
  });
  v.addEventListener('play',()=>{if(st.danmaku.length)startDanmakuTimer();tickDanmaku(true)});
  v.addEventListener('playing',()=>{setNotice('tgPlayMsg','');if(st.danmaku.length){startDanmakuTimer();tickDanmaku(true)}});
  v.addEventListener('pause',()=>{stopDanmakuTimer()});
  v.addEventListener('ended',()=>{
   stopDanmakuTimer();
   if(!st.els.auto||!st.els.auto.checked)return;
   const nx=nextEp();
   if(nx)selectEpisode(nx.index,{autoplay:true});
  });
  v.addEventListener('seeked',()=>{st.shown.clear();st.els.overlay.replaceChildren();st.lastCur=null;tickDanmaku(true)});
  v.addEventListener('timeupdate',()=>{
   // timeupdate 高频，只做轻量高亮（不创建浮层节点）；浮层由 2 秒定时器负责。
   if(!st.danmaku.length||!st.els.dmList)return;
   const {from,to}=currentWindow();
   let first=null;
   for(const row of st.els.dmList.children){
    if(!row.dataset||row.dataset.ms===undefined)continue;
    const ms=Number(row.dataset.ms)||0;
    const active=ms>=from&&ms<=to;
    if(active)row.classList.add('cur');else row.classList.remove('cur');
    if(active&&!first)first=row;
   }
   st._tvCur=first;
  });
  v.addEventListener('error',()=>{
   if(!st.ep)return;
   if(!v.getAttribute('src'))return;
   const code=v.error&&v.error.code;
   setNotice('tgPlayMsg',`播放失败${code?'（错误码 '+code+'）':''}：该集片源可能暂不可用，或编码无法被浏览器直接解码。可稍后重试，或点「下载本集」后使用本地播放器打开。`,'error');
  });
  v.addEventListener('loadedmetadata',()=>{setNotice('tgPlayMsg','');tickDanmaku(true)});
 }

 function bindEvents(){
  const e=st.els;
  e.form.addEventListener('submit',ev=>{ev.preventDefault();doSearch(e.input.value)});
  for(const [b,button] of Object.entries(e.boardBtns||{}))button.addEventListener('click',()=>loadBoard(b));
  e.sClose.addEventListener('click',()=>{st.els.seriesCard.hidden=true;updateControls()});
  e.prev.addEventListener('click',()=>{const p=prevEp();if(p)selectEpisode(p.index,{autoplay:true})});
  e.next.addEventListener('click',()=>{const n=nextEp();if(n)selectEpisode(n.index,{autoplay:true})});
  e.dlOne.addEventListener('click',()=>{
   if(isOfflineBlocked())return;
   if(!st.ep)return setNotice('tgTaskMsg','请先在上方选择一集。','error');
   startDownload(st.ep.index,st.ep.index,`第 ${st.ep.index} 集`);
  });
  e.dlRange.addEventListener('click',()=>{
   if(isOfflineBlocked())return;
   let r;try{r=readRange()}catch(err){return setNotice('tgTaskMsg',err.message,'error')}
   startDownload(r.start,r.end,`第 ${r.start}–${r.end} 集`);
  });
  e.parseBtn.addEventListener('click',startParse);
  bindVideo();

  // 离线开关联动（index.html 的 #offline 可能由内联脚本初始化为已勾选）
  const off=byId('offline');
  if(off)off.addEventListener('change',()=>{updateMode();updateControls();if(offlineNow())setNotice('tgListMsg','已切换为页面离线：红果剧场联网功能已停用，关闭「页面离线」后可继续。','');else setNotice('tgListMsg','已关闭页面离线：可搜索、播放、下载与解析。','')});

  // 离开剧场时隐藏本页并停掉浮层计时；视频暂停，避免切换页面后继续出声。
  const away=['tabRadar','tabStudio','tabBook','tabLibrary','tabInsight','tabGuide'];
  for(const id of away){
   const tab=byId(id);if(!tab)continue;
   tab.addEventListener('click',()=>{
    const root=byId('theater');if(root)root.hidden=true;
    const tt=byId('tabTheater');if(tt)tt.setAttribute('aria-pressed','false');
    stopDanmakuTimer();
    const v=st.els.video;if(v){try{v.pause()}catch{}}
   });
  }
 }

 // ==================== 显示/导航 ====================

 function show(){
  // 复用内联脚本的 page(false) 收起已有场景；再把剧场露出。
  try{if(typeof page==='function')page(false)}catch{}
  for(const id of ['radar','studio','shelf','libraryPage','insight','guide']){const s=byId(id);if(s)s.hidden=true}
  // 检查面板若打开也一并收起
  const cp=byId('checkPanel');if(cp)cp.hidden=true;
  for(const id of ['tabRadar','tabStudio','tabBook','tabLibrary','tabInsight','tabGuide']){const t=byId(id);if(t)t.setAttribute('aria-pressed','false')}
  const tt=byId('tabTheater');if(tt)tt.setAttribute('aria-pressed','true');
  const root=byId('theater');if(root)root.hidden=false;
  updateMode();updateControls();
  try{window.scrollTo(0,0)}catch{}
 }

 function init(){
  if(st.inited)return window.TheaterUI;
  const root=byId('theater');
  if(!root)return window.TheaterUI;
  if(!buildDom())return window.TheaterUI;
  st.inited=true;
  bindEvents();
  updateMode();updateControls();
  // 初始空态
  const hint=el('p','输入剧名搜索，或点上方「热门榜 / 推荐榜 / 最新榜」浏览。选择剧集后可播放、看弹幕、下载本集，并把下载视频在本机转写成剧本。','empty tempty');
  st.els.list.append(hint);
  // 绑定导航按钮：不覆盖 lead 的处理器，用 addEventListener 叠加；再确保剧场露出。
  const tt=byId('tabTheater');
  if(tt)tt.addEventListener('click',()=>{setTimeout(show,0)});
  // 若初始 URL 指向 /theater 或 hash，则直接显示
  if(/^#?\/?theater$/.test(location.hash.replace(/^#\/?/,''))||location.pathname.endsWith('/theater'))show();
  return window.TheaterUI;
 }

 window.TheaterUI={
  init,
  show,
  refresh:()=>{if(st.inited){updateMode();updateControls()}},
  // 供调试/集成使用
  _state:st,
 };
})();
