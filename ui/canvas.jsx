import {StatusPill,OwnerFeedback} from './taskActions'
import {KnowledgeTabs} from './Knowledge'
import {ListChecks} from 'lucide-react'
import {InlineContext,InlineEditor,InlineField,recordContext,recordDoubleClick,recordHover} from './InlineEdit'
import {TaskFields} from './TaskFields'
import {TaskHierarchy} from './Hierarchy'
import {bounds} from './drawing.mjs'
import {report} from './agents.mjs'
import {Appearance} from './controls'
import {NoteLayer,useNotes,noteSpace} from './NoteLayer'
import {GripHorizontal} from 'lucide-react'
import {bindGrid} from './grid.mjs'
import {Paper} from './Paper'
import {Key} from './Key'
import {Advice} from './advice'
import {paths} from './layout.mjs'
import {BookOpen,ArrowLeftToLine,ArrowRightFromLine,ArrowLeftRight,Workflow,History,Eraser,Trash2} from 'lucide-react'
import {CopyId,family,codename} from './refs'
import {statusBoard} from './status'
import {timeline,stages} from './timeline'
import {execution} from './execution.mjs'
import {project,isGame} from './project'
import {systems} from './systems'
import checks from '../checks.json'
import {Presence,Owner} from './presence'
import {CompletionContext,CompletionMarks} from './completion'
import React,{useRef,useState,useEffect} from 'react'
import {Board} from './Board'
import {sceneItems} from './drawing.mjs'
import {Symbols} from './art'
import {board,trace,network,playbook,linked} from './scene'
import {areas,Pill} from './graph'
import {Check,Pencil,X,Minus,Plus,Maximize,Globe,Network} from 'lucide-react'
import {loadEdits,saveEdits,reposition} from "./edits"
const cameraAnimations=new WeakMap()
function stopCamera(api){const frame=cameraAnimations.get(api);if(frame!=null)cancelAnimationFrame(frame);cameraAnimations.delete(api)}
function moveCamera(api,target){
 stopCamera(api)
 if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){api.updateScene({appState:target});return}
 const s=api.getAppState(),from=s.zoom.value,to=target.zoom.value,start=performance.now()
 const cx=s.width/(2*from)-s.scrollX,cy=s.height/(2*from)-s.scrollY,tx=s.width/(2*to)-target.scrollX,ty=s.height/(2*to)-target.scrollY
 const frame=now=>{
  const t=Math.min(1,(now-start)/240),ease=1-Math.pow(1-t,3),z=from*Math.pow(to/from,ease)
  api.updateScene({appState:{zoom:{value:z},scrollX:s.width/(2*z)-cx-(tx-cx)*ease,scrollY:s.height/(2*z)-cy-(ty-cy)*ease}})
  if(t<1)cameraAnimations.set(api,requestAnimationFrame(frame));else cameraAnimations.delete(api)
 }
 cameraAnimations.set(api,requestAnimationFrame(frame))
}
// The task grid starts below a screen-space heading, even when the drawing is zoomed out.
function categoryInset(scale){
 const font=Math.min(40,Math.max(15,Math.round(40*scale)))
 return Math.ceil(3*font*1.16)+2*Math.max(5,font*.28)+24
}

function DependencyTitles({api,scene}){
 const [,refresh]=useState(0)
 React.useLayoutEffect(()=>{
  if(!api)return
  const render=()=>refresh(n=>n+1)
  const stop=api.onScrollChange(render),change=api.onChange(render)
  render();return ()=>{stop();change()}
 },[api,scene])
 if(!api)return null
 const state=api.getAppState(),z=state.zoom.value
 return <div className="dependencyTitles" aria-label="Dependency categories">
  {(scene.current?.categories||[]).map(c=>{
   const distant=z<.14,left=(c.x+state.scrollX)*z,width=Math.max(24,(c.width-82)*z),top=((c.y??125)+state.scrollY)*z-(distant?4:10)
   if(left+width<0||left>state.width||top<0||top>state.height+60)return null
   const fontSize=distant?11:Math.min(width<100?13:40,Math.max(15,Math.round(40*z)))
   let heading=width<140?c.name.replace(/^Dependency layer /,'Layer '):c.name
   if(width<100&&heading.length>Math.floor(width/fontSize*3)){
    const words=heading.split(/\s+/).filter(word=>!['and','of','the','with'].includes(word.toLowerCase())&&word.length<=Math.max(4,Math.floor(width/(fontSize*.53))))
    if(words.length)heading=[...new Set([words[0],words.at(-1)])].join(' ')
   }
   heading=heading.charAt(0).toUpperCase()+heading.slice(1)
   const focus=()=>{
    const fitWidth=Math.min(1.15,(state.width-36)/c.width)
    const next=Math.max(.025,Math.min(fitWidth,(state.height-categoryInset(fitWidth)-15)/c.height))
    moveCamera(api,{zoom:{value:next},scrollX:(state.width/next-c.width)/2-c.x,scrollY:categoryInset(next)/next-c.y})
   }
   return <div className={'dependencyTitle'+(distant?' distantTitle':'')} key={c.x+'-'+c.y} title={'Focus '+c.name+' · '+c.count+' tasks'} role="button" tabIndex={0} onClick={focus} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();focus()}}} data-phase={(c.index-1)%4} style={{left,width,top,'--category-font':fontSize+'px'}}><div className="dependencyHeading"><strong>{String(c.index).padStart(2,'0')} · {heading}</strong>{width>230&&<small>{c.count} tasks</small>}</div><div className="dependencyRule"/></div>
  })}
 </div>
}
function DependencyFamilies({api,scene,select}){
 const [,refresh]=useState(0)
 React.useLayoutEffect(()=>{
  if(!api)return
  const render=()=>refresh(n=>n+1),scroll=api.onScrollChange(render),change=api.onChange(render)
  render();return()=>{scroll();change()}
 },[api,scene])
 if(!api)return null
 const state=api.getAppState(),z=state.zoom.value
 return <div className="dependencyFamilies" aria-label="Main task groups">
  {(scene.current?.families||[]).map(f=>{
   const left=(f.x+state.scrollX)*z,top=(f.y+state.scrollY)*z,width=f.width*z,height=65*z
   if(left+width<0||left>state.width||top+height<0||top>state.height)return null
   const compact=height<31,small=width<100,readable=height>=10&&width>=35,progress=f.progress
   function focus(){
    const next=Math.max(.025,Math.min(1.15,(state.width-60)/f.width,(state.height-70)/f.height))
    moveCamera(api,{zoom:{value:next},scrollX:(state.width/next-f.width)/2-f.x,scrollY:35/next-f.y})
    select(f.id)
   }
   const label=`Focus ${f.id} · ${f.title}${progress?' · '+progress.done+'/'+progress.total+' accepted':''}`
   return <button key={f.id+'-'+f.y} className={'dependencyFamily'+(compact?' compactFamily':'')} title={label} aria-label={label} onClick={focus} style={{left,top,width,height,'--family-meta':Math.max(8,14*z)+'px','--family-title':Math.max(9,21*z)+'px'}}>
    {readable&&<>{!compact&&<small>MAIN TASK · {f.id}{progress?' · '+progress.done+'/'+progress.total:''}</small>}<strong>{compact&&small?f.id:f.title}</strong></>}
   </button>
  })}
 </div>
}
export default function Canvas({notes,milestones,spot,stamp,tasks,plan=tasks,db,focus,F,open,latest,seq,events}){
const mode=React.useContext(Appearance)
const completedBy=React.useContext(CompletionContext)
const located=useRef()
const inline=React.useContext(InlineContext),inlineKey=React.useId()
const [titleInk,setTitleInk]=useState(null)
const inkActive=inline.request?.key===inlineKey
const hoveredTask=useRef(null)
async function editTitle(target){
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 const task=db[target.id]
 if(!task||!api)return
 const candidates=api.getSceneElements().filter(p=>p.type==='text'&&p.groupIds?.includes(target.group))
 const title=candidates.find(p=>p.text===task.title)||candidates.find(p=>task.title.startsWith(p.text.split('\n')[0].replace(/…$/, '')))||candidates.find(p=>p.text===task.codename)||candidates.find(p=>p.text!==task.id)
 if(!title)return
 dismiss()
 setTitleInk({id:target.id,element:title,target})
 inline.begin(inlineKey,task,'title')
}
useEffect(()=>{
 const f=e=>{
  if(e.key==='F2'&&!e.defaultPrevented&&!window.atlasHoveredField?.isConnected&&hoveredTask.current?.id&&!edit&&!document.querySelector('dialog[open]')){
   e.preventDefault();void editTitle(hoveredTask.current)
  }
 }
 window.addEventListener('keydown',f)
 return ()=>window.removeEventListener('keydown',f)
})
const [api,A]=useState(null),[hover,H]=useState(''),bank=useRef(),ref=useRef(),scene=useRef(),down=useRef(),last=useRef()
const [error,ErrorText]=useState(''),[follow,Follow]=useState(false),seen=useRef(latest?.seq)
const [edit,Edit]=useState(false),[saved,Saved]=useState(''),layout=useRef(null),dirty=useRef(false)
const [selected,Select]=useState(null),[filter,Filter]=useState('both'),[options,Options]=useState(null)
React.useLayoutEffect(()=>bindGrid(api,ref.current),[api])
function clear(){Select(null);Filter('both');Options(null);dismiss()}
function choose(t){Select(t);Filter('both');Options(null);dismiss()}
function flush(){
 if(!layout.current||!api||!dirty.current)return true
 try{saveEdits(layout.current,api);dirty.current=false;Saved('Saved on this device');return true}
 catch{Saved('Save failed. Keep this view open.');return false}
}
async function toggleEdit(){
 if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
 dismiss()
 if(edit)api.finishText()
 if(edit&&!flush())return
 Follow(false);Edit(!edit);Saved('')
}
useEffect(()=>{
 if(!edit||!api)return
 window.atlasEditing=true
 const change=api.onChange((els,s)=>{
 if(s.editingTextElement||s.draggingElement)return
 dirty.current=true
 })
 const timer=setInterval(()=>{if(!api.getAppState().editingTextElement)flush()},1000)
 window.addEventListener('beforeunload',flush)
 return()=>{change();clearInterval(timer);flush();window.atlasEditing=false;window.removeEventListener('beforeunload',flush)}
},[api,edit])
const pending=useRef(null), timer=useRef(null)
function dismiss(){clearTimeout(timer.current);pending.current=null;H(null)}
useEffect(()=>{if(page.current)page.current.scrollTop=0;clear();const esc=e=>{if(e.key==='Escape'&&!window.atlasInlineDraft)clear()}
window.addEventListener('keydown',esc)
return()=>{clearTimeout(timer.current);window.removeEventListener('keydown',esc)}},[focus])

function preview(t,pin=false){
 if(!pin&&(hover?.pin||selected||options))return
 if(t?.pick){
 if(pending.current===t.pick&&!pin)return
 dismiss();pending.current=t.pick
 const pick=()=>name==='browse'?Link(t.pick):Study(t.pick)
 if(pin)pick();else timer.current=setTimeout(pick,145)
 return
 }
 if(!t?.id){if(pending.current||hover)dismiss();return}
 if(!pin&&stack.notes.some(n=>n.id===t.id)){dismiss();return}
 if(!pin&&pending.current==="hover:"+t.id)return
 clearTimeout(timer.current);pending.current="hover:"+t.id
 const s=api.getAppState(),v=s.zoom.value,x=(t.x+t.w/2+s.scrollX)*v,y=(t.y+t.h/2+s.scrollY)*v
 const obj={id:t.id,pin,x,y}
 if(pin){dismiss();stack.pin(obj)}else{H(null);timer.current=setTimeout(()=>H(obj),290)}
}
const [density,setDensity]=useState(0),page=useRef(),pendingLink=useRef(null)
 const [link,Link]=useState(''),[study,Study]=useState('')
const name=['links','status','browse'].includes(focus)?focus:focus==='engineering'||focus==='links'||db[focus]||tasks.some(t=>t.area===focus)?focus:'world'
useEffect(()=>{
 if(!api||name!=='links')return
 const update=()=>{const z=api.getAppState().zoom.value;setDensity(z>=.68?0:z>=.30?1:2)}
 const stop=api.onScrollChange(update)
 update();return stop
},[api,name])
const stack=useNotes(name,ref)
const fit=(all=false,offset=0)=>{dismiss();if(!scene.current||!api||!ref.current)return
let {width:w,height:h,anchors}=scene.current,{clientWidth:W,clientHeight:Y}=ref.current,z=Math.min((W-42)/w,(name==='world'&&h>900)&&!all?1.25:(Y-32)/h,1.5)
if(name==='links'&&all){
 const limit=Math.min((W-30)/w,1.2)
 z=Math.max(.025,Math.min(limit,(Y-categoryInset(limit)-8)/(h-125)))
 moveCamera(api,{zoom:{value:z},scrollX:(W/z-w)/2,scrollY:Math.max(categoryInset(z)/z-125,(Y/z-h)/2)});return}
stopCamera(api)
if(anchors){z=Math.max(name==="world"?.91:.78,Math.min(1.15,(Y-28)/h))
 api.updateScene({appState:{zoom:{value:z},scrollX:24/z,scrollY:Math.max(15/z,(Y/z-h)/2)}});return}
z=name==='status'?Math.max(.74,Math.min(1.17,(W-44)/w)):Math.max(.1,z)
api.updateScene({appState:{zoom:{value:z},scrollX:(W/z-w)/2,scrollY:name==='status'?Math.max(18/z,(Y/z-h)/2):(name==='world'&&h>900)&&!all?15/z-offset:(Y/z-h)/2}})}
useEffect(()=>{if(!api)return
if(edit)return;let live=true;ErrorText('');async function draw(){let m=name==='status'?statusBoard(plan,events,bank.current):name==='world'?timeline(plan,bank.current,edit,notes,isGame&&!milestones.length&&!plan.some(t=>t.parent_id)?null:execution(plan,milestones).groups):name==='engineering'?playbook(tasks,bank.current,study):name==='links'?systems(tasks,filter,density,edit?null:selected?.id||hover?.id,milestones,bank.current,completedBy):name==='browse'?network(tasks,bank.current,link):db[name]?trace(tasks,bank.current,db[name]):board(tasks,bank.current,name,latest?.task_id)
if(!live)return;scene.current=m
if(mode==='plain')for(const p of m.pieces){
 if(p.type==='text')p.fontFamily=2
 if(p.type==='arrow'&&p.roughness)p.points=[p.points[0],p.points.at(-1)]
 if(name==='status'&&((p.type==='line'&&p.strokeWidth===10)||p.angle))p.strokeColor=p.backgroundColor='transparent'
 p.roughness=0
}
const base=sceneItems(m.pieces)
layout.current=loadEdits((isGame?'':project+':')+name+(name==='links'?'-graph-0':name==='browse'?'-'+link:name==='engineering'?'-'+study:''),base)
const elements=layout.current.elements
reposition(m,layout.current)
if(api.history&&last.current!==name)api.history.clear()
const publish=()=>api.updateScene({elements,appState:{viewBackgroundColor:'transparent'}})
publish()
if(last.current!==name){
 fit()
 if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
  for(const content of ref.current?.querySelectorAll('.atlasCanvas,.paperOverlay,.dependencyTitles,.actorMarks,.completionMarks')||[]){
   content.animate([{opacity:.6},{opacity:1}],{duration:180,easing:'cubic-bezier(.2,.75,.25,1)'})
  }
 }
}
if(spot&&located.current!==stamp){
 const t=m.targets.find(t=>t.id===spot&&t.w>0)
 if(t){
  const s=api.getAppState(),z=Math.min(1.2,(s.width-56)/t.w)
  api.updateScene({appState:{zoom:{value:z},scrollX:s.width/(2*z)-t.x-t.w/2,scrollY:s.height/(2*z)-t.y-t.h/2}})
  located.current=stamp
 }
}
if(name==='links'&&pendingLink.current&&m.loc?.[pendingLink.current]){const p=m.loc[pendingLink.current];api.updateScene({appState:{scrollX:Math.min(18,ref.current.clientWidth/api.getAppState().zoom.value/2-p.x-106)}});Select({id:pendingLink.current,x:44,y:66});pendingLink.current=null}
last.current=name}
draw().catch(e=>{if(live)ErrorText('Layout unavailable. '+e.message)})
return()=>{live=false}
},[api,mode,tasks,plan,notes,milestones,name,edit,spot,stamp,link,study,density,selected?.id,filter,name==='links'?hover?.id:null,completedBy])
useEffect(()=>{if(!api)return;const box=ref.current;let w=box.clientWidth,h=box.clientHeight
 const obs=new ResizeObserver(()=>{if(w===box.clientWidth&&h===box.clientHeight)return;w=box.clientWidth;h=box.clientHeight;if(!spot&&!edit)fit()})
 obs.observe(box);return()=>obs.disconnect()},[api,name,spot,edit])
useEffect(()=>{if(latest&&seen.current!==latest.seq){seen.current=latest.seq;if(follow)F(latest.task_id)}},[latest?.seq,follow])
useEffect(()=>{
 if(!api)return
 const surface=ref.current
 let right=false,rolled=false,pan=null
 function movePan(e){
   if(!pan||pan.id!==e.pointerId)return
   e.preventDefault();e.stopPropagation()
   api.updateScene({appState:{scrollX:pan.x+e.clientX/pan.z,scrollY:pan.y+e.clientY/pan.z}})
 }
 function endPan(e){
   if(!pan||e.pointerId!=null&&pan.id!==e.pointerId)return
   if(surface.hasPointerCapture(pan.id))surface.releasePointerCapture(pan.id)
   pan=null;delete surface.dataset.pan
 }
 const preventMiddle=e=>{if(e.button===1)e.preventDefault()}
 surface.addEventListener('pointermove',movePan,true)
 surface.addEventListener('pointercancel',endPan,true)
 surface.addEventListener('lostpointercapture',endPan,true)
 surface.addEventListener('auxclick',preventMiddle,true)
 function press(e){
 stopCamera(api)
 if(e.target.closest?.('.passNote,[data-inline-edit]'))return
 if(e.button===1){
 const s=api.getAppState(),z=s.zoom.value
 pan={id:e.pointerId,z,x:s.scrollX-e.clientX/z,y:s.scrollY-e.clientY/z}
 surface.setPointerCapture(e.pointerId);surface.dataset.pan='true'
 dismiss();e.stopPropagation();e.preventDefault();return
 }
 if(e.button===2){right=true;rolled=false;surface.dataset.right='1';e.stopPropagation();e.preventDefault();dismiss()}}
 function release(e){endPan(e);if(right&&!rolled&&e.button===2&&!edit){
 const t=hit(e);if(t?.id){choose(t);const box=surface.getBoundingClientRect();Options({x:e.clientX-box.left,y:e.clientY-box.top})}}
 if(e.button===2||e.type==='blur'){right=false;surface.dataset.right=''}}
 function wheel(e){
 stopCamera(api)
 if(e.target.closest?.('[data-inline-edit]'))return
 if(!(right||(e.buttons&2))){
 if(!edit&&!e.ctrlKey&&scene.current?.anchors){
 e.preventDefault();e.stopPropagation();dismiss()
 const s=api.getAppState(),z=s.zoom.value,dx=e.deltaX||e.deltaY,dy=((name==='links'||scene.current.wrapped)&&scene.current.height*z>s.height)?!e.deltaX&&!e.shiftKey&&!e.altKey:e.shiftKey||e.altKey
 const move=(e.deltaMode===1?28:1)*dx/z
 const clamp=(a,size,span)=>Math.min(24/z,Math.max(Math.min(24/z,(size-24)/z-span),a))
 api.updateScene({appState:dy?{scrollY:clamp(s.scrollY-move,s.height,scene.current.height)}:{scrollX:clamp(s.scrollX-move,s.width,scene.current.width)}})}
 return
 }
 rolled=true;e.preventDefault();e.stopPropagation();dismiss()
 const s=api.getAppState(),z=s.zoom.value
 const dz=e.deltaY*(e.deltaMode===1?20:e.deltaMode===2?100:1)
 const next=Math.max(scene.current?.loc ? .025 : .1,Math.min(5,z*Math.exp(-Math.min(240,Math.max(-240,dz))*.0019)))
 const box=surface.getBoundingClientRect()
 const x=s.scrollX+(e.clientX-box.left)*(1/next-1/z),y=s.scrollY+(e.clientY-box.top)*(1/next-1/z)
 api.updateScene({appState:zoomState(next,x,y,s)})
 }
 const menu=e=>{if(e.target.closest?.('.passNote,[data-inline-edit]'))return;e.preventDefault();e.stopPropagation()}
 surface.addEventListener('pointerdown',press,true)
 surface.addEventListener('contextmenu',menu,true)
 surface.addEventListener('wheel',wheel,{capture:true,passive:false})
 window.addEventListener('pointerup',release,true)
 window.addEventListener('blur',release)
 return()=>{stopCamera(api);endPan({});surface.removeEventListener('pointermove',movePan,true);surface.removeEventListener('pointercancel',endPan,true);surface.removeEventListener('lostpointercapture',endPan,true);surface.removeEventListener('auxclick',preventMiddle,true);surface.removeEventListener('wheel',wheel,true);surface.removeEventListener('pointerdown',press,true);surface.removeEventListener('contextmenu',menu,true);window.removeEventListener('pointerup',release,true);window.removeEventListener('blur',release)}
},[api,edit,name])
function hit(e){if(e.target.closest?.('.passNote,.atlasCanvasEdit')||edit||!api||!scene.current)return;let r=ref.current.getBoundingClientRect(),s=api.getAppState(),x=(e.clientX-r.left)/s.zoom.value-s.scrollX,y=(e.clientY-r.top)/s.zoom.value-s.scrollY
return scene.current.targets.find(t=>x>=t.x&&x<=t.x+t.w&&y>=t.y&&y<=t.y+t.h)}
function zoomState(z,x,y,s){
 if(['links','world'].includes(name)&&scene.current){
  const {width,height}=scene.current
  const constrain=(v,span,viewport)=>span*z<=viewport-24?(viewport/z-span)/2:Math.min(12/z,Math.max((viewport-12)/z-span,v))
  x=constrain(x,width,s.width);y=constrain(y,height,s.height)
 }
 return {zoom:{value:z},scrollX:x,scrollY:y}
}
function zoom(f){stopCamera(api);dismiss();let s=api.getAppState(),v=s.zoom.value,n=Math.min(5,Math.max(name==='links'?.025:.1,v*f));api.updateScene({appState:zoomState(n,s.scrollX+s.width/2*(1/n-1/v),s.scrollY+s.height/2*(1/n-1/v),s)})}
return <div className="canvasWrap" ref={page}>
<Symbols tasks={tasks} bank={bank}/>
<div className="mapbar"><button className="editToggle" disabled={!api} onClick={toggleEdit}>{edit?<><Check size={17}/> Done</>:<><Pencil size={16}/> Edit</>}</button>{edit?<span>Drag to move · T text · P pen · Ctrl Z undo　{saved}</span>:<><button className={name==='status'?'pinned':''} onClick={()=>F('status')}>Status · {plan.filter(t=>['blocked','testing','human_review','review'].includes(t.status)).length}</button>
<button className={name!=='links'&&name!=='status'?'pinned':''} onClick={()=>{if(name==='world'){page.current.scrollTop=0;fit()}else F('world')}}><Globe size={17}/>Build sequence</button>
<button className={name==='links'?'pinned':''} onClick={()=>F('links')}><Network size={17}/>Dependencies</button>
<KnowledgeTabs {...{focus,F}}/>

{db[name]&&<button onClick={()=>open(name)}><BookOpen size={16}/>Task details</button>}<button aria-label="Zoom out" onClick={()=>zoom(.8)}><Minus size={17}/></button><button aria-label="Zoom in" onClick={()=>zoom(1.25)}><Plus size={17}/></button><button onClick={()=>fit(name==='links')}><Maximize size={16}/> {name==='links'?'Fit all':'Reset'}</button></>}</div>

{!edit&&['world','links'].includes(name)&&<Key hierarchy={tasks.some(t=>t.parent_id)}/>}
<div  className={'surface '+(edit?'editing':'')} ref={ref} onPointerLeave={()=>{hoveredTask.current=null;if(!hover?.pin)dismiss()}} onWheelCapture={()=>dismiss()} onPointerDownCapture={e=>down.current=[e.clientX,e.clientY]} onPointerMoveCapture={e=>{if(inkActive||e.target.closest?.('.atlasCanvasEdit,.passNote'))return;if(!e.buttons){const target=hit(e);hoveredTask.current=target;preview(target)}else dismiss()}} onPointerUpCapture={e=>{if(e.target.closest?.('.passNote,.atlasCanvasEdit')||edit||!down.current||e.button||Math.hypot(e.clientX-down.current[0],e.clientY-down.current[1])>5)return;let t=hit(e);if(t?.region!=null){api.updateScene({appState:{scrollX:25-t.region,scrollY:14,zoom:{value:1}}});return}if(t?.pick){preview(t,true);return}if(t?.id&&name==='links'){if(selected?.id===t.id)clear();else choose(t);return}if(t?.id){if(hover?.pin&&hover.id===t.id)dismiss();else preview(t,true)}else{clear();if(t?.area)F(t.area)}}}>
<Board ready={A} edit={edit} plain={mode==="plain"}/>
{name==='links'&&!edit&&<><DependencyTitles api={api} scene={scene}/><DependencyFamilies api={api} scene={scene} select={id=>{const t=scene.current?.targets.find(t=>t.id===id);if(t)choose(t)}}/></>}
{inkActive&&titleInk&&api&&db[titleInk.id]&&<CanvasTitleEditor api={api} item={titleInk} task={db[titleInk.id]}/>}
{!edit&&name==='world'&&<Paper api={api} scene={scene}/>}{!edit&&<Presence {...{tasks,scene,api,name}}/>}{!edit&&name==='links'&&<CompletionMarks scene={scene} api={api}/>}</div>

{!edit&&api&&stack.notes.length>0&&<NoteLayer {...stack} notes={stack.notes.filter(n=>db[n.id])} api={api} scene={scene} surface={ref} selection={selected?.id} render={(n,grip,raise,close,i)=>db[n.id]&&<Info {...{hover:n,db,F,open,dismiss:close,rect:ref.current,locate:id=>{pendingLink.current=id;F('links')},name,grip,raise,i}}/>}/>}
{selected&&!edit&&db[selected.id]&&<Selection {...{tasks,t:db[selected.id],clear,filter,Filter,options,Options,open,name,locate:()=>{pendingLink.current=selected.id;F('links')},details:()=>{Options(null);stack.pin({id:selected.id,x:18,y:76,pin:true})},changeStatus:()=>{Options(null);inline.requestStatus(db[selected.id])},deleteTask:()=>{Options(null);inline.requestDelete(db[selected.id])},editLabel:()=>{const target=scene.current?.targets.find(t=>t.id===selected.id);Options(null);if(target)void editTitle(target)}}}/>}
{hover&&db[hover.id]&&<Info {...{hover,db,F,open,dismiss,rect:ref.current,locate:id=>{pendingLink.current=id;F('links')},name}}/>}
{!edit&&<div className="feed"><button className={follow?'pinned':''} aria-pressed={follow} onClick={()=>Follow(!follow)}>{follow?'Following':'Follow live'}</button><button style={{minWidth:0}} title={report(latest?.reason).step} onClick={()=>latest&&F(latest.task_id)}><span style={{overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}}>{error|| (latest?latest.task_id+'　'+new Date(latest.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'No updates')}</span></button></div>}
</div>}

function CanvasTitleEditor({api,item,task}){
 const [version,update]=useState(0)
 useEffect(()=>{
  const repaint=()=>update(v=>v+1)
  const a=api.onScrollChange(repaint),b=api.onChange(repaint)
  api.updateScene({appState:{inlineHidden:item.element.id}})
  return ()=>{a();b();api.updateScene({appState:{inlineHidden:null}})}
 },[api,item.element.id])
 const s=api.getAppState(),z=s.zoom.value
 const element=api.getSceneElements().find(p=>p.id===item.element.id)||item.element
 const [x,y,w]=bounds(element)
 const width=Math.max(70,Math.min((item.target.x+item.target.w-x-12)*z,s.width-(x+s.scrollX)*z-8))
 const editHeight=Math.max(element.fontSize*1.25,(item.target.y+item.target.h-y-26))*z
 return <div className="atlasCanvasEdit" style={{left:(x+s.scrollX)*z,top:(y+s.scrollY)*z,width,'--edit-height':editHeight+'px',fontSize:Math.max(10,element.fontSize*z),fontFamily:element.fontFamily===2?'Arial':'Architects Daughter',color:element.strokeColor}}>
 <InlineEditor task={task} field="title"/>
 </div>
}

function Info({hover,db,F,open,dismiss,rect,locate,name,grip,raise,i}){
const inlineSession=React.useContext(InlineContext)
const t=db[hover.id],w=Math.min(410,rect.clientWidth-24),right=hover.x<rect.clientWidth/2
const left=Math.max(12,Math.min(rect.clientWidth-w-12,right?hover.x+90:hover.x-w-90))
const height=noteSpace(rect).clientHeight
const top=rect.offsetTop+Math.max(10,Math.min(hover.y-110,height-470))
const style=hover.pin?{left:hover.x,top:hover.y,zIndex:i+1,'--pen':hover.color}:{left,top,width:w,maxHeight:Math.max(0,height+rect.offsetTop-top-10)}
return <div style={style} data-task={t.id} aria-label={t.title} onPointerDownCapture={raise} className={'peek '+(hover.pin?'held':'')} role={hover.pin?'region':'tooltip'}>
<div className="top" {...grip}>{grip&&<GripHorizontal size={17}/>}{hover.pin?<StatusPill task={t} db={db}/>:<Pill task={t} db={db}/>}<small>{family(t.id)} · <Owner task={t}/></small>{hover.pin&&<button onClick={async e=>{if(e.currentTarget.closest('.peek').querySelector('[data-inline-edit]')){if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return}dismiss()}} aria-label="Close preview"><X size={17}/></button>}</div>
<div className="noteBody" onContextMenu={recordContext} onDoubleClick={recordDoubleClick} onPointerMove={recordHover} onPointerLeave={()=>{window.atlasHoveredField=null}} title={hover.pin?'Right-click text to edit':undefined}><InlineField as="h3" task={t} field="title"/>
<TaskHierarchy task={t} db={db} open={open} compact={!hover.pin}/><TaskFields task={t} editable={hover.pin} requirements={t.dependencies.length>0&&<p><b>Needs:</b> {t.dependencies.map(k=>db[k].title).join(' · ')}</p>}/>
{hover.pin&&<OwnerFeedback task={t}/>}
{name==='links'&&<p><b>Unlocks:</b> {Object.values(db).filter(a=>a.dependencies.includes(t.id)).map(a=>a.title).join(' · ')||'No recorded dependents'}</p>}</div>{hover.pin?<div className="noteActions">{name!=='links'&&<button onClick={()=>{dismiss();locate(t.id)}}><Workflow size={16}/>Dependencies</button>}<button onClick={()=>{dismiss();F(t.id)}}><Network size={16}/>Connections</button><button onClick={()=>open(t.id)}><History size={16}/>History</button><CopyId id={t.id}/></div>:<div className="top"><code>{t.id}</code><span>Click to keep open</span></div>}
</div>}

function Selection({t,tasks,filter,Filter,options,Options,clear,open,details,name,locate,editLabel,deleteTask,changeStatus}){
 const {before,after}=paths(tasks,t.id)
 function side(dir){Filter(filter===dir?'both':dir);Options(null)}
 return <><div className="pathBar"><button onClick={clear} aria-label="Clear path">×</button><b>{t.title}</b><CopyId id={t.id}/>
 {name==='links'?<><button aria-pressed={filter==='before'} style={{color:'#2159c5'}} onClick={()=>side('before')}><ArrowLeftToLine size={16}/>{before.size} required</button>
 <button aria-pressed={filter==='after'} style={{color:'#047d59'}} onClick={()=>side('after')}><ArrowRightFromLine size={16}/>{after.size} downstream</button></>:<button onClick={locate}><Workflow size={17}/>Show dependencies</button>}
 <button onClick={details}>Details</button></div>
 {options&&<div className="nodeMenu" style={{left:'clamp(8px,'+options.x+'px,100% - 292px)',top:'clamp(55px,'+(options.y+47)+'px,100% - 332px)'}}>
 <strong>{family(t.id)} / {(t.codename??codename(t.id))||t.title}</strong><button onClick={editLabel}><Pencil size={16}/>Edit task title</button><button onClick={changeStatus}><ListChecks size={16}/>Change status</button><button onClick={details}><BookOpen size={17}/>Read task details</button>
 {name==='links'?<><button onClick={()=>side('before')}><ArrowLeftToLine size={17}/>What must happen first</button><button onClick={()=>side('after')}><ArrowRightFromLine size={17}/>What this unlocks</button><button onClick={()=>side('both')}><ArrowLeftRight size={17}/>Both directions</button></>:<button onClick={locate}><Workflow size={17}/>Show dependencies</button>}
 <button onClick={()=>open(t.id)}><History size={17}/>Evidence and history</button><button className="menuDelete" onClick={deleteTask}><Trash2 size={16}/>Delete task</button>
 <button onClick={clear}><Eraser size={17}/>Clear selection</button><CopyId id={t.id}/></div>}</>
}
