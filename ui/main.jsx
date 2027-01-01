import {ShareProject} from "./ShareProject"
import {Research,ResearchLinks} from './Research'
import Knowledge from './Knowledge'
import {partition,isResearch} from './research.mjs'
import {FlaskConical} from 'lucide-react'
import {useStartup} from './startup'
import {StatusPill,OwnerFeedback,TaskStatusEditor,OwnerFeedbackEditor} from './taskActions'
import {useTaskClick} from './EditRecord'
import {InlineContext,InlineField,recordContext,recordDoubleClick,recordHover} from './InlineEdit'
import {completeRecord} from './editData'
import {TaskFields} from './TaskFields'
import {useEditHistory} from './editHistory'
import {CommandPalette} from './CommandPalette'
import {DeleteTask} from './DeleteTask'
import {TaskHierarchy,TaskTree} from './Hierarchy'
import {Notifications,NotificationSettings,useNotificationPreferences} from './notifications'
import './hierarchy.css'
import atlasMark from './atlas-mark.png'
import './inlineEdit.css'
import {Reports,Team} from './presence'
import {Journal,WorkNotes} from './WorkNotes'
import {Owner} from './presence'
import './roster.css'
import {Appearance,Settings,useAppearance,pageName} from './controls'
import {Brief} from './brief'
import {IconRegistry,DepartmentMark} from './iconBank'
import {Advice} from './advice'
import {Recent,Snapshot} from './recent'
import {CopyId,normalize,family,codename} from './refs'
import {project,isGame,endpoint,ProjectSwitch,agentName,switchProject,enteringProject} from './project'
import checks from '../checks.json'
import React,{useState as state,useEffect as effect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {BookOpen,Radio,WifiOff,Pin,RefreshCw,Mountain,ChevronRight,ChevronLeft,ArrowUpRight,ArrowRight,Search,Network,History,ListFilter,PanelsTopLeft,PenTool,PanelLeft,X,Layers,GitCommitHorizontal,FileText,Clipboard,Link2,ChevronDown,Clock3,TriangleAlert,UserRound,Minus,Square,Copy} from 'lucide-react'
import {AreaBars,Stats,Pill,meta,badges,areas,stateOf} from './graph'
import '@fontsource-variable/inter/index.css'
import './style.css'
import './board.css'
import './surface.css'
import './paper.css'
import './brief.css'
import Canvas from './canvas'
import './frame.css'
import './notebook.css'
import './controls.css'
import './fit.css'
import './motion.css'
import {Welcome,useWelcome} from './Welcome'
import {useScale,ScaleBar} from './scale'
function Detail({id,db,deleted,open,seq,close,diagram}){
const brief=db[id], [record,remember]=state(null),[failure,fail]=state(false),[retry,again]=state(0)
effect(()=>{
 if(brief.full_field_count==null){remember(null);return}
 const c=new AbortController()
 fail(false)
 completeRecord(brief,c.signal).then(t=>{if(!c.signal.aborted)remember(t)}).catch(()=>{if(!c.signal.aborted)fail(true)})
 return ()=>c.abort()
},[id,brief.revision,brief.full_field_count,retry])
const t=brief.full_field_count!=null&&record?.revision===brief.revision?record:brief
const [hist,H]=state([]),[err,E]=state(false),[more,More]=state(false)
function history(before=''){return fetch(endpoint+'&compact=1&id='+encodeURIComponent(id)+(before?'&before='+before:'')).then(r=>r.json())}
effect(()=>{let live=true;E(false);history().then(x=>{if(live){H(x);More(x.length===50)}}).catch(()=>live&&E(true));return ()=>live=false},[id,seq])
const requires=t.dependencies,unlocks=Object.keys(db).filter(k=>db[k].dependencies.includes(id))
return <main className="doc"><div className="papertext" onContextMenu={recordContext} onDoubleClick={recordDoubleClick} onPointerMove={recordHover} onPointerLeave={()=>{window.atlasHoveredField=null}}>
<div className="top"><button onClick={close}><ChevronLeft size={18}/> Back</button><label>{areas[t.area]?.[1]||t.area}　/　{family(t.id)}</label><CopyId id={t.id}/></div>
<InlineField as="h1" task={t} field="title"/><div className="flex"><StatusPill task={t} db={db}/><Owner task={t}/>　·　Revision {t.revision}</div>
<ResearchLinks task={t} db={db} deleted={deleted} open={open}/>
<TaskHierarchy task={t} db={db} open={open}/>
{t.full_field_count!=null&&(failure?<p role="alert">Could not load all fields. <button onClick={()=>again(retry+1)}>Retry</button></p>:<p>Loading fields...</p>)}
<TaskFields task={t.full_field_count!=null&&record?record:t} variant="detail" editable={t.full_field_count==null}/><OwnerFeedback task={t}/><WorkNotes hist={hist}/>{err&&<p>History unavailable</p>}{more&&<button onClick={()=>history(hist.at(-1).seq).then(x=>{H([...hist,...x]);More(x.length===50)})}>Earlier changes</button>}

{(requires.length+unlocks.length)>0&&<><div className="top"><h3>Dependencies</h3><button onClick={()=>diagram(id)}><Network size={17}/>Open in Whiteboard</button></div>
<div className="flow">{[[requires,'Before this'],[[id],'This task'],[unlocks,'Unlocks']].filter(([ids])=>ids.length).map(([ids,name],i)=><React.Fragment key={name}>{i>0&&<ArrowRight size={25}/>}<div className="branch"><label>{name}</label>{ids.map(k=><button disabled={id===k} key={k} onClick={()=>open(k)}><strong>{k}</strong><span>{db[k].title}</span></button>)}</div></React.Fragment>)}</div></>}
{t.proof&&<><h3>Test report</h3>{['normal','alternate','recovery','comparison','challenge','risks','handoff','human_approval'].map(k=>t.proof[k]&&<p key={k}><b>{k}</b>　{t.proof[k]}</p>)}</>}<h3>Evidence & references</h3>{t.evidence.map(f=><code key={f}>{f}</code>)}{!t.evidence.length&&<p>None recorded</p>}
</div></main>}
function useNativeWindow(ready){
 const [host,setHost]=state(null),bridge=window.chrome?.webview,start=useRef(null)
 effect(()=>{
  if(!bridge||!ready)return
  const receive=e=>{if(e.data?.type==='atlas:state')setHost(e.data)}
  const move=e=>{
   const point=start.current
   if(!point||!(e.buttons&1))return
   if(Math.hypot(e.clientX-point.x,e.clientY-point.y)>=4){start.current=null;bridge.postMessage('atlas:drag')}
  }
  const stop=()=>{start.current=null}
  bridge.addEventListener('message',receive)
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',stop);window.addEventListener('blur',stop)
  bridge.postMessage('atlas:state');bridge.postMessage('atlas:chrome-ready')
  return ()=>{bridge.removeEventListener('message',receive);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',stop);window.removeEventListener('blur',stop)}
 },[bridge,ready])
 const draggable=e=>host?.customChrome&&!host.nativeDrag&&!e.target.closest('button,a,input,select,textarea,[contenteditable],[role=button]')
 const drag={onPointerDown:e=>{if(e.button===0&&draggable(e))start.current={x:e.clientX,y:e.clientY}},onDoubleClick:e=>{if(draggable(e)){e.preventDefault();bridge.postMessage('atlas:maximize')}}}
 const reload=async()=>{
  if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
  if(bridge&&host)bridge.postMessage('atlas:reload');else location.reload()
 }
 return {host,bridge,drag,reload}
}
function Native({windowState}){
 const {host,bridge}=windowState
 if(!bridge||!host)return null
 const post=message=>bridge.postMessage('atlas:'+message)
 const safePost=async message=>{if(!window.atlasInlineDraft||await window.atlasInlineDraft.finish())post(message)}
 return <div className="windowDock" role="group" aria-label="Atlas window"><button className={'pinToggle'+(host.pinned?' isPinned':'')} aria-pressed={host.pinned} aria-label="Keep Atlas on top" title={host.pinned?'Unpin Atlas from the top':'Keep Atlas on top'} onClick={()=>post('toggle-pin')}><Pin size={17} strokeWidth={1.85}/></button>
 {host.customChrome&&<div className="windowControls" role="group" aria-label="Window controls">
  <button title="Minimize" aria-label="Minimize" onClick={()=>post('minimize')}><Minus size={16}/></button>
  <button title={host.maximized?'Restore':'Maximize'} aria-label={host.maximized?'Restore':'Maximize'} onClick={()=>post('maximize')}>{host.maximized?<Copy size={14}/>:<Square size={14}/>}</button>
  <button className="windowClose" title="Close" aria-label="Close window" onClick={()=>safePost('close')}><X size={18}/></button>
 </div>}</div>
}
const home={view:!isGame?'Overview':'Whiteboard',area:'',q:'',id:'',status:'',focus:'world',depth:0}
function useNav(){
const [page,Page]=state(history.state?.atlas&&history.state.project===project?{...history.state,view:history.state.view==='Excalidraw'?'Whiteboard':history.state.view}:home)
effect(()=>{
 if(history.state?.project!==project)history.replaceState({...home,atlas:true,project},'')
 const pop=e=>Page(e.state?.atlas&&e.state.project===project?{...e.state,view:e.state.view==='Excalidraw'?'Whiteboard':e.state.view}:home)
 const key=e=>{if(document.querySelector('dialog[open]')||window.atlasInlineDraft)return;if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();history.go(e.key==='ArrowLeft'?-1:1)}}
 window.addEventListener('popstate',pop);window.addEventListener('keydown',key)
 return()=>{window.removeEventListener('popstate',pop);window.removeEventListener('keydown',key)}
},[])
function route(patch,replace=false){
 const prev=history.state||home
 if(Object.keys(patch).every(k=>patch[k]===prev[k]))return
 const next={...prev,spot:'',...patch,atlas:true,depth:prev.depth+(replace?0:1),scroll:0}
 if(!replace)history.replaceState({...prev,scroll:document.querySelector('main .historyScroll,main:not(:has(.historyScroll))')?.scrollTop||0},'')
 history[replace?'replaceState':'pushState'](next,'')
 Page(next)
}
return [page,route]}
function Overview({deleted,notes,milestones,locate,scale,tasks,db,choose,filter,seq,I,diagram}){
 const holder=useRef(),stage=useRef(),box=useRef()
 React.useLayoutEffect(()=>{
 const parent=holder.current,b=box.current,frame=stage.current
 function resize(){
 const compact=parent.offsetWidth<900||parent.offsetHeight<560
 const scrollable=compact||scale>1
 parent.classList.toggle('overviewScroll',scrollable)
 const gutter=scrollable?16:0
 const W=parent.offsetWidth-gutter,H=parent.offsetHeight-gutter
 if(!W||!H)return
 const width=Math.max(compact?320:760,Math.min(1550,W-12))
 b.classList.toggle('compactOverview',width<850)
 b.classList.toggle('narrowOverview',width<560)
 if(b.style.width!==width+'px')b.style.width=width+'px'
 const height=b.offsetHeight
 const z=(compact?Math.min(1,(W-10)/width):Math.min(1.18,(W-10)/width,(H-10)/height))*scale
 frame.style.width=Math.ceil(width*z)+'px'
 frame.style.height=Math.ceil(height*z)+'px'
 b.style.transform='scale('+z+')'
 }
 let pending=0
 const schedule=()=>{if(!pending)pending=requestAnimationFrame(()=>{pending=0;resize()})}
 const o=new ResizeObserver(schedule);o.observe(parent,{box:'border-box'});o.observe(b);resize()
 return ()=>{cancelAnimationFrame(pending);o.disconnect()}
 },[scale])
 return <main className={scale>1?"overview zoomed":"overview"} ref={holder}><div className="overviewStage" ref={stage}><div className="grid adaptive" ref={box}>
 <Brief {...{notes,milestones,locate,tasks,db,open:I,diagram}}/><div className="logBand"><Recent {...{seq,db:{...db,...notes,...deleted},open:I,diagram}}/>
 </div><aside><Stats tasks={tasks} filter={filter}/><AreaBars tasks={tasks} choose={choose}/></aside>
 </div></div></main>
}
function App(){
const [inline,setInline]=state(null),[palette,setPalette]=state(false),[deletion,setDeletion]=state(null),[taskAction,setTaskAction]=state(null)
const beginInline=async(key,task,field,offset)=>{
 if(inline?.key===key&&inline.task.id===task.id)return
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 setInline({key,task,field,offset,editId:crypto.randomUUID()})
}
const continueField=(request,task,field)=>setInline({key:request.key.replace(/\.label$/,'.value'),task,field,editId:crypto.randomUUID()})
const endInline=editId=>setInline(old=>!editId||old?.editId===editId?null:old)
const refresh=()=>fetch(endpoint+'&compact=1',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Atlas is unavailable');return r.json()}).then(x=>{if(x.project===project){D(old=>old&&old.seq>x.seq?old:x);return x}}).catch(()=>{O(false);return undefined})
const editHistory=useEditHistory(refresh)
const requestDelete=async task=>{
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 const data=await refresh()
 const latest=data?.tasks.find(t=>t.id===task.id)
 if(latest)setDeletion({task:latest,dependents:data.tasks.filter(t=>t.dependencies.includes(latest.id))})
}
const requestTaskAction=async(kind,task)=>{
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 const snapshot=await refresh()
 const latest=snapshot?.tasks.find(t=>t.id===task.id)
 if(latest)setTaskAction({kind,task:latest})
}
const requestStatus=task=>requestTaskAction('status',task),requestFeedback=task=>requestTaskAction('feedback',task)
const [data,D]=state(null),[online,O]=state(false),[mini,M]=state(false)
const [page,routePage]=useNav()
const {mode:pageMode,settings,save}=useAppearance(pageName(page))
const welcome=useWelcome(settings,save)
const mode=welcome.theme||pageMode
useStartup(!!data||!!welcome.theme)
const native=useNativeWindow(!!data||!!welcome.theme)
const showPalette=async()=>{
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 setPalette(true)
}
const route=async(...args)=>{
 if(welcome.theme)return false
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 endInline()
 routePage(...args)
}
const navBack=async()=>{
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 endInline()
 history.back()
},{id,view,area,status,q,focus}=page
const zoom=useScale(pageName(page),!!data)
const {prefs:notificationPrefs,save:saveNotificationPrefs}=useNotificationPreferences()
const I=id=>id?route({id}):page.id&&(page.depth?navBack():route({id:''})),F=focus=>route({focus}),S=status=>route({status}),Q=q=>route({q})
const clickTask=useTaskClick(I)
React.useLayoutEffect(()=>{let m=document.querySelector('main .historyScroll,main:not(:has(.historyScroll))');if(m)m.scrollTop=page.scroll||0},[page,!!data])
effect(()=>{let stop=false,timer,tag=''
async function tick(){try{let r=await fetch(endpoint+'&compact=1',{cache:'no-store',headers:tag?{'If-None-Match':tag}:{},signal:AbortSignal.timeout(4000)});if(r.status!==304){if(!r.ok)throw Error();let x=await r.json();if(!x.preview&&x.project===project){D(old=>old&&old.seq>x.seq?old:x);tag=r.headers.get('etag')}}O(true)}catch{O(false)}if(!stop)timer=setTimeout(tick,1250)}
tick();return ()=>{stop=true;clearTimeout(timer)}},[])
effect(()=>{
 const f=e=>{
  if(e.key==='F2'&&!document.querySelector('dialog[open]')){
   const field=window.atlasHoveredField
   if(field?.isConnected&&!field.classList.contains('inlineFieldActive')&&e.target!==field){e.preventDefault();field.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'F2'}));return}
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
   if(document.querySelector('dialog[open]'))return
   e.preventDefault();void showPalette();return
  }
  if(document.querySelector('dialog[open]')||window.atlasInlineDraft)return
  if(e.key==='Escape'&&history.state?.id)history.back()
 }
 window.addEventListener('keydown',f);return()=>window.removeEventListener('keydown',f)
},[])
const all=React.useMemo(()=>data?.tasks.map(t=>t.effective_dependencies?{...t,dependencies:t.effective_dependencies,explicit_dependencies:t.dependencies}:t)||[],[data?.tasks])
const {production:tasks,research,plan}=React.useMemo(()=>partition(all),[all])
React.useLayoutEffect(()=>{
 if(!data||!enteringProject)return
 document.documentElement.classList.add('atlasProjectEntering')
 const timer=setTimeout(()=>document.documentElement.classList.remove('atlasProjectEntering'),320)
 return ()=>{clearTimeout(timer);document.documentElement.classList.remove('atlasProjectEntering')}
},[!!data])
if(welcome.theme)return <Appearance.Provider value={mode}><div className={'shell welcomeStage '+mode+(native.host?.customChrome?' customChrome':'')}>
 {native.host?.customChrome&&<div className="welcomeTop" {...native.drag}><Native windowState={native}/></div>}
 <Welcome {...welcome}/>
</div></Appearance.Provider>
if(!data)return <div className="projectLoading" role="status"><div><img src={atlasMark} width="30" height="30" alt=""/><span>Opening project…</span></div><ProjectSwitch/></div>
const {events,seq,notes={},deleted={},milestones=[],completed_by={}}=data,db=Object.fromEntries(all.map(t=>[t.id,t])),names=[...new Set(tasks.map(t=>t.area))],recent=events.filter(e=>e.action!=='seed')
const go=(view,area='',status='',q='')=>route({view,area,status,q,id:'',study:''},!!q&&!!page.q&&!id)
const openNotification=async alert=>{
 if(!alert?.project||!alert?.task_id||window.atlasEditing)return false
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return false
 if(alert.project===project){
  if(!db[alert.task_id])return false
  if(welcome.theme)return false
  endInline();routePage({id:alert.task_id})
  return true
 }
 // Verify both the registered project and the current task before leaving this workspace.
 try{
  const response=await fetch('/projects',{cache:'no-store',signal:AbortSignal.timeout(5000)})
  if(!response.ok||!(await response.json()).some(item=>item.id===alert.project))return false
  const target=await fetch('/data?project='+encodeURIComponent(alert.project)+'&compact=1',{cache:'no-store',signal:AbortSignal.timeout(5000)})
  if(!target.ok)return false
  const snapshot=await target.json()
  if(snapshot.project!==alert.project||!snapshot.tasks?.some(task=>task.id===alert.task_id))return false
  endInline()
  return switchProject(alert.project,{...home,atlas:true,project:alert.project,view:'Tasks',id:alert.task_id,q:alert.task_id})
 }catch{return false}
}
const choose=a=>go('Tasks',a),filter=s=>go('Tasks','',s),diagram=(focus,query='')=>route({focus,view:'Whiteboard',id:'',area:'',q:'',status:'',knowledge:{query}})
const knowledgeMode=focus==='knowledge'||focus==='architecture'
const knowledgeChange=(patch,replace)=>route({knowledge:{...page.knowledge,...patch}},replace)
const locate=task=>{
 if(window.atlasEditing)return
 if(isResearch(db[task]))return route({view:'Research',study:task,id:'',q:'',area:'',status:''})
 route({view:'Whiteboard',focus:'world',id:'',area:'',q:'',status:'',spot:task,stamp:Date.now()})
}
const needle=tasks.find(t=>t.codename&&t.codename.toLowerCase()===q.trim().toLowerCase())?.id.toLowerCase()||(isGame?normalize(q,tasks):q).trim().toLowerCase()
const exact=tasks.find(t=>t.id.toLowerCase()===needle)
const visible=exact?[exact]:tasks.filter(t=>(!area||t.area===area)&&(!status||stateOf(t,db)===status)&&[...Object.values(t),JSON.stringify(t.custom_fields||[]),family(t.id),t.codename??codename(t.id)].join(' ').toLowerCase().includes(needle))
const rows=arr=><TaskTree tasks={arr} render={(t,grouped)=>{
 const waits=t.dependencies.filter(k=>db[k]?.status!=='done')
 return <article className={'workSheet'+(grouped?' subsystemCard':'')} role="button" tabIndex={0} key={t.id} {...clickTask(t)}>
 <div className="top"><code>{t.id}</code><StatusPill task={t} db={db}/></div>
 <InlineField as="strong" task={t} field="title"/>
 <TaskHierarchy task={t} db={db} open={I} compact/>
 {grouped?<InlineField as="p" task={t} field="description"/>:<TaskFields task={t} variant="compact" requirements={waits.length>0&&<p><b>Needs:</b> {waits.map(k=>db[k]?.title||k).join(' · ')}</p>}/>}
 <small><Owner task={t}/></small>
 </article>}}/>
const nav=(v,Icon)=> <button key={v} className={!area&&v===view?'current':''} onClick={()=>v==='Whiteboard'?diagram('world'):go(v)} title={v}><Icon size={18}/><span>{v}</span></button>
return <Appearance.Provider value={mode}><InlineContext.Provider value={{request:inline,begin:beginInline,end:endInline,refresh,requestDelete,requestStatus,requestFeedback,continueField,...editHistory}}><IconRegistry.Provider value={notes["NOTE-ICONS"]?.icons||{}}><Reports {...{tasks:all,events,online,completed_by}}><div className={'shell '+mode+(mini?' mini':'')+(native.host?.customChrome?' customChrome':'')+(native.host?.nativeDrag?' nativeDrag':'')}>
<nav><div className="logo" aria-label="Atlas" {...native.drag}><img src={atlasMark} width="28" height="28" alt=""/><span>Atlas</span></div>
{nav('Overview',PanelsTopLeft)}{nav('Whiteboard',Network)}{nav('Tasks',ListFilter)}{nav('Research',FlaskConical)}{nav('History',History)}
<div className="departmentList"><label>Departments</label>{names.map(k=>{let [Icon,title]=areas[k]||[Layers,k.replace(/^\d+\s+/, '')];return <button key={k} title={title} className={area===k?'current':''} onClick={()=>choose(k)}><DepartmentMark name={k} fallback={Icon} size={17}/><span>{title}</span><small>{tasks.filter(t=>t.area===k).length}</small></button>})}
</div><footer className="sidebarUtilities"><ProjectSwitch/><Settings {...{settings,save}} onWelcome={welcome.open} onReload={native.reload} notificationSettings={<NotificationSettings prefs={notificationPrefs} save={saveNotificationPrefs}/>}/></footer></nav>
<div className="workspace" style={{"--reading":zoom.value}}><header {...native.drag}><button aria-label="Toggle sidebar" onClick={()=>M(!mini)}><PanelLeft size={18}/></button><button aria-label="Back" onClick={navBack} disabled={!page.depth}><ChevronLeft size={18}/></button><button aria-label="Forward" onClick={async()=>{if(!window.atlasInlineDraft||await window.atlasInlineDraft.finish()){endInline();history.forward()}}}><ChevronRight size={18}/></button><b className="pageTitle">{id?'Task detail':areas[area]?.[1]||area||view}</b><div className="headerSpace" aria-hidden="true"/><button type="button" className="commandTrigger" onClick={showPalette} title="Search Atlas (Ctrl+K)" aria-label="Search Atlas (Ctrl+K)"><Search size={16}/><kbd>Ctrl K</kbd></button>{(id||view!=='Whiteboard')&&<ScaleBar {...zoom}/>}<ShareProject/><Team online={online} locate={locate} open={I}/><Notifications prefs={notificationPrefs} onOpenTask={openNotification}/><Native windowState={native}/></header>
{id&&db[id]?<Detail key={id} {...{id,db,deleted,seq,open:I,close:()=>I(''),diagram}}/>:view==='Research'?<Research tasks={research} db={db} deleted={deleted} open={I} query={q} selected={page.study} change={(q,study)=>route({q,study},true)}/>:view==='Overview'?<Overview {...{deleted,notes,milestones,locate,scale:zoom.value,tasks:plan,db,choose,filter,seq,I,diagram}}/>:view==='Whiteboard'&&knowledgeMode?<Knowledge tasks={all} db={db} focus={focus} F={F} open={I} page={page.knowledge||{}} change={knowledgeChange}/>:view==='Whiteboard'?<Canvas notes={notes} milestones={milestones} spot={page.spot} stamp={page.stamp} {...{tasks:all,plan,db,focus,F,open:I,seq,events,latest:recent.find(e=>db[e.task_id])}}/>:<main key={view+area} className="notebook">
{view==='History'?<><label>Project journal</label><h1>Change history</h1><Journal {...{seq,db:{...db,...notes,...deleted},open:I,recent}}/></>
:<><label className="accent">{area?'Department':'Task index'}　/　{visible.length} {visible.length===1?'task':'tasks'}</label><h1>{areas[area]?.[1]||area||'All work'}</h1><p>{areas[area]?.[2]||'Select a task for its evidence, prerequisites, next action and history.'}</p>
<div className="filters"><button className={!status?'on':''} onClick={()=>S('')}>All</button>{Object.keys(meta).map(k=><button className={status===k?'on':''} key={k} onClick={()=>S(k)}>{React.createElement(badges[k][0],{size:15})}{meta[k][0]}</button>)}</div>{rows(visible)}{!visible.length&&<button onClick={()=>go('Tasks')}>Clear filters</button>}</>}
</main>}</div></div></Reports></IconRegistry.Provider>
 {taskAction?.kind==='status'&&<TaskStatusEditor key={taskAction.task.id} task={taskAction.task} db={db} refresh={refresh} close={()=>setTaskAction(null)}/>} {taskAction?.kind==='feedback'&&<OwnerFeedbackEditor key={taskAction.task.id} task={taskAction.task} refresh={refresh} close={()=>setTaskAction(null)}/>} {deletion&&<DeleteTask {...deletion} refresh={refresh} close={()=>setDeletion(null)} after={removed=>{if(id===removed)go(isResearch(deletion.task)?'Research':'Tasks')}}/>}{palette&&<CommandPalette {...{tasks:all,names,go,diagram,openTask:I,close:()=>setPalette(false)}}/>}{editHistory.notice&&<div className="editNotice" role="status">{editHistory.notice}</div>}</InlineContext.Provider></Appearance.Provider>}
createRoot(document.getElementById('root')).render(<App/>)
