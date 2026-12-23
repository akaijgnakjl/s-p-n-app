import { visibleUseCases } from './definitions.js';
import { USE_CASES, LIMITS, createProject, addGroup, addTargets, parseNameList, addRecord, getContext, getSlotState, addPhoto, setSlotStatus, setActivePhoto, summarize, validateProject, upgradeProject } from './model.js';
import {formatBytes,formatByteLimit} from './limits.js';
import {thumbnailIsVisible} from './ui/visibility.js';
import { validateImage, createThumbnail, drawBoard, composePhoto, resizePhoto } from './images.js';
import {CALS_SIZES,calsSize,calsPhotos,applyResize,readCalsSetting,saveCalsSetting} from './cals.js';
import { BOARD_TEMPLATES, BOARD_FIELD_KEYS, createBoard, boardAspectRatio } from './boards.js';
import { loadBoardImages } from './board-assets.js';
import { materialChoices } from './materials.js';
import {exportPhotos} from './photo-export.js';
import {readTSScreenshot,createTSReader,tsStationPreview} from './ts-screenshot.js';
import {applyTSScreenshot,matchTSTarget} from './ts-screenshot-data.js';
import {setRouteSection,describeTargetDeletion,deleteTargets,setTSCommonFields,TS_COMMON_KEYS,setTSStationNotation,setGroupApplyBoard,renameTargets,deleteEmptyGroup} from './workflow.js';
import {relinkBoardDrafts,linkedBoard,replacePhotoBoard} from './board-link.js';
import { openStorage, STANDBY_LIMIT } from './storage.js';
import { exportWorkPackage, importWorkPackage, PACKAGE_LIMITS } from './package.js';
import {renameProject,renameGroup,updateTarget,saveRecordBoard,savePhotoBoard,describePhotoMove,movePhoto,describePhotoDelete,deletePhoto,setReportField,describeReportPaste,applyReportPaste,setReportSection,reviewReport} from './workflow.js';
import {reportReviewState,reportMissingFields,constructionSection,sectionLabel,STATION_NOTATIONS,getReportItemName,getReportItemNames,updateReportItemNames,visibleReportColumns,TS_STATION_NOTATIONS} from './report-data.js';
import {isTrial,recordNoteMode,resolveCaptureBoard} from './capture-board.js';
import {renderReportView,renderOutputView,scopedRecords} from './ui-pc.js';
import {buildOutputHTML,buildOutputModel} from './reports.js';
import {dateState,workDateLabel,hasBoardDate,captureSourceLabel,setPhotoWorkDate,setProjectWorkDate,needsWorkDateConfirm,setPhotosWorkDate} from './dates.js';
import {createOfflineManager} from './offline.js';
import {createOrganizeState,filterPhotos,renderOrganizeView} from './ui-organize.js';
import {createPreviewViewer} from './preview.js';
import {createSession,sanitizeSession} from './session-state.js';
import {createSessionSaver} from './session-save.js';
import {detailHero,detailSection,renderDateDetails,photoTimeline,photoPagination} from './ui/photo-detail.js';
import {renderTargetPicker,renderTargetTabs,renderPhotoSlot,renderBoardPanel,renderHistoryPanel,renderCaptureProgress,renderBoardChoices,renderTargetNavigation,renderTSReading} from './ui/field-view.js';
import {createTransferView} from './ui/transfer-view.js';
import {renderStandbyDialog,renderStandbyRemove,renderReceiveConflicts} from './ui/standby-view.js';
import {parsePairLink} from './transfer/link.js';
import {renderProjectHeader,renderCapacity,renderPhotoSize,renderWorkDate,renderInitialView,renderProjectSetupFields,renderHandoff,renderFinishWork,saveStatus,shareStatus} from './ui/project-view.js';
import {mountAppShell} from './ui/shell.js';
import {createSeikaLink,isPC} from './seika-link.js';
import {createShareMemory,listShared,loadFolder,readShared,saveFolder,saveShared,shareError} from './share-folder.js';
import {renderShareBody,renderShareConflict,renderShareHome,renderShareReplace,renderShareSetup,shareSavedLabel} from './ui/share-view.js';
import {readOutbox,readOutboxBatch,chooseBatchPlaces,planCounts,buildLinkPlan,applyLinkPlan,buildReport,chooseLinkProject,chooseLinkRoute} from './seika-link-data.js';
import {renderLinkBatch,renderLinkMany} from './ui/seika-link-view.js';
import {renderGuide} from './ui/guide.js';
import {createNotifications} from './ui/notifications.js';
import {createFloatingDisclosures} from './ui/floating.js';
import {createViewPosition} from './ui/view-position.js';
import {escapeHTML,button,textField,textareaField,selectField,checkbox,disclosure,panelHeading,badge,actions,photoMeta,metaList,tabButton,tabBar,emptyState,inlineName,optionItems} from './ui/components.js';

mountAppShell();

const $ = id => document.getElementById(id);
const feedback=createNotifications();
const floating=createFloatingDisclosures();
const viewPosition=createViewPosition({root:$('app')});
let navigationObserver=null;
let renderedViewKey='';
const viewKey=()=>[project?.id||'',mode,activeGroupId,activeTargetId,activeRecordId,reportUseCase].join(':');
const esc = escapeHTML;
const clone = value => structuredClone(value);
const dateToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const bytesLabel = n => formatBytes(n);
const timestampLabel = value => value ? new Date(value).toLocaleString('ja-JP',{timeZoneName:'short'}) : '未取得';
const options = (values, selected) => values.map(value => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(value)}</option>`).join('');
const statuses = { missing: '未撮影', taken: '撮影済み', retake: '要撮り直し', unnecessary: '撮影不要' };
let project = null;
// No project exists yet: keep the setup input in this page until explicit creation succeeds.
let initialProjectName = '';
let initialRouteName = '';
let initialMoreRoutes = '';
// 待機中の工事の一覧（写真は端末の保存に置いたまま、名前や枚数だけ）。
let standbyRows = [];
const selectedTargetIds = new Set();
let originals = new Map();
let storage = null;
let storageError = '';
let activeGroupId = '__all__';
let activeTargetId = '';
let activeRecordId = '';
let mode = 'field';
let useCaseFilter = '';
let busy = true;
let dirty = false;
let bundleId = null;
let lastExportAt = null;
let pendingCapture = null;
// A failed photo remains an immutable File in this page until retry or explicit discard.
let pendingPhoto = null;
let activeOperation = null;
let offlineManager = null;
let modalSubmit = null;
let renderToken = 0;
let modalRevision = 0;
let pendingPaste = null;
let activeCaptureSlot = '';
let onlyMissing = false;
let reportUseCase = '基準点';
let applyBoardAll = false;
// スマホで「管理名の操作」を開いているか（PCでは常に表示）。
let targetToolsOpen = false;
const reportDrafts = new Map();
const outputState = {groupId:'__all__',useCase:'',selectedIds:new Set(),prepared:null,ready:false,initialized:false};
const thumbnails = new Map();
const thumbnailURLs = new Map();
const boardDrafts = new Map();
let organizeState = createOrganizeState();
const nameDrafts = new Map();
const disclosureState = new Map();
let drawerPhotoId = '';
let drawerReturnId = '';
let drawerImageURL = null;
let drawerImagePhotoId = '';
let previewViewer = null;
let restoringSession = true;
let modalEdited = false;
let editorReturnTarget=null;
let intentionalReload = false;
let resumeSaveState = {state:'idle',error:null};
const sessionSaver=createSessionSaver({
  read:()=>project&&storage&&!busy&&!restoringSession?{projectId:project.id,session:sessionSnapshot(project)}:null,
  write:({projectId,session})=>storage.saveSession(projectId,session),
  onStatus:value=>{if(value.state==='saved')seikaLink.projectChanged(seikaKey());if(value.state==='pending'&&resumeSaveState.state==='failed')return;resumeSaveState=value;renderResumeStatus();paintShareHeader();},
});

// 成果作成（測量管理システムEX）との連携。この PC の 127.0.0.1 だけにつなぎ、EX が閉じていれば何もしない。
const seikaKey=()=>project?`${project.id}:${project.updatedAt}`:'';
const seikaLink=createSeikaLink({
  onChange:renderSeikaLink,getKey:seikaKey,
  getReport:()=>buildReport(project,{appVersion:document.querySelector('meta[name="app-version"]')?.content||project?.appVersion||'',groupId:activeGroupId==='__all__'?null:activeGroupId||null,lastApplied:seikaLink.lastApplied(project?.id)}),
});
function renderSeikaLink(state){
  const status=$('seikaLinkStatus'),notice=$('seikaLinkNotice');if(!status||!notice)return;
  status.hidden=!state.connected;status.title=state.connected?`${state.app||'成果作成'} ${state.ver}`.trim():'';
  notice.hidden=!state.pendingId;
}
const seikaGroupId=()=>activeGroupId==='__all__'?null:activeGroupId||null;
/** 入れられる工事（開いている工事と待機中の工事）。お試しには入れない。 */
function seikaPlaces(){
  const openable=project&&!isTrialMode()?[{id:project.id,name:project.name,routes:project.groups.filter(g=>g.kind==='路線').map(g=>g.name),open:true}]:[];
  return [...openable,...standbyRows.filter(row=>!row.trial&&row.id!==project?.id)];
}
/** 入れ先の工事の中身と、送られた路線ごとの入れ先（groupId・'new'・''＝選んでもらう）。 */
async function seikaTarget(outbox,dest){
  const target=dest===project?.id?project:dest&&dest!=='new'?upgradeProject((await storage.readStandby(dest)).project):null;
  return {target,routes:outbox.parts.map(part=>dest?chooseLinkRoute(target,part.route,dest===project?.id?seikaGroupId():null):'')};
}
const seikaPlans=(outbox,target,dest,routes)=>outbox.parts.map((part,index)=>dest&&routes[index]?buildLinkPlan(target,part.outbox,{groupId:routes[index]==='new'?null:routes[index]}):null);
/** 1つの工事へ入れる（next をその場で変える）。total に数を足す。 */
function applySeikaParts(next,outbox,routes,choices,total,created=false){
  outbox.parts.forEach((part,index)=>{
    const place=created?chooseLinkRoute(next,part.route||'路線',null):routes[index];
    const plan=buildLinkPlan(next,part.outbox,{groupId:!place||place==='new'?null:place}),result=applyLinkPlan(next,plan,choices[index]);
    for(const key of ['created','renamed','fields'])total[key]+=result[key];total.notNeeded+=result.notNeeded||0;total.section||=result.section;
    total.notes.push(...planCounts(plan).conflicts,...result.notes.map(note=>outbox.parts.length>1?`${part.route}：${note}`:note));
  });
}
const seikaTotal=()=>({created:0,renamed:0,fields:0,section:false,notNeeded:0,notes:[]});
function checkSeikaRoutes(routes){
  if(routes.some(value=>!value))throw new Error('入れる路線を選んでください。');
  const fixed=routes.filter(value=>value!=='new');if(new Set(fixed).size!==fixed.length)throw new Error('2つの路線を、写真帳の同じ路線へは入れられません。路線ごとに入れ先を分けてください。');
}
/** まとめて入れる時の1件分。今開いている工事は開いたまま、待機中の工事はその場で書き換え、無い工事は作って待機中に入れる。入れた工事の id を返す。 */
async function placeSeika(outbox,dest,routes,choices,total){
  checkSeikaRoutes(routes);
  if(dest===project?.id){requireSavedNames();await mutate(next=>applySeikaParts(next,outbox,routes,choices,total));return project.id;}
  if(dest==='new'){
    const next=createProject(outbox.project.name);setProjectWorkDate(next,dateToday(),dateToday());addGroup(next,{kind:'路線',name:outbox.parts[0].route||'路線'});
    applySeikaParts(next,outbox,routes,choices,total,true);next.updatedAt=new Date().toISOString();
    await placeStandby({project:next,originals:new Map()});return next.id;
  }
  const row=standbyRows.find(item=>item.id===dest);
  // 書きかけがある工事は、その書きかけと合わせて直せるように、開いてから入れる。
  if(row?.drafts){await switchProject(dest);await mutate(next=>applySeikaParts(next,outbox,routes,choices,total));return project.id;}
  const saved=await storage.readStandby(dest),next=upgradeProject(saved.project);
  applySeikaParts(next,outbox,routes,choices,total);next.updatedAt=new Date().toISOString();
  const session=saved.session?structuredClone(saved.session):createSession(next);session.view.zipDirty=true;
  await cancellable(signal=>storage.addStandby(next,saved.originals,saved.bundleId,session,{signal,replace:true}));await refreshStandby();return next.id;
}
async function openSeikaOutbox(){
  const raw=await seikaLink.fetchOutbox();
  if(!raw)throw new Error('成果作成に送られたデータがありません。成果作成で「写真帳へ送る」を押してください。');
  const batch=readOutboxBatch(raw);if(batch){await openSeikaBatch(batch);return;}
  const outbox=readOutbox(raw);await refreshStandby();
  // 入れる先：開いている工事・待機中の工事・新しい工事。工事名と路線名が合うものを初めに選ぶ（合わなければ選んでもらう）。
  const places=seikaPlaces(),dest=chooseLinkProject(places,outbox)?.id??(places.length?'':'new');
  await seikaDetailDialog({outbox,places,dest,submit:async({dest,routes,choices})=>{
    if(dest===project?.id)requireSavedNames();
    const created=dest==='new';let moved='';
    if(created){await startNewProject(outbox.project.name||outbox.from.site||'成果作成の工事',outbox.parts[0].route||'路線',dateToday(),{keepTrial:true});moved='新しい工事を作りました。';}
    else if(dest!==project?.id){await switchProject(dest);moved=`待機中の「${project.name}」に切り替えました。`;}
    // 開いている間に工事が変わっていても、今の工事で比べ直してから入れる。
    const total=seikaTotal();
    await mutate(next=>applySeikaParts(next,outbox,routes,choices,total,created));
    const acked=await seikaLink.ack(outbox.id,project.id);
    notify(`${moved}成果作成のデータを入れました（${outbox.parts.length>1?`路線 ${outbox.parts.length}本・`:''}新しい点 ${total.created}・名前の変更 ${total.renamed}・値 ${total.fields}${total.section?'・施工区間':''}${total.notNeeded?`・既知点を撮影不要で ${total.notNeeded}`:''}）。${acked?'':'成果作成へ受け取ったことを知らせられませんでした。'}`);
    for(const note of total.notes)notify(note,true);
  }});
}
/** 1つの工事の違いを確かめる画面。step がある時は、まとめて入れる途中の1件（入れ先は決まっている）。 */
async function seikaDetailDialog({outbox,places,dest,submit,step=null}){
  let target=null,routes=[],plans=[];
  const load=async()=>{({target,routes}=await seikaTarget(outbox,dest));};
  const body=()=>{plans=seikaPlans(outbox,target,dest,routes);return renderLinkBatch({outbox,places,dest,target,routes,plans,step});};
  await load();
  openDialog(step?`成果作成から届いたデータ（${step.index} / ${step.total}）`:'成果作成から届いたデータ',body(),async data=>{
    if(!dest)throw new Error('入れる工事を選んでください。');
    checkSeikaRoutes(routes);
    const choices=plans.map((plan,index)=>{
      const pick={},include={},head=`pick:${index}|`;
      for(const [name,value] of data)if(name.startsWith(head))pick[name.slice(head.length)]=String(value);
      for(const item of plan.controls)include[item.key]=data.has(`inc:${index}|${item.key}`);
      return {pick,include};
    });
    await submit({dest,routes,choices});
  },'入れる');
  // 入れ先を変えたら、違いの一覧を作り直す。
  $('editorForm').onchange=event=>{
    const name=event.target.name||'';
    if(name==='seikaDest'){const value=event.target.value;void run(async()=>{dest=value;await load();$('dialogBody').innerHTML=body();$('dialogError').hidden=true;});return;}
    if(name.startsWith('seikaRoute')){routes[Number(name.slice(10))]=event.target.value;$('dialogBody').innerHTML=body();$('dialogError').hidden=true;}
  };
}
/** 何件かの工事をまとめて送られた時。違いの無い工事はそのまま入れ、違う所がある工事だけ1件ずつ確かめる。全部終わったら1回だけ「受け取った」を知らせる。 */
async function openSeikaBatch(batch){
  if(!storage)throw new Error('一時保存を使えないため、工事をまとめて入れられません。成果作成から1件ずつ送ってください。');
  await refreshStandby();
  const places=seikaPlaces(),dests=chooseBatchPlaces(places,batch.items),room=()=>Math.max(0,STANDBY_LIMIT-standbyRows.length);
  const read=async row=>{
    const {target,routes}=await seikaTarget(row.outbox,row.dest),plans=seikaPlans(row.outbox,target,row.dest,routes),counts={created:0,fields:0,confirm:0,route:routes.some(value=>!value)};
    for(const plan of plans)if(plan){const one=planCounts(plan);for(const key of ['created','fields','confirm'])counts[key]+=one[key];}
    row.routes=routes;row.counts=counts;
  };
  const rows=batch.items.map((outbox,index)=>({outbox,dest:dests[index],on:true}));
  for(const row of rows){await read(row);const {created,fields,confirm,route}=row.counts;row.on=Boolean(created||fields||confirm||route);}
  const body=()=>renderLinkMany({batch,places,rows,room:room()});
  openDialog(`成果作成から届いたデータ（工事 ${rows.length}件）`,body(),async()=>{
    const use=rows.filter(row=>row.on),twice=use.find((row,index)=>row.dest!=='new'&&use.some((other,at)=>at<index&&other.dest===row.dest));
    if(twice)throw new Error('2つの工事を、写真帳の同じ工事へは入れられません。工事は混ぜないので、入れ先を分けてください。');
    const added=use.filter(row=>row.dest==='new').length;if(added>room())throw new Error(`待機中に入れられるのは、あと ${room()}件です。チェックを外すか、「工事を切り替える」で待機中の工事を減らしてください。`);
    if(use.some(row=>row.dest===project?.id))requireSavedNames();
    const total=seikaTotal(),done=[],failed=[],wait=[];let parked=false;
    const place=async(row,routes,choices)=>{const id=await placeSeika(row.outbox,row.dest,routes,choices,total);done.push([id,row.outbox.project.name]);if(id!==project?.id)parked=true;};
    for(const [index,row] of use.entries()){
      showProgress(`工事を入れています…（${index+1} / ${use.length}）`);
      try{await read(row);if(row.counts.confirm||row.counts.route){wait.push(row);continue;}await place(row,row.routes,[]);}
      catch(error){if(error.name==='AbortError')throw error;failed.push(`${row.outbox.project.name}：${error.message}`);}
    }
    const finish=async()=>{
      const names=done.map(([,name])=>name).join('・'),acked=failed.length?true:await seikaLink.ack(batch.id,done.map(([id])=>id));
      notify(done.length?`工事 ${done.length}件に成果作成のデータを入れました（${names}）。新しい点 ${total.created}・名前の変更 ${total.renamed}・値 ${total.fields}。${acked?'':'成果作成へ受け取ったことを知らせられませんでした。'}`:failed.length?'工事に入れられませんでした。':'新しく入れるものはありませんでした。');
      for(const note of total.notes)notify(note,true);
      for(const message of failed)notify(`入れられませんでした：${message}　「確かめる」からもう一度やり直せます。`,true);
      if(parked)await standbyDialog();
    };
    const next=async index=>{
      if(index>=wait.length){await finish();return;}
      const row=wait[index];
      await seikaDetailDialog({outbox:row.outbox,places:seikaPlaces(),dest:row.dest,step:{index:index+1,total:wait.length},submit:async({routes,choices})=>{await place(row,routes,choices);await next(index+1);}});
    };
    await next(0);
  },'まとめて入れる');
  $('editorForm').onchange=event=>{
    const [,kind,at]=/^(siteDest|site)(\d+)$/.exec(event.target.name||'')||[];if(!kind)return;
    const row=rows[Number(at)],value=event.target.value,checked=event.target.checked;
    void run(async()=>{if(kind==='site')row.on=checked;else{row.dest=value;await read(row);row.on=true;}$('dialogBody').innerHTML=body();$('dialogError').hidden=true;});
  };
}

// ── 共有フォルダー（PC だけ）：工事を写真ごと保存し、ほかの PC から続きを開く。工事は混ぜない ──
const shareMemory=createShareMemory();
const share={folder:null,status:'none',rows:[],loading:false,message:'',query:'',token:0};
const shareUsable=()=>Boolean(storage&&typeof window.showDirectoryPicker==='function'&&isPC());
const timestampShort=value=>new Date(value).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
/** この端末にある同じ工事（開いている・待機中）。 */
function shareMine(id){
  if(project?.id===id)return {place:'open',...openRow(),updatedAt:project.updatedAt};
  const row=standbyRows.find(item=>item.id===id);return row?{place:'standby',...row}:null;
}
/** この端末の方に、updatedAt の時の中身からの変更があるか。 */
const shareChanged=(mine,updatedAt)=>mine.drafts>0||mine.updatedAt!==updatedAt;
function shareRowState(row){
  const mine=shareMine(row.id);if(!mine)return {...row,place:'',local:''};
  if(!shareChanged(mine,row.updatedAt))return {...row,place:mine.place,local:'same'};
  const base=shareMemory.base(row.id),changed=shareChanged(mine,base?.updatedAt),newer=base?.rev!==row.rev;
  return {...row,place:mine.place,local:changed&&newer?'both':newer?'newer':'changed'};
}
const shareView=()=>shareUsable()?{status:share.status,folder:share.folder?.name||'',rows:share.rows.map(shareRowState),loading:share.loading,message:share.message,query:share.query}:null;
function shareHeader(){
  if(!shareUsable())return null;
  const base=project&&shareMemory.base(project.id);if(!base)return {state:'none',label:''};
  return {state:draftCounts()||base.updatedAt!==project.updatedAt?'changed':'saved',label:timestampShort(base.savedAt)};
}
/** 見出しの「共有に保存」の様子だけを書き直す（下書きを打つたびに画面を作り直さないため）。 */
function paintShareHeader(){
  const target=document.querySelector('.share-save'),state=target&&project?shareHeader():null;if(!state)return;
  target.classList.toggle('is-changed',state.state==='changed');target.querySelector('small').textContent=shareStatus(state);
  const status=document.querySelector('[data-save-status]');if(status)status.textContent=saveStatus({share:state,zipDirty:dirty});
}
/** 今の中身のまま共有に保存してあるか（終了・待機中から消す時に、作業ZIPの代わりになる）。 */
const isShared=(id,updatedAt,drafts)=>shareUsable()&&!drafts&&shareMemory.base(id)?.updatedAt===updatedAt;
/** 一覧の欄だけを書き直す（入力中の工事名などは消さない）。 */
function paintShare(){
  const view=shareView();if(!view)return;
  const typing=document.activeElement?.dataset?.shareSearch!==undefined?document.activeElement.selectionStart:null;
  const home=document.querySelector('#app .share-home');if(home)home.outerHTML=renderShareHome(view);
  const body=document.querySelector('#dialogBody [data-share-body]');if(body)body.innerHTML=renderShareBody(view);
  if(!home&&!body)return;
  filterShare();updateDisabled();
  if(typing!==null){const input=document.querySelector(body?'#dialogBody [data-share-search]':'#app [data-share-search]');input?.focus({preventScroll:true});input?.setSelectionRange(typing,typing);}
}
function filterShare(){
  const query=share.query.normalize('NFKC').toLowerCase().trim();
  for(const body of document.querySelectorAll('[data-share-body]')){
    let shown=0;const cards=body.querySelectorAll('[data-share-name]');
    for(const card of cards){card.hidden=!card.dataset.shareName.includes(query);if(!card.hidden)shown++;}
    const empty=body.querySelector('[data-share-empty]');if(empty)empty.hidden=shown>0||!cards.length;
  }
}
/** 一覧を読み直す。画面は止めない（共有が遅い・つながらない時も、ほかの操作はできる）。 */
async function refreshShare(){
  if(!shareUsable()||!share.folder||share.status==='prompt'||share.status==='none')return;
  const token=++share.token,folder=share.folder;share.loading=true;paintShare();
  let rows=null,failure=null;try{rows=await listShared(folder);}catch(error){failure=error;}
  if(token!==share.token)return;
  share.loading=false;
  if(failure){share.status=failure.cause?.name==='NotAllowedError'?'prompt':'error';share.message=failure.message;share.rows=[];}
  else{share.status='ready';share.message='';share.rows=rows;}
  paintShare();
}
async function startShare(){
  if(!shareUsable())return;
  try{share.folder=await loadFolder()||null;if(share.folder)share.status=(await share.folder.queryPermission?.({mode:'readwrite'})??'granted')==='granted'?'ready':'prompt';}
  catch{share.folder=null;share.status='none';}
  paintShare();void refreshShare();
}
/** 許可を聞く。ボタンを押した直後に呼ぶこと（ブラウザーの決まり）。 */
async function connectShare(){
  let state;try{state=await share.folder.requestPermission?.({mode:'readwrite'})??'granted';}catch(error){throw shareError(error);}
  if(state!=='granted'){share.status='prompt';paintShare();throw new Error('共有フォルダーを使う許可がありませんでした。もう一度押して「許可」を選んでください。');}
  share.status='ready';
}
function shareSetupDialog(after=null){
  openDialog('共有フォルダーを選ぶ',renderShareSetup({by:shareMemory.by,folder:share.folder?.name||''}),async data=>{
    const by=String(data.get('by')||'').trim();if(!by)throw new Error('保存する人の名前を入れてください。');
    let folder;try{folder=await window.showDirectoryPicker({id:'spn-share',mode:'readwrite'});}
    catch(error){if(error.name==='AbortError')throw new Error('フォルダーが選ばれていません。もう一度「フォルダーを選ぶ」を押してください。');throw shareError(error);}
    shareMemory.by=by;share.folder=folder;share.status='ready';share.rows=[];share.query='';
    try{await saveFolder(folder);}catch{notify('選んだフォルダーを覚えられませんでした。次に開いた時に、もう一度選んでください。',true);}
    if(after)await after();else notify(`共有フォルダー「${folder.name}」を使います。工事を開いて「共有に保存」を押すと、保存できます。`);
    void refreshShare();
  },'フォルダーを選ぶ');
}
const shareBytes=label=>(done,total)=>showProgress(`${label}（${bytesLabel(done)} / ${bytesLabel(total)}）`);
async function saveToShare(overRev=''){
  if(!project)return;
  if(isTrialMode()){convertTrialDialog('お試しのままでは共有に保存できません。残す場合は工事名を決めて本番の工事にしてください。');return;}
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから保存してください。');
  if(!share.folder||!shareMemory.by){shareSetupDialog(()=>saveToShare());return;}
  await connectShare();
  const made=await makePackage(),mine=openRow(),info={id:project.id,name:project.name,routes:mine.routes,workDate:mine.workDate,targets:project.targets.length,photos:mine.photos,bytes:mine.bytes,slots:mine.slots,taken:mine.taken,updatedAt:project.updatedAt};
  const result=await cancellable(signal=>saveShared(share.folder,{info,blob:made.blob,by:shareMemory.by,baseRev:shareMemory.base(project.id)?.rev||'',overRev,signal,onProgress:shareBytes('共有に保存中…')}));
  if(result.conflict){shareConflictDialog(result.conflict,{...mine,updatedAt:project.updatedAt});return;}
  shareMemory.setBase(project.id,{rev:result.info.rev,updatedAt:project.updatedAt,savedAt:result.info.savedAt});
  const issue=await markPackageSaved(made);
  notify(`「${project.name}」を共有に保存しました（写真 ${mine.photos}枚）。${issue}`,Boolean(issue));void refreshShare();
}
function shareConflictDialog(theirs,mine){
  openDialog('共有の方が変わっています',renderShareConflict({mine,theirs}),async data=>{
    const choice=data.get('choice');if(choice!=='mine'&&choice!=='theirs')throw new Error('どうするかを選んでください。');
    if(data.get('confirmed')!=='on')throw new Error('確認のチェックを入れてください。');
    if(choice==='mine')await saveToShare(theirs.rev);else await takeShared(theirs.id);
  },'決定');
}
/** 共有の工事を開く。この端末の同じ工事に、共有へ保存していない変更がある時だけ先に聞く。 */
async function openShared(id){
  await connectShare();await refreshStandby();
  const row=share.rows.find(item=>item.id===id);if(!row)throw new Error('共有にこの工事がありません。「新しくする」を押してください。');
  const state=shareRowState(row),mine=shareMine(id);
  if(state.local==='same'){if(state.place==='standby')await switchProject(id);else notify('もう同じ中身を開いています。');shareMemory.setBase(id,row);return;}
  if(state.local==='changed'||state.local==='both'){
    openDialog('共有の方に置き換えますか？',renderShareReplace({mine,theirs:row,place:state.place}),async data=>{if(data.get('confirmed')!=='on')throw new Error('確認のチェックを入れてください。');await takeShared(id);},'共有の方を開く');return;
  }
  await takeShared(id);
}
async function takeShared(id){
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから開いてください。');
  showProgress('共有の工事を読み込み中…');
  const {info,file}=await cancellable(signal=>readShared(share.folder,id,{signal,onProgress:shareBytes('共有から読み込み中…')}));
  const data=await cancellable(signal=>importWorkPackage(file,{onProgress:showProgress,validateImage,signal}));
  if(data.project.id!==id)throw new Error('共有の作業ZIPの中身が、一覧の工事と違います。保存した人に確かめてください。');
  delete data.project.trial;
  const other=project&&project.id!==id?project.name:'';
  if(standbyRows.some(item=>item.id===id)){await placeStandby(data,{replace:true,zipDirty:false});await switchProject(id);}
  else{if(project?.id===id)nameDrafts.clear();await replaceWork(data.project,data.originals,data.bundleId||null,{keepTrial:true});mode='field';dirty=false;}
  shareMemory.setBase(id,{rev:info.rev,updatedAt:data.project.updatedAt,savedAt:info.savedAt});
  window.scrollTo(0,0);notify(`共有の「${data.project.name}」を開きました（${shareSavedLabel(info)} の保存）。${other?`「${other}」は待機中に入れました。`:''}`);void refreshShare();
}
function shareListDialog(){
  openDialog('共有の工事',`<div data-share-body>${renderShareBody(shareView())}</div>`,async()=>{},'閉じる');$('cancelDialog').hidden=true;filterShare();void refreshShare();
}
/** 共有のボタン（ホーム・見出し・小窓で共通）。扱ったら true。 */
function handleShareButton(target){
  const {shareOpen,shareAction}=target.dataset;if(!shareOpen&&!shareAction)return false;
  if(shareOpen){const revision=modalRevision;void run(()=>openShared(shareOpen)).then(ok=>{if(ok&&revision===modalRevision&&$('editorDialog').open)$('editorDialog').close();});return true;}
  if(shareAction==='save')void run(()=>saveToShare());
  else if(shareAction==='connect')void run(connectShare).then(ok=>{if(ok)void refreshShare();});
  else if(shareAction==='refresh')void refreshShare();
  else if(shareAction==='list')shareListDialog();
  else if(shareAction==='setup')shareSetupDialog();
  return true;
}

function draftCounts(){return nameDrafts.size+boardDrafts.size+reportDrafts.size+(pendingPaste?1:0);}
function renderResumeStatus(){
  const text=!storage?'画面と下書きを一時保存できません。':resumeSaveState.state==='failed'?`一時保存に失敗しました：${resumeSaveState.error?.message||'原因不明です。'} 入力内容は画面に残っています。`:resumeSaveState.state==='pending'?'一時保存中…':resumeSaveState.state==='idle'?'一時保存の準備中…':`画面と下書きを一時保存済み${draftCounts()?` ／ 未確定の下書き ${draftCounts()}件`:''}`;
  feedback.setSessionStatus({visible:Boolean(project),state:resumeSaveState.state,text});
}
function scheduleSessionSave(){
  if(!project||!storage||busy||restoringSession)return;
  sessionSaver.schedule();
}
function sessionSnapshot(next=project,{fresh=false,zipDirty=dirty,clearNames=[],clearReports=false,clearReportKeys=[],clearBoards=false,clearBoardIds=[],clearPaste=false}={}){
  if(fresh)return createSession(next);
  const targets=new Map(next.targets.map(t=>[t.id,t])),records=new Map(next.targets.flatMap(t=>t.records.map(r=>[r.id,r])));
  const names=[...nameDrafts].filter(([id])=>targets.has(id)&&!clearNames.includes(id));
  const reports=clearReports?[]:[...reportDrafts].filter(([key])=>records.has(key.slice(0,key.indexOf(':')))&&!clearReportKeys.includes(key));
  const boards=relinkBoardDrafts(project,next,clearBoards?[]:[...boardDrafts].filter(([id])=>records.has(id)&&!clearBoardIds.includes(id)));
  const raw={view:{mode,activeGroupId,activeTargetId,activeRecordId,useCaseFilter,onlyMissing,reportUseCase,activeCaptureSlot,
    organize:organizeState,disclosures:[...disclosureState],drawerPhotoId:next.photos.some(p=>p.id===drawerPhotoId)?drawerPhotoId:'',
    scroll:{x:window.scrollX,y:window.scrollY,target:$('targetPicker')?.scrollTop||0,targetList:document.querySelector('#targetPicker .target-list')?.scrollTop||0,drawer:$('photoDrawerBody')?.scrollTop||0},
    output:{groupId:outputState.groupId,useCase:outputState.useCase,selectedIds:[...outputState.selectedIds],initialized:outputState.initialized},zipDirty,lastExportAt:lastExportAt?.toISOString()||null},
    drafts:{names,reports,boards,pendingPaste:clearPaste?null:pendingPaste}};
  const result=sanitizeSession(next,raw);
  if(result.issues.some(value=>value.startsWith('下書き:')))throw new Error(result.issues.join(' '));
  return {view:result.view,drafts:result.drafts};
}
function restoreSession(raw){
  const clean=sanitizeSession(project,raw),v=clean.view,d=clean.drafts;
  mode=v.mode;activeGroupId=v.activeGroupId;activeTargetId=v.activeTargetId;activeRecordId=v.activeRecordId;
  useCaseFilter=v.useCaseFilter;onlyMissing=v.onlyMissing;reportUseCase=v.reportUseCase;activeCaptureSlot=v.activeCaptureSlot;
  organizeState={...createOrganizeState(),...v.organize,selectedIds:new Set()};
  disclosureState.clear();for(const [key,value] of v.disclosures)disclosureState.set(key,value);
  nameDrafts.clear();for(const entry of d.names)nameDrafts.set(...entry);
  reportDrafts.clear();for(const entry of d.reports)reportDrafts.set(...entry);
  boardDrafts.clear();for(const entry of d.boards)boardDrafts.set(...entry);
  pendingPaste=d.pendingPaste;dirty=v.zipDirty||draftCounts()>0;lastExportAt=v.lastExportAt?new Date(v.lastExportAt):null;
  Object.assign(outputState,v.output,{selectedIds:new Set(v.output.selectedIds),prepared:null,ready:false});
  return {view:v,issues:clean.issues};
}

function requireSavedNames() {
  if(nameDrafts.size) throw new Error('管理名が編集中です。保存か取消をしてください。');
}
function requireResolvedPaste(){
  if(pendingPaste)throw new Error('未確定の貼り付けがあります。調書で反映するか取り消してください。');
}

function notify(message, error = false) {
  feedback.notify(message,{tone:error?'error':'success'});
}

function showProgress(message) {
  const labels = { export: 'ZIPを作成中', import: 'ZIPを読み込み中', validate: '元写真を検証中' };
  const text = typeof message === 'string' ? message : `${labels[message.phase] || '処理中'}：${message.completed} / ${message.total}${message.totalBytes ? `（${bytesLabel(message.bytes)} / ${bytesLabel(message.totalBytes)}）` : ''}`;
  feedback.showProgress(text);
}

function updateDisabled() {
  document.querySelectorAll('button,input,select,textarea').forEach(control => { control.disabled = control.matches('[data-notification-dismiss]') ? false : busy || control.dataset.unavailable === 'true'; });
  $('exportPackage').disabled = busy || !project;
  // ZIP受け渡しでは保存の入口を「作業の終了」だけにする。
  $('exportPackage').hidden = Boolean(project) && mode==='handoff';
  // お試し中だけ「お試しを削除して最初に戻る」を出す。
  $('endTrialQuick').hidden = project?.trial!==true;
  $('cancelOperation').disabled=!activeOperation;
  $('cancelOperation').hidden=!activeOperation;
}

async function run(task) {
  if (busy) return false;
  busy = true;
  ++renderToken; // Stop the previous view's thumbnail walk before foreground work.
  updateDisabled();
  try { await task(); return true; }
  catch (error) {
    if(error.name!=='AbortError')console.error(error);
    notify(error.name==='AbortError'?'処理を取り消しました。作業内容は残っています。':error.message || '処理に失敗しました。作業内容は残っています。', true);
    if ($('editorDialog').open) { $('dialogError').textContent = error.message; $('dialogError').hidden = false; }
    return false;
  } finally {
    busy = false;
    feedback.clearProgress();
    render();
  }
}

async function cancellable(task) {
  if(activeOperation)return task(activeOperation.signal);
  const controller=new AbortController();activeOperation=controller;updateDisabled();
  try{return await task(controller.signal);}finally{if(activeOperation===controller)activeOperation=null;updateDisabled();}
}

function revokeThumbnails() {
  for (const url of thumbnailURLs.values()) URL.revokeObjectURL(url);
  thumbnailURLs.clear(); thumbnails.clear();
}

function validateSnapshot(next) {
  validateProject(next);
  const metadataSize = new TextEncoder().encode(JSON.stringify({ ...next, bundleId: '00000000-0000-0000-0000-000000000000', exportedAt: new Date().toISOString() })).length;
  if (metadataSize > PACKAGE_LIMITS.metadataBytes) throw new Error('工事情報が作業ZIPの上限2MiBを超えるため、保存していません。');
}

async function persist(next, files, replace = false, nextBundleId = null, sessionOptions = {}) {
  validateSnapshot(next);
  if (storage) {
    await cancellable(async signal=>{
      await sessionSaver.pause();
      const session=sessionSnapshot(next,{...sessionOptions,fresh:replace,zipDirty:true});
      showProgress('端末に一時保存中…');
      if (replace) await storage.replace(next, files, nextBundleId, session,{signal,park:sessionOptions.park?{session:sessionSnapshot(project)}:undefined});
      else await storage.save(next, files, session,{signal,rewrite:sessionOptions.rewrite});
      sessionSaver.reset();
    });
    if(replace)await refreshStandby();
  }
}

async function mutate(change, message, sessionOptions={}) {
  const next = clone(project);
  const result = change(next);
  next.updatedAt = new Date().toISOString();
  const drafts=relinkBoardDrafts(project,next,[...boardDrafts]);
  await persist(next, originals, false, null, sessionOptions);
  boardDrafts.clear();for(const entry of drafts)boardDrafts.set(...entry);
  project = next; dirty = true; invalidateOutput();
  if (message) notify(message);
  return result;
}

// 別の工事を開く時、今の工事は待機中に残す（同じ工事を開き直す時と、お試しは残さない。お試しは keepTrial の時だけ残す）。
function parksOnReplace(next, keepTrial = false){return Boolean(project&&storage&&project.id!==next.id&&(project.trial!==true||keepTrial));}
async function replaceWork(next, files, nextBundleId = null, { keepTrial = false } = {}) {
  const park = parksOnReplace(next, keepTrial);
  // 端末の空きが減った時に、ブラウザーが勝手に消しにくくする（対応していない端末では何もしない）。
  if(park)void globalThis.navigator?.storage?.persist?.().catch(()=>{});
  if(!park)requireSavedNames();
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから切り替えてください。');
  await persist(next, files, true, nextBundleId, { park });
  revokeThumbnails();nameDrafts.clear();
  boardDrafts.clear();selectedTargetIds.clear();initialRouteName='';initialMoreRoutes='';
  reportDrafts.clear();pendingPaste=null; activeCaptureSlot = ''; onlyMissing = false;
  outputState.initialized = false; invalidateOutput();
  project = next; originals = files; bundleId = nextBundleId;initialProjectName='';
  dirty = !nextBundleId; lastExportAt = null;
  activeGroupId = '__all__';
  activeTargetId = ''; activeRecordId = ''; useCaseFilter = '';
  organizeState=createOrganizeState();disclosureState.clear();closePhotoDrawer();
}

// ── 待機中の工事：何件か入れておき、写真を動かさずに切り替える ──
async function refreshStandby(){standbyRows=storage?await storage.listStandby():[];}
/** 工事を入れ替える時に、前の工事の画面と書きかけを消す（書きかけは先に保存してある）。 */
function resetWorkView(){
  sessionSaver.reset();revokeThumbnails();closePhotoDrawer();
  for(const map of [nameDrafts,reportDrafts,boardDrafts])map.clear();
  selectedTargetIds.clear();disclosureState.clear();organizeState=createOrganizeState();
  Object.assign(outputState,{groupId:'__all__',useCase:'',selectedIds:new Set(),initialized:false});invalidateOutput();
  mode='field';activeGroupId='__all__';activeTargetId='';activeRecordId='';useCaseFilter='';onlyMissing=false;activeCaptureSlot='';
  pendingPaste=null;pendingCapture=null;initialProjectName='';initialRouteName='';initialMoreRoutes='';
}
/** 開いている工事を、書きかけも含めて待機中に入れ、工事を選ぶ最初の画面（ホーム）に戻る。 */
async function parkToHome(){
  if(!project)return;
  if(!storage)throw new Error('一時保存を使えないため、工事を待機中に入れられません。作業ZIPを保存してください。');
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてからホームに戻ってください。');
  showProgress('待機中に入れています…');
  await sessionSaver.pause();
  const name=project.name;await storage.park(sessionSnapshot(project));
  resetWorkView();project=null;originals=new Map();bundleId=null;dirty=false;lastExportAt=null;
  await refreshStandby();window.scrollTo(0,0);void refreshShare();
  notify(`「${name}」を待機中に入れて、ホームに戻りました。「この工事を開く」で続きから始められます。`);
}
/** 待機中の工事を開く。今の工事は、書きかけも含めて待機中に入る。 */
async function switchProject(id){
  if(!storage)throw new Error('一時保存を使えないため、工事を切り替えられません。');
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから切り替えてください。');
  showProgress('工事を切り替え中…');
  await sessionSaver.pause();
  // 開けることを確かめてから入れ替える（入れ替えの途中で失敗しても、どちらの工事も残る）。
  const saved=await storage.readStandby(id),restored=upgradeProject(saved.project);
  await storage.switchTo(id,project?sessionSnapshot(project):null);
  resetWorkView();
  project=restored;originals=saved.originals;bundleId=saved.bundleId;dirty=true;lastExportAt=null;
  const resume=saved.session?restoreSession(saved.session):null;
  await refreshStandby();window.scrollTo(0,0);
  notify(`「${project.name}」に切り替えました。${draftCounts()?`下書き${draftCounts()}件も戻しました。`:''}${resume?.issues.length?' 一部を戻せませんでした：'+resume.issues.join(' '):''}`,Boolean(resume?.issues.length));
}
function openRow(){
  const counts=summarize(project);
  return {name:project.name,trial:isTrialMode(),workDate:project.workDate?.value||'',routes:project.groups.filter(g=>g.kind==='路線').map(g=>g.name),photos:project.photos.length,bytes:project.photos.reduce((sum,photo)=>sum+photo.size,0),slots:counts.total-counts.unnecessary,taken:counts.taken,zipDirty:dirty,lastExportAt:lastExportAt?.toISOString()||null,drafts:draftCounts()};
}
async function standbyDialog(){
  await refreshStandby();
  openDialog('工事を切り替える',renderStandbyDialog({open:project?openRow():null,rows:standbyRows,share:shareUsable()}),async()=>{},'閉じる');
  $('cancelDialog').hidden=true;
}
async function saveStandbyPackage(id){
  const saved=await storage.readStandby(id),result=await cancellable(signal=>exportWorkPackage(upgradeProject(saved.project),saved.originals,{onProgress:showProgress,signal}));
  download(result.blob,result.filename);await storage.markStandbyExported(id,new Date().toISOString());await refreshStandby();
  notify(`「${saved.project.name}」の作業ZIPをダウンロードしました。保存先を確認してください。`);
}
function removeStandbyDialog(id){
  const row=standbyRows.find(item=>item.id===id);if(!row)throw new Error('待機中の工事が見つかりません。');
  const handed=handedKeys.has(`${row.id}:${row.updatedAt}`)&&!row.drafts;
  openDialog('待機中の工事を消す',renderStandbyRemove(row,{handed,shared:isShared(row.id,row.updatedAt,row.drafts)}),async data=>{
    if(data.get('confirmed')!=='on')throw new Error('確認のチェックを入れてください。');
    await storage.removeStandby(id);await refreshStandby();notify(`待機中の「${row.name}」を消しました。`);
  },'この工事を消す');
  if($('standbyBackup'))$('standbyBackup').onclick=()=>run(()=>saveStandbyPackage(id));
}
/** 一覧のボタン（小窓と最初の画面で共通）。扱ったら true。 */
function handleStandbyButton(target){
  const {standbyOpen,standbyZip,standbyRemove,standbyNew,standbyZipOpen}=target.dataset;
  if(standbyOpen){void run(()=>switchProject(standbyOpen)).then(ok=>{if(ok&&$('editorDialog').open)$('editorDialog').close();});return true;}
  if(standbyZip){const inDialog=$('editorDialog').open;void run(async()=>{await saveStandbyPackage(standbyZip);if(inDialog)await standbyDialog();});return true;}
  if(standbyRemove){removeStandbyDialog(standbyRemove);return true;}
  if(standbyNew){if(project)newProjectDialog();else{$('editorDialog').close();newProjectDialog();}return true;}
  if(standbyZipOpen){$('editorDialog').close();$('packageInput').value='';$('packageInput').click();return true;}
  return false;
}

function selection() {
  const visible = (project?.targets || []).filter(target =>
    (activeGroupId === '__all__' || target.groupId === (activeGroupId || null)) &&
    (!useCaseFilter || target.useCase === useCaseFilter) && (!onlyMissing || target.records.some(r=>r.slots.some(s=>!getSlotState(project,r.id,s.name).complete))));
  const target = visible.find(item => item.id === activeTargetId) || visible[0];
  activeTargetId = target?.id || '';
  const record = target?.records.find(item => item.id === activeRecordId) || target?.records[0];
  activeRecordId = record?.id || '';
  if(record && !record.slots.some(slot=>slot.name===activeCaptureSlot)) activeCaptureSlot=record.slots[0].name;
  const group = target?.groupId ? project.groups.find(item => item.id === target.groupId) : null;
  return { group, target, record, visible };
}

function groupOptions(selected = '', includeAll = false) {
  return `${includeAll ? `<option value="__all__" ${selected === '__all__' ? 'selected' : ''}>すべての記録対象</option>` : ''}<option value="" ${!selected ? 'selected' : ''} disabled>路線を選択してください</option>${project.groups.map(group => `<option value="${group.id}" ${group.id === selected ? 'selected' : ''}>${esc(group.kind)}：${esc(group.name)}</option>`).join('')}`;
}

function navigateTarget(targetId,direction){
  const next=selection().visible.find(target=>target.id===targetId);if(!next)return;
  activeTargetId=next.id;activeRecordId='';activeCaptureSlot='';render();
  document.querySelector(`[data-target-direction="${direction}"]:not(:disabled)`)?.focus({preventScroll:true});
}

function locationLabel(group) { return group ? `${group.kind}：${group.name}` : '工事直下（グループなし）'; }

function capacityPanel() {
  const bytes=project.photos.reduce((total,photo)=>total+photo.size,0),counts=summarize(project);
  return renderCapacity({count:project.photos.length,maxCount:LIMITS.photos,adopted:counts.taken,bytes,limitBytes:LIMITS.totalBytes,reached:bytes>=LIMITS.totalBytes||project.photos.length>=LIMITS.photos,near:bytes>LIMITS.totalBytes*.8||project.photos.length>LIMITS.photos*.8});
}
// 工事全体の作業日。今日確認していなければ「未確認」と出し、次の撮影・取込の前に確認する。
const currentWorkDate=()=>project?.workDate?.value||dateToday();
function workDatePanel() {
  return renderWorkDate({dateLabel:project.workDate?.value||'未設定',confirmed:!needsWorkDateConfirm(project,dateToday())});
}
// 撮影・取込の前に作業日を確認する。確認後は after（中断した撮影・取込）を続ける。
function workDateConfirmDialog(after=null){
  const today=dateToday(),current=project.workDate?.value;
  openDialog('作業日の確認',`<p class="hint keep">${current?`前回の作業日は <strong>${esc(current)}</strong> です。`:'この工事の作業日がまだ設定されていません。'}これから撮影・取込する写真の作業日を確認してください。黒板の「撮影月日」にも同じ日付が入ります。</p><div class="dialog-fields">${field('作業日','workDate',current&&!after?current:today,{type:'date'})}</div><p class="dialog-note">撮影する日と作業日が違う場合は、作業日に直してから進めてください。撮影済みの写真は「写真を整理」の「作業日をまとめて変更」で直せます。</p>`,async data=>{
    const value=String(data.get('workDate')||'');
    await mutate(next=>setProjectWorkDate(next,value,today),`作業日を${value}にしました。`);
    if(after)setTimeout(after,0);
  },after?'この作業日で進める':'作業日を保存');
}
// 作業日が今日まだ確認されていなければ確認ダイアログを出して true を返す（呼び出し元は中断する）。
function askWorkDateFirst(after){
  if(!project||!needsWorkDateConfirm(project,dateToday()))return false;
  // お試しでは確認を出さず、今日の日付で進める。
  if(isTrialMode()){setProjectWorkDate(project,dateToday(),dateToday());return false;}
  workDateConfirmDialog(after);return true;
}

function photoDateDetails(photo){
  const source=project.baseImports?.find(item=>item.id===photo.sourceImportId);
  const entries=[['作業日',workDateLabel(photo)],['登録経路',captureSourceLabel(photo)],['取込日時',timestampLabel(photo.importedAt)+(photo.workDateStatus===undefined&&!photo.sourceImportId?'（旧データ・出所不明）':'')],['実際の撮影日時',timestampLabel(photo.capturedAt)]];
  if(hasBoardDate(photo.board))entries.push(['黒板日付',(photo.board.values.date||'空欄')+(photo.workDate!==photo.board.values.date?'（作業日と不一致）':'')]);
  return renderDateDetails({entries,sourceEntries:source?[['工事',source.sourceJob.name],['路線',source.sourceJob.route||'なし'],['旧写真ID',photo.sourceId],['旧登録日時',timestampLabel(photo.sourceRegisteredAt)+'（撮影日時とは限りません）']]:null});
}

function visiblePhotos() {
  const targets=new Set(project.targets.filter(target=>(activeGroupId==='__all__'||target.groupId===(activeGroupId||null))&&(!useCaseFilter||target.useCase===useCaseFilter)&&(!onlyMissing||target.records.some(record=>record.slots.some(slot=>!getSlotState(project,record.id,slot.name).complete)))).map(target=>target.id));
  return project.photos.filter(photo=>targets.has(photo.targetId));
}
// 撮影済み写真の作業日をまとめて変更する（黒板の「撮影月日」も同じ日付にそろえる）。選択がなければ表示中の写真すべて。
function reviewDatesDialog(ids = null) {
  const photos=ids?.length?project.photos.filter(photo=>ids.includes(photo.id)):visiblePhotos();
  if(!photos.length)throw new Error('この表示範囲に写真がありません。');
  const dates=[...new Set(photos.map(photo=>photo.workDate).filter(Boolean))],initial=dates.length===1?dates[0]:currentWorkDate();
  openDialog(`作業日をまとめて変更（${photos.length}枚）`,`<p class="hint keep">${ids?.length?'選択した':'表示中の'}${photos.length}枚の作業日を同じ日付にし、黒板の「撮影月日」もそろえます。原本は変わりません。</p><div class="dialog-fields">${field('作業日','workDate',initial,{type:'date'})}</div><div class="paste-preview"><table><tr><th>写真・所属</th><th>今の作業日</th></tr>${photos.map(photo=>`<tr><td>${esc(photo.originalName)}<br>${esc(photo.recordId?contextText({...getContext(project,photo.recordId),slot:{name:photo.slot}}):'分類待ち')}</td><td>${esc(workDateLabel(photo))}</td></tr>`).join('')}</table></div>`,async data=>{
    const value=String(data.get('workDate')||''),photoIds=photos.map(photo=>photo.id);
    await mutate(next=>{setPhotosWorkDate(next,photoIds,value);for(const id of photoIds){const changed=next.photos.find(item=>item.id===id);if(changed.applyBoard&&changed.board)boardFits(changed.board,{skipPoint:isTrial(getContext(next,changed.recordId).target.useCase)});}},`${photoIds.length}枚の作業日を${value}にしました。調書を再確認してください。`);
  },'まとめて変更');
}

function field(label,name,value='',{type='text',max=300,required=true,multiline=false,attrs={}}={}){
  return (multiline?textareaField:textField)(label,{name,value,type,max,required,attrs});
}

function boardFields(board, applyBoard = true, choices = true, {omitPoint=false,fixedTS=false,fixedDate}={}) {
  const template = BOARD_TEMPLATES[board.templateId];
  const fields=template.fields.filter(item=>!omitPoint||item.key!=='point');
  const visibleKeys = new Set(fields.map(item => item.key));
  return `${choices?renderBoardChoices(board.templateId):''}${selectField('黒板の形式',optionItems(Object.values(BOARD_TEMPLATES).filter(item=>item.id!=='legacy-simple'||board.templateId===item.id).map(item=>[item.id,item.name]),board.templateId),{name:'templateId'})}${fields.map(item => field(item.key==='job'?'工事名（Enterで改行できます）':item.key==='date'?`${item.label}（作業日から自動）`:item.label, `board-${item.key}`, item.key==='date'&&fixedDate?fixedDate:board.values[item.key], {type:item.type || 'text',max:1000,required:applyBoard && !item.optional,multiline:!!item.large||item.key==='job',attrs:{readonly:item.key==='route'||item.key==='date'||fixedTS&&['workType','remarks'].includes(item.key),...(item.key==='job'?{rows:2}:{})}})).join('')}${BOARD_FIELD_KEYS.filter(key => !visibleKeys.has(key)).map(key => `<input type="hidden" name="board-${key}" value="${esc(omitPoint&&key==='point'?'':board.values[key])}">`).join('')}${board.legacyColor?`<input type="hidden" name="legacyColor" value="${esc(board.legacyColor)}">`:''}`;
}

// 表示中の路線の撮影済み写真と、各記録の次の写真（編集中の黒板を含む）の合成をまとめてそろえる。
async function applyBoardToGroup(applyBoard){
  for(const [id,draft] of boardDrafts){const {target}=getContext(project,id);if(target.useCase!=='MMS'&&(activeGroupId==='__all__'||target.groupId===(activeGroupId||null)))boardDrafts.set(id,{...draft,applyBoard});}
  let count=0;
  await mutate(next=>{count=setGroupApplyBoard(next,activeGroupId,applyBoard);});
  notify(`表示中の路線の撮影済み写真${count}枚と次の写真を「${applyBoard?'黒板を合成する':'合成しない'}」にそろえました。`);
}

function readBoard(form) {
  const values = Object.fromEntries(BOARD_FIELD_KEYS.map(key => [key, String(form.elements.namedItem(`board-${key}`)?.value || '').trim()]));
  const templateId=form.elements.templateId.value;
  return createBoard(templateId, values, templateId==='legacy-simple' && form.elements.legacyColor ? {legacyColor:form.elements.legacyColor.value}:{});
}

function boardFits(board,{skipPoint=false}={}) {
  const template = BOARD_TEMPLATES[board.templateId];
  for (const item of template.fields) if (!item.optional && !(skipPoint&&item.key==='point') && !board.values[item.key].trim()) throw new Error(`黒板の${item.label}を入力してください。`);
  const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = Math.round(600 / boardAspectRatio(board));
  const result = drawBoard(canvas.getContext('2d'), 0, 0, canvas.width, canvas.height, board);
  if (result?.overflow) throw new Error(`黒板の文字が収まりません：${result.overflowFields.map(key => template.fields.find(item => item.key === key)?.label || key).join('、')}。短くしてください。`);
}

function boardDescription(board) {
  if (!board) return '黒板なし';
  const template = BOARD_TEMPLATES[board.templateId];
  return `${template.name}\n${template.fields.map(item => `${item.label}：${board.values[item.key]}`).join('\n')}`;
}

function boardDraft(record) {
  const {target}=getContext(project,record.id);
  const draft=boardDrafts.get(record.id)||{board:record.boardDefaults,applyBoard:record.applyBoardDefault!==false,noteMode:recordNoteMode(target,record)};
  return {...draft,...resolveCaptureBoard(project,record.id,activeCaptureSlot||record.slots[0].name,draft)};
}

async function flushBoardDrafts(persistLocally = true) {
  if (!boardDrafts.size) return;
  const next = clone(project);
  for (const [recordId, draft] of boardDrafts) {
    if (draft.applyBoard) boardFits(draft.board,{skipPoint:isTrial(getContext(project,recordId).target.useCase)});
    const { record } = getContext(next, recordId);
    saveRecordBoard(next,recordId,clone(draft.board),{applyBoard:draft.applyBoard,noteMode:draft.noteMode||'manual'});
  }
  next.updatedAt = new Date().toISOString();
  validateSnapshot(next);
  if (persistLocally) await persist(next, originals, false, null, {clearBoards:true});
  project = next; boardDrafts.clear(); dirty = true; invalidateOutput();
}

function openDialog(title, body, submit, label = '保存') {
  if(!$('editorDialog').open)editorReturnTarget=floating.returnTarget(document.activeElement);
  floating.close();
  if($('workMenu'))$('workMenu').open=false;
  modalRevision++;
  modalEdited=false;
  $('dialogTitle').textContent = title;
  $('dialogBody').innerHTML = body;
  $('dialogSubmit').textContent = label;
  $('dialogSubmit').classList.remove('portrait-accept');
  $('dialogError').hidden = true;
  $('editorForm').onchange = null;
  $('editorForm').oninput = null;
  modalSubmit = submit;
  if($('cancelDialog'))$('cancelDialog').hidden=false;
  if(!$('editorDialog').open)$('editorDialog').showModal();
}

async function startNewProject(name,routeName,workDate=dateToday(),{moreRoutes='',keepTrial=false}={}) {
  if(!String(routeName||'').trim())throw new Error('路線名を入力してください。');
  const next=createProject(name),route=addGroup(next,{kind:'路線',name:routeName});setProjectWorkDate(next,workDate,dateToday());
  for(const value of parseNameList(moreRoutes))addGroup(next,{kind:'路線',name:value});
  const parked=parksOnReplace(next,keepTrial)?project.name:'';
  await replaceWork(next, new Map(), null, {keepTrial});mode='field';activeGroupId=route.id;initialRouteName='';selectedTargetIds.clear();
  notify(`${parked?`「${parked}」は待機中に入れました。`:''}工事と路線${next.groups.length>1?`${next.groups.length}本`:''}を作成しました。「追加」から記録対象を登録してください。`);
}
// お試し：工事名・路線名・作業日を決めずに始め、作業ZIPの保存も求めない。あとで本番の工事にできる。
const TRIAL_ROUTE='お試し路線';
const isTrialMode=()=>project?.trial===true;
async function startTrial(){
  const next=createProject('お試し'),route=addGroup(next,{kind:'路線',name:TRIAL_ROUTE});next.trial=true;setProjectWorkDate(next,dateToday(),dateToday());
  await replaceWork(next,new Map());dirty=false;mode='field';activeGroupId=route.id;initialProjectName='';initialRouteName='';selectedTargetIds.clear();
  notify('お試しを始めました。記録対象・写真・黒板・調書を自由に作成・削除できます。作業ZIPへの保存は不要です。');
}
function clearWork(message){
  return (async()=>{await sessionSaver.pause();if(storage)await storage.clear();project=null;sessionSaver.reset();originals=new Map();boardDrafts.clear();reportDrafts.clear();nameDrafts.clear();pendingPaste=null;disclosureState.clear();closePhotoDrawer();revokeThumbnails();dirty=false;outputState.initialized=false;invalidateOutput();notify(message);})();
}
function endTrialDialog(){
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから終了してください。');
  openDialog('お試しを削除して最初に戻る',`<p class="hint keep"><strong>本当に最初の画面に戻りますか？</strong></p><p class="dialog-note">お試しの内容（対象${project.targets.length}件・写真${project.photos.length}枚）をこの端末から消去し、工事を作る最初の画面に戻ります。消した内容は元に戻せません。残したい場合は「本番の工事にする」を使ってください。</p>`,async()=>{await clearWork('お試しを削除して、最初の画面に戻りました。');mode='field';activeGroupId='';activeTargetId='';activeRecordId='';selectedTargetIds.clear();window.scrollTo(0,0);},'削除して最初に戻る');
}
// 全記録対象の黒板をまとめて変更する。「変更する」にチェックした欄だけを変え、ほかの欄はそれぞれの記録のまま残す。
// 工事名は工事名、路線名・記録対象名・撮影月日は自動で入るため、ここでは扱わない。
const BULK_BOARD_FIELDS=Object.freeze([['note','作業内容（記入内容）'],['workType','工種'],['location','位置・工事場所'],['designSize','設計寸法'],['actualSize','実測寸法'],['attendee','立会人'],['remarks','備考'],['contractor','施工者・受注者']]);
function bulkBoardDialog(){
  const targets=project.targets.filter(target=>target.useCase!=='MMS');
  if(!targets.length)throw new Error('黒板を使う記録対象がありません。');
  const records=targets.reduce((count,target)=>count+target.records.length,0);
  const row=(name,label,control)=>`<div class="bulk-board-row">${checkbox(`${label}を変更する`,{name:`use-${name}`,attrs:{'data-bulk-toggle':name}})}${control}</div>`;
  const templateSelect=selectField('黒板の形式',optionItems(Object.values(BOARD_TEMPLATES).filter(item=>item.id!=='legacy-simple').map(item=>[item.id,item.name])),{name:'templateId',attrs:{disabled:true,'data-bulk-field':'templateId'}});
  const fields=BULK_BOARD_FIELDS.map(([key,label])=>row(key,label,textareaField(label,{name:`value-${key}`,value:'',max:1000,required:false,rows:key==='remarks'||key==='note'?3:1,attrs:{disabled:true,'data-bulk-field':key}}))).join('');
  openDialog('全記録対象の黒板を変更',`<p class="hint keep">変更したい欄の「変更する」にチェックすると入力できます。チェックした欄だけが、全記録対象（${targets.length}件・${records}記録、MMSを除く）の次の写真の黒板に入ります。チェックしていない欄は変わりません。空欄のままチェックすると、その欄を空にします。</p><div class="dialog-fields bulk-board-fields">${row('templateId','黒板の形式',templateSelect)}${fields}</div>${checkbox('撮影済みの写真の黒板にも反映する（変更前の黒板は履歴に残ります）',{name:'applyPhotos'})}<p class="dialog-note">工事名は工事名から、路線名・記録対象名・撮影月日は自動で入るため、ここでは変更しません。TS出来形の工種・位置・備考は決まった書き方のままです。</p>`,async data=>{
    const changes={};let templateId=null;
    if(data.get('use-templateId')==='on')templateId=String(data.get('templateId')||'');
    for(const [key] of BULK_BOARD_FIELDS)if(data.get(`use-${key}`)==='on')changes[key]=String(data.get(`value-${key}`)??'');
    if(!templateId&&!Object.keys(changes).length)throw new Error('変更する欄にチェックを入れてください。');
    const withPhotos=data.get('applyPhotos')==='on';let photoCount=0;
    await mutate(next=>{
      for(const target of next.targets.filter(item=>item.useCase!=='MMS'))for(const record of target.records){
        const base=record.boardDefaults;if(!base)continue;
        record.boardDefaults=linkedBoard(next,record.id,createBoard(templateId||base.templateId,{...base.values,...changes}),{report:false});
        if(!withPhotos)continue;
        const active=new Set(record.slots.map(slot=>slot.activePhotoId));
        for(const photo of next.photos.filter(item=>active.has(item.id)&&item.board&&!(target.useCase==='TS出来形(バリアフリー)'&&item.slot==='スマホスクリーンショット'))){
          replacePhotoBoard(photo,linkedBoard(next,record.id,createBoard(templateId||photo.board.templateId,{...photo.board.values,...changes}),{report:false,preservePoint:true}));photoCount++;
        }
      }
    },`全記録対象（${records}記録）の黒板を変更しました。${withPhotos?`撮影済みの写真${photoCount}枚の黒板も変更しました。`:''}`);
    boardDrafts.clear();
  },'チェックした欄を変更');
  // 「変更する」にチェックした欄だけを入力できるようにする。
  $('editorForm').onchange=event=>{const key=event.target.dataset?.bulkToggle;if(!key)return;const control=$('editorForm').querySelector(`[data-bulk-field="${key}"]`);if(control){control.disabled=!event.target.checked;if(event.target.checked)control.focus();}};
}
// 本番の工事を途中からお試しに切り替える。内容はそのままで、作業ZIPの保存を求めずに削除できるようになる。
function switchToTrialDialog(){
  if(isTrialMode())return;
  openDialog('お試しに切り替える',`<p class="hint keep"><strong>${esc(project.name)}</strong> をお試しに切り替えます。記録対象・写真・黒板・調書はそのまま残ります。</p><p class="dialog-note">お試しにすると、作業ZIPの保存を求めずに「お試しを削除して最初に戻る」で消せるようになります。${dirty?'<strong>作業ZIPに保存していない変更があります。</strong>残したい場合は、先に「↓ 作業ZIPを保存」で保存してください。':''}お試しのままでは作業ZIPに保存できません。残す時は「本番の工事にする」で元に戻せます。</p>`,async()=>{
    await mutate(next=>{next.trial=true;},'お試しに切り替えました。確認が終わったら「お試しを削除して最初に戻る」で消せます。');
  },'お試しに切り替える');
}
function convertTrialDialog(reason=''){
  // 作業ZIPをお試しとして開いた工事は、工事名を引き継ぎ、撮影済み写真の日付は初期では変えない。
  const route=project.groups.find(group=>group.kind==='路線'&&group.name===TRIAL_ROUTE),hasPhotos=project.photos.length>0,imported=project.name!=='お試し';
  openDialog('本番の工事にする',`${reason?`<p class="dialog-note">${esc(reason)}</p>`:''}<p class="hint keep">お試しで作った記録対象・写真・黒板・調書をそのまま使い、通常の工事にします。この後は作業ZIPに保存できます。</p><div class="dialog-fields">${field('工事名','name',imported?project.name:'',{max:100})}${route?field('路線名（「お試し路線」の名前を変えます）','routeName','',{max:300}):''}${field('作業日','workDate',currentWorkDate(),{type:'date'})}${hasPhotos?checkbox('撮影済みの写真の作業日と黒板の「撮影月日」もこの日付にする',{name:'applyPhotos',checked:!imported}):''}</div>`,async data=>{
    const name=String(data.get('name')||'').trim(),routeName=String(data.get('routeName')||'').trim(),workDate=String(data.get('workDate')||'');
    if(!name)throw new Error('工事名を入力してください。');if(route&&!routeName)throw new Error('路線名を入力してください。');
    await mutate(next=>{
      next.name=name;if(route){const group=next.groups.find(g=>g.id===route.id);group.name=routeName;}
      setProjectWorkDate(next,workDate,dateToday());if(hasPhotos&&data.get('applyPhotos')==='on')setPhotosWorkDate(next,next.photos.map(photo=>photo.id),workDate);
      delete next.trial;
    },'本番の工事にしました。作業の区切りで「↓ 作業ZIPを保存」を押してください。');
  },'本番の工事にする');
}
function newProjectDialog() {
  if(!project){
    floating.close();if($('workMenu'))$('workMenu').open=false;
    $('initialProjectName')?.focus();return;
  }
  // 作業ZIPに保存していない変更があれば、今の工事が消えることを知らせ、確認のチェックがないと始めない（お試しは保存不要）。
  const unsaved=dirty&&!isTrialMode()&&!storage;
  const parkNote=`<p class="dialog-note">今の工事「${esc(project.name)}」は、写真も書きかけもそのまま<strong>待機中</strong>に入ります。「工事を切り替える」でいつでも戻れます。</p>`;
  openDialog('新しい工事を始める', `<div class="dialog-fields">${renderProjectSetupFields()}</div>${isTrialMode()?`<p class="dialog-note">お試しの内容はこの端末から消えます。残したい場合は、先に「本番の工事にする」を使ってください。</p>${storage?checkbox('お試しも消さずに待機中へ入れる',{name:'keepTrial'}):''}`:storage?parkNote:unsaved?`<div class="dialog-note unsaved-warning" role="alert"><strong>今の工事に、作業ZIPに保存していない変更があります。</strong><br>新しい工事を始めると、今の工事はこの端末から消えます。先に画面上部の「↓ 作業ZIPを保存」で保存してください。</div><label class="checkbox"><input type="checkbox" name="unsavedConfirm" required><span>作業ZIPを保存した（または今の工事は不要）ことを確認しました</span></label>`:'<p class="dialog-note">今の工事から切り替えます。今の工事はこの端末から消えるため、必要なら先に作業ZIPを保存してください。</p>'}`, data => {
    if(unsaved&&data.get('unsavedConfirm')!=='on')throw new Error('作業ZIPの保存を確認してから始めてください。');
    return startNewProject(data.get('name'),data.get('routeName'),data.get('workDate'),{moreRoutes:data.get('moreRoutes'),keepTrial:data.get('keepTrial')==='on'});
  }, '工事を始める');
}

function newGroupDialog() {
  openDialog('路線を追加', `<div class="dialog-fields">${textareaField('路線名（1行に1本。何本でもまとめて足せます）',{name:'name',value:'',max:null,rows:3})}</div><p class="hint">路線ごとに記録対象・調書・写真帳を分けられます。</p>`, async data => {
    const names=parseNameList(data.get('name'));if(!names.length)throw new Error('路線名を入力してください。');
    const added = await mutate(next => names.map(name=>addGroup(next, {kind:'路線',name})), `路線を${names.length>1?`${names.length}本`:''}追加しました。`);
    activeGroupId = added[0].id; activeTargetId = ''; activeRecordId = ''; useCaseFilter = '';
  }, '路線を追加');
}

function renameProjectDialog() {
  openDialog('工事名を訂正',`<div class="dialog-fields">${field('工事名','name',project.name,{max:100})}</div><p class="hint">採用写真と次回用黒板の工事名も更新します。原本と黒板の訂正履歴は残ります。調書は要再確認になります。</p>`,data=>mutate(next=>renameProject(next,data.get('name')),'工事名を訂正しました。'));
}

function renameGroupDialog(id) {
  const group=project.groups.find(g=>g.id===id);
  openDialog('路線名を訂正',`<p class="hint">${esc(group.kind)}</p><div class="dialog-fields">${field('路線名','name',group.name)}</div><p class="hint">採用写真と次回用黒板の路線名も更新します。原本は変わりません。</p>`,data=>mutate(next=>renameGroup(next,id,data.get('name')),'路線名を訂正しました。'));
  // 間違えて足した路線だけ消せる（記録対象がある路線は消さない）。
  if(project.groups.length>1&&!project.targets.some(target=>target.groupId===id)){
    $('dialogBody').insertAdjacentHTML('beforeend',actions(button('この路線を消す（記録対象がありません）',{id:'deleteEmptyGroup',variant:'danger'})));
    $('deleteEmptyGroup').onclick=()=>void run(async()=>{await mutate(next=>deleteEmptyGroup(next,id),`路線「${group.name}」を消しました。`);activeGroupId='__all__';if(outputState.groupId===id){outputState.groupId='__all__';outputState.initialized=false;}}).then(ok=>{if(ok)$('editorDialog').close();});
  }
}

function editTargetDialog(id) {
  const target=project.targets.find(t=>t.id===id),def=USE_CASES[target.useCase];
  openDialog('管理名・所属を訂正',`<p class="hint">用途：${esc(target.useCase)}（変更できません）</p><div class="dialog-fields">${field(def.nameLabel,'name',target.name)}${selectField('路線名',groupOptions(target.groupId||''),{name:'groupId',attrs:{required:true}})}</div><p class="dialog-note">調書・採用写真・次回用黒板の路線名と点名も更新します。</p>`,async data=>{
    await mutate(next=>updateTarget(next,id,{name:data.get('name'),groupId:data.get('groupId')||null}),'管理名・所属を訂正しました。');
    activeGroupId='__all__';activeTargetId=id;
  });
}

const contextText = context => context ? `${context.target.name} ／ ${context.target.useCase} ／ ${context.record.category} ／ ${context.slot.name}`:'分類待ち';
function photoMoveDialog(photoId) {
  const photo=project.photos.find(p=>p.id===photoId),initial=project.targets.find(t=>t.id===photo.targetId)||project.targets[0];
  if(!initial)throw new Error('移動先の記録対象を先に登録してください。');
  const destinationFields=(target,category=(target.id===photo.targetId?target.records.find(r=>r.id===photo.recordId)?.category:null)||target.records[0].category)=>selectField(USE_CASES[target.useCase].categoryLabel,options(USE_CASES[target.useCase].categories,category),{name:'category'})+selectField('写真の種類',options(USE_CASES[target.useCase].slots,USE_CASES[target.useCase].slots.includes(photo.slot)?photo.slot:USE_CASES[target.useCase].slots[0]),{name:'slot'});
  openDialog('写真の所属・分類を訂正',`<p class="hint">${esc(photo.originalName)}。原本は変わりません。</p><div class="dialog-fields">${selectField('移動先の記録対象',optionItems(project.targets.map(target=>[target.id,`${target.name} ／ ${target.useCase} ／ ${locationLabel(project.groups.find(g=>g.id===target.groupId))}`]),initial.id),{name:'targetId'})}<div id="moveDestination" class="dialog-fields">${destinationFields(initial)}</div></div><p class="hint">選んだ区分の記録がなければ新しく追加します。次の画面で影響を確認します。</p>`,data=>{
    const candidate=clone(project),target=candidate.targets.find(t=>t.id===data.get('targetId'));
    const record=target.records.find(r=>r.category===data.get('category'))||addRecord(candidate,target.id,data.get('category'));
    const destination={recordId:record.id,slot:data.get('slot')};
    const effect=describePhotoMove(candidate,photoId,destination);
    if(!effect.canMove)throw new Error(effect.reason);
    const conflict=Boolean(effect.conflictPhoto||effect.to.slot.status==='unnecessary'||effect.to.slot.status==='retake');
    openDialog('移動の影響を確認',`<div class="dialog-fields"><p><strong>移動元</strong><br>${esc(contextText(effect.from))}</p><p><strong>移動先</strong><br>${esc(contextText(effect.to))}</p><div class="dialog-note">${effect.messages.map(m=>`<p>${esc(m)}</p>`).join('')}<p>移動先の状態：${statuses[effect.to.slot.status]}${effect.to.slot.reason?` ／ ${esc(effect.to.slot.reason)}`:''}</p></div>${selectField('移動先での扱い',`${conflict?'<option value="">選択してください</option>':''}<option value="adopt">この写真を採用（今の採用・撮影不要を置き換え）</option><option value="history">履歴に追加（今の状態を維持）</option>`,{name:'resolution',attrs:{required:true}})}${effect.requiresMmsConfirmation?checkbox('MMSでは黒板の合成を外すことを確認しました（黒板データは残ります）',{name:'mmsConfirmed',required:true}):''}</div>`,async decision=>{
      const next=clone(candidate);
      movePhoto(next,photoId,{...destination,resolution:decision.get('resolution'),disableBoardForMms:decision.get('mmsConfirmed')==='on'});
      await persist(next,originals);project=next;dirty=true;invalidateOutput();
      notify('写真の所属・分類を訂正しました。');
    },'移動する');
  },'影響を確認');
  $('editorForm').onchange=event=>{if(event.target.name==='targetId')$('moveDestination').innerHTML=destinationFields(project.targets.find(t=>t.id===event.target.value));};
}

function photoDeleteDialog(id) {
  const effect=describePhotoDelete(project,id);
  openDialog('写真を削除',`<div class="dialog-fields"><p>${esc(contextText(effect.from))}<br>原本：${esc(effect.photo.originalName)}</p><div class="dialog-note">${effect.messages.map(m=>`<p>${esc(m)}</p>`).join('')}<p>同じ枠に残る履歴：${effect.remainingHistory}枚</p></div>${checkbox('この写真の原本と履歴の削除を確認しました',{name:'confirmed',required:true})}</div>`,async()=>{
    const next=clone(project);deletePhoto(next,id);const files=new Map(originals);files.delete(id);
    await persist(next,files);project=next;originals=files;dirty=true;invalidateOutput();revokeThumbnails();
    notify('写真を削除しました。過去の写真は自動で採用されません。');
  },'写真を削除');
}

async function flushReportDrafts(persistLocally=true) {
  if(!reportDrafts.size)return;
  const next=clone(project);
  for(const [idKey,value] of reportDrafts){const at=idKey.indexOf(':');const id=idKey.slice(0,at),key=idKey.slice(at+1);try{setReportField(next,id,key,value);}catch(error){const {target,record}=getContext(next,id);throw new Error(`${target.name} / ${record.category} / ${key}: ${error.message}`);}}
  validateSnapshot(next);if(persistLocally)await persist(next,originals,false,null,{clearReports:true});
  project=next;reportDrafts.clear();dirty=true;invalidateOutput();
}

function pasteTextDialog(settings,text,error=''){
  pendingPaste={projectId:project.id,settings,text};dirty=true;
  openDialog('貼り付け内容を確認・修正',`${error?notice(error,{tone:'error',role:'alert'}):''}<p class="hint">表はまだ変わっていません。タブ区切りの内容を直して再検証できます。</p><div class="dialog-fields">${textareaField('貼り付けるテキスト',{name:'pasteText',value:text,max:null,rows:10,required:true})}</div>`,data=>{
    const corrected=data.get('pasteText');pendingPaste.text=corrected;
    showPastePreview({...settings,text:corrected});
  },'検証する');
  $('editorForm').oninput=event=>{if(event.target.name==='pasteText')pendingPaste.text=event.target.value;};
}

function showPastePreview(settings){
  const effect=describeReportPaste(project,settings);
  pendingPaste={projectId:project.id,settings,text:settings.text};dirty=true;
  openDialog('貼り付け範囲の確認',`<p>${effect.rows}行 × ${effect.columns}列、${effect.cells}セルを更新します。</p><div class="paste-preview"><table><thead><tr><th>対象・項目</th><th>新しい値</th></tr></thead><tbody>${effect.updates.map(update=>{const {target,record}=getContext(project,update.recordId);const column=USE_CASES[target.useCase].reportColumns.find(c=>c.key===update.key);return `<tr><td>${esc(target.name)} ／ ${esc(record.category)}<br>${esc(column.label)}</td><td>${esc(update.value)}</td></tr>`;}).join('')}</tbody></table></div><p class="hint">範囲と300文字の上限は確認済みです。確定するまで表は変わりません。</p>${actions(button('テキストを修正',{id:'editPasteText'}))}`,async()=>{
    const next=clone(project),replaced=new Set(effect.updates.map(u=>`${u.recordId}:${u.key}`));
    for(const [idKey,value] of reportDrafts){if(replaced.has(idKey))continue;const at=idKey.indexOf(':');setReportField(next,idKey.slice(0,at),idKey.slice(at+1),value);}
    applyReportPaste(next,settings);await persist(next,originals,false,null,{clearReports:true,clearPaste:true});project=next;reportDrafts.clear();pendingPaste=null;dirty=true;invalidateOutput();notify(`${effect.cells}セルに貼り付けました。`);
  },'貼り付ける');
  $('editPasteText').onclick=()=>pasteTextDialog(settings,settings.text);
}


function routeSectionDialog(groupId){
  const group=project.groups.find(g=>g.id===groupId);
  if(!group)throw new Error('施工区間を設定する路線を選んでください。');
  const s=group.reportSection||{};
  openDialog('路線の施工区間',`<p>${esc(group.name)}の調書・写真帳で共通に使います。</p><div class="dialog-fields">${checkbox('施工区間を記載する',{name:'enabled',checked:group.reportSection!==null})}${field('起点 m','start',s.start||'',{required:false})}${field('終点 m','end',s.end||'',{required:false})}${field('不施工区間長 m','excluded',s.excluded||'',{required:false})}${selectField('測点の表示',options(STATION_NOTATIONS,s.notation||'SP'),{name:'notation'})}${field('自由入力の測点名','custom',s.custom||'',{required:false,max:30})}<p id="sectionCalculation" class="hint"></p></div>`,data=>mutate(next=>setRouteSection(next,groupId,data.get('enabled')==='on'?{start:data.get('start').trim(),end:data.get('end').trim(),excluded:data.get('excluded').trim(),notation:data.get('notation'),custom:data.get('custom').trim()}:null),'路線の施工区間を保存しました。'));
  $('editorForm').oninput=()=>{const f=$('editorForm'),r=constructionSection(f.elements.start.value,f.elements.end.value,f.elements.excluded.value);$('sectionCalculation').textContent=r.error||(r.complete?`工事延長 L = ${r.length} m`:'起点・終点を入力してください。');};
}

function tsCommonDialog(groupId){
  const group=project.groups.find(g=>g.id===groupId);
  if(!group)throw new Error('一括入力する路線を選んでください。');
  const records=project.targets.filter(t=>t.groupId===groupId&&t.useCase==='TS出来形(バリアフリー)').flatMap(t=>t.records);
  // 既に入力済みの値があれば初期値に使う（記録ごとに違う場合は最初に見つかった値）。
  const initial=key=>records.map(r=>String(r.reportFields?.[key]||'').trim()).find(Boolean)||'';
  // 社内規格値は規格値に対する％（初期表示）か、mmの直接入力かを選べる。％の時は規格値×％÷100のmmで保存する。
  const number=value=>/^-?\d+(?:\.\d+)?$/.test(String(value).trim())?Number(value):NaN;
  const round=value=>String(Math.round(value*1000)/1000);
  const standard0=number(initial('standard')),internal0=number(initial('internalStandard'));
  const percent0=Number.isFinite(standard0)&&standard0!==0&&Number.isFinite(internal0)?String(Math.round(internal0/standard0*10000)/100):'';
  const internalMm=data=>{
    if(data.get('internalMode')==='mm')return String(data.get('internalStandard')||'').trim();
    const percent=String(data.get('internalPercent')||'').trim();if(!percent)return '';
    const p=number(percent),s=number(data.get('standard')||'');
    if(!Number.isFinite(p))throw new Error('社内規格値の％は数字で入力してください。');
    if(!Number.isFinite(s))throw new Error('社内規格値を％で入れる時は、規格値を数字（mm）で入力してください。');
    return round(s*p/100);
  };
  const preview=()=>{const form=$('editorForm'),mode=form.elements.internalMode.value;form.querySelector('[data-internal="percent"]').hidden=mode!=='percent';form.querySelector('[data-internal="mm"]').hidden=mode!=='mm';let text='';try{const mm=internalMm(new FormData(form));text=mode==='percent'&&mm?`＝ 社内規格値 ${mm} mm`:'';}catch(error){text=mode==='percent'?error.message:'';}$('internalPreview').textContent=text;};
  openDialog('測定者・規格値・社内規格値・印を一括入力',`<p>${esc(group.name)}のTS出来形 ${records.length}記録に同じ値を入れます。入力済みの値は上書きされます。</p><div class="dialog-fields">${field('測定者','surveyor',initial('surveyor'),{required:false})}${field('規格値 mm','standard',initial('standard'),{required:false})}${selectField('社内規格値の入れ方',optionItems([['percent','規格値に対する％で入力'],['mm','mmで直接入力']],'percent'),{name:'internalMode'})}<div data-internal="percent">${field('社内規格値 ％（規格値に対する割合）','internalPercent',percent0,{required:false})}</div><div data-internal="mm" hidden>${field('社内規格値 mm','internalStandard',initial('internalStandard'),{required:false})}</div><p id="internalPreview" class="hint keep" role="status"></p>${selectField('測定結果一覧表の「印」',optionItems([['on','表示する'],['off','表示しない（消す）']],group.tsSeal===false?'off':'on'),{name:'seal'})}</div><p class="hint">記録ごとの変更は調書の表でできます。</p>`,async data=>{
    const values=Object.fromEntries(TS_COMMON_KEYS.map(key=>[key,String(data.get(key)||'').trim()]));
    values.seal=data.get('seal')!=='off';
    values.internalStandard=internalMm(data);
    const clearReportKeys=records.flatMap(r=>TS_COMMON_KEYS.map(key=>`${r.id}:${key}`));
    await mutate(next=>setTSCommonFields(next,groupId,values),`${group.name}のTS出来形 ${records.length}記録に反映しました。`,{clearReportKeys});
    clearReportKeys.forEach(key=>reportDrafts.delete(key));
  });
  $('editorForm').oninput=preview;$('editorForm').onchange=preview;preview();
}

function tsStationDialog(groupId){
  const group=project.groups.find(g=>g.id===groupId);
  if(!group)throw new Error('測点の頭を設定する路線を選んでください。');
  const records=project.targets.filter(t=>t.groupId===groupId&&t.useCase==='TS出来形(バリアフリー)').flatMap(t=>t.records);
  const current=records.map(r=>r.reportFields||{}).find(f=>f.stationNotation)||{};
  openDialog('TS調書の測点の頭を選択',`<p>${esc(group.name)}のTS出来形 ${records.length}記録で、調書の「測点又は区別」の前に付ける文字を選びます。</p><div class="dialog-fields">${selectField('測点の表記',options(TS_STATION_NOTATIONS,current.stationNotation||'SP'),{name:'notation'})}${field('自由入力の文字','custom',current.stationCustom||'',{required:false,max:30})}<p id="tsStationExample" class="hint"></p></div><p class="hint">入力値は変えず、調書の出力時だけ付けます。同じ文字で始まる測点には重ねて付けません。</p>`,async data=>{
    await mutate(next=>setTSStationNotation(next,groupId,{notation:data.get('notation'),custom:String(data.get('custom')||'')}),`${group.name}のTS出来形 ${records.length}記録の測点の頭を設定しました。`);
  });
  const example=()=>{const f=$('editorForm'),notation=f.elements.notation.value,head=notation==='自由入力'?f.elements.custom.value.trim():notation==='なし'?'':notation;$('tsStationExample').textContent=`例：68.29R → ${head}68.29R`;};
  $('editorForm').oninput=example;$('editorForm').onchange=example;example();
}

function renamePreviewHTML(targets,names){
  const status=!names.length?'Excel等からコピーした名前を貼り付けてください。':names.length===targets.length?`${targets.length}件すべてに名前が対応しています。`:`名前が${names.length}件、選択した対象が${targets.length}件です。数を合わせてください。`;
  return `<p class="hint keep${names.length&&names.length!==targets.length?' is-warning':''}">${esc(status)}</p><table class="rename-preview"><thead><tr><th scope="col">#</th><th scope="col">今の管理名</th><th scope="col">新しい管理名</th></tr></thead><tbody>${targets.map((target,index)=>`<tr><td>${index+1}</td><td>${esc(target.name)}</td><td>${names[index]===undefined?'<span class="hint keep">（未入力）</span>':esc(names[index])}</td></tr>`).join('')}${names.slice(targets.length).map((name,index)=>`<tr class="is-extra"><td>${targets.length+index+1}</td><td><span class="hint keep">（対象なし）</span></td><td>${esc(name)}</td></tr>`).join('')}</tbody></table>`;
}
function scopeLabel(){return [activeGroupId==='__all__'?'全路線':locationLabel(project.groups.find(g=>g.id===activeGroupId)),useCaseFilter||'すべての用途',onlyMissing?'未撮影の枠がある対象のみ':''].filter(Boolean).join(' ／ ');}
function renameTargetsDialog(scope='selected'){
  const targets=scope==='visible'?selection().visible:project.targets.filter(target=>selectedTargetIds.has(target.id)),ids=targets.map(target=>target.id);
  if(!targets.length)throw new Error(scope==='visible'?'表示中の記録対象がありません。':'名前を変更する記録対象を、一覧のチェックで選んでください。');
  if(ids.some(id=>nameDrafts.has(id)))throw new Error('選択した対象に編集中の管理名があります。保存か取消をしてください。');
  openDialog('管理名をまとめて変更',`<p class="dialog-note">${scope==='visible'?`表示中の${targets.length}件（${esc(scopeLabel())}）`:`選択した${targets.length}件`}の管理名を、上から順に下の一覧の名前へ変更します。今の名前が入っているので、全部を消してExcel等の列を貼り付けるか、1行ずつ直してください（1行に1件。複数列のときは先頭列を使います）。</p><div class="dialog-fields">${textareaField('新しい管理名（1行に1件）',{name:'names',value:targets.map(target=>target.name).join('\n'),max:null,rows:Math.min(14,Math.max(6,targets.length+1))})}</div><div id="renamePreview" class="rename-preview-box">${renamePreviewHTML(targets,targets.map(target=>target.name))}</div><p class="hint">撮影済み写真の黒板の管理名も新しい名前に変わります。取消なら何も変わりません。</p>`,async data=>{
    const names=parseNameList(data.get('names'));
    await mutate(next=>renameTargets(next,ids,names),`${ids.length}件の管理名を変更しました。`,{clearNames:ids});
    ids.forEach(id=>nameDrafts.delete(id));selectedTargetIds.clear();
  },'名前を変更');
  $('editorForm').oninput=()=>{const box=$('renamePreview');if(box)box.innerHTML=renamePreviewHTML(targets,parseNameList($('editorForm').elements.names.value));};
}

// TS出来形のスマホスクリーンショットをまとめて取り込み、読み取った計測箇所と同じ管理名の記録対象へ振り分ける。
let tsBatch=null;
function tsBatchTargets(){return selection().visible.filter(target=>target.useCase==='TS出来形(バリアフリー)');}
function tsBatchRowHTML(row,index,targets,counts){
  const slotTaken=target=>target.records[0]?.slots.find(slot=>slot.name==='スマホスクリーンショット')?.status==='taken';
  const read=row.status==='reading'?'<span class="hint keep">読み取り中…</span>':row.status==='waiting'?'<span class="hint keep">順番待ち</span>':row.status==='error'?`<span class="ts-batch-error">${esc(row.error)}</span>`:`<strong>${esc(row.text||'読み取れません')}</strong><small>X=${esc(row.result?.values?.x??'—')} ／ Y=${esc(row.result?.values?.y??'—')}</small>`;
  const state=!row.targetId?(row.status==='done'||row.status==='error'?'<span class="ts-batch-state is-warning">振り分け先を選んでください（選ばなければ取り込みません）</span>':''):counts.get(row.targetId)>1?'<span class="ts-batch-state is-warning">同じ振り分け先が重複しています</span>':row.match==='certain'?'<span class="ts-batch-state is-ok">管理名と一致</span>':row.match==='candidate'?'<span class="ts-batch-state is-warning">候補から一致・画像と見比べてください</span>':'<span class="ts-batch-state">手で選択</span>';
  const options=`<option value="">取り込まない</option>${targets.map(target=>`<option value="${esc(target.id)}"${row.targetId===target.id?' selected':''}>${esc(target.name)}${slotTaken(target)?'（取込済み・置き換え）':''}</option>`).join('')}`;
  return `<tr data-ts-batch-row="${index}"><td class="ts-batch-thumb">${row.url?`<img src="${esc(row.url)}" alt="${esc(row.file.name)}">`:''}</td><td><span class="ts-batch-file">${esc(row.file.name)}</span>${row.preview?`<img class="ts-batch-station" src="${esc(row.preview)}" alt="計測箇所の欄">`:''}</td><td class="ts-batch-read">${read}</td><td><select data-ts-batch-target="${index}" aria-label="${esc(row.file.name)}の振り分け先"${row.status==='reading'||row.status==='waiting'?' disabled':''}>${options}</select>${state}</td></tr>`;
}
function renderTSBatch(){
  if(!tsBatch||!$('tsBatchRows'))return;
  const targets=tsBatchTargets(),counts=new Map();for(const row of tsBatch.rows)if(row.targetId)counts.set(row.targetId,(counts.get(row.targetId)||0)+1);
  $('tsBatchRows').innerHTML=tsBatch.rows.map((row,index)=>tsBatchRowHTML(row,index,targets,counts)).join('');
  const done=tsBatch.rows.filter(row=>row.status==='done'||row.status==='error').length,assigned=tsBatch.rows.filter(row=>row.targetId).length,auto=tsBatch.rows.filter(row=>row.match==='certain'&&row.targetId).length;
  $('tsBatchSummary').textContent=tsBatch.rows.length?`${tsBatch.rows.length}枚中 ${done}枚を読み取りました。振り分け先 ${assigned}枚（管理名と一致 ${auto}枚）。${[...counts.values()].some(count=>count>1)?'同じ振り分け先が重複しています。':''}`:'まだ画像がありません。';
  $('tsBatchTable').hidden=!tsBatch.rows.length;
}
async function processTSBatch(){
  if(!tsBatch||tsBatch.running)return;const batch=tsBatch;batch.running=true;
  try{
    while(batch===tsBatch){
      const row=batch.rows.find(item=>item.status==='waiting');if(!row)break;
      row.status='reading';renderTSBatch();
      try{
        batch.reader||=await createTSReader();
        row.preview=await tsStationPreview(row.file);
        row.result=await batch.reader.read(row.file);
        const match=matchTSTarget(tsBatchTargets(),row.result);
        const station=row.result.values?.station;row.text=station?`${station.station}${station.side}`:match.text?`${match.text}（候補）`:'';
        if(match.target&&!batch.rows.some(other=>other!==row&&other.targetId===match.target.id)){row.targetId=match.target.id;row.match=match.certain?'certain':'candidate';}
        if(row.result.message)row.error=row.result.message;
        row.status='done';
      }catch(error){row.status='error';row.error=error.message||'読み取れませんでした。';row.result={complete:false,values:{},missing:['X','Y','計測箇所']};}
      renderTSBatch();
    }
  }finally{batch.running=false;if(batch!==tsBatch||!batch.rows.some(row=>row.status==='waiting')){await batch.reader?.close();batch.reader=null;}}
}
function addTSBatchFiles(fileList){
  if(!tsBatch)return;
  const files=[...fileList],images=files.filter(file=>/^image\/(png|jpeg|webp)$/.test(file.type));
  if(files.length>images.length)notify(`画像ファイル（PNG・JPEG・WebP）以外の${files.length-images.length}件は取り込みません。`,true);
  for(const file of images)tsBatch.rows.push({file,url:URL.createObjectURL(file),status:'waiting',targetId:'',match:''});
  renderTSBatch();void processTSBatch();
}
function closeTSBatch(batch=tsBatch){if(!batch||batch.closed)return;batch.closed=true;if(tsBatch===batch)tsBatch=null;for(const row of batch.rows)if(row.url)URL.revokeObjectURL(row.url);if(!batch.running)void batch.reader?.close();}
async function saveTSBatch(rows){
  const entries=rows.filter(row=>row.targetId);
  if(!entries.length)throw new Error('振り分け先を選んだ画像がありません。');
  const ids=entries.map(row=>row.targetId);if(new Set(ids).size!==ids.length)throw new Error('同じ記録対象へ2枚以上を振り分けています。1枚にしてください。');
  if(project.photos.length+entries.length>LIMITS.photos||project.photos.reduce((sum,photo)=>sum+photo.size,0)+entries.reduce((sum,row)=>sum+row.file.size,0)>LIMITS.totalBytes)throw new Error(`上限（履歴込み${LIMITS.photos}枚・原本合計${formatByteLimit()}）を超えるため、取り込んでいません。`);
  showProgress(`スクリーンショット${entries.length}枚を保存中…`);
  const next=clone(project),files=new Map(originals),recordIds=[],reportKeys=[];
  for(const row of entries){
    const target=next.targets.find(item=>item.id===row.targetId);if(!target)throw new Error('振り分け先の記録対象が見つかりません。');
    const record=target.records[0],dimensions=await validateImage(row.file);
    const effect=applyTSScreenshot(next,record.id,row.result||{values:{}});
    const photo=addPhoto(next,record.id,'スマホスクリーンショット',{originalName:row.file.name,type:row.file.type,size:row.file.size,...dimensions,board:null,applyBoard:false,workDate:currentWorkDate(),workDateStatus:'confirmed',captureSource:'library'});
    files.set(photo.id,row.file);recordIds.push(record.id);reportKeys.push(...effect.keys.map(key=>`${record.id}:${key}`));
  }
  next.updatedAt=new Date().toISOString();
  await persist(next,files,false,null,{clearBoardIds:recordIds,clearReportKeys:reportKeys});
  project=next;originals=files;dirty=true;invalidateOutput();recordIds.forEach(id=>boardDrafts.delete(id));reportKeys.forEach(key=>reportDrafts.delete(key));
  notify(`スクリーンショット${entries.length}枚を振り分けて保存しました。X・Y・計測箇所は調書入力で確認してください。`);
}
function tsBatchDialog(){
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから取り込んでください。');
  const targets=tsBatchTargets();if(!targets.length)throw new Error('表示中の路線にTS出来形の記録対象がありません。');
  closeTSBatch();const batch={rows:[],reader:null,running:false,closed:false};tsBatch=batch;
  openDialog('スクリーンショットをまとめて取り込む',`<p class="dialog-note">表示中のTS出来形 ${targets.length}件（${esc(scopeLabel())}）へ振り分けます。各画像の計測箇所（測点名）を読み取り、同じ管理名の記録対象を自動で選びます。切り出した計測箇所の欄と管理名を見比べ、違う時は振り分け先を選び直してください。</p><div id="tsBatchDrop" class="ts-batch-drop" tabindex="0"><p><strong>スクリーンショットをここへまとめてドラッグ＆ドロップ</strong></p><p class="hint keep">または ${button('画像を選ぶ',{id:'tsBatchPick'})}（複数選べます）</p><input id="tsBatchInput" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden></div><p id="tsBatchSummary" class="hint keep" aria-live="polite"></p><div class="ts-batch-table-box"><table id="tsBatchTable" class="ts-batch-table" hidden><thead><tr><th scope="col">画像</th><th scope="col">ファイル・計測箇所の欄</th><th scope="col">読み取り</th><th scope="col">振り分け先</th></tr></thead><tbody id="tsBatchRows"></tbody></table></div><p class="hint">読み取りはこの端末の中だけで行います。取込済みの対象へ振り分けると、新しい画像を採用し前の画像は履歴に残ります。X・Y・計測箇所は調書へ入り、確認済みは外れます。</p>`,async()=>{
    if(batch.closed||!batch.rows.length)throw new Error('取り込む画像がありません。スクリーンショットをドラッグ＆ドロップするか「画像を選ぶ」で追加してください。');
    if(batch.rows.some(row=>row.status==='waiting'||row.status==='reading'))throw new Error('まだ読み取り中です。終わってから取り込んでください。');
    await saveTSBatch(batch.rows);closeTSBatch(batch);
  },'振り分けて取り込む');
  renderTSBatch();
  $('tsBatchPick').onclick=()=>$('tsBatchInput').click();
  $('tsBatchInput').onchange=event=>{addTSBatchFiles(event.target.files);event.target.value='';};
  $('editorForm').onchange=event=>{const index=event.target.dataset?.tsBatchTarget;if(index===undefined||!tsBatch)return;const row=tsBatch.rows[Number(index)];row.targetId=event.target.value;row.match=row.targetId?'manual':'';renderTSBatch();};
  $('editorDialog').addEventListener('close',()=>closeTSBatch(batch),{once:true});
}

function targetDeleteDialog(ids){
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから削除してください。');
  const plan=describeTargetDeletion(project,ids);
  openDialog('記録対象の削除を確認',`<ul>${plan.names.map(name=>`<li>${esc(name)}</li>`).join('')}</ul><p>${plan.targetIds.length}対象・${plan.recordIds.length}記録・原本${plan.photoIds.length}枚（${bytesLabel(plan.bytes)}）を削除します。採用写真・履歴・調書も消えます。</p><p class="hint">先に作業ZIPを保存してください。取消なら何も変わりません。</p>${checkbox('削除する対象と原本を確認しました',{name:'confirmed',required:true})}`,async()=>{
    const next=clone(project),current=deleteTargets(next,plan.targetIds),files=new Map(originals);
    current.photoIds.forEach(id=>files.delete(id));
    const clearNames=current.targetIds,clearBoardIds=current.recordIds,clearReportKeys=[...reportDrafts.keys()].filter(key=>current.recordIds.some(id=>key.startsWith(id+':')));
    await persist(next,files,false,null,{clearNames,clearBoardIds,clearPaste:Boolean(pendingPaste?.settings?.recordIds?.some(id=>current.recordIds.includes(id)))});
    project=next;originals=files;clearNames.forEach(id=>{nameDrafts.delete(id);selectedTargetIds.delete(id);});clearBoardIds.forEach(id=>boardDrafts.delete(id));clearReportKeys.forEach(key=>reportDrafts.delete(key));if(pendingPaste?.settings?.recordIds?.some(id=>current.recordIds.includes(id)))pendingPaste=null;
    if(current.targetIds.includes(activeTargetId)){activeTargetId='';activeRecordId='';}closePhotoDrawer();current.recordIds.forEach(id=>outputState.selectedIds.delete(id));
    revokeThumbnails();dirty=true;invalidateOutput();notify('記録対象を削除しました。');
  },'対象と原本を削除');
}

function invalidateOutput(){
  if(previewViewer?.isOpen())previewViewer.close();
  const frame=$('outputPreview');if(frame){frame.removeAttribute('srcdoc');frame.src='about:blank';}
  outputState.prepared=null;outputState.ready=false;outputState.editedHTML=null;
}
function selectedOutputIds(){const allowed=new Set(scopedRecords(project,outputState.groupId,outputState.useCase).map(c=>c.record.id));return [...outputState.selectedIds].filter(id=>allowed.has(id));}
function resetOutputSelection(){outputState.selectedIds=new Set(scopedRecords(project,outputState.groupId,outputState.useCase).map(c=>c.record.id));outputState.initialized=true;invalidateOutput();}
function enterMode(nextMode){
  mode=nextMode;
  // 路線が2本以上の時は、見ていた路線をそのまま出力の範囲にする。
  if(mode==='output'&&project.groups.length>1&&outputState.groupId!==activeGroupId){outputState.groupId=activeGroupId;resetOutputSelection();}
  if(mode==='output'&&!outputState.initialized)resetOutputSelection();render();}

// プレビューを作れない理由（編集中の管理名・未確定の貼り付け・収まらない/未入力の黒板・入力できない調書の値）を集める。
function outputBlockers(){
  const blockers=[];
  for(const id of nameDrafts.keys()){const target=project.targets.find(t=>t.id===id);if(target)blockers.push({message:`管理名「${target.name}」を編集中です。保存か取消をしてください。`,kind:'field',recordId:target.records[0]?.id});}
  if(pendingPaste)blockers.push({message:'調書に未確定の貼り付けがあります。反映するか取り消してください。',kind:'report'});
  for(const [recordId,draft] of boardDrafts){
    if(!draft.applyBoard)continue;
    try{boardFits(draft.board,{skipPoint:isTrial(getContext(project,recordId).target.useCase)});}
    catch(error){const {target,record}=getContext(project,recordId);blockers.push({message:`黒板（${target.name} ／ ${record.category}）：${error.message}`,kind:'field',recordId});}
  }
  if(reportDrafts.size){
    const next=clone(project);
    for(const [idKey,value] of reportDrafts){const at=idKey.indexOf(':'),id=idKey.slice(0,at),key=idKey.slice(at+1);try{setReportField(next,id,key,value);}catch(error){const {target,record}=getContext(project,id);blockers.push({message:`調書（${target.name} ／ ${record.category}）：${error.message}`,kind:'report',recordId:id});}}
  }
  return blockers;
}
// 出力画面の「ここへ移動」：撮影・確認の記録（撮影枠）か、調書入力の行を開く。
function gotoOutputIssue(recordId,kind,slot=''){
  const context=recordId?getContext(project,recordId):null;
  if(context){activeGroupId=context.target.groupId||'';useCaseFilter='';onlyMissing=false;}
  if(kind==='report'){
    if(context)reportUseCase=context.target.useCase;
    mode='report';render();
    const row=context&&document.querySelector(`[data-record-id="${CSS.escape(recordId)}"][data-report-key]`)?.closest('tr');
    (row||$('app'))?.scrollIntoView({block:'center'});row?.querySelector('textarea')?.focus({preventScroll:true});
    return;
  }
  if(context){activeTargetId=context.target.id;activeRecordId=recordId;if(slot)activeCaptureSlot=slot;}
  mode='field';render();
  const target=slot&&document.querySelector(`[data-unnecessary="${CSS.escape(slot)}"]`)?.closest('article.slot');
  (target||document.querySelector('.capture-main')||$('app'))?.scrollIntoView({block:'start'});
}

async function prepareOutput(){
  requireSavedNames();
  requireResolvedPaste();
  await flushBoardDrafts(true);await flushReportDrafts(true);
  showProgress('調書と写真を確認中…');
  invalidateOutput();
  const result=await cancellable(signal=>buildOutputHTML(project,originals,{recordIds:selectedOutputIds(),edition:'plain',onProgress:showProgress,signal,format:'blob'}));
  outputState.prepared={...result,fingerprint:JSON.stringify(project)};outputState.ready=false;
  notify(`調書・写真帳のプレビューを作成しました（${result.model.pageCount}ページ）。`);
}

function observeOutputFrame(frame,prepared) {
  const ready=async()=>{
    const doc=frame.contentDocument;
    try{
      if(!frame.contentWindow.outputReady)return;
      await frame.contentWindow.outputReady;
      if(!frame.isConnected||frame.contentDocument!==doc||outputState.prepared!==prepared)return;
      outputState.ready=true;
      const printControls=doc.querySelector('.print-controls');if(printControls)printControls.style.display='none';
      if(!doc.documentElement.dataset.fullscreenHook){
        doc.documentElement.dataset.fullscreenHook='true';
        doc.addEventListener('click',event=>{
          if($('previewDialog').contains(frame)||event.target.closest('button,a,input,select,textarea'))return;
          event.preventDefault();openDocumentPreview(frame);
        });
      }
      const button=$('printOutput'),edit=document.querySelector('[data-action="edit-output"]');if(edit)edit.dataset.unavailable='false';if(button){button.dataset.unavailable='false';updateDisabled();}
    }catch(error){if(frame.isConnected&&frame.contentDocument===doc&&outputState.prepared===prepared)notify(`出力画像を準備できません：${error.message}`,true);}
  };
  frame.onload=ready;
  if(frame.contentDocument?.documentElement.dataset.outputReady==='true')void ready();
}
async function attachOutputPreview(){
  const frame=$('outputPreview'),prepared=outputState.prepared;if(!frame||!prepared)return;
  // srcdoc also works in embedded browsers that do not navigate Blob HTML URLs.
  // Keep only the Blob in prepared state; the transient text is handed to the live frame once.
  try{
    const html=await currentOutputHTML(prepared);
    if(!frame.isConnected||outputState.prepared!==prepared)return;
    observeOutputFrame(frame,prepared);frame.srcdoc=html;
  }catch(error){if(frame.isConnected&&outputState.prepared===prepared)notify(`出力を表示できません：${error.message}`,true);}
}
function openDocumentPreview(frame=$('outputPreview'),trigger=document.activeElement){
  if(!frame||!outputState.prepared||!outputState.ready)throw new Error('プレビューの準備中です。完了後に開いてください。');
  const prepared=outputState.prepared;
  trigger=floating.returnTarget(trigger);floating.close();
  previewViewer.showDocument({frame,title:`調書・写真帳（${prepared.model.pageCount}ページ）`,caption:'PDF保存と同じ内容です。拡大率は印刷に影響しません。',trigger});
}
function openImagePreview(photoId,composed=false,trigger=document.activeElement){
  const photo=project.photos.find(p=>p.id===photoId);if(!photo)throw new Error('写真が見つかりません。');
  const blob=originals.get(photoId);if(!blob)throw new Error('元写真がありません。');
  const context=photo.recordId?getContext(project,photo.recordId):null;
  const label=context?`${context.target.name} ／ ${context.record.category} ／ ${photo.slot}`:photo.originalName;
  trigger=floating.returnTarget(trigger);floating.close();
  void previewViewer.showImage({title:label,caption:composed&&photo.applyBoard?'黒板を合成した確認用画像です。原本は変わりません。':'原本の拡大表示です（黒板の合成なし）。',blob,loadBlob:composed?()=>composePhoto(blob,photo):undefined,trigger});
}
function openCanvasPreview(id,trigger=document.activeElement){
  const canvas=$(id);if(!canvas)throw new Error('黒板プレビューがありません。');
  trigger=floating.returnTarget(trigger);floating.close();
  void previewViewer.showImage({title:'黒板の拡大',caption:'表示中の黒板です。データは変わりません。',loadBlob:()=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('黒板を表示できません。')),'image/png')),trigger});
}

// 全画面表示の「編集」：帳票の文字を押して直す。直した内容は印刷・PDF・閲覧用HTMLだけに使い、工事データは変えない。
let previewEditing=false;
const PREVIEW_EDIT_STYLE='html[data-editing] text,html[data-editing] .page :is(span,td,th,p,div,h1,h2,h3,header,figcaption):not(:has(*)){cursor:text}html[data-editing] text:hover{fill:#c62828}html[data-editing] .page :is(span,td,th,p,div,h1,h2,h3,header,figcaption):not(:has(*)):hover{outline:2px solid #c62828;outline-offset:1px}';
function previewEditable(target){
  if(target?.nodeType!==1)return null;
  const text=target.closest('text');if(text)return text;
  return target.children.length===0&&target.textContent.trim()&&target.closest('.page')?target:null;
}
function setPreviewEditing(on){
  previewEditing=on;
  const button=$('previewEdit');if(button){button.setAttribute('aria-pressed',String(on));button.textContent=on?'編集を終える':'編集';}
  const doc=previewFrame()?.contentDocument;if(!doc?.documentElement)return;
  if(!on){delete doc.documentElement.dataset.editing;return;}
  doc.documentElement.dataset.editing='true';
  if(!doc.getElementById('spnEditStyle')){const style=doc.createElement('style');style.id='spnEditStyle';style.textContent=PREVIEW_EDIT_STYLE;doc.head.append(style);}
  if(!doc.documentElement.dataset.editHook){
    doc.documentElement.dataset.editHook='true';
    doc.addEventListener('click',event=>{
      if(!previewEditing||!$('previewDialog').open||doc.documentElement.dataset.editing!=='true')return;
      const element=previewEditable(event.target);if(!element)return;
      event.preventDefault();event.stopPropagation();editPreviewText(element);
    },true);
  }
  notify('直したい文字を押してください。直した内容は印刷・PDFだけに使います。');
}
// 出力画面の「編集」：全画面表示へ移した帳票の読み込みが終わるのを待ってから編集モードにする。
async function startPreviewEditing(){
  await new Promise(resolve=>setTimeout(resolve,50));
  for(let i=0;i<150&&$('previewDialog').open;i++){
    const frame=document.querySelector('#previewStage iframe'),doc=frame?.contentDocument;
    if(doc?.readyState==='complete'&&frame.contentWindow?.outputReady){
      try{await frame.contentWindow.outputReady;}catch{return;}
      if($('previewDialog').open&&frame.contentDocument===doc){setPreviewEditing(true);return;}
    }
    await new Promise(resolve=>setTimeout(resolve,100));
  }
}
function editPreviewText(element){
  const svg=element.namespaceURI==='http://www.w3.org/2000/svg';
  openDialog('帳票の文字を直す',`<p class="hint keep">印刷・PDF・閲覧用HTMLだけに使います。調書入力などの工事データは変わりません。プレビューを作り直すと元に戻ります。</p><div class="dialog-fields">${textareaField('文字',{name:'previewText',value:element.textContent,max:null,rows:3,required:false})}</div>`,async data=>{
    const value=String(data.get('previewText')??'');
    element.textContent=svg?value.replace(/\s*\r?\n\s*/g,' '):value;
    outputState.editedHTML=serializeOutputDocument(element.ownerDocument);
    $('previewCaption').textContent='文字を直しました。印刷・PDF・閲覧用HTMLにだけ反映します（工事データは変わりません）。';
  },'直す');
}
// 全画面表示中は表示中の帳票、そうでなければ出力画面の帳票。
const previewFrame=()=>document.querySelector('#previewStage iframe')||$('outputPreview');
// 直した帳票を印刷用HTMLとして保存する（表示倍率や編集用の印は外す）。画面を描き直しても直した内容を使い続ける。
function serializeOutputDocument(doc){
  const root=doc.documentElement.cloneNode(true);
  for(const key of ['editing','editHook','fullscreenHook','previewKeyboard','outputReady'])delete root.dataset[key];
  root.querySelector('#spnEditStyle')?.remove();
  root.querySelector('body')?.style.removeProperty('zoom');
  root.querySelector('.print-controls')?.style.removeProperty('display');
  return `<!doctype html>\n${root.outerHTML}`;
}
async function currentOutputHTML(prepared){
  return outputState.prepared===prepared&&outputState.editedHTML?outputState.editedHTML:prepared.blob.text();
}
async function openPrintOutput(){
  requireSavedNames();
  const prepared=outputState.prepared;
  if(!prepared||!outputState.ready||prepared.fingerprint!==JSON.stringify(project)||boardDrafts.size||reportDrafts.size)throw new Error('最新のプレビューを作成し、内容を確認してください。');
  const win=window.open('','_blank');if(!win)throw new Error('印刷画面を開けません。ポップアップの許可を確認してください。');
  try{
    const html=await currentOutputHTML(prepared);
    if(outputState.prepared!==prepared){win.close();throw new Error('内容が変わりました。プレビューを作り直してください。');}
    win.document.open();win.document.write(html);win.document.close();
  }catch(error){win.close();throw error;}
  notify('印刷画面を開きました。画像の表示後、印刷ボタンからPDF保存できます。');
}

function finishWorkDialog(){
  if(isTrialMode()){endTrialDialog();return;}
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから終了してください。');
  // 「スマホとつなぐ」で送り、相手が開いた後に何も直していなければ、ZIPの保存は求めない。
  const handed=handedKeys.has(seikaKey())&&!draftCounts(),shared=isShared(project.id,project.updatedAt,draftCounts());let requested=handed||shared;
  openDialog('作業を終了',`<p class="dialog-note">${esc(project.name)}（対象${project.targets.length}件・原本${project.photos.length}枚）をこの端末から消去します。${standbyRows.length?'待機中の工事は消えません。':''}${shared?'今の中身は共有フォルダーに保存済みです。「共有の工事」からまた開けます。':handed?'この工事は「スマホとつなぐ」で送り、相手の端末で開いたことを確認済みです。相手の画面で写真の枚数を確かめてから消去してください。':'先に作業ZIPを保存し、保存先を確認してください。'}</p><div class="dialog-fields">${actions(button('作業ZIPを保存',{id:'finishBackup'}))}${checkbox(shared?'共有に保存した工事を、この端末から消すことを確認しました':handed?'相手の端末に工事があることを確認しました':'作業ZIPを保存したことを確認しました',{name:'confirmed',required:true})}</div>`,async()=>{
    if(!requested)throw new Error('先に「作業ZIPを保存」を押してください。');
    await clearWork(`作業を終了しました。保存したZIPから再開できます。${standbyRows.length?`待機中の工事が${standbyRows.length}件あります。`:''}`);
  },'消去して終了');
  $('finishBackup').onclick=()=>run(async()=>{await savePackage();requested=true;});
}

function suggestedName(useCase, groupId) {
  const definition = USE_CASES[useCase];
  const prefix = definition.prefix || (['現密','コア密'].includes(useCase) ? '試験' : definition.targetLabel);
  let index = 1;
  const names = new Set(project.targets.filter(item => item.groupId === (groupId || null)).map(item => item.name.toLowerCase()));
  while (names.has(`${prefix}${index}`.toLowerCase())) index++;
  return `${prefix}${index}`;
}

function targetRegistrationFields(useCase,groupId='',count=1,name='',category='',prefix,initialTemplate,material='',nameList=''){
  const definition=USE_CASES[useCase],current=category||definition.categories[0],trial=isTrial(useCase);
  let suggested=trial?current:suggestedName(useCase,groupId);
  if(trial){let index=2;const names=new Set(project.targets.filter(t=>t.groupId===(groupId||null)).map(t=>t.name));while(names.has(suggested))suggested=`${current}${index++}`;}
  const names=(count===1?(trial?textField(definition.nameLabel,{name:'name',value:suggested,attrs:{readonly:true}}):field(definition.nameLabel,'name',name||suggested)):field('管理名の先頭部分','prefix',trial?current:(prefix??definition.prefix),{max:30,required:false}))+nameListField(useCase,nameList);
  const materials=trial?selectField('材料',optionItems([['','材料を選択してください'],...materialChoices(useCase,current)],material),{name:'material',attrs:{required:true}}):'';
  return `${selectField('路線名',groupOptions(groupId),{name:'groupId',attrs:{required:true}})}${selectField(definition.categoryLabel,options(definition.categories,current),{name:'category'})}${textField('追加する数',{name:'count',type:'number',value:count,max:null,attrs:{min:1,max:2000,step:1}})}${names}${materials}${useCase==='MMS'?'<input type="hidden" name="initialTemplate" value=""><p class="hint">MMSは黒板なしです。</p>':selectField('黒板の初期形式',optionItems(Object.values(BOARD_TEMPLATES).filter(t=>t.id!=='legacy-simple').map(t=>[t.id,t.name]),initialTemplate||definition.defaultBoardTemplate),{name:'initialTemplate'})}${useCase!=='MMS'?'<section class="registration-board-preview"><strong>黒板のプレビュー</strong><canvas id="registrationBoardPreview" width="600" height="450" class="board-canvas" aria-label="黒板のプレビュー"></canvas><p id="registrationBoardStatus" class="hint"></p></section>':''}<p class="hint">選んだ路線に追加します。TSの右側画像はPCで指定します。</p>`;
}

function drawRegistrationPreview(){
  const form=$('editorForm'),canvas=$('registrationBoardPreview');if(!form||!canvas)return;
  const useCase=form.elements.useCase.value,group=project.groups.find(group=>group.id===form.elements.groupId.value);
  try{
    if(!group)throw new Error('路線を選択してください。');
    const candidate=clone(project),count=Math.max(1,Math.min(2000,Number(form.elements.count.value)||1));
    const [target]=addTargets(candidate,{useCase,groupId:group.id,count,names:registrationNames(form),name:form.elements.namedItem('name')?.value||'',prefix:form.elements.namedItem('prefix')?.value||'',category:form.elements.category.value,templateId:form.elements.initialTemplate.value});
    const board=resolveCaptureBoard(candidate,target.records[0].id,target.records[0].slots[0].name).board;
    const result=drawBoard(canvas.getContext('2d'),0,0,canvas.width,canvas.height,board);
    $('registrationBoardStatus').textContent=result.overflow?'文字が枠に収まりません。入力を確認してください。':`${BOARD_TEMPLATES[board.templateId].name} ／ 項目名：${getReportItemName(candidate,target.records[0].id)}`;
  }catch(error){$('registrationBoardStatus').textContent=error.message;}
}

function registrationNames(form){return isTrial(form.elements.useCase.value)?[]:parseNameList(form.elements.namedItem('nameList')?.value);}
function nameListField(useCase,value=''){return `<div id="registrationNameList" class="dialog-fields registration-name-list"${isTrial(useCase)?' hidden':''}>${textareaField('管理名を一覧で貼り付け（任意）',{name:'nameList',value,max:null,required:false,rows:5,attrs:{placeholder:'Excel等の列をコピーして貼り付け（1行に1件）'}})}<p id="registrationNameCount" class="hint keep">貼り付けると、行の数だけその名前で上から順に登録します（「追加する数」と管理名の入力は使いません）。</p></div>`;}
function updateNameListHint(){
  const form=$('editorForm'),hint=$('registrationNameCount'),box=$('registrationNameList');if(!form||!hint||!box)return;
  box.hidden=isTrial(form.elements.useCase.value);
  const names=registrationNames(form);
  hint.textContent=names.length?`${names.length}件の名前を読み取りました。この${names.length}件を上から順に登録します（「追加する数」と管理名の入力は使いません）。`:'貼り付けると、行の数だけその名前で上から順に登録します（「追加する数」と管理名の入力は使いません）。';
}

function addTargetsDialog() {
  if(!project.groups.length){newGroupDialog();return;}
  const initial = useCaseFilter || '基準点';
  const groupId = project.groups.some(g=>g.id===activeGroupId)?activeGroupId:project.groups.length===1?project.groups[0].id:'';
  openDialog('記録対象を追加', `<div class="dialog-fields">${selectField('用途',options(visibleUseCases(),initial),{name:'useCase'})}<div id="targetRegistration" class="dialog-fields">${targetRegistrationFields(initial,groupId)}</div></div>`, async data => {
    if(!data.get('groupId'))throw new Error('路線を選択してください。');
    const listed=isTrial(data.get('useCase'))?[]:parseNameList(data.get('nameList'));
    const next=clone(project),targets=addTargets(next,{useCase:data.get('useCase'),groupId:data.get('groupId') || null,category:data.get('category'),names:listed,name:data.get('name') || '',prefix:data.get('prefix') || '',count:Number(data.get('count')),templateId:data.get('initialTemplate')||undefined});
    if(isTrial(data.get('useCase')))for(const target of targets)target.records[0].reportFields.material=String(data.get('material')||'');
    validateSnapshot(next);
    openDialog('登録内容の確認',`<p class="step-hint">1 用途・管理名を指定 → <strong>2 内容を確認</strong></p><p>${esc(data.get('useCase'))} ／ ${esc(data.get('category'))} ／ ${esc(locationLabel(project.groups.find(g=>g.id===data.get('groupId'))))}</p><div class="registration-preview"><ul>${targets.map(target=>`<li>${esc(target.name)}</li>`).join('')}</ul></div><p class="hint">${targets.length}件を追加します。取消なら何も変わりません。</p>`,async()=>{
      await persist(next,originals);project=next;dirty=true;invalidateOutput();
      useCaseFilter=data.get('useCase');activeGroupId=data.get('groupId')||'';activeTargetId=targets[0]?.id||'';activeRecordId=targets[0]?.records[0]?.id||'';
      notify(`${targets.length}件の記録対象を追加しました。`);
    },'登録する');
  }, '内容を確認');
  let savedName = ''; let savedPrefix;let savedTemplate;let shownGroup=groupId;
  $('editorForm').onchange = event => {
    const form = $('editorForm');
    if (!['useCase','count','category','groupId'].includes(event.target.name)){updateNameListHint();drawRegistrationPreview();return;}
    const selectedGroup = form.elements.groupId.value;
    const count = Math.max(1,Math.min(2000,Number(form.elements.count.value)||1));
    const category = event.target.name === 'useCase' ? '' : form.elements.category.value;
    const savedMaterial=['count','groupId'].includes(event.target.name)?form.elements.namedItem('material')?.value||'':'',savedNameList=form.elements.namedItem('nameList')?.value||'';
    if (event.target.name === 'useCase'||event.target.name==='category') { savedName = ''; savedPrefix = undefined;savedTemplate=undefined; }
    else {
      if (form.elements.namedItem('name')) savedName = form.elements.name.value;
      if (form.elements.namedItem('prefix')) savedPrefix = form.elements.prefix.value;
      savedTemplate=form.elements.initialTemplate.value;
      // 路線を変えた時、名前が自動の候補のままなら、その路線の次の番号にする。
      if(event.target.name==='groupId'&&savedName===suggestedName(form.elements.useCase.value,shownGroup))savedName='';
    }
    shownGroup=selectedGroup;
    $('targetRegistration').innerHTML = targetRegistrationFields(form.elements.useCase.value, selectedGroup, count, savedName, category, savedPrefix,savedTemplate,savedMaterial,savedNameList);
    updateNameListHint();drawRegistrationPreview();
  };
  $('editorForm').oninput=()=>{updateNameListHint();drawRegistrationPreview();};
  drawRegistrationPreview();
}

function addRecordDialog() {
  const { target } = selection();
  const definition = USE_CASES[target.useCase];
  const categories = definition.categories.filter(category => !target.records.some(record => record.category === category));
  if (!categories.length) return;
  openDialog(`${target.name}に記録を追加`, `<div class="dialog-fields">${selectField(`追加する${definition.categoryLabel}`,options(categories,categories[0]),{name:'category'})}</div><p class="hint">同じ記録対象に別区分の撮影枠を追加します。既存の写真・黒板・状態はそのままです。</p>`, async data => {
    const record = await mutate(next => addRecord(next, target.id, data.get('category')), '記録を追加しました。'); activeRecordId = record.id;
  }, '記録を追加');
}

function unnecessaryDialog(recordId, slotName) {
  const { target, record } = getContext(project, recordId);
  const slot = record.slots.find(item => item.name === slotName);
  openDialog('撮影不要の理由', `<p class="hint">${esc(target.name)} ／ ${esc(record.category)} ／ ${esc(slotName)}</p><div class="dialog-fields">${field('撮影しない理由', 'reason', slot.reason, { max: 1000, multiline: true })}</div><p class="hint">理由を付けた枠は完了扱いです。既存の原本は履歴に残ります。</p>`, async data => {
    await mutate(next => setSlotStatus(next, recordId, slotName, 'unnecessary', data.get('reason')), '撮影不要にしました。');
  }, '撮影不要にする');
}

function changeWorkDateDialog() { workDateConfirmDialog(); }

function photoDateDialog(id) {
  const photo=project.photos.find(item=>item.id===id);
  openDialog('作業日の確認・訂正',`<p class="hint">${esc(photo.originalName)}<br>${esc(captureSourceLabel(photo))}<br>取込日時：${esc(timestampLabel(photo.importedAt))}<br>実際の撮影日時：${esc(timestampLabel(photo.capturedAt))}</p>${dateState(photo)==='legacy'?'<p class="dialog-note">旧ZIPのため、日付の出所を判断できません。自動では確認済みにしません。</p>':''}<div class="dialog-fields">${field('作業日（任意）','workDate',photo.workDate,{type:'date',required:false})}${hasBoardDate(photo.board)?`<p>黒板日付：${esc(photo.board.values.date||'空欄')}${photo.workDate!==photo.board.values.date?'（作業日と不一致）':''}</p>${selectField('黒板日付の扱い',optionItems([['none','作業日だけ保存（黒板は変えない）'],['board-to-work','黒板の日付を作業日にする'],['work-to-board','作業日を黒板の日付にする']]),{name:'sync'})}`:''}</div><p class="hint">原本・所属・取込日時は変わりません。</p>`,async data=>{
    await mutate(next=>{setPhotoWorkDate(next,id,{value:data.get('workDate'),confirmed:data.get('confirmed')==='on',sync:data.get('sync')||'none'});const changed=next.photos.find(item=>item.id===id);if(data.get('sync')==='work-to-board'&&changed.applyBoard)boardFits(changed.board,{skipPoint:isTrial(getContext(next,changed.recordId).target.useCase)});},'作業日を保存しました。');
  });
}

function reportSettingsDialog() {
  const initial=activeGroupId!=='__all__'?activeGroupId||'':'';
  const shown=visibleUseCases(project.targets.map(t=>t.useCase));
  const fields=groupId=>Object.entries(getReportItemNames(project,groupId||null)).filter(([useCase])=>shown.includes(useCase)).map(([useCase,value])=>`${field(`${useCase}の項目名`,`item-${useCase}`,groupId?project.reportSettings?.groups?.[groupId]?.[useCase]||'':project.reportSettings?.defaults?.[useCase]||'',{required:false,max:300,multiline:true})}<p class="hint">現在：${esc(value)}。${groupId?'空欄なら工事全体の設定を使います。':'空欄なら初期名を使います。'}</p>`).join('');
  openDialog('帳票の項目名',`<div class="dialog-fields">${selectField('設定する範囲',optionItems([['','工事全体（路線別の指定がない記録）'],...project.groups.map(group=>[group.id,`${locationLabel(group)}だけ`])],initial),{name:'settingsGroup'})}<div id="reportItemFields" class="dialog-fields">${fields(initial)}</div></div><p class="dialog-note">用途ごとの「項目名」を設定します。列は変えられません。路線別の設定が優先です。変更した項目名の調書は要再確認になります。</p>`,async data=>{
    const names=Object.fromEntries(shown.map(useCase=>[useCase,data.get(`item-${useCase}`)]));
    const next=updateReportItemNames(project,{groupId:data.get('settingsGroup')||null,names});
    await persist(next,originals);project=next;dirty=true;invalidateOutput();notify('項目名を保存しました。調書を再確認してください。');
  });
  $('editorForm').onchange=event=>{if(event.target.name==='settingsGroup')$('reportItemFields').innerHTML=fields(event.target.value);};
}

function editPhotoDialog(id) {
  const photo = project.photos.find(item => item.id === id);
  const context = getContext(project, photo.recordId);
  if (context.target.useCase === 'MMS'||(context.target.useCase==='TS出来形(バリアフリー)'&&photo.slot==='スマホスクリーンショット')) return;
  openDialog('写真の黒板を修正', `<p class="hint">${esc(context.target.name)} ／ ${esc(context.record.category)} ／ ${esc(photo.slot)}</p><div class="dialog-fields"><div id="photoBoardEditor" class="board-form">${boardFields(photo.board || context.record.boardDefaults,photo.applyBoard,true,{omitPoint:isTrial(context.target.useCase)})}</div>${checkbox('電子黒板を合成する',{name:'applyBoard',checked:photo.applyBoard})}</div><p class="hint">位置は測点、備考は調書の備考に反映します。原本と変更前の黒板は残ります。</p>`, async data => {
    const board = readBoard($('editorForm')); const applyBoard = data.get('applyBoard') === 'on';
    if (applyBoard) boardFits(board,{skipPoint:isTrial(context.target.useCase)});
    await mutate(next => { savePhotoBoard(next,id,board,applyBoard); }, '写真の黒板と調書を更新しました。');
  });
  $('editorForm').onchange = event => { if (['templateId','applyBoard'].includes(event.target.name)) $('photoBoardEditor').innerHTML = boardFields(readBoard($('editorForm')),$('editorForm').elements.applyBoard.checked,true,{omitPoint:isTrial(context.target.useCase)}); };
}

function showImportReview(data, onReplaced = null) {
  const same = bundleId === data.bundleId; const counts = summarize(data.project);
  const uses = [...new Set(data.project.targets.map(item => item.useCase))].join('・');
  // 同じ工事がこの端末にある時だけ、どちらかが消える。別の工事なら、今の工事は待機中に残す。
  const sameOpen = Boolean(project) && project.id === data.project.id, parked = standbyRows.find(row => row.id === data.project.id);
  const losing = Boolean(project) && !isTrialMode() && (sameOpen || !storage) && (dirty || draftCounts() > 0);
  const existing = sameOpen ? {place:'今開いている',photos:project.photos.length,updatedAt:project.updatedAt} : parked ? {place:'待機中の',photos:parked.photos,updatedAt:parked.updatedAt} : null;
  const newer = Boolean(existing) && Date.parse(existing.updatedAt) > Date.parse(data.project.updatedAt);
  const other = Boolean(project) && !sameOpen, keeps = other && Boolean(storage) && !isTrialMode();
  openDialog('読み込む作業の確認', `<div class="dialog-fields">${panelHeading(data.project.name,{eyebrow:'WORK PACKAGE',level:3})}<p>${data.project.targets.length}記録対象・${counts.records}記録・原本${data.project.photos.length}枚<br>用途：${esc(uses || '未登録')}<br>${data.project.groups.length ? `路線${data.project.groups.length}件：${esc(data.project.groups.map(group=>group.name).join('・'))}` : '路線なし'}</p><p class="dialog-note">${same ? '前回と同じZIPです。' : ''}${!project ? '検証が完了しました。' : keeps ? `今の工事「${esc(project.name)}」は、写真も書きかけもそのまま待機中に残ります。` : isTrialMode()&&!sameOpen ? '今のお試しの内容は消えます。' : '今の作業から切り替えます。先に作業ZIPを保存してください。'} 写真の自動追加や統合はしません。</p>${existing&&(newer||parked)?`<p class="dialog-note import-newer"><strong>${newer?`${existing.place}同じ工事のほうが新しいです。`:`同じ工事が待機中にあります。開くと、待機中の方は消えて置き換わります。`}</strong><br>${existing.place==='待機中の'?'待機中':'今'}：原本${existing.photos}枚・${esc(timestampLabel(existing.updatedAt))}<br>これから開く方：原本${data.project.photos.length}枚・${esc(timestampLabel(data.project.updatedAt))}</p>`:''}${losing?checkbox(`今の工事「${project.name}」（原本${project.photos.length}枚）の、作業ZIPに保存していない変更が消えることを確認しました`,{name:'replaceConfirmed',required:true}):''}${parked?checkbox('待機中にある同じ工事が、これから開く方に置き換わることを確認しました',{name:'parkedConfirmed',required:true}):''}${keeps?selectField('入れ方',optionItems([['open','この工事を開く（今の工事は待機中へ）'],['standby','待機中に入れるだけ（今の工事を続ける）']],'open'),{name:'placeMode'}):''}${checkbox('お試しとして開く（作業ZIPを保存せずに削除できる）',{name:'asTrial',checked:isTrialMode(),description:'中身を確認するだけの時に使います。「お試しを削除して最初に戻る」でダウンロードせずに消せます。残す時は「本番の工事にする」を押します。'})}</div>`, async form => {
    // お試しとして開いた工事は、作業ZIPの保存を求めずに削除できる（本番の工事にすることもできる）。
    const asTrial=form.get('asTrial')==='on',opened=form.get('placeMode')!=='standby';
    if(asTrial)data.project.trial=true;else delete data.project.trial;
    if(opened){await replaceWork(data.project, data.originals, data.bundleId||null); mode = 'field';
    if(asTrial)dirty=false;}
    else await placeStandby(data,{replace:Boolean(parked),zipDirty:Boolean(onReplaced)});
    onReplaced?.(asTrial,opened);
    notify(!opened?`「${data.project.name}」を待機中に入れました（原本${data.project.photos.length}枚）。`:asTrial?`作業ZIPをお試しとして開きました（原本${data.project.photos.length}枚）。確認が終わったら「お試しを削除して最初に戻る」で消せます。`:`作業ZIPを開きました（原本${data.project.photos.length}枚）。`);
  }, '開く');
}
/** 読み込んだ工事を、開かずに待機中へ入れる。 */
async function placeStandby(data,{replace=false,zipDirty=true}={}){
  const session=createSession(data.project);session.view.zipDirty=zipDirty;
  await cancellable(signal=>storage.addStandby(data.project,data.originals,data.bundleId||null,session,{signal,replace}));await refreshStandby();
}
/** 何件かの作業ZIPをまとめて入れる。無い工事は待機中へ、同じ工事があるものだけ工事ごとに選ぶ。items: [{file, received}] */
async function receiveMany(items){
  if(!storage)throw new Error('一時保存を使えないため、まとめて入れられません。1件ずつ開いてください。');
  const read=file=>cancellable(signal=>importWorkPackage(file,{onProgress:showProgress,validateImage,signal}));
  const done=(item,placed)=>{if(item.received)placed?transferView.opened(item.received):transferView.keep(item.received);};
  const added=[],already=[],conflicts=[],failed=[];await refreshStandby();
  for(const [index,item] of items.entries()){
    showProgress(`工事を確認中…（${index+1} / ${items.length}）`);
    try{
      const data=await read(item.file),id=data.project.id,open=project?.id===id,parked=standbyRows.find(row=>row.id===id),incoming={photos:data.project.photos.length,updatedAt:data.project.updatedAt};
      if(open||parked){
        const existing=open?{photos:project.photos.length,updatedAt:project.updatedAt}:{photos:parked.photos,updatedAt:parked.updatedAt};
        // まったく同じ中身なら、聞かずに済ませる。
        if(existing.updatedAt===incoming.updatedAt&&existing.photos===incoming.photos&&!(open?draftCounts():parked.drafts)){already.push(data.project.name);done(item,true);continue;}
        existing.newer=Date.parse(existing.updatedAt)>Date.parse(incoming.updatedAt);incoming.newer=Date.parse(incoming.updatedAt)>Date.parse(existing.updatedAt);
        conflicts.push({item,id,name:data.project.name,open,existing,incoming});continue;
      }
      delete data.project.trial;await placeStandby(data,{zipDirty:Boolean(item.received)});added.push(data.project.name);done(item,true);
    }catch(error){if(error.name==='AbortError')throw error;failed.push(`${item.file.name}：${error.message}`);}
  }
  if(added.length)notify(`${added.length}件の工事を待機中に入れました（${added.join('・')}）。「工事を切り替える」で開けます。`);
  if(already.length)notify(`${already.join('・')} は、同じ中身がもう入っています。`);
  for(const message of failed)notify(message,true);
  if(!conflicts.length){if(project&&added.length&&!failed.length)await standbyDialog();return;}
  openDialog('同じ工事があります',renderReceiveConflicts(conflicts),async data=>{
    const chosen=conflicts.map((_,index)=>String(data.get(`receive${index}`)||''));if(chosen.some(value=>!value))throw new Error('工事ごとに、使う方を選んでください。');
    let replaced=0,kept=0;
    for(const [index,conflict] of conflicts.entries()){
      if(conflict.finished)continue;
      if(chosen[index]==='keep'){done(conflict.item,false);conflict.finished=true;kept++;continue;}
      const next=await read(conflict.item.file);delete next.project.trial;
      if(project?.id===conflict.id){nameDrafts.clear();await replaceWork(next.project,next.originals,next.bundleId||null);mode='field';if(conflict.item.received)dirty=true;}
      else await placeStandby(next,{replace:true,zipDirty:Boolean(conflict.item.received)});
      done(conflict.item,true);conflict.finished=true;replaced++;
    }
    notify(`${replaced?`${replaced}件を受け取った方に置き換えました。`:''}${kept?`${kept}件は今ある方を残しました。`:''}`);
  },'決定');
}

function download(blob, filename) {
  const safe = filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = safe; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// 編集中の内容を確定してから作業ZIPを作る（保存と「スマホとつなぐ」で共通）。
async function makePackage() {
  requireSavedNames();
  requireResolvedPaste();
  await flushBoardDrafts(true);
  await flushReportDrafts(true);
  showProgress('作業ZIPを準備中…');
  return cancellable(signal=>exportWorkPackage(project, originals, { onProgress: showProgress,signal }));
}

// ── スマホとつなぐ：工事を端末から端末へ直接送る。受け取った側は必ず「読み込む作業の確認」を通す ──
// 送った工事を相手が開き、その後この端末で直していない時だけ、ZIPを保存しなくても作業を終了できる。
const sentKeys=new Map(),handedKeys=new Set();
const sendCounts=({slots,taken})=>({slots,taken});
const transferView=createTransferView({
  getProjects:()=>[...(project?[{id:project.id,open:true,name:project.name,routes:project.groups.filter(g=>g.kind==='路線').length,photos:project.photos.length,size:bytesLabel(project.photos.reduce((sum,photo)=>sum+photo.size,0)),trial:isTrialMode(),drafts:0,...sendCounts(openRow()),targets:project.targets.length,handed:handedKeys.has(seikaKey())}]:[]),
    ...standbyRows.filter(row=>row.id!==project?.id).map(row=>({id:row.id,open:false,name:row.name,routes:row.routes.length,photos:row.photos,size:bytesLabel(row.bytes),trial:row.trial,drafts:row.drafts,...sendCounts(row),targets:row.targets,handed:handedKeys.has(`${row.id}:${row.updatedAt}`)}))],
  build:async id=>{
    if(busy)throw new Error('ほかの処理が終わってから送ってください。');
    if(id===project?.id){
      if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから送ってください。');
      let made=null;await run(async()=>{if(project)made=await makePackage();});if(!made)return null;
      const key=seikaKey();return {...made,onSent:job=>sentKeys.set(job,key)};
    }
    let made=null;await run(async()=>{const saved=await storage.readStandby(id),next=upgradeProject(saved.project);made={...await cancellable(signal=>exportWorkPackage(next,saved.originals,{onProgress:showProgress,signal})),key:`${saved.project.id}:${saved.project.updatedAt}`};});
    return made&&{...made,onSent:job=>sentKeys.set(job,made.key)};
  },
  openReceived:(file,id)=>run(async()=>{showProgress('受け取った工事を確認中…');await refreshStandby();const data=await cancellable(signal=>importWorkPackage(file,{onProgress:showProgress,validateImage,signal}));transferView.hide();showImportReview(data,(asTrial,opened)=>{if(!asTrial&&opened)dirty=true;if(asTrial||!storage)transferView.keep(id);else transferView.opened(id);});}),
  openMany:files=>run(async()=>{transferView.hide();await receiveMany(files.map(([id,file])=>({file,received:id})));}),
  saveFile:download,notify,isBusy:()=>busy,onOpened:id=>{if(sentKeys.has(id))handedKeys.add(sentKeys.get(id));},
});
$('transferStatus').onclick=()=>transferView.show();
$('openTransfer').onclick=$('openTransferQuick').onclick=()=>{$('workMenu').open=false;transferView.show();};
// ふつうの「カメラ」で QR を読むと、鍵の入ったアドレスで開く。つなぐのに使ったら、すぐアドレスから消す。
function joinFromAddress(){
  if(!parsePairLink(location.hash))return;
  const link=location.hash;history.replaceState(null,'',location.pathname+location.search);transferView.joinFromLink(link);
}
window.addEventListener('hashchange',joinFromAddress);

// ── 写真の大きさ（CALS） ──
function photoSizeInfo(){
  const setting=readCalsSetting();return {setting:setting?.label||'',count:project?calsPhotos(project,setting||CALS_SIZES[0]).length:0};
}
function photoSizeDialog(){
  if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから変更してください。');
  const setting=readCalsSetting(),first=setting||CALS_SIZES[0],trial=isTrialMode(),describe=size=>{const photos=calsPhotos(project,size);return photos.length?`${project.photos.length}枚のうち、大きい写真 ${photos.length}枚（${bytesLabel(photos.reduce((sum,photo)=>sum+photo.size,0))}）を小さくします。`:'小さくする写真はありません（どれもこの大きさに収まっています）。';};
  openDialog('写真の大きさ（CALS）',`<div class="dialog-fields">${selectField('大きさ',optionItems(CALS_SIZES.map(size=>[size.id,size.label]),first.id),{name:'size'})}<p class="hint keep">縦横の比率は変えず、この大きさに収めます。小さい写真を大きくすることはありません。スマホスクリーンショットは変えません。</p>${checkbox('これから入れる写真も、入れる時に小さくする',{name:'auto',checked:Boolean(setting),description:'この端末だけの設定です。「撮影する」で撮った写真は、元の大きさでは残りません。'})}${checkbox('この工事に入っている写真を小さくする',{name:'bulk',checked:false})}<p id="photoSizeCount" class="hint keep">${esc(describe(first))}</p><div class="dialog-note"><p><strong>提出する写真は、先に発注者へ確かめてください。</strong></p><p>国の基準（デジタル写真管理情報基準 令和5年3月）は、画素数を100～300万画素程度（1,200×900～2,000×1,500程度）とし、「写真編集は認めない」としています。撮った後に小さくしてよいかは書かれていません。</p><p>確かめる手間がないのは、スマホの「カメラ」の設定で、初めから小さい大きさで撮る方法です。</p></div>${checkbox('小さくした写真は元の大きさに戻せないことを確認しました',{name:'confirmed'})}${trial||!project.photos.length?'':actions(button('先に作業ZIPを保存（元の大きさを残す）',{id:'photoSizeBackup'}))}</div>`,async data=>{
    const size=calsSize(String(data.get('size'))),auto=data.get('auto')==='on',bulk=data.get('bulk')==='on';
    if(!size)throw new Error('大きさを選んでください。');
    if((bulk||auto)&&data.get('confirmed')!=='on')throw new Error('「元の大きさに戻せないことを確認しました」にチェックしてください。');
    const saved=saveCalsSetting(auto?size.id:null),done=bulk?await resizeStoredPhotos(size):null;
    notify(`${done?(done.count?`写真${done.count}枚を小さくしました（${bytesLabel(done.before)} → ${bytesLabel(done.after)}）。`:'小さくする写真はありませんでした。'):''}${auto?`これから入れる写真を ${size.label} にします。`:'これから入れる写真は元の大きさのまま入れます。'}${saved?'':'設定をこの端末に覚えられませんでした。'}`,!saved);
  },'決定');
  const showCount=()=>{$('photoSizeCount').textContent=describe(calsSize($('editorForm').elements.size.value));};
  $('editorForm').onchange=event=>{if(event.target.name==='size')showCount();};
  if($('photoSizeBackup'))$('photoSizeBackup').onclick=()=>run(savePackage);
}
// 入っている写真を小さくする。全部できてから1回で端末に保存し、途中でやめた時・失敗した時は何も変えない。
async function resizeStoredPhotos(size){
  const targets=calsPhotos(project,size),next=clone(project),files=new Map(originals),rewrite=new Set();let before=0,after=0;
  await cancellable(async signal=>{
    for(const [index,{id}] of targets.entries()){
      showProgress(`写真を小さくしています：${index+1} / ${targets.length}`);
      const resized=await resizePhoto(originals.get(id),size,{signal});if(!resized)continue;
      const photo=next.photos.find(item=>item.id===id);before+=photo.size;after+=resized.blob.size;applyResize(photo,resized);files.set(id,resized.blob);rewrite.add(id);
    }
  });
  if(!rewrite.size)return {count:0,before,after};
  next.updatedAt=new Date().toISOString();await persist(next,files,false,null,{rewrite});
  project=next;originals=files;dirty=true;invalidateOutput();revokeThumbnails();closePhotoDrawer();
  return {count:rewrite.size,before,after};
}

/** 作業ZIPに保存した印を付ける。一時保存に失敗した時は、その知らせを返す。 */
async function markPackageSaved(result) {
  bundleId = result.bundleId; dirty = false; lastExportAt = new Date();
  if (!storage) return '';
  try { await sessionSaver.pause();await storage.save(project, originals, sessionSnapshot(project));sessionSaver.reset(); return ''; }
  catch (error) { return ` 一時保存の更新に失敗しました：${error.message}`; }
}

async function savePackage() {
  if(isTrialMode()){convertTrialDialog('お試しのままでは作業ZIPに保存できません。残す場合は工事名を決めて本番の工事にしてください。');return;}
  if (!project) return;
  const result = await makePackage();
  download(result.blob, result.filename);
  const persistenceIssue = await markPackageSaved(result);
  notify(`作業ZIPをダウンロードしました。保存先を確認してください。${persistenceIssue}`, Boolean(persistenceIssue));
}

function beginCapture(recordId, slotName, source, droppedFile = null) {
  if (busy) return;
  if(askWorkDateFirst(()=>beginCapture(recordId,slotName,source,droppedFile)))return;
  if(pendingPhoto){notify('未保存の写真があります。再試行か取消をしてください。',true);return;}
  if(project.photos.length>=LIMITS.photos||project.photos.reduce((sum,photo)=>sum+photo.size,0)>=LIMITS.totalBytes){notify(`上限（履歴込み${LIMITS.photos}枚・${formatByteLimit()}）に達しました。作業ZIPを保存してから写真を整理してください。`,true);return;}
  if (source === 'camera' && !storage) { notify('カメラ撮影には一時保存が必要です。通常モードのブラウザーで開き直してください。「写真から選ぶ」は使えます。', true); return; }
  const context = getContext(project, recordId);
  const form = recordId===activeRecordId?$('boardForm'):null;
  if(!context.group){notify('先に「管理名・所属を訂正」で路線を設定してください。',true);return;}
  const draft=boardDrafts.get(recordId)||{board:context.record.boardDefaults,applyBoard:context.record.applyBoardDefault!==false,noteMode:recordNoteMode(context.target,context.record)};
  const resolved=resolveCaptureBoard(project,recordId,slotName,{board:recordId===activeRecordId&&form?readBoard(form):draft.board,noteMode:draft.noteMode});
  const screenshot=context.target.useCase==='TS出来形(バリアフリー)'&&slotName==='スマホスクリーンショット';
  const workDate=currentWorkDate();
  if(resolved.board&&hasBoardDate(resolved.board))resolved.board.values.date=workDate;
  const board=screenshot?null:resolved.board;
  const applyBoard = !screenshot && context.target.useCase !== 'MMS' && Boolean((recordId===activeRecordId?form?.elements.namedItem('applyBoard')?.checked:undefined) ?? draft.applyBoard);
  if (form && applyBoard && !form.checkValidity()) {form.closest('details').open=true;form.reportValidity();notify('黒板に未入力の項目があります。',true);return;}
  if (board && applyBoard) boardFits(board,{skipPoint:isTrial(context.target.useCase)});
  activeTargetId=context.target.id;activeRecordId=recordId;activeCaptureSlot=screenshot?context.record.slots[0].name:slotName;
  if(board){boardDrafts.set(recordId,{board,applyBoard,noteMode:resolved.noteMode});if(form){form.elements.namedItem('board-note').value=board.values.note;const caption=$('captureBoardSlot');if(caption)caption.textContent=`対象写真：${slotName}`;drawPreview();}}
  pendingCapture={projectId:project.id,recordId,slot:slotName,board,defaultBoard:board,tsBoard:screenshot?resolved.board:null,applyBoard,noteMode:resolved.noteMode,workDate,workDateStatus:'confirmed',source:source==='camera'?'camera':'library',paste:source==='paste'};
  if(source==='paste'){
    openDialog('スマホスクリーンショットを貼り付け',`<div id="screenshotPasteArea" class="screenshot-paste-area" tabindex="0"><p>画像をコピーし、この枠でCtrl+Vを押すか、PNG・JPEG等の画像ファイルをこの枠へドラッグ＆ドロップしてください。</p><p class="hint">${esc(context.target.name)}の右側に保存します。画像の加工や黒板の合成はしません。</p></div>`,()=>{},'閉じる');
    $('screenshotPasteArea').focus();return;
  }
  // ドラッグ＆ドロップした画像は、ファイルを選んだ時と同じ流れで取り込む。
  if(droppedFile){void receivePhoto({target:{files:[droppedFile]}});return;}
  const input=source==='camera'?$('cameraInput'):$('photoInput');input.value='';input.disabled=false;input.click();
}

async function receivePhoto(event) {
  const file = event.target.files?.[0];
  const capture = pendingCapture; pendingCapture = null;
  if (!file || !capture) return;
  pendingPhoto={file,capture};
  await retryPendingPhoto();
}
// TS出来形のスクリーンショット以外は横向きが前提。縦向きは保存を止めて強く確認する。
let portraitPromptOpen=false;
function portraitWarningDialog(){
  const capture=pendingPhoto?.capture;if(!capture)return;
  const {target,record}=getContext(project,capture.recordId);
  openDialog('⚠ 縦向きの写真です',`<div class="portrait-warning" role="alert"><strong>この写真は縦向きで撮影されています。</strong><p>TS出来形のスクリーンショット以外は、必ずスマホを横にして撮影してください。縦向きのままだと調書・写真帳の写真が崩れます。</p><p class="portrait-warning-target">${esc(target.name)} ／ ${esc(record.category)} ／ ${esc(capture.slot)}</p></div>${actions(button('横向きで撮り直す',{id:'retakePortrait',variant:'primary',className:'full-width'}))}`,async()=>{pendingPhoto.portraitOk=true;setTimeout(()=>void retryPendingPhoto(),50);},'縦向きのまま使う');
  portraitPromptOpen=true;$('dialogSubmit').classList.add('portrait-accept');
  $('retakePortrait').onclick=()=>{const c=pendingPhoto?.capture;discardPortraitPhoto(false);$('editorDialog').close();if(c)beginCapture(c.recordId,c.slot,c.source==='camera'?'camera':'file');};
}
function discardPortraitPhoto(announce=true){
  portraitPromptOpen=false;pendingPhoto=null;$('photoInput').value='';$('cameraInput').value='';renderDraftNotice();
  if(announce)notify('縦向きの写真は保存していません。横向きで撮り直してください。',true);
}
async function retryPendingPhoto(){
  if(!pendingPhoto)return;
  const {file,capture}=pendingPhoto;
  let portrait=false;
  await run(()=>cancellable(async signal => {
    if (!project || capture.projectId !== project.id) throw new Error('撮影開始後に工事が切り替わりました。記録対象から選び直してください。');
    const calsAtImport=capture.slot==='スマホスクリーンショット'?null:readCalsSetting();
    if (project.photos.length >= LIMITS.photos || project.photos.reduce((n, p) => n + p.size, 0) + (calsAtImport?0:file.size) > LIMITS.totalBytes) throw new Error(`上限（履歴込み${LIMITS.photos}枚・原本合計${formatByteLimit()}）を超えるため、追加していません。`);
    showProgress('写真を確認して保存中…');
    const dimensions = await validateImage(file,{signal});
    if(capture.slot!=='スマホスクリーンショット'&&Number(dimensions.height)>Number(dimensions.width)&&!pendingPhoto.portraitOk){portrait=true;return;}
    const next = clone(project);
    let tsRead=null,tsEffect={keys:[],boardChanged:false};
    if(capture.slot==='スマホスクリーンショット'&&getContext(next,capture.recordId).target.useCase==='TS出来形(バリアフリー)'){
      if(!pendingPhoto.ocr){try{pendingPhoto.ocr=await readTSScreenshot(file,{signal,onProgress:showProgress});}catch(error){if(error.name==='AbortError')throw error;pendingPhoto.ocr={complete:false,values:{},missing:['X','Y','計測箇所'],message:error.message};}}
      tsRead=pendingPhoto.ocr;tsEffect=applyTSScreenshot(next,capture.recordId,tsRead,{board:capture.tsBoard});
    }
    if (capture.board) {
      const { record } = getContext(next, capture.recordId);
      record.boardDefaults = clone(capture.defaultBoard); record.applyBoardDefault = capture.applyBoard;record.boardNoteMode=capture.noteMode;
    }
    const photo = addPhoto(next, capture.recordId, capture.slot, { originalName: file.name, type: file.type, size: file.size, ...dimensions, board: capture.board, applyBoard: capture.applyBoard, workDate:capture.workDate,workDateStatus:capture.workDateStatus,captureSource:capture.source,boardNoteMode:capture.noteMode });
    const resized=calsAtImport?await resizePhoto(file,calsAtImport,{signal}):null;
    if(resized)applyResize(photo,resized);
    const files = new Map(originals); files.set(photo.id, resized?.blob||file);
    const usedDraft=JSON.stringify(boardDrafts.get(capture.recordId))===JSON.stringify({board:capture.defaultBoard,applyBoard:capture.applyBoard,noteMode:capture.noteMode});
    const clearReportKeys=tsEffect.keys.map(key=>`${capture.recordId}:${key}`);
    await persist(next, files, false, null, {clearBoardIds:usedDraft||tsEffect.boardChanged?[capture.recordId]:[],clearReportKeys});
    project = next; originals = files; dirty = true;invalidateOutput();
    if (JSON.stringify(boardDrafts.get(capture.recordId)) === JSON.stringify({ board: capture.defaultBoard, applyBoard: capture.applyBoard,noteMode:capture.noteMode })) boardDrafts.delete(capture.recordId);
    if(tsEffect.boardChanged)boardDrafts.delete(capture.recordId);clearReportKeys.forEach(key=>reportDrafts.delete(key));
    const { target, record } = getContext(project, capture.recordId);
    pendingPhoto=null;
    // 読み取った測点が貼り付け先の管理名と違う場合は知らせる（貼り付け先の間違いに気づけるように）。
    const readStation=tsRead?.values?.station,stationMismatch=readStation&&!matchTSTarget([target],tsRead).certain?`読み取った測点（${readStation.station}${readStation.side?` ${readStation.side}`:''}）が管理名（${target.name}）と違います。貼り付け先が正しいか確認してください。`:'';
    notify(`${target.name} ／ ${record.category} ／ ${capture.slot} を${storage ? '保存' : '取り込み'}しました。${resized?`大きさは ${resized.width}×${resized.height}（${bytesLabel(file.size)} → ${bytesLabel(resized.blob.size)}）にしました。`:''}${tsRead?(tsRead.complete?'計測箇所・X・Yを調書と黒板に反映しました。出力前に確認してください。':`読み取れない項目：${tsRead.missing.join('・')}。調書で確認・入力してください。${tsRead.message||''}`):''}${stationMismatch}`,Boolean(tsRead&&!tsRead.complete)||Boolean(stationMismatch));
  }));
  if(portrait&&pendingPhoto)portraitWarningDialog();
}

function emptyView(){return renderInitialView({name:initialProjectName,routeName:initialRouteName,moreRoutes:initialMoreRoutes,standby:standbyRows,share:shareView(),maxPhotos:LIMITS.photos,limitLabel:formatBytes(LIMITS.totalBytes)});}
function projectHeader(){
  const groups=[['__all__','全路線'],...(project.targets.some(t=>!t.groupId)?[['','路線未設定（旧データ）']]:[]),...project.groups.map(g=>[g.id,g.name])].map(([id,label])=>{const targets=project.targets.filter(t=>id==='__all__'||t.groupId===(id||null));return {id,label,count:targets.length,rest:project.groups.length>1?targets.filter(t=>!fieldDone(t)).length:undefined};});
  const models=project.targets.filter(t=>activeGroupId==='__all__'||t.groupId===(activeGroupId||null)).map(t=>{const slots=t.records.flatMap(r=>r.slots);return {id:t.id,useCase:t.useCase,taken:slots.filter(s=>s.status==='taken').length,required:slots.filter(s=>s.status!=='unnecessary').length,complete:slots.length>0&&slots.every(s=>['taken','unnecessary'].includes(s.status))};});
  return renderProjectHeader({name:project.name,trial:isTrialMode(),storageAvailable:Boolean(storage),zipDirty:dirty,mode,groups,activeGroupId,standbyCount:standbyRows.length,share:shareHeader(),progressHTML:mode==='field'?renderTargetTabs(models,activeTargetId,useCaseFilter)+renderCaptureProgress(activeGroupId==='__all__'?summarize(project):summarize(project,activeGroupId||null)):''});
}
// 現場での撮影が済んだか（TS出来形のスマホスクリーンショットは現地では関係ないので数えない）。
function fieldDone(target){const slots=target.records.flatMap(r=>r.slots).filter(slot=>slot.name!=='スマホスクリーンショット');return slots.length>0&&slots.every(slot=>['taken','unnecessary'].includes(slot.status));}
function captureView({group,target,record,visible}){
  const allTargetModels=project.targets.filter(t=>activeGroupId==='__all__'||t.groupId===(activeGroupId||null)).map(t=>{const slots=t.records.flatMap(r=>r.slots),required=slots.filter(slot=>slot.status!=='unnecessary').length,taken=slots.filter(slot=>slot.status==='taken').length;return {id:t.id,name:t.name,useCase:t.useCase,recordCount:t.records.length,taken,required,complete:slots.length>0&&slots.every(slot=>['taken','unnecessary'].includes(slot.status)),fieldDone:fieldDone(t)};});
  const done=new Set(visible.filter(fieldDone).map(t=>t.id));
  const targetModels=allTargetModels.filter(t=>visible.some(v=>v.id===t.id));
  const picker=renderTargetPicker({targets:targetModels,selectedId:target?.id,selectedName:target?.name,useCaseFilter,onlyMissing,uses:visibleUseCases(project.targets.map(t=>t.useCase)),selectedIds:selectedTargetIds,open:matchMedia('(min-width: 761px)').matches});
  let selected,board='';
  if(record){
    const def=USE_CASES[target.useCase],remaining=def.categories.filter(c=>!target.records.some(r=>r.category===c));
    const tabs=record=>tabBar(target.records.map(r=>tabButton(`${def.categoryLabel}：${r.category}`,{selected:r.id===record.id,attrs:{'data-record':r.id}})).join('')+(remaining.length?button(`＋ ${def.categoryLabel}の記録を追加`,{className:'add-record',attrs:{'data-action':'add-record'}}):''),{label:def.categoryLabel,className:'record-tabs'});
    selected=`<section class="panel"><span class="eyebrow">${esc(def.targetLabel)} / ${esc(target.useCase)}</span><div class="active-target-title"><div class="inline-name-label"><strong>${esc(target.name)}</strong>${done.has(target.id)?'<span class="target-done-badge">✓ 撮影完了</span>':''}</div>${button(`管理名の操作 ${targetToolsOpen?'▲':'▼'}`,{className:'target-tools-toggle',attrs:{'data-action':'toggle-target-tools','aria-expanded':String(targetToolsOpen),'aria-controls':'targetTools',title:'管理名・所属の訂正、まとめて変更、スクリーンショットの取り込みを表示します'}})}<div id="targetTools" class="target-tools${targetToolsOpen?' is-open':''}">${button('<span class="tool-icon" aria-hidden="true">✎</span>管理名・所属を訂正',{className:'tool-button',html:true,attrs:{'data-edit-target':target.id}})}${button(`<span class="tool-icon" aria-hidden="true">☰</span>管理名をまとめて変更（${visible.length}件）`,{className:'tool-button',html:true,attrs:{'data-action':'rename-visible-targets',title:'表示中の記録対象の管理名を、Excel等からの貼り付けでまとめて変更します'}})}${target.useCase==='TS出来形(バリアフリー)'?button('<span class="tool-icon" aria-hidden="true">⇪</span>スクリーンショットをまとめて取り込む',{className:'tool-button',html:true,attrs:{'data-action':'batch-ts-screenshots',title:'複数のスクリーンショットの計測箇所を読み取り、同じ管理名の記録対象へ振り分けます'}}):''}</div></div>${renderTargetNavigation(visible,target.id,{placement:'top',done})}<p class="hint keep">${esc(locationLabel(group))} ／ ${esc(def.categoryLabel)}：${esc(record.category)}</p><p class="hint">区分を確認してから写真の種類を選んでください。</p>${tabs(record)}<div class="slot-list">${record.slots.map(slot=>slotHTML(record,slot)).join('')}</div>${target.useCase==='TS出来形(バリアフリー)'?renderTSReading(record):''}${workDatePanel()}${renderPhotoSize(photoSizeInfo())}${renderTargetNavigation(visible,target.id,{placement:'bottom',done})}</section>`;
    if(target.useCase==='MMS')board='<section class="panel"><p class="hint">MMSは作業前後の写真を原本のまま記録します。黒板・座標・施工区間・調書は不要です。</p></section>';
    else{const draft=boardDraft(record);board=renderBoardPanel({recordId:record.id,slotName:activeCaptureSlot,fieldsHTML:boardFields(draft.board,draft.applyBoard,false,{omitPoint:isTrial(target.useCase),fixedTS:target.useCase==='TS出来形(バリアフリー)',fixedDate:currentWorkDate()}),choicesHTML:renderBoardChoices(draft.board.templateId,{formId:'boardForm'}),trial:isTrial(target.useCase),noteAuto:draft.noteMode==='auto',applyBoard:draft.applyBoard,editing:boardDrafts.has(record.id),applyAll:applyBoardAll,scopeLabel:activeGroupId==='__all__'?'全路線':project.groups.find(g=>g.id===activeGroupId)?.name||'工事直下'});}
  }else selected=emptyState('記録対象を追加','用途と管理名を指定して登録します。施工区間は任意です。',{actions:button('記録対象を追加',{variant:'primary',attrs:{'data-action':'add-targets'}})});
  // 撮影完了の欄は画面上部の固定部分（作業の切替・路線・用途の下）に置く。下の「作業の終了」欄は撮影完了の欄と重なるので置かない。
  return `<div class="capture-layout">${picker}<div class="capture-main">${selected}${board}</div></div>${record?historyPanel(record.id):''}`;
}
function slotHTML(record,slot){
  const photo=getSlotState(project,record.id,slot.name).photo,def=USE_CASES[getContext(project,record.id).target.useCase];
  return renderPhotoSlot({name:slot.name,status:slot.status,statusLabel:statuses[slot.status],guide:def.guides[def.slots.indexOf(slot.name)],photo:photo?{id:photo.id,name:photo.originalName,sizeLabel:bytesLabel(photo.size)}:null,count:slot.photoIds.length,reason:slot.reason,recordId:record.id,boardAvailable:Boolean(def.defaultBoardTemplate)&&slot.name!=='スマホスクリーンショット',screenshot:slot.name==='スマホスクリーンショット',portrait:slot.name!=='スマホスクリーンショット'&&Number(photo?.height)>Number(photo?.width)});
}
function historyPanel(recordId=null){
  const photos=project.photos.filter(p=>!recordId||p.recordId===recordId).slice().sort((a,b)=>b.importedAt.localeCompare(a.importedAt)).map(p=>({id:p.id,name:p.originalName,slot:p.slot,dateLabel:workDateLabel(p),active:Boolean(p.recordId&&getSlotState(project,p.recordId,p.slot).photo?.id===p.id)}));
  return renderHistoryPanel({photos,recordId});
}
function handoffView(){
  const counts=summarize(project),bytes=project.photos.reduce((n,p)=>n+p.size,0);
  return renderHandoff({photoSizeHTML:renderPhotoSize(photoSizeInfo()),targetCount:project.targets.length,photoCount:project.photos.length,sizeValue:formatBytes(bytes).split(' ')[0],sizeUnit:formatBytes(bytes).split(' ')[1],lastExportLabel:lastExportAt?`${lastExportAt.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'})}にダウンロード。保存先を確認してください。`:'',missing:counts.missing,unnecessary:counts.unnecessary,maxPhotos:LIMITS.photos,limitLabel:formatBytes(LIMITS.totalBytes)});
}

function drawPreview() {
  const canvas = $('boardPreview');
  const form = $('boardForm');
  if (!canvas || !form) return;
  const board = readBoard(form);
  canvas.height = Math.round(canvas.width / boardAspectRatio(board));
  let result;
  try { result = drawBoard(canvas.getContext('2d'), 0, 0, canvas.width, canvas.height, board); }
  catch (error) { $('boardOverflow').textContent = error.message; return; }
  $('boardOverflow').textContent = result?.overflow ? `文字が収まりません：${result.overflowFields.join('、')}` : '';
}

let thumbnailWalk=null,thumbnailRerun=false;
async function populateThumbnails(token) {
  if(thumbnailWalk){thumbnailRerun=true;return;}
  thumbnailWalk=walkThumbnails(token);
  try{await thumbnailWalk;}finally{thumbnailWalk=null;if(thumbnailRerun){thumbnailRerun=false;void populateThumbnails(renderToken);}}
}
async function walkThumbnails(token) {
  const images = [...document.querySelectorAll('[data-thumb]')];
  for (const element of images) {
    if(token!==renderToken||busy)return;
    if(!thumbnailIsVisible(element)||element.getAttribute('src'))continue;
    const id = element.dataset.thumb;
    if (!originals.has(id)) continue;
    try {
      if (!thumbnails.has(id)) thumbnails.set(id, createThumbnail(originals.get(id)));
      const blob = await thumbnails.get(id);
      if (token !== renderToken) return;
      if (!thumbnailURLs.has(id)) thumbnailURLs.set(id, URL.createObjectURL(blob));
      element.src = thumbnailURLs.get(id);
    } catch { if (token === renderToken) element.alt = '写真を表示できません。原本を確認してください。'; }
  }
}

function render() {
  const position=viewPosition.capture(renderedViewKey);
  const targetScroll=$('targetPicker')?.scrollTop||0;
  const targetListScroll=document.querySelector('#targetPicker .target-list')?.scrollTop||0;
  const focused=document.activeElement;
  const filterKey=focused?.dataset?.organizeFilter;
  const nameKey=focused?.dataset?.nameDraft;
  const focusId=focused?.id;
  const selectedPhotoKey=focused?.dataset?.selectPhoto;
  const outputRecordKey=focused?.dataset?.outputRecord;
  const caret=focused?.selectionStart;
  document.querySelectorAll('[data-disclosure]').forEach(el=>disclosureState.set(el.dataset.disclosure,el.open));
  document.body.classList.toggle('has-project',Boolean(project));
  const token = ++renderToken;
  if (!project) $('app').innerHTML = emptyView();
  else {
    const selected = selection();
    if(mode==='output'&&!outputState.initialized)resetOutputSelection();
    if(mode==='report'){const uses=[...new Set(scopedRecords(project,activeGroupId).map(c=>c.target.useCase))];if(!uses.includes(reportUseCase)&&uses.length)reportUseCase=uses[0];}
    const view=mode==='field'?captureView(selected):mode==='organize'?organizeView():mode==='report'?renderReportView(project,{groupId:activeGroupId,useCase:reportUseCase,drafts:reportDrafts}):mode==='output'?renderOutputView(project,{...outputState,blockers:outputBlockers()}):handoffView();
    $('app').innerHTML = projectHeader()+view+capacityPanel();
    transferView.refresh();
    if(typeof ResizeObserver==='function'){navigationObserver?.disconnect();const nav=document.querySelector('.workspace-sticky-nav');if(nav){navigationObserver=new ResizeObserver(()=>document.documentElement.style.setProperty('--workspace-nav-height',`${nav.getBoundingClientRect().height}px`));navigationObserver.observe(nav);}}

    drawPreview();
    attachOutputPreview();
  }
  renderPhotoDrawer();
  document.querySelectorAll('#app [data-disclosure],#photoDrawer [data-disclosure]').forEach(el=>{if(disclosureState.has(el.dataset.disclosure))el.open=disclosureState.get(el.dataset.disclosure);});
  if($('targetPicker'))$('targetPicker').scrollTop=targetScroll;
  const targetList=document.querySelector('#targetPicker .target-list');if(targetList)targetList.scrollTop=targetListScroll;
  document.querySelectorAll('[data-indeterminate]').forEach(el=>{el.indeterminate=el.dataset.indeterminate==='true';});
  updateDisabled();
  floating.prepare();renderedViewKey=viewKey();viewPosition.restore(position,renderedViewKey);floating.sync();
  populateThumbnails(token);
  const restore=filterKey?document.querySelector(`[data-organize-filter="${filterKey}"]`):nameKey?document.querySelector(`[data-name-draft="${nameKey}"]`):selectedPhotoKey?document.querySelector(`[data-select-photo="${CSS.escape(selectedPhotoKey)}"]`):outputRecordKey?document.querySelector(`[data-output-record="${CSS.escape(outputRecordKey)}"]`):focusId?$(focusId):null;
  if(restore){restore.focus({preventScroll:true});if(typeof caret==='number'&&restore.setSelectionRange)restore.setSelectionRange(caret,caret);}
  renderDraftNotice();
  renderResumeStatus();scheduleSessionSave();
}

function renderDraftNotice(){
  const photoActions=pendingPhoto?button('写真の保存を再試行',{attrs:{'data-action':'retry-photo'}})+button('写真を取消',{attrs:{'data-action':'discard-photo'}}):'';
  const draftActions=photoActions+(nameDrafts.size?button('管理名の保存・取消',{attrs:{'data-action':'resolve-names'}}):'')+(pendingPaste?button('貼り付けを再開',{attrs:{'data-action':'resume-paste'}})+button('貼り付けを取消',{attrs:{'data-action':'discard-paste'}}):'');
  feedback.setDraftNotice({visible:Boolean(draftActions),text:pendingPhoto?'未保存の写真があります（再読み込みすると選び直し）':`未確定の下書き ${draftCounts()}件`,actionsHTML:draftActions});
}

function organizeView(){
  organizeState.groupId=activeGroupId;
  const targets=project.targets.filter(t=>(activeGroupId==='__all__'||t.groupId===(activeGroupId||null))&&(!organizeState.useCase||t.useCase===organizeState.useCase));
  return renderOrganizeView({project,state:organizeState,esc,bytesLabel,workDateLabel,locationLabel})+disclosure(`記録対象の管理名・所属 ${targets.length}件`,targets.map(t=>`<div class="organize-target">${inlineTargetName(t)}<span class="hint keep">${esc(t.useCase)} ／ ${esc(locationLabel(project.groups.find(g=>g.id===t.groupId)))}</span>${button('所属を訂正',{attrs:{'data-edit-target':t.id}})}</div>`).join(''),{className:'panel organize-targets',saveKey:'organize-targets'});
}

function finishNameEdit(id){
  nameDrafts.delete(id);disclosureState.set(`name-${id}`,false);
  const editor=document.querySelector(`[data-name-editor="${CSS.escape(id)}"]`);if(editor)editor.open=false;
}

function inlineTargetName(target){return inlineName({id:target.id,name:target.name,draft:nameDrafts.get(target.id),editing:nameDrafts.has(target.id)});}

function closePhotoDrawer() {
  drawerPhotoId='';
  if($('photoDrawer')?.open)$('photoDrawer').close();
  if(drawerImageURL)URL.revokeObjectURL(drawerImageURL);
  drawerImageURL=null;drawerImagePhotoId='';
  if(drawerReturnId){const trigger=document.querySelector(`[data-open-photo="${CSS.escape(drawerReturnId)}"]`);(trigger?.matches('button')?trigger:trigger?.querySelector('button'))?.focus({preventScroll:true});}
}

function openPhotoDrawer(id) {
  floating.close();
  if(!project.photos.some(photo=>photo.id===id))return;
  if(drawerPhotoId!==id)$('photoDrawerBody').scrollTop=0;
  drawerReturnId=id;drawerPhotoId=id;organizeState.activePhotoId=id;renderPhotoDrawer();
  if(!$('photoDrawer').open)$('photoDrawer').showModal();
  floating.sync();
}

function renderPhotoDrawer() {
  if(!drawerPhotoId)return;
  const photo=project?.photos.find(p=>p.id===drawerPhotoId);
  if(!photo){closePhotoDrawer();return;}
  const context=photo.recordId?getContext(project,photo.recordId):null;
  const active=context&&getSlotState(project,photo.recordId,photo.slot).photo?.id===photo.id;
  const related=(context?project.photos.filter(p=>p.recordId===photo.recordId&&p.slot===photo.slot):[photo]).slice().sort((a,b)=>b.importedAt.localeCompare(a.importedAt));
  const body=$('photoDrawerBody'),scroll=body.scrollTop;
  const title=`${context?.target.name||photo.originalName} ／ ${photo.slot||'未分類'}`;
  const subtitle=locationLabel(context?.group)+(context?` ／ ${context.target.useCase} ／ ${context.record.category}`:'');
  const dateSection=detailSection('作業日',photoDateDetails(photo),{actionHTML:button('確認・訂正',{attrs:{'data-edit-date':photo.id}})});
  const assignment=detailSection('所属・写真の種類',`<p class="hint keep">${esc(context?contextText({...context,slot:{name:photo.slot}}):'分類待ち')}</p>${context?button('撮影画面へ',{attrs:{'data-go-record':photo.recordId}}):''}`,{actionHTML:button('訂正',{attrs:{'data-move-photo':photo.id}})});
  const boardSection=(photo.board||context&&context.target.useCase!=='MMS')&&!(context?.target.useCase==='TS出来形(バリアフリー)'&&photo.slot==='スマホスクリーンショット')?disclosure(`この写真の黒板・合成 ${photo.applyBoard?'あり':'なし'}`,(photo.board?button('<canvas id="detailBoard" width="600" class="board-canvas" aria-label="保存された黒板"></canvas>',{html:true,className:'preview-trigger',attrs:{'data-preview-canvas':'detailBoard','aria-label':'保存された黒板を拡大'}}):'<p class="hint keep">黒板データがありません。この写真だけに追加できます。</p>')+`<p class="details-text">${esc(boardDescription(photo.board)).replaceAll('\n','<br>')}</p>`+(context?.target.useCase!=='MMS'?actions(button('黒板を修正',{attrs:{'data-edit-photo':photo.id}})+button('合成画像を拡大',{attrs:{'data-preview-composed':photo.id}})+button('合成画像を保存',{attrs:{'data-composed':photo.id}})):''),{className:'detail-section',saveKey:'drawer-board'}):'';
  const history=disclosure(`同じ撮影枠の履歴 ${related.length}枚`,photoTimeline(related.map(p=>({id:p.id,name:p.originalName,active:Boolean(context&&getSlotState(project,p.recordId,p.slot).photo?.id===p.id),current:p.id===photo.id,importedLabel:timestampLabel(p.importedAt),dateLabel:workDateLabel(p)})))+(context&&!active?button('この写真を採用',{attrs:{'data-adopt':photo.id}}):''),{className:'detail-section',saveKey:'drawer-history'});
  const original=disclosure('原本・保存・削除',metaList([['原本名',photo.originalName],['容量・寸法',`${bytesLabel(photo.size)}・${photo.width} × ${photo.height}px`],...(photo.resized?[['縮小前',`${bytesLabel(photo.resized.fromSize)}・${photo.resized.fromWidth} × ${photo.resized.fromHeight}px（${timestampLabel(photo.resized.at)}に縮小）`]]:[]),['写真ID',photo.id]])+actions((context?button('写真を選び直す（旧写真は履歴へ）',{attrs:{'data-replace-photo':photo.id}}):'')+button('元写真を保存',{attrs:{'data-original':photo.id}})+button('写真を削除',{variant:'danger',attrs:{'data-delete-photo':photo.id}}))+'<p class="hint">削除前に影響を確認します。撮り直しとは別の操作です。</p>',{className:'detail-section',saveKey:'drawer-original'});
  const browse=mode==='organize'?filterPhotos(project,organizeState):project.photos.filter(p=>p.recordId===photo.recordId),at=browse.findIndex(p=>p.id===photo.id);
  body.innerHTML=(at>=0?photoPagination({previousId:browse[at-1]?.id,nextId:browse[at+1]?.id,index:at,total:browse.length}):'')+detailHero({photoId:photo.id,title,subtitle,status:active?'採用中':context?'履歴':'分類待ち',tone:active?'success':'muted'})+dateSection+assignment+boardSection+(photo.boardRevisions?.length?disclosure(`黒板の訂正履歴 ${photo.boardRevisions.length}件`,photo.boardRevisions.map(revision=>`<p>${esc(timestampLabel(revision.changedAt))}</p><pre>${esc(boardDescription(revision.board))}</pre>`).join(''),{className:'detail-section',saveKey:'drawer-board-revisions'}):'')+history+original;
  if(drawerImagePhotoId!==photo.id){if(drawerImageURL)URL.revokeObjectURL(drawerImageURL);drawerImageURL=URL.createObjectURL(originals.get(photo.id));drawerImagePhotoId=photo.id;}
  $('detailOriginal').src=drawerImageURL;
  if(photo.board){const c=$('detailBoard');c.height=Math.round(c.width/boardAspectRatio(photo.board));drawBoard(c.getContext('2d'),0,0,c.width,c.height,photo.board);}
  body.querySelectorAll('[data-disclosure]').forEach(el=>{const key=el.dataset.disclosure;if(disclosureState.has(key))el.open=disclosureState.get(key);});
  body.scrollTop=scroll;
}

previewViewer=createPreviewViewer({onDocumentMove:frame=>{outputState.ready=false;observeOutputFrame(frame,outputState.prepared);updateDisabled();}});

$('newProject').onclick = newProjectDialog;
$('openPackage').onclick = () => { $('workMenu').open=false;$('packageInput').value = ''; $('packageInput').click(); };
$('openPackageQuick').onclick = () => { $('packageInput').value = ''; $('packageInput').click(); };
$('endTrialQuick').onclick = () => { if(project?.trial===true)endTrialDialog(); };
$('exportPackage').onclick = () => run(savePackage);
$('cancelOperation').onclick=()=>{if(activeOperation){activeOperation.abort();$('cancelOperation').disabled=true;showProgress('取り消し中…');}};
$('closeDialog').onclick = $('cancelDialog').onclick = () => $('editorDialog').close();
$('seikaLinkNotice').onclick = () => run(openSeikaOutbox);
$('dialogBody').addEventListener('click', event => {
  const standby = event.target.closest('button');
  if (standby && !busy) { try { if (handleStandbyButton(standby)||handleShareButton(standby)) return; } catch (error) { notify(error.message, true); return; } }
  const all = event.target.closest('[data-seika-all]'), skip = event.target.closest('[data-seika-dismiss]');
  if (all) { $('dialogBody').querySelectorAll(`input[type="radio"][name^="pick:"][value="${all.dataset.seikaAll}"]`).forEach(input => { input.checked = true; }); modalEdited = true; }
  if (skip && !busy) { seikaLink.dismiss(skip.dataset.seikaDismiss); $('editorDialog').close(); notify('今回のデータは入れませんでした。成果作成でもう一度送ると、また知らせます。'); }
});
$('dialogBody').addEventListener('input',event=>{if(event.target.dataset.shareSearch!==undefined){share.query=event.target.value;filterShare();}});
$('editorDialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
$('editorDialog').addEventListener('close',()=>{if(pendingCapture?.paste)pendingCapture=null;if(portraitPromptOpen){portraitPromptOpen=false;if(pendingPhoto&&!pendingPhoto.portraitOk)discardPortraitPhoto();}});
$('editorForm').onsubmit = async event => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const revision=modalRevision;
  if (await run(() => modalSubmit(data)) && revision===modalRevision) $('editorDialog').close();
};
$('cameraInput').onchange = receivePhoto;
$('photoInput').onchange = receivePhoto;
$('packageInput').onchange = event => {
  const chosen = [...(event.target.files ?? [])], file = chosen[0];
  if (chosen.length > 1) { void run(() => receiveMany(chosen.map(item => ({ file: item, received: '' })))); return; }
  if (file) run(async () => { showProgress('作業ZIPを確認中…'); await refreshStandby(); showImportReview(await cancellable(signal=>importWorkPackage(file, { onProgress: showProgress, validateImage,signal }))); });
};
$('app').addEventListener('input', event => {
  if(event.target.dataset?.shareSearch!==undefined){share.query=event.target.value;filterShare();return;}
  if(event.target.id==='initialProjectName'){initialProjectName=event.target.value;return;}
  if(!project&&event.target.name==='routeName'){initialRouteName=event.target.value;return;}
  if(!project&&event.target.name==='moreRoutes'){initialMoreRoutes=event.target.value;return;}
  if(event.target.dataset.nameDraft){nameDrafts.set(event.target.dataset.nameDraft,event.target.value);dirty=true;invalidateOutput();return;}
  if(event.target.dataset.organizeFilter==='query'){organizeState.query=event.target.value;organizeState.selectedIds.clear();if(!event.isComposing)render();return;}
  if(event.target.dataset.reportKey){
    const input=event.target,key=`${input.dataset.recordId}:${input.dataset.reportKey}`;
    reportDrafts.set(key,input.value);dirty=true;invalidateOutput();
    const counter=document.querySelector(`[data-report-counter="${key}"]`);if(counter){counter.textContent=`${input.value.length}/300文字`;counter.className=input.value.length>300?'report-counter-error':'';}
    input.setAttribute('aria-invalid',String(input.value.length>300));
    if(input.value.length>300)notify('調書は1セル300文字までです。短くしてから保存してください。',true);
    const status=$('reportEditStatus');if(status)status.textContent='編集中です。保存・入力確認・ZIP保存で確定します。';
    const discard=document.querySelector('[data-action="discard-reports"]');if(discard){discard.dataset.unavailable='false';discard.disabled=busy;}
    return;
  }
  const form = event.target.closest('#boardForm')||(event.target.form?.id==='boardForm'?event.target.form:null);
  if (!form) return;
  if(event.target.name==='autoNote')return;
  const {target,record}=getContext(project,activeRecordId);
  let noteMode=boardDrafts.get(activeRecordId)?.noteMode||recordNoteMode(target,record);
  if(event.target.name==='board-note'&&isTrial(target.useCase)){noteMode='manual';if(form.elements.autoNote)form.elements.autoNote.checked=false;}
  boardDrafts.set(activeRecordId, { board: readBoard(form), applyBoard: form.elements.applyBoard.checked,noteMode });
  dirty = true;invalidateOutput();
  drawPreview();
  const status = $('boardDraftStatus');
  if (status) status.textContent = '黒板を編集中です。撮影・保存・ZIP保存で確定します。';
});
$('app').addEventListener('compositionend',event=>{if(event.target.dataset.organizeFilter==='query'){organizeState.query=event.target.value;organizeState.selectedIds.clear();render();}});
$('app').addEventListener('submit', event => {
  if(event.target.id==='initialProjectForm'){
    event.preventDefault();if(busy||project)return;
    const name=event.target.elements.name.value;initialProjectName=name;
    const routeName=event.target.elements.routeName.value;initialRouteName=routeName;
    const workDate=event.target.elements.workDate?.value;
    const moreRoutes=event.target.elements.moreRoutes?.value||'';initialMoreRoutes=moreRoutes;
    return run(()=>startNewProject(name,routeName,workDate,{moreRoutes})).then(success=>{if(!success&&!project)$('initialProjectName')?.focus({preventScroll:true});});
  }
  if(event.target.dataset.inlineTarget){
    event.preventDefault();const id=event.target.dataset.inlineTarget,value=event.target.elements.name.value;
    run(async()=>{const t=project.targets.find(t=>t.id===id);await mutate(next=>updateTarget(next,id,{name:value,groupId:t.groupId}),'管理名を保存しました。',{clearNames:[id]});finishNameEdit(id);});return;
  }
  if (event.target.id !== 'boardForm') return;
  event.preventDefault();
  const board = readBoard(event.target);
  const recordId = activeRecordId;
  const applyBoard = event.target.elements.applyBoard.checked;
  const {target,record}=getContext(project,recordId);
  const noteMode=boardDrafts.get(recordId)?.noteMode||recordNoteMode(target,record);
  run(async () => {
    if (applyBoard) boardFits(board,{skipPoint:isTrial(target.useCase)});
    await mutate(next => { const { record } = getContext(next, recordId); saveRecordBoard(next,recordId,board,{applyBoard,noteMode}); }, '黒板・調書・採用写真を更新しました。',{clearBoardIds:[recordId]});
    boardDrafts.delete(recordId);
  });
});
$('app').addEventListener('change', event => {
  if (busy) return;
  if(event.target.dataset.selectTarget){event.target.checked?selectedTargetIds.add(event.target.dataset.selectTarget):selectedTargetIds.delete(event.target.dataset.selectTarget);render();return;}
  if(event.target.dataset.organizeFilter&&event.target.dataset.organizeFilter!=='query'){const key=event.target.dataset.organizeFilter;organizeState[key]=event.target.type==='checkbox'?event.target.checked:event.target.value;if(key==='groupId')activeGroupId=event.target.value;if(key==='useCase'){organizeState.category='';organizeState.slot='';}organizeState.selectedIds.clear();render();return;}
  if(event.target.dataset.selectPhoto){if(event.target.checked)organizeState.selectedIds.add(event.target.dataset.selectPhoto);else organizeState.selectedIds.delete(event.target.dataset.selectPhoto);render();return;}
  if(event.target.id==='selectVisiblePhotos'){const ids=filterPhotos(project,organizeState).map(p=>p.id);ids.forEach(id=>event.target.checked?organizeState.selectedIds.add(id):organizeState.selectedIds.delete(id));render();return;}
  if ((event.target.closest('#boardForm')||event.target.form?.id==='boardForm') && ['templateId','applyBoard','autoNote'].includes(event.target.name)) {
    const form = $('boardForm');
    const {target,record}=getContext(project,activeRecordId);
    const noteMode=event.target.name==='autoNote'?(event.target.checked?'auto':'manual'):(boardDrafts.get(activeRecordId)?.noteMode||recordNoteMode(target,record));
    boardDrafts.set(activeRecordId, {...resolveCaptureBoard(project,activeRecordId,activeCaptureSlot,{board:readBoard(form),noteMode}),applyBoard:form.elements.applyBoard.checked}); dirty = true;invalidateOutput(); render();
    if(event.target.name==='applyBoard'&&applyBoardAll)void run(()=>applyBoardToGroup(event.target.checked));
    return;
  }
  if(event.target.id==='applyBoardAll'){applyBoardAll=event.target.checked;const apply=$('boardForm')?.elements.applyBoard?.checked;if(applyBoardAll&&apply!==undefined)void run(()=>applyBoardToGroup(apply));else render();return;}
  if (event.target.id === 'groupSelect') { activeGroupId = event.target.value; activeTargetId = ''; activeRecordId = '';activeCaptureSlot=''; useCaseFilter = ''; render(); }
  if(event.target.id==='onlyMissing'){onlyMissing=event.target.checked;render();}
  if(event.target.id==='outputGroup'){outputState.groupId=event.target.value;if(project.groups.length>1)activeGroupId=event.target.value;resetOutputSelection();render();}
  if(event.target.id==='outputUse'){outputState.useCase=event.target.value;resetOutputSelection();render();}
  if(event.target.dataset.outputRecord){if(event.target.checked)outputState.selectedIds.add(event.target.dataset.outputRecord);else outputState.selectedIds.delete(event.target.dataset.outputRecord);invalidateOutput();render();}
});
$('app').addEventListener('paste',event=>{
  const input=event.target.closest('[data-report-key]');if(!input)return;
  const text=event.clipboardData?.getData('text/plain')||'';
  if(!/[\t\r\n]/.test(text)&&text.length<=300)return;
  event.preventDefault();
  run(async()=>{
    const rows=scopedRecords(project,activeGroupId,reportUseCase),keys=visibleReportColumns(reportUseCase).map(c=>c.key);
    const settings={recordIds:rows.map(c=>c.record.id),keys,startRow:Number(input.dataset.reportRow),startCol:Number(input.dataset.reportCol),text};
    try{showPastePreview(settings);}catch(error){pasteTextDialog(settings,text,error.message);}
  });
});
// 撮影枠への画像のドラッグ＆ドロップ。枠の外に落としてもブラウザーが画像を開いて作業中の画面を離れないようにする。
const draggedFiles=event=>[...(event.dataTransfer?.types||[])].includes('Files');
const clearDropTarget=()=>document.querySelectorAll('.is-drop-target').forEach(element=>element.classList.remove('is-drop-target'));
document.addEventListener('dragover',event=>{
  if(!draggedFiles(event))return;
  event.preventDefault();
  const slot=event.target.closest?.('[data-drop-slot],#screenshotPasteArea,#tsBatchDrop');
  event.dataTransfer.dropEffect=slot&&!busy?'copy':'none';
  if(slot&&!slot.classList.contains('is-drop-target')){clearDropTarget();slot.classList.add('is-drop-target');}
  if(!slot)clearDropTarget();
});
document.addEventListener('dragleave',event=>{if(draggedFiles(event)&&!event.relatedTarget)clearDropTarget();});
document.addEventListener('drop',event=>{
  if(!draggedFiles(event))return;
  event.preventDefault();clearDropTarget();
  const batchArea=event.target.closest?.('#tsBatchDrop');if(batchArea){addTSBatchFiles(event.dataTransfer.files||[]);return;}
  const pasteArea=event.target.closest?.('#screenshotPasteArea');
  const slot=pasteArea||event.target.closest?.('[data-drop-slot]');if(!slot||busy)return;
  const files=[...(event.dataTransfer.files||[])],file=files.find(item=>item.type.startsWith('image/'));
  if(!file){notify('画像ファイル（JPEG・PNG・WebP）をドロップしてください。',true);return;}
  if(files.length>1)notify('複数の画像は、最初の1枚だけを取り込みます。');
  // 「PCで画像を貼り付け」の枠へ落とした画像は、Ctrl+Vで貼り付けた時と同じ流れで保存する。
  if(pasteArea){if(!pendingCapture)return;void receivePhoto({target:{files:[file]}}).then(()=>{if(!pendingPhoto&&$('editorDialog').open)$('editorDialog').close();});return;}
  beginCapture(slot.dataset.recordId,slot.dataset.dropSlot,'file',file);
});
document.addEventListener('paste',event=>{
  if(busy||!event.target.closest('#screenshotPasteArea'))return;
  const file=[...(event.clipboardData?.items||[])].find(item=>item.kind==='file'&&item.type.startsWith('image/'))?.getAsFile();
  if(!file)return;
  event.preventDefault();
  const image=new File([file],`${activeTargetId||'TS'}_スクリーンショット.png`,{type:file.type||'image/png'});
  void receivePhoto({target:{files:[image]}}).then(()=>{if(!pendingPhoto)$('editorDialog').close();});
});
function handleWorkspaceClick(event) {
  const button = event.target.closest('button');
  const photoRow=event.target.closest('tr[data-open-photo]');
  if(!busy&&button?.dataset.previewPhoto){openImagePreview(button.dataset.previewPhoto,false,button);return;}
  if(photoRow&&!button?.dataset.editPhoto&&!button?.dataset.replacePhoto&&!event.target.closest('input,label.checkbox')&&!busy){openPhotoDrawer(photoRow.dataset.openPhoto);return;}
  if (!button || busy) return;
  try {
    if(button.dataset.previewComposed){openImagePreview(button.dataset.previewComposed,true,button);return;}
    if(button.dataset.previewCanvas){openCanvasPreview(button.dataset.previewCanvas,button);return;}
    if(button.dataset.deleteTarget){targetDeleteDialog([button.dataset.deleteTarget]);return;}
    if(button.dataset.navigateTarget){navigateTarget(button.dataset.navigateTarget,button.dataset.targetDirection);return;}
    if(button.dataset.useCaseTab){mode='field';useCaseFilter=button.dataset.useCaseTab==='__all__'?'':button.dataset.useCaseTab;onlyMissing=false;activeTargetId='';activeRecordId='';activeCaptureSlot='';render();return;}
    if(button.dataset.action==='select-all-targets'){selection().visible.forEach(t=>selectedTargetIds.add(t.id));render();return;}
    if(button.dataset.action==='clear-target-selection'){selectedTargetIds.clear();render();return;}
    if(button.dataset.action==='delete-selected-targets'){targetDeleteDialog([...selectedTargetIds]);return;}
    if(button.dataset.action==='rename-selected-targets'){renameTargetsDialog();return;}
    if(button.dataset.action==='rename-visible-targets'){renameTargetsDialog('visible');return;}
    if(button.dataset.action==='batch-ts-screenshots'){if(!askWorkDateFirst(()=>tsBatchDialog()))tsBatchDialog();return;}
    if(button.dataset.routeSection){routeSectionDialog(button.dataset.routeSection);return;}
    if(button.dataset.tsCommon){tsCommonDialog(button.dataset.tsCommon);return;}
    if(button.dataset.tsStation){tsStationDialog(button.dataset.tsStation);return;}
    if(button.dataset.pasteScreenshot){beginCapture(button.dataset.pasteScreenshot,'スマホスクリーンショット','paste');return;}
    if(button.dataset.action==='enlarge-output'){openDocumentPreview($('outputPreview'),button);return;}
    if(button.dataset.action==='edit-output'){openDocumentPreview($('outputPreview'),button);void startPreviewEditing();return;}
    if(button.dataset.openPhoto){openPhotoDrawer(button.dataset.openPhoto);return;}
    if(button.dataset.groupScope!==undefined){activeGroupId=button.dataset.groupScope;activeTargetId='';activeRecordId='';organizeState.selectedIds.clear();render();return;}
    if(button.dataset.goRecord){const c=getContext(project,button.dataset.goRecord);closePhotoDrawer();activeGroupId='__all__';useCaseFilter='';onlyMissing=false;activeTargetId=c.target.id;activeRecordId=c.record.id;enterMode('field');return;}
    if(button.dataset.goReport){const c=getContext(project,button.dataset.goReport);closePhotoDrawer();activeGroupId=c.target.groupId||'';reportUseCase=c.target.useCase;run(async()=>{await flushBoardDrafts(true);await flushReportDrafts(true);enterMode('report');});return;}
    if(button.dataset.startName){const t=project.targets.find(t=>t.id===button.dataset.startName);nameDrafts.set(t.id,t.name);render();document.querySelector(`[data-name-draft="${t.id}"]`)?.focus({preventScroll:true});return;}
    if(button.dataset.cancelName){finishNameEdit(button.dataset.cancelName);render();return;}
    if(button.id==='clearPhotoSelection'){organizeState.selectedIds.clear();render();return;}
    if(button.id==='reviewSelectedDates'){const ids=filterPhotos(project,organizeState).filter(p=>organizeState.selectedIds.has(p.id)).map(p=>p.id);reviewDatesDialog(ids.length?ids:null);return;}
    if(button.dataset.organizeView){const groupId=activeGroupId;organizeState=createOrganizeState();organizeState.groupId=groupId;const v=button.dataset.organizeView;if(v==='missing')organizeState.onlyMissing=true;if(v==='unconfirmed')organizeState.dateStatus='needs-confirmation';if(v==='stale')organizeState.reportStatus='stale';render();return;}
    if(button.dataset.action==='retry-photo'){void retryPendingPhoto();return;}
    if(button.dataset.action==='discard-photo'){pendingPhoto=null;$('photoInput').value='';$('cameraInput').value='';renderDraftNotice();notify('未保存の写真を取り消しました。');return;}
    if(button.dataset.action==='resolve-names'){const id=nameDrafts.keys().next().value;if(!id)return;activeGroupId='__all__';useCaseFilter='';onlyMissing=false;activeTargetId=id;activeRecordId='';mode='organize';render();const input=document.querySelector(`[data-name-draft="${CSS.escape(id)}"]`),box=input?.closest('details');if(box)box.open=true;input?.scrollIntoView({block:'center'});input?.focus({preventScroll:true});return;}
    if(button.dataset.action==='discard-reports'){const ids=new Set(scopedRecords(project,activeGroupId,reportUseCase).map(c=>c.record.id));for(const key of reportDrafts.keys())if(ids.has(key.slice(0,key.indexOf(':'))))reportDrafts.delete(key);render();notify('表示中の調書の編集を取り消しました。他の範囲の下書きは残ります。');return;}
    if(button.dataset.action==='switch-project'){void run(standbyDialog);return;}
  if(button.dataset.action==='park-home'){void run(parkToHome);return;}
  if(button.dataset.action==='home-new-project'){$('initialProjectName')?.scrollIntoView({block:'center'});$('initialProjectName')?.focus({preventScroll:true});return;}
    if(handleStandbyButton(button)||handleShareButton(button))return;
    if (button.dataset.action === 'new') { newProjectDialog(); return; }
    if(button.dataset.action==='start-trial'){run(startTrial);return;}
    if(button.dataset.action==='convert-trial'){convertTrialDialog();return;}
    if(button.dataset.action==='end-trial'){endTrialDialog();return;}
    if(button.dataset.action==='switch-to-trial'){switchToTrialDialog();return;}
    if(button.dataset.action==='bulk-board'){bulkBoardDialog();return;}
    if(button.dataset.action==='toggle-target-tools'){targetToolsOpen=!targetToolsOpen;$('targetTools')?.classList.toggle('is-open',targetToolsOpen);button.setAttribute('aria-expanded',String(targetToolsOpen));button.textContent=`管理名の操作 ${targetToolsOpen?'▲':'▼'}`;return;}
    if (button.dataset.action === 'open') { $('openPackage').click(); return; }
    if (button.dataset.action === 'export') { run(savePackage); return; }
    if (button.dataset.action === 'add-group') { newGroupDialog(); return; }
    // 「記録対象を選ぶ」の見出し（折りたたみ）の中の追加ボタンは、一覧を開閉せずに追加だけ行う。
    if (button.dataset.action === 'add-targets') { if(button.closest('summary'))event.preventDefault(); addTargetsDialog(); return; }
    if (button.dataset.action === 'add-record') { addRecordDialog(); return; }
    if(button.dataset.action==='rename-project'){renameProjectDialog();return;}
    if(button.dataset.editGroup){renameGroupDialog(button.dataset.editGroup);return;}
    if(button.dataset.editTarget){editTargetDialog(button.dataset.editTarget);return;}
    if(button.dataset.editDate){photoDateDialog(button.dataset.editDate);return;}
    if(button.dataset.action==='change-work-date'){changeWorkDateDialog();return;}
    if(button.dataset.action==='report-settings'){reportSettingsDialog();return;}
    if(button.dataset.action==='review-dates'){reviewDatesDialog();return;}
    if(button.dataset.movePhoto){photoMoveDialog(button.dataset.movePhoto);return;}
    if(button.dataset.deletePhoto){photoDeleteDialog(button.dataset.deletePhoto);return;}
    if(button.dataset.gotoKind){gotoOutputIssue(button.dataset.gotoRecord,button.dataset.gotoKind,button.dataset.gotoSlot);return;}
    if(button.dataset.action==='finish-work'){finishWorkDialog();return;}
    if(button.dataset.action==='open-transfer'){transferView.show();return;}
    if(button.dataset.action==='photo-size'){photoSizeDialog();return;}
    if(button.dataset.action==='open-gigafile'){window.open('https://gigafile.nu/','_blank','noopener');return;}
    if(button.dataset.action==='save-reports'){run(()=>flushReportDrafts(true));return;}
    if(button.dataset.action==='resume-paste'&&pendingPaste){pasteTextDialog({...pendingPaste.settings,text:pendingPaste.text},pendingPaste.text);return;}
    if(button.dataset.action==='discard-paste'){pendingPaste=null;render();return;}
    if(button.dataset.action==='discard-board'){boardDrafts.delete(activeRecordId);render();notify('黒板の下書きを取り消しました。撮影済みの写真は変わりません。');return;}
    if(button.dataset.action==='review-reports'||button.dataset.reviewRecord){run(async()=>{await flushReportDrafts(true);const ids=button.dataset.reviewRecord?[button.dataset.reviewRecord]:scopedRecords(project,activeGroupId,reportUseCase).map(c=>c.record.id);await mutate(next=>ids.forEach(id=>reviewReport(next,id)),'調書を入力確認済みにしました。');});return;}
    if(button.dataset.sectionRecord){const c=getContext(project,button.dataset.sectionRecord);routeSectionDialog(c.target.groupId);return;}
    if(button.dataset.reportUse){reportUseCase=button.dataset.reportUse;render();return;}
    if(button.dataset.action==='output-all'){resetOutputSelection();render();return;}
    if(button.dataset.action==='output-none'){outputState.selectedIds.clear();invalidateOutput();render();return;}
    if(button.dataset.action==='export-photos'){
      requireSavedNames();
      const picker=window.showDirectoryPicker?window.showDirectoryPicker({mode:'readwrite'}):Promise.resolve(null);
      void picker.then(directory=>run(async()=>{
        await flushBoardDrafts();
        const result=await cancellable(signal=>exportPhotos(project,originals,selectedOutputIds(),{directory,signal,onProgress:showProgress}));
        if(result.blob)download(result.blob,`${project.name}_写真.zip`);
        notify(`${result.count}枚の写真を${directory?'フォルダーに保存しました。':'ZIPで保存しました。'}`);
      })).catch(error=>{if(error.name!=='AbortError')notify(error.message,true);});return;
    }
    if(button.dataset.action==='prepare-output'){run(prepareOutput);return;}
    if(button.dataset.action==='print-output'){void openPrintOutput().catch(error=>notify(error.message,true));return;}
    if (button.dataset.mode) { run(async()=>{await flushBoardDrafts(true);await flushReportDrafts(true);enterMode(button.dataset.mode);}); return; }
    if (button.dataset.target) { mode='field';useCaseFilter='';onlyMissing=false;activeTargetId = button.dataset.target; activeRecordId = '';activeCaptureSlot='';render(); return; }
    if (button.dataset.record) { activeRecordId = button.dataset.record;activeCaptureSlot=''; render(); return; }
    if(button.dataset.previewSlot){activeCaptureSlot=button.dataset.previewSlot;render();openCanvasPreview('boardPreview',document.querySelector(`[data-preview-slot="${CSS.escape(activeCaptureSlot)}"]`));return;}
    if (button.dataset.capture) { beginCapture(button.dataset.recordId, button.dataset.capture, button.dataset.source); return; }
    if (button.dataset.unnecessary) { unnecessaryDialog(button.dataset.recordId, button.dataset.unnecessary); return; }
    if (button.dataset.retake) { run(() => mutate(next => setSlotStatus(next, button.dataset.recordId, button.dataset.retake, 'retake'), '要撮り直しにしました。')); return; }
    if (button.dataset.editPhoto) { editPhotoDialog(button.dataset.editPhoto); return; }
    if(button.dataset.replacePhoto){const photo=project.photos.find(p=>p.id===button.dataset.replacePhoto);if(photo?.recordId)beginCapture(photo.recordId,photo.slot,'file');return;}
    if (button.dataset.adopt) {
      const photo = project.photos.find(item => item.id === button.dataset.adopt);
      run(() => mutate(next => setActivePhoto(next, photo.recordId, photo.slot, photo.id), 'この写真を採用しました。')); return;
    }
    const id = button.dataset.original || button.dataset.composed;
    if (id) {
      const photo = project.photos.find(item => item.id === id);
      const context = photo.recordId ? getContext(project, photo.recordId) : null;
      const prefix = `${project.name}_${context?.group?.name || (context ? '工事直下' : '未分類')}_${context?.target.name || ''}_${context?.record.category || ''}_${photo.slot || ''}_${photo.id.slice(0, 8)}`;
      if (button.dataset.original) download(originals.get(id), `${prefix}_元写真.${photo.originalPath.split('.').pop()}`);
      else run(async () => { const blob = await composePhoto(originals.get(id), photo); download(blob, `${prefix}_${photo.applyBoard ? '黒板付き' : '画像'}.${blob.type === 'image/jpeg' ? 'jpg' : photo.originalPath.split('.').pop()}`); notify('画像をダウンロードしました。'); });
    }
  } catch (error) { notify(error.message, true); }
}
$('app').addEventListener('click',handleWorkspaceClick);
$('photoDrawerBody').addEventListener('click',handleWorkspaceClick);
$('notificationCenter').addEventListener('click',handleWorkspaceClick);
$('closePhotoDrawer').onclick=closePhotoDrawer;
$('photoDrawer').addEventListener('cancel',event=>{if(busy)event.preventDefault();else closePhotoDrawer();});
$('photoDrawer').addEventListener('close',()=>{if(drawerPhotoId)closePhotoDrawer();});
document.addEventListener('toggle',event=>{
  if(event.target.dataset?.nameEditor&&event.target.open){const id=event.target.dataset.nameEditor;if(!nameDrafts.has(id)){nameDrafts.set(id,event.target.querySelector('[data-name-draft]').value);renderDraftNotice();renderResumeStatus();}}
  if(event.target.dataset?.nameEditor)renderDraftNotice();
  if(event.target.dataset?.disclosure)disclosureState.set(event.target.dataset.disclosure,event.target.open);
  if(event.target.open&&!busy)void populateThumbnails(renderToken);
  if(event.target.dataset?.disclosure)scheduleSessionSave();
},true);
// Run after existing input handlers, so the snapshot contains the edited maps.
for(const type of ['input','change','click','compositionend'])document.addEventListener(type,event=>{
  if(event.target.closest?.('#editorForm')&&['input','change'].includes(type))modalEdited=event.target.name!=='pasteText';
  queueMicrotask(scheduleSessionSave);
});
document.addEventListener('scroll',event=>{
  if(event.target===document||['targetPicker','photoDrawerBody'].includes(event.target.id)||event.target.classList?.contains('target-list'))scheduleSessionSave();
},true);
$('retrySessionSave').onclick=()=>{void sessionSaver.flush().catch(()=>{});};
for(const id of ['cameraInput','photoInput'])$(id).addEventListener('cancel',()=>{pendingCapture=null;scheduleSessionSave();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&project&&storage&&!busy)void sessionSaver.flush().catch(()=>{});});
$('editorDialog').addEventListener('close',()=>{modalEdited=false;if(editorReturnTarget?.isConnected)editorReturnTarget.focus({preventScroll:true});editorReturnTarget=null;scheduleSessionSave();});

function renderOffline(state) {
  if($('offlineSummary'))$('offlineSummary').querySelector('.disclosure-label').textContent=`${state.ready?'圏外準備済み':'圏外未準備'} ・ ${state.online?'オンライン':'オフライン'}${state.updateAvailable||state.reloadRequired?' ・ 更新あり':''}`;
  $('offlineStatus').textContent=`${state.ready?'圏外利用の準備完了':'圏外利用は未準備'}${state.currentVersion?` ／ アプリ${state.currentVersion}`:''}${state.online?' ／ オンライン':' ／ オフライン'}。${state.message||''}${state.error?` ${state.error}`:''}`;
  $('prepareOffline').dataset.unavailable=String(!state.supported);
  $('checkUpdate').dataset.unavailable=String(!state.supported||!state.online);
  $('applyUpdate').hidden=!state.updateAvailable&&!state.reloadRequired;
  $('applyUpdate').textContent=state.reloadRequired?'新しい版で再読み込み':'更新を確認';
  updateDisabled();
}
function updateAppDialog() {
  const state=offlineManager.getState();
  openDialog('アプリの更新',`<p>現在：${esc(state.currentVersion||'不明')}<br>新しい版：${esc(state.updateVersion||state.preparedVersion||'準備済みの版')}</p><p class="dialog-note">入力内容を一時保存してから再読み込みします。工事と原本は消えません。念のため先に作業ZIPを保存してください。更新に失敗しても旧版のまま使え、通信復帰後に再試行できます。</p>${checkbox('一時保存して画面を更新することを確認しました',{name:'confirmed',required:true})}`,async()=>{
    if(pendingPhoto)throw new Error('未保存の写真があります。再試行か取消をしてから更新してください。');
    if(!project&&(initialProjectName||initialRouteName||initialMoreRoutes))throw new Error('入力中の工事名があります。工事を始めるか空欄にしてから更新してください。');
    if(project){
      if(!storage)throw new Error('一時保存を使えません。作業ZIPを保存してから更新してください。');
      await sessionSaver.pause();await storage.saveSession(project.id,sessionSnapshot(project));sessionSaver.reset();
    }
    if(!state.reloadRequired)await offlineManager.applyUpdate();
    intentionalReload=true;window.location.reload();
  },'保存して更新');
}
$('previewEdit').onclick=()=>setPreviewEditing(!previewEditing);
$('previewPrint').onclick=()=>{void openPrintOutput().catch(error=>notify(error.message,true));};
$('previewDialog').addEventListener('close',()=>setPreviewEditing(false));
$('prepareOffline').onclick=()=>run(()=>offlineManager.prepare());
$('checkUpdate').onclick=()=>run(()=>offlineManager.checkForUpdate());
$('applyUpdate').onclick=updateAppDialog;
$('appGuide').onclick=()=>openDialog('アプリの使い方',renderGuide(),async()=>{},'閉じる');
$('boardCatalog').onclick=()=>openDialog('黒板一覧',`<p class="hint">5種類の黒板です。撮影画面で次の写真の形式を選べます。</p>${renderBoardChoices(null,{selectable:false})}`,async()=>{},'閉じる');
document.addEventListener('click',event=>{
  const preview=event.target.closest('[data-preview-board]');
  if(preview&&!busy){
    const id=preview.dataset.previewBoard;
    void previewViewer.showImage({title:BOARD_TEMPLATES[id].name,caption:'黒板の見本です（入力値なし）。',trigger:preview,loadBlob:async()=>{
      await loadBoardImages();
      const canvas=document.createElement('canvas');canvas.width=1167;canvas.height=876;
      drawBoard(canvas.getContext('2d'),0,0,canvas.width,canvas.height,createBoard(id));
      return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('黒板を表示できません。')),'image/png'));
    }});return;
  }
  const choice=event.target.closest('[data-board-choice]');
  if(!choice||busy)return;
  const form=choice.dataset.boardForm?$(choice.dataset.boardForm):choice.closest('form');
  const select=form?.elements.namedItem('templateId');
  if(!select||select.value===choice.dataset.boardChoice)return;
  select.value=choice.dataset.boardChoice;
  select.dispatchEvent(new Event('change',{bubbles:true}));
});
window.addEventListener('beforeunload', event => { if (!intentionalReload&&(busy||sessionSaver.unsettled||modalEdited||pendingCapture||pendingPhoto||transferView.busy||(!project&&(initialProjectName||initialRouteName))||(!storage&&project))) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('error', event => { if (event.message) notify(`エラー：${event.message}`, true); });
window.addEventListener('unhandledrejection', event => { notify(event.reason?.message || '処理に失敗しました。', true); });

async function start() {
  updateDisabled();
  if (!window.isSecureContext || !globalThis.crypto?.randomUUID) {
    $('app').innerHTML = emptyState('HTTPSで開いてください','スマートフォンではHTTPSのURLが必要です。PCではREADMEのローカル起動手順を使ってください。');
    return;
  }
  let resume=null;
  try { await loadBoardImages(); }
  catch(error) { notify(error.message,true); }
  try {
    storage = await openStorage();
    const saved = await storage.load();
    if (saved) {
      const restored = upgradeProject(saved.project);
      project = restored; originals = saved.originals; bundleId = saved.bundleId;
      dirty = true;
      if(!saved.session)notify('前回の作業を再開しました。');
      if(saved.session){
        resume=restoreSession(saved.session);
        notify(`前回の作業を再開しました。${draftCounts()?`下書き${draftCounts()}件も復元しました。`:''}${mode==='output'?'印刷前にプレビューを作り直してください。':''}${resume.issues.length?' 一部を復元できませんでした：'+resume.issues.join(' '):''}`,resume.issues.length>0);
      }
      if(saved.sessionIssue)notify(`工事と写真を再開しました。画面・下書きは復元できませんでした：${saved.sessionIssue}`,true);
    }
    await refreshStandby();
  } catch (error) {
    storage = null; storageError = error.message;
    feedback.setStorageWarning(`${storageError} カメラ撮影は使えません。「写真から選ぶ」とZIPは使えます。再読み込みで作業が消えるため、作業ZIPに保存してください。`);
  }
  offlineManager=createOfflineManager({onChange:renderOffline});
  offlineManager.start().catch(error=>notify(`圏外の準備状況を確認できません：${error.message}`,true));
  busy = false;
  render();
  seikaLink.start();
  void startShare();
  joinFromAddress();
  if(resume){
    const {view}=resume;
    if(view.drawerPhotoId)openPhotoDrawer(view.drawerPhotoId);
    requestAnimationFrame(()=>{
      if($('targetPicker'))$('targetPicker').scrollTop=view.scroll.target;
      const list=document.querySelector('#targetPicker .target-list');if(list)list.scrollTop=view.scroll.targetList;
      if($('photoDrawerBody'))$('photoDrawerBody').scrollTop=view.scroll.drawer;
      window.scrollTo(view.scroll.x,view.scroll.y);
      document.querySelectorAll('[data-disclosure]').forEach(el=>{const saved=view.disclosures.find(([key])=>key===el.dataset.disclosure);if(saved)el.open=saved[1];});floating.sync();
      restoringSession=false;scheduleSessionSave();
    });
  }else{restoringSession=false;scheduleSessionSave();}
}
start();

let thumbnailFrame=0;
const scheduleThumbnails=()=>{if(thumbnailFrame)return;thumbnailFrame=requestAnimationFrame(()=>{thumbnailFrame=0;if(!busy)void populateThumbnails(renderToken);});};
document.addEventListener('scroll',scheduleThumbnails,{capture:true,passive:true});
window.addEventListener('resize',scheduleThumbnails,{passive:true});
window.addEventListener('unload',revokeThumbnails);
