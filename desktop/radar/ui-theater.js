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
 const fmtCommentTime=iso=>{
  const d=iso?new Date(iso):null;
  if(!d||Number.isNaN(d.getTime()))return '';
  const p=n=>String(n).padStart(2,'0');
  const y=d.getFullYear()===new Date().getFullYear()?'':d.getFullYear()+'-';
  return `${y}${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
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

 // ==================== 可播性 / 编码提示（与 theater.mjs 纯函数文案保持同源） ====================
 // 片源多为 HEVC/H.265，浏览器兼容性因系统/版本而异；ByteVC2（H.266/VVC）浏览器无法直解，
 // 只能下载后用支持 VVC 的本地播放器播放。不要承诺“一定能播”。
 const PLAYBACK_HINT='片源多为 HEVC/H.265，浏览器兼容性因系统与版本而异（Mac/Safari 通常可直解）；ByteVC2（H.266/VVC）仅能下载后用支持 VVC 的本地播放器播放，页面不保证一定能播。';
 const BVC2_NOTICE='本集仅提供 ByteVC2（H.266/VVC）片源，浏览器无法直接解码；请点『下载本集』后使用本地播放器';
 const PLAYBACK_FALLBACK='片源可能为 HEVC/H.265 或 ByteVC2 编码；Mac/Safari 通常可直解，其他浏览器可下载后本地播放。';
 const PRECHECK_TIMEOUT_MS=4000;
 const BVC2_CODECS=['bytevc2','vvc','vvc1','vvi1','h266'];

 /** codec 字段 -> 面向用户的短编码名；未知原样返回，空值不编造。 */
 function codecDisplayName(codec){
  const raw=String(codec??'').trim();
  if(!raw)return '';
  const c=raw.toLowerCase();
  if(BVC2_CODECS.includes(c))return 'ByteVC2';
  if(['hevc','h265','hvc1','hev1','bytevc1'].includes(c))return 'HEVC';
  if(['h264','avc','avc1'].includes(c))return 'H.264';
  return raw;
 }
 /** 归一化 /video_url 响应：只依据上游字段判断可播性与编码/清晰度，取不到不编造。 */
 function sourceInfo(info){
  const i=info&&typeof info==='object'?info:{};
  const rawCodec=String(i.codec??'').trim();
  const c=rawCodec.toLowerCase();
  const rawQuality=String(i.definition??'').trim();
  const quality=rawQuality==='?'||rawQuality==='？'?'':rawQuality;
  const codecName=codecDisplayName(rawCodec);
  const bvc2=(!!c&&BVC2_CODECS.includes(c))||i.playable===false;
  return {
   codec:rawCodec, codecName, quality,
   metaText:[codecName,quality].filter(Boolean).join(' '),
   playable:bvc2?false:(i.playable===true?true:null),
   bvc2Only:bvc2,
   detail:String(i.detail??'').trim(),
  };
 }
 /** 播放失败/预检结论 -> 中文提示（优先上游 detail/BVC2 文案，否则给出兼容性提示）。 */
 function playbackFailureText(code,detail,precheck){
  const src=sourceInfo(precheck);
  const raw=String(detail??'').trim().replace(/[。；;.\s]+$/,'');
  if(src.bvc2Only||/ByteVC2|H\.266|VVC|BVC2/i.test(raw))return BVC2_NOTICE;
  const c=Number(code);
  const codeTxt=code!==null&&code!==undefined&&code!==''&&Number.isFinite(c)?`（错误码 ${c}）`:'';
  const tail='可点『下载本集』后使用本地播放器打开，或重试播放。';
  if(raw)return `播放失败${codeTxt}：${raw}；${PLAYBACK_FALLBACK}${tail}`;
  return `播放失败${codeTxt}：片源可能暂不可用，或可能为 HEVC/H.265 或 ByteVC2 编码；Mac/Safari 通常可直解，其他浏览器可下载后本地播放。${tail}`;
 }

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
  comments:[],       // [{id,text,likes,time,user?}]（剧集级评论，按剧集条目聚合，不是分集弹幕）
  commentsSeries:null,
  commentsLoaded:false,
  commentsLoading:false,
  commentsMeta:null,
  commentsPage:0,
  commentsHasMore:false,
  commentsError:'',
  commentsRetry:null, // {page,append}
  searchSeq:0, seriesSeq:0, dmSeq:0, cmSeq:0,
  taskTimer:null, jobTimer:null, dmTimer:null,
  jobRunning:false, jobId:null, job:null,
  taskRunning:false,
  dlReq:null,        // 最近一次下载请求的起止集号（失败兜底显示真实集号用）
  // 播放预检与错误状态（每次选集/重试递增 playSeq，过期响应丢弃）
  playSeq:0, playInfo:null, playInfoError:'', playState:'idle', nowMetaBase:[],
  shown:new Map(),   // 浮层去重：id -> 过期时间
  lastCur:null,
  els:{},
 };

 const BOARD_NAMES={hot:'热门榜',recommend:'推荐榜',new:'最新榜'};

 // ==================== 只读上下文钩子（供「拆爆款 · 边看边拆」读取） ====================
 // 只写 window.__theaterCtx 并派发 'theater:ctx' 事件，不改变剧场任何既有逻辑/文案/请求。
 // 在选中剧/集、解析完成（job.reports 含 episode）时发布；reportIds 为本会话内解析出的剧场转写报告。
 function publishTheaterCtx(){
  try{
   if(!st.series){
    window.__theaterCtx=null;
    window.dispatchEvent(new CustomEvent('theater:ctx',{detail:null}));
    return;
   }
   const ep=st.ep||null;
   const hit=ep&&st.reportMap?st.reportMap[ep.index]:null;
   const detail={
    seriesId:st.series.id??'',
    seriesTitle:st.series.title||'',
    episodeIndex:ep?ep.index:null,
    episodeTitle:ep?.title||'',
    episodeVid:ep?.vid||'',
    reportIds:hit&&hit.reportId?[hit.reportId]:[],
    parsedAt:hit?.parsedAt||null,
   };
   window.__theaterCtx=detail;
   window.dispatchEvent(new CustomEvent('theater:ctx',{detail}));
  }catch{}
 }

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
#theater .tcm{border:1px solid var(--line);border-radius:4px;padding:10px 12px;background:#fff;min-width:0}
#theater .tcm h3{font-size:15px}
#theater .tcm-meta{color:var(--sub);font-size:12px;font-variant-numeric:tabular-nums}
#theater .tcm-list{max-height:440px;overflow:auto;margin-top:8px;padding-right:4px}
#theater .tcm-item{padding:9px 4px;border-bottom:1px solid #eee;font-size:13px;line-height:1.6}
#theater .tcm-item:last-child{border-bottom:0}
#theater .tcm-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;color:var(--sub);font-size:12px;font-variant-numeric:tabular-nums;margin-bottom:2px}
#theater .tcm-user{color:var(--ink);font-size:12px;font-weight:650}
#theater .tcm-likes{margin-left:auto}
#theater .tcm-text{margin:2px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
#theater .tcm-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px}
#theater .tcm-msg{margin:6px 0 0}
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
  hl.append(el('h1','红果剧场'),el('p','公开播放/下载 · 弹幕与评论对照 · 本机转写剧本；台词为本机语音识别稿，不是原始拍摄剧本，仅供研究。','tintro'));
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

  // 剧集评论（与弹幕分开）：按剧集/作品条目聚合，不随分集切换；最多 2 页 / 100 条。
  const cm=el('section',null,'tcm');cm.id='tgComments';
  const cmHead=el('div',null,'line');
  const cmMeta=el('small');cmMeta.id='tgCmMeta';cmMeta.className='tcm-meta';
  cmHead.append(el('h3','评论'),cmMeta);
  const cmNote=el('p',null,'thint');cmNote.id='tgCmNote';
  const cmMsg=el('p',null,'thint tcm-msg');cmMsg.id='tgCmMsg';cmMsg.setAttribute('role','status');cmMsg.hidden=true;
  const cmList=el('div',null,'tcm-list');cmList.id='tgCmList';
  const cmActions=el('div',null,'tcm-actions');cmActions.id='tgCmActions';
  const cmMore=btn('加载更多评论');cmMore.id='tgCmMore';cmMore.hidden=true;
  const cmRetry=btn('重试');cmRetry.id='tgCmRetry';cmRetry.hidden=true;
  cmActions.append(cmMore,cmRetry);
  cm.append(cmHead,cmNote,cmMsg,cmList,cmActions);

  // 播放器旁固定一行编码/兼容性提示（始终显示，不承诺一定能播）。
  const codecNote=el('p',PLAYBACK_HINT,'thint');codecNote.id='tgCodecNote';
  const playMsg=notice('tgPlayMsg');
  const playActions=el('div',null,'flex');playActions.id='tgPlayActions';playActions.hidden=true;
  const playRetry=btn('重试播放');playRetry.id='tgPlayRetry';
  const playDownload=btn('下载本集');playDownload.id='tgPlayDownload';
  playActions.append(playRetry,playDownload);
  // 播放提示与操作紧贴播放器，评论在下方。
  playerCard.append(stage,codecNote,playMsg,playActions,cm);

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
  const hint=el('p','「下载本集 / 下载范围」把正片解密落盘到数据目录的 hgweb-downloads/<剧名>/第<集号>集.mp4；「解析剧本」会在后台下载所选集数（默认最多 3 集，单任务上限 5 集）→ 本机语音识别台词 → 采集弹幕 → 生成 Markdown + SRT 并存入剧本库。起止集号默认跟随当前选中集，可手动修改；解析期间可继续播放/浏览。','thint');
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
   cmMeta,cmNote,cmMsg,cmList,cmMore,cmRetry,
   codecNote,playMsg,playActions,playRetry,playDownload,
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

 function setPlayActions(show){
  const wrap=st.els.playActions;if(!wrap)return;
  wrap.hidden=!show;
 }
 function clearVideoSource(){
  const v=st.els.video;if(!v)return;
  try{v.pause()}catch{}
  v.removeAttribute('src');try{v.load()}catch{}
  if(st.els.overlay)st.els.overlay.replaceChildren();
 }
 /** 重置当前集播放预检/错误状态；递增 playSeq 让在途的 video_url 预检响应失效。 */
 function resetPlaybackState(){
  st.playSeq++;
  st.playInfo=null;st.playInfoError='';st.playState='idle';st.nowMetaBase=[];
  setPlayActions(false);
 }
 /** 在 #tgNowMeta 追加编码/清晰度（仅在上游返回 codec/definition 时标注，取不到不编造）。 */
 function setNowMeta(info){
  const bits=Array.isArray(st.nowMetaBase)?[...st.nowMetaBase]:[];
  if(info){
   const meta=sourceInfo(info).metaText;
   if(meta)bits.push('片源 '+meta);
  }
  if(st.els.pMeta)st.els.pMeta.textContent=bits.join(' · ');
 }

 function clearSeriesSelection({keepPlayer=false}={}){
  st.series=null;st.meta=null;st.episodes=[];st.ep=null;st.danmaku=[];st.danmakuLoaded=false;
  publishTheaterCtx();
  if(st.els.seriesCard)st.els.seriesCard.hidden=true;
  if(st.els.jobsCard)st.els.jobsCard.hidden=!(st.jobRunning||st.taskRunning);
  if(!keepPlayer)closePlayer();
  updateControls();
 }
 function closePlayer(){
  stopDanmakuTimer();
  clearInterval(st.dmTimer);st.dmTimer=null;
  st.ep=null;st.danmaku=[];st.danmakuLoaded=false;st.shown.clear();st.lastCur=null;
  resetPlaybackState();
  resetComments();
  clearVideoSource();
  if(st.els.playerCard)st.els.playerCard.hidden=true;
  updateControls();
 }
 function isOfflineBlocked(){
  if(!offlineNow())return false;
  setNotice('tgListMsg','页面离线：红果剧场需要联网搜索、播放、下载、弹幕与评论。请关闭右上「页面离线」后重试。','error');
  updateMode();
  return true;
 }
 function updateMode(){
  const m=st.els.mode;if(!m)return;
  const off=offlineNow();
  m.className='tmode'+(off?' off':'');
  m.textContent=off
   ?'页面离线：红果剧场需要联网搜索、播放、下载、弹幕与评论。请关闭右上「页面离线」后重试；已加载的页面内容仍可查看。'
   :'本页可联网：搜索、榜单、播放、下载、弹幕与评论均经本机服务访问红果公开接口；解析只对本机已下载视频做本机转写。弹幕为匿名接口精选样本；评论列表按剧集条目聚合、最多 2 页 / 100 条，均非全量。';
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
  if(els.cmMore)els.cmMore.disabled=off||st.commentsLoading;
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
   publishTheaterCtx();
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
   if(ep.comment_count)tips.push('分集评论数 '+fmtCount(ep.comment_count)+' 条');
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

 /** 静默预检 /video_url：超时/失败都不抛（有超时、失败静默回退到 /stream）。 */
 async function checkVideoUrl(vid,timeoutMs=PRECHECK_TIMEOUT_MS){
  const ctrl=typeof AbortController==='function'?new AbortController():null;
  const timer=ctrl?setTimeout(()=>{try{ctrl.abort()}catch{}},timeoutMs):null;
  try{
   const data=await call('video_url',{vid},ctrl?{signal:ctrl.signal}:{});
   return {ok:true,data:data&&typeof data==='object'?data:{},error:''};
  }catch(e){
   const name=String(e?.name||'');
   const msg=String(e?.message||'');
   const aborted=name==='AbortError'||/aborted|abort/i.test(name+' '+msg);
   return {ok:false,data:null,error:aborted?'片源预检超时':(msg||'片源预检失败')};
  }finally{if(timer)clearTimeout(timer)}
 }

 /** 把预检/接口错误里可读的上游中文 detail 取出来；本模块通用兜底/超时文案不当 detail。 */
 function cleanPrecheckDetail(msg){
  const m=String(msg||'').trim();
  if(!m)return '';
  if(/预检超时|播放地址读取失败|播放地址预检|未收到有效数据|请求失败 \d+/.test(m))return '';
  return /[\u4e00-\u9fff]/.test(m)?m.slice(0,180):'';
 }

 /**
  * 选集后：先清旧片源，静默预检 video_url（超时/失败回退），再决定：
  *  - 预检明确 BVC2-only/playable=false：不设置 <video>.src，播放器区域给明确中文提示；
  *  - 其他情况：照常 /stream 播放（预检只用于标注编码/清晰度与失败归类）。
  */
 async function loadEpisodeMedia(ep,{autoplay=false}={}){
  const seq=++st.playSeq;
  st.playInfo=null;st.playInfoError='';st.playState='precheck';
  setPlayActions(false);
  setNowMeta(null);
  setNotice('tgPlayMsg','正在预检片源信息…','');
  // 立即停掉旧片源，避免预检期间上一集还在播放。
  stopDanmakuTimer();clearInterval(st.dmTimer);st.dmTimer=null;
  st.shown.clear();st.lastCur=null;
  clearVideoSource();
  const r=await checkVideoUrl(ep.vid);
  if(seq!==st.playSeq||!st.ep||st.ep.index!==ep.index)return;
  if(r.ok){
   st.playInfo=r.data;st.playInfoError='';
   setNowMeta(st.playInfo);
  }else{
   st.playInfo=null;st.playInfoError=r.error;
  }
  if(sourceInfo(st.playInfo).bvc2Only){
   st.playState='bvc2';
   clearVideoSource();
   setNotice('tgPlayMsg',BVC2_NOTICE,'error');
   setPlayActions(true);
   updateControls();
   return;
  }
  // 正常/未知/预检失败：静默回退到流播放。
  st.playState='loading';
  const v=st.els.video;
  v.src='/api/theater/stream?vid='+encodeURIComponent(ep.vid);
  try{v.load()}catch{}
  if(autoplay){const p=v.play();if(p&&p.catch)p.catch(()=>{})}
  updateControls();
 }

 /**
  * 播放失败时短探测 /stream（Range 0-0）以读取非 2xx 的 JSON error/detail：
  * <video> 的 error 事件拿不到响应体，而 stream 的 415 BVC2 / 502 熔断文案正是
  * 上游/接口的 detail。2xx 说明服务端可出流（可能是浏览器解码问题），不取其正文。
  */
 async function probeStreamError(vid,timeoutMs=3500){
  const ctrl=typeof AbortController==='function'?new AbortController():null;
  const timer=ctrl?setTimeout(()=>{try{ctrl.abort()}catch{}},timeoutMs):null;
  try{
   const res=await fetch('/api/theater/stream?vid='+encodeURIComponent(vid),{cache:'no-store',headers:{Range:'bytes=0-0'},...(ctrl?{signal:ctrl.signal}:{})});
   if(res.ok){try{const p=res.body&&res.body.cancel&&res.body.cancel();if(p&&p.catch)p.catch(()=>{})}catch{};return {ok:true,detail:'',status:res.status}}
   let data=null;
   try{data=await res.json()}catch{}
   return {ok:false,detail:String(data?.error||data?.detail||'').trim(),status:res.status};
  }catch{return {ok:false,detail:'',status:0}}
  finally{if(timer)clearTimeout(timer)}
 }

 /** 播放失败：优先展示上游/预检 detail/BVC2 文案；否则给 HEVC/BVC2 兼容性提示；保留下载与重试。 */
 async function showPlaybackFailure(ep,seq,code){
  if(seq!==st.playSeq||!st.ep||st.ep.index!==ep.index)return;
  let src=sourceInfo(st.playInfo);
  let detail=src.detail||cleanPrecheckDetail(st.playInfoError);
  if(!detail&&!src.bvc2Only){
   // 预检超时/失败或未给 detail：再短预检一次，尽量拿到上游 detail / BVC2 结论。
   const r=await checkVideoUrl(ep.vid,2500);
   if(seq!==st.playSeq||!st.ep||st.ep.index!==ep.index)return;
   if(r.ok&&r.data){
    st.playInfo=r.data;st.playInfoError='';setNowMeta(st.playInfo);
    src=sourceInfo(st.playInfo);
    if(src.bvc2Only){
     st.playState='bvc2';clearVideoSource();
     setNotice('tgPlayMsg',BVC2_NOTICE,'error');setPlayActions(true);return;
    }
    detail=src.detail||'';
   }else if(r.error){st.playInfoError=r.error;}
  }
  if(src.bvc2Only){
   st.playState='bvc2';clearVideoSource();
   setNotice('tgPlayMsg',BVC2_NOTICE,'error');setPlayActions(true);return;
  }
  if(!detail){
   // 仍无 detail：直接短探 stream 非 2xx 的 JSON error/detail（如 415 BVC2、502 熔断原因）。
   const probe=await probeStreamError(ep.vid);
   if(seq!==st.playSeq||!st.ep||st.ep.index!==ep.index)return;
   if(probe.detail)detail=probe.detail;
   else if(probe.status===415)detail='该集仅提供浏览器无法直接播放的编码（可能为 ByteVC2/H.266/VVC）';
  }
  if(!detail)detail=cleanPrecheckDetail(st.playInfoError);
  st.playState='error';
  setNotice('tgPlayMsg',playbackFailureText(code,detail,st.playInfo),'error');
  setPlayActions(true);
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
  if(ep.comment_count)metaBits.push('分集评论数 '+fmtCount(ep.comment_count)+' 条');
  metaBits.push('台词为本机转写');
  st.nowMetaBase=metaBits;
  st.els.pMeta.textContent=metaBits.join(' · ');
  st.els.playerCard.hidden=false;
  // 起止集号默认跟随当前选中集
  if(st.els.startInput)st.els.startInput.value=String(ep.index);
  if(st.els.endInput)st.els.endInput.value=String(ep.index);
  setNotice('tgPlayMsg','');
  setNotice('tgTaskMsg','');
  updateControls();
  // 预检 + 播放（预检失败静默回退；预检不阻塞其它面板的加载）
  loadEpisodeMedia(ep,{autoplay});
  // 弹幕
  loadDanmaku(ep);
  // 评论（剧集级）：同一部剧只自动加载一次，切集不重复请求；失败后由「重试」手动加载。
  if(st.commentsSeries!==st.series?.id)loadComments(1);
  publishTheaterCtx();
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
   total!==null?`弹幕接口统计 ${fmtCount(total)} 条`:'',
   cc?`分集评论数 ${fmtCount(cc)} 条`:'',
  ].filter(Boolean);
  if(note)note.textContent='口径：弹幕来自 openhongguo 匿名接口，最多 4 页 / 约 360 条，平台只下发精选样本，非全量；'+parts.join('，')+'。分集评论数、弹幕样本与评论列表总数不是同一口径，均不代表全量。';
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
   root.append(el('p','本集暂无可采集的弹幕样本（该接口只下发精选弹幕，不代表本集没有弹幕或评论；剧集评论见下方）。','hint'));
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

 // ==================== 剧集评论（与弹幕分开） ====================

 function resetComments(){
  st.cmSeq++;
  st.comments=[];st.commentsSeries=null;st.commentsLoaded=false;st.commentsLoading=false;
  st.commentsMeta=null;st.commentsPage=0;st.commentsHasMore=false;st.commentsError='';st.commentsRetry=null;
  const els=st.els;
  if(els.cmList)els.cmList.replaceChildren();
  if(els.cmMeta)els.cmMeta.textContent='';
  if(els.cmNote)els.cmNote.textContent='';
  if(els.cmMsg){els.cmMsg.textContent='';els.cmMsg.hidden=true}
  if(els.cmMore){els.cmMore.hidden=true;els.cmMore.disabled=false}
  if(els.cmRetry)els.cmRetry.hidden=true;
 }

 function renderCommentsMeta(data,err){
  const meta=st.els.cmMeta,note=st.els.cmNote;
  if(err){
   if(meta)meta.textContent='评论暂不可用';
   if(note)note.textContent='口径：评论来自红果公开匿名接口，按剧集（作品）条目聚合，不是分集弹幕；加载失败不影响弹幕、播放与下载。';
   return;
  }
  const count=Number(data?.count)||0;
  const total=data?.total!==null&&data?.total!==undefined&&Number.isFinite(Number(data.total))?Number(data.total):null;
  const loaded=Number.isFinite(Number(data?.loaded))?Number(data.loaded):count;
  const partial=!!data?.partial;
  const maxPages=Number(data?.maxPages)||2;
  const maxItems=Number(data?.maxItems)||100;
  if(meta)meta.textContent=(total!==null?`平台评论 ${fmtCount(total)} 条 · `:'')+`已加载样本 ${fmtCount(loaded)} 条`+(partial?'（非全量）':'（已全量）');
  const cc=Number(st.ep?.comment_count)||0;
  const parts=[
   '口径：评论来自红果公开匿名接口，按剧集（作品）条目聚合，不随分集切换变化，与分集弹幕（时间轴）是两套数据',
   `平台评论总数 ${total!==null?fmtCount(total)+' 条':'未知'}`,
   `本页样本 ${count} 条、累计样本 ${loaded} 条`,
   `最多 ${maxPages} 页 / ${maxItems} 条`,
   partial?'样本非全量':'已覆盖平台公开返回的评论',
   cc?`分集元数据「分集评论数 ${fmtCount(cc)} 条」为另一口径，与评论列表总数不一致`:'',
  ];
  if(note)note.textContent=parts.filter(Boolean).join('；')+'。';
 }

 function renderCommentsList(emptyText='正在读取评论…'){
  const root=st.els.cmList;if(!root)return;
  root.replaceChildren();
  if(!st.comments.length){root.append(el('p',emptyText,'hint'));return}
  const frag=document.createDocumentFragment();
  for(const c of st.comments){
   const row=el('div',null,'tcm-item');
   const head=el('div',null,'tcm-head');
   if(c.user)head.append(el('b',c.user,'tcm-user'));
   const t=fmtCommentTime(c.time);if(t)head.append(el('span',t,''));
   if(c.likes)head.append(el('span','赞 '+fmtCount(c.likes),'tcm-likes'));
   const body=el('p',c.text,'tcm-text');
   row.append(head,body);
   frag.append(row);
  }
  root.append(frag);
 }

 async function loadComments(page=1,{append=false}={}){
  if(!st.series||!st.els.cmList)return;
  const sid=st.series.id;
  if(append&&st.commentsLoading)return;
  if(offlineNow()){
   st.commentsLoaded=true;st.commentsLoading=false;st.commentsError='页面离线';st.commentsRetry={page,append};
   if(!append){st.comments=[];st.els.cmList.replaceChildren(el('p','页面离线：评论需要联网加载。关闭右上「页面离线」后点「重试」。','hint'))}
   if(st.els.cmMeta)st.els.cmMeta.textContent='评论暂不可用（离线）';
   if(st.els.cmNote)st.els.cmNote.textContent='口径：评论来自红果公开匿名接口（按剧集条目聚合，非单集弹幕）；离线时无法加载，已加载内容仍可查看。';
   if(st.els.cmMsg){st.els.cmMsg.hidden=!append;st.els.cmMsg.textContent=append?'页面离线：加载更多需要联网。关闭「页面离线」后点「重试」。':''}
   if(st.els.cmMore)st.els.cmMore.hidden=true;
   if(st.els.cmRetry)st.els.cmRetry.hidden=false;
   return;
  }
  const seq=++st.cmSeq;
  st.commentsLoading=true;st.commentsError='';st.commentsRetry=null;
  if(st.els.cmMsg){st.els.cmMsg.hidden=true;st.els.cmMsg.textContent=''}
  if(st.els.cmRetry)st.els.cmRetry.hidden=true;
  if(st.els.cmMore){st.els.cmMore.disabled=true;if(!append)st.els.cmMore.hidden=true}
  if(!append){
   if(st.commentsSeries!==sid){st.comments=[];st.commentsPage=0;st.commentsLoaded=false;st.commentsHasMore=false;st.commentsMeta=null}
   st.commentsSeries=sid;
   st.els.cmList.replaceChildren(el('p','正在读取评论…','hint'));
   if(st.els.cmMeta)st.els.cmMeta.textContent='读取中…';
   if(st.els.cmNote)st.els.cmNote.textContent='口径：评论来自红果公开匿名接口，按剧集（作品）条目聚合，不是分集弹幕。';
  }else if(st.els.cmMeta)st.els.cmMeta.textContent='正在加载更多评论…';
  try{
   const data=await call('comments',{series_id:sid,episode_id:st.ep?.vid||'',page});
   if(seq!==st.cmSeq||!st.series||st.series.id!==sid)return;
   const items=Array.isArray(data.items)?data.items:[];
   if(append){
    const seen=new Set(st.comments.map(x=>x.id));
    for(const it of items){if(it&&it.id&&!seen.has(it.id)){seen.add(it.id);st.comments.push(it)}}
   }else st.comments=items;
   st.commentsSeries=sid;st.commentsLoaded=true;st.commentsLoading=false;st.commentsMeta=data;st.commentsHasMore=!!data.hasMore;st.commentsPage=Number(data.page)||page;st.commentsError='';
   renderCommentsMeta(data,null);
   renderCommentsList(data.total===0?'该剧暂无公开评论（平台评论总数为 0）。弹幕与播放不受影响。':'评论接口未返回可展示的评论；弹幕与播放不受影响。');
   if(st.els.cmMore){
    const more=st.commentsHasMore&&st.commentsPage<Number(data.maxPages||2);
    st.els.cmMore.hidden=!more;st.els.cmMore.disabled=false;
    if(more)st.els.cmMore.textContent=`加载更多评论（第 ${st.commentsPage+1} 页）`;
   }
   if(append&&st.els.cmMsg){st.els.cmMsg.hidden=items.length>0;st.els.cmMsg.textContent=items.length?'':'没有更多新评论可加载。'}
  }catch(e){
   if(seq!==st.cmSeq||!st.series||st.series.id!==sid)return;
   st.commentsLoading=false;st.commentsError=e?.message||'评论加载失败';st.commentsRetry={page,append};
   if(!append){
    st.comments=[];st.commentsLoaded=true;
    st.els.cmList.replaceChildren(el('p','评论加载失败：'+(e?.message||'请稍后重试')+'。弹幕、播放与下载不受影响。','hint'));
    renderCommentsMeta(null,e);
   }else{
    if(st.commentsMeta)renderCommentsMeta(st.commentsMeta,null);
    if(st.els.cmMsg){st.els.cmMsg.hidden=false;st.els.cmMsg.textContent='加载更多失败：'+(e?.message||'请稍后重试')+'。已加载的评论仍可查看。'}
   }
   if(st.els.cmMore)st.els.cmMore.hidden=true;
   if(st.els.cmRetry)st.els.cmRetry.hidden=false;
  }finally{
   if(seq===st.cmSeq){st.commentsLoading=false;if(st.els.cmMore&&!st.els.cmMore.hidden)st.els.cmMore.disabled=false}
  }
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
 /** 从任务 dir 取真实下载子目录名（hgweb 返回绝对路径）；取不到才回落剧名。 */
 function taskDirLabel(task){
  const raw=String(task?.dir||'').trim();
  if(raw){
   const parts=raw.split(/[\\/]+/).filter(Boolean);
   if(parts.length)return parts[parts.length-1];
  }
  return String(task?.title||st.series?.title||'剧名');
 }
 /** 真实落盘文件名：优先任务返回的 files（第<集号>集.mp4），其次单集请求的集号；多集无 files 不猜。 */
 function taskFileNames(task,req){
  const files=Array.isArray(task?.files)?task.files.filter(f=>f&&Number(f.index)>0):[];
  if(files.length)return [...new Set(files.map(f=>Number(f.index)))].sort((a,b)=>a-b).map(i=>`第${i}集.mp4`);
  const r=req||st.dlReq;
  if(r&&Number.isInteger(r.start)&&r.start===r.end)return [`第${r.start}集.mp4`];
  return [];
 }
 /** 失败/未成功集号：优先任务 failed，其次回落到本次请求的起止集号（失败提示必须带真实集号）。 */
 function taskFailedIndexes(task,req){
  const fromFailed=(Array.isArray(task?.failed)?task.failed:[]).map(f=>Number(f?.index)).filter(i=>Number.isInteger(i)&&i>0);
  if(fromFailed.length)return [...new Set(fromFailed)].sort((a,b)=>a-b);
  if(task?.status==='error'){
   const r=req||st.dlReq;
   if(r&&Number.isInteger(r.start)&&Number.isInteger(r.end)&&r.end>=r.start){
    const out=[];const cap=Math.min(r.end,r.start+20);
    for(let i=r.start;i<=cap;i++)out.push(i);
    return out;
   }
  }
  return [];
 }
 function renderTask(task){
  if(!task)return;
  const req=st.dlReq;
  const bits=[];
  if(task.status==='running')bits.push(`下载中：${task.done}/${task.total} 集`);
  else if(task.status==='done')bits.push(`下载完成：${task.done}/${task.total} 集`);
  else bits.push(`下载失败：${task.done}/${task.total} 集`);
  const failedIdxs=taskFailedIndexes(task,req);
  if(failedIdxs.length){
   const firstErr=(task.failed&&task.failed.length?String(task.failed[0].error||''):String(task.error||'')).slice(0,80);
   bits.push(`失败集号：第 ${failedIdxs.join('、')} 集${firstErr?`（${firstErr}）`:''}`);
  }
  if(task.reused)bits.push('复用了进行中的下载任务');
  if(task.status==='done'){
   // 使用任务返回的真实目录名与文件列表（第<集号>集.mp4），不再写死固定文件名。
   const dir=taskDirLabel(task);
   const names=taskFileNames(task,req);
   const filesTxt=names.length?names.join('、'):'（任务未返回文件名，请查看数据目录）';
   bits.push(`已落盘到数据目录 hgweb-downloads/${dir}/${filesTxt}`);
  }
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
  st.dlReq={start,end};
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
     // 只读钩子：把本次解析出的报告号按集记下，供「边看边拆」自动带入本集转写报告。
     try{
      const map=st.reportMap||(st.reportMap={});
      const parsedAt=job.finishedAt||new Date().toISOString();
      const repList=Array.isArray(job.reports)?job.reports:[];
      for(const r of repList){if(r&&r.id&&Number.isFinite(Number(r.episode)))map[Number(r.episode)]={reportId:r.id,parsedAt};}
      if(ids.length===1&&!repList.length&&st.ep)map[st.ep.index]={reportId:ids[0],parsedAt};
      publishTheaterCtx();
     }catch{}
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
   if(st.playState==='bvc2'||st.playState==='error')return;
   setNotice('tgPlayMsg','正在加载片源：首次播放需本机下载并解密该集，可能需要数十秒，请稍候…','');
  });
  v.addEventListener('play',()=>{if(st.danmaku.length)startDanmakuTimer();tickDanmaku(true)});
  v.addEventListener('playing',()=>{
   if(st.playState==='bvc2'||st.playState==='error')return;
   st.playState='playing';setNotice('tgPlayMsg','');setPlayActions(false);
   if(st.danmaku.length){startDanmakuTimer();tickDanmaku(true)}
  });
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
   if(st.playState==='bvc2')return;
   const ep=st.ep;const seq=st.playSeq;const code=v.error&&v.error.code;
   st.playState='error';
   // 优先上游/预检 detail/BVC2 文案；否则给更准确的 HEVC/BVC2 兼容性提示，并保留下载+重试。
   showPlaybackFailure(ep,seq,code);
  });
  v.addEventListener('loadedmetadata',()=>{
   if(st.playState==='bvc2'||st.playState==='error')return;
   st.playState='ready';setNotice('tgPlayMsg','');tickDanmaku(true);
  });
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
  // 播放失败/BVC2 提示旁的「重试播放」与「下载本集」：重试重新预检并加载；下载走同一任务接口。
  if(e.playRetry)e.playRetry.addEventListener('click',()=>{
   if(isOfflineBlocked())return;
   if(!st.ep)return;
   setNotice('tgPlayMsg','');
   loadEpisodeMedia(st.ep,{autoplay:true});
  });
  if(e.playDownload)e.playDownload.addEventListener('click',()=>{
   if(isOfflineBlocked())return;
   if(!st.ep)return setNotice('tgTaskMsg','请先在上方选择一集。','error');
   startDownload(st.ep.index,st.ep.index,`第 ${st.ep.index} 集`);
  });
  if(e.cmMore)e.cmMore.addEventListener('click',()=>{
   if(st.commentsLoading)return;
   const next=Math.min((st.commentsPage||1)+1,Number(st.commentsMeta?.maxPages)||2);
   loadComments(next,{append:true});
  });
  if(e.cmRetry)e.cmRetry.addEventListener('click',()=>{
   const r=st.commentsRetry||{page:1,append:false};
   loadComments(r.page,{append:!!r.append});
  });
  bindVideo();

  // 离线开关联动（index.html 的 #offline 可能由内联脚本初始化为已勾选）
  const off=byId('offline');
  if(off)off.addEventListener('change',()=>{updateMode();updateControls();if(offlineNow())setNotice('tgListMsg','已切换为页面离线：红果剧场联网功能已停用，关闭「页面离线」后可继续。','');else setNotice('tgListMsg','已关闭页面离线：可搜索、播放、下载、弹幕、评论与解析。','')});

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
  const hint=el('p','输入剧名搜索，或点上方「热门榜 / 推荐榜 / 最新榜」浏览。选择剧集后可播放、看弹幕与剧集评论、下载本集，并把下载视频在本机转写成剧本。','empty tempty');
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
