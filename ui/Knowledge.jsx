import React,{useState,useEffect,useRef,useMemo,useLayoutEffect} from 'react'
import {Pencil,Globe,Network,BookOpen,FolderTree,Plus,Minus,Maximize,ChevronRight,Search,Check,Diamond,CircleDashed,History,TriangleAlert,X,ArrowUpRight,Link2,FileText,LockKeyhole} from 'lucide-react'
import {project,endpoint} from './project'
import {isResearch,parseLinks} from './research.mjs'
import './knowledge.css'
import {Board} from './Board'
import {loadEdits,saveEdits} from './edits'
import SystemDiagram,{diagramsFor} from './SystemDiagram'

const states={
 selected:[Check,'Selected','#b7ebcf'], proposed:[Diamond,'Proposed','#ffe798'],
 open:[CircleDashed,'Open','#e2e9f4'], superseded:[History,'Superseded','#e5e5e2'],
 review:[TriangleAlert,'Needs review','#ffd5be'], reviewed:[Check,'Reviewed','#decffa'],
 stale:[TriangleAlert,'Stale','#ffcac3'], reference:[FileText,'Reference','#e6e4ff']
}
function status(e){return e.state!=='superseded'&&e.issues.length?'stale':e.state}
function Mark({name}){
 const [Icon,label,color]=states[name]
 return <span className="kMark" title={label} data-state={name}><Icon size={17} style={{background:color}}/>{label}</span>
}
export function KnowledgeTabs({focus,F}){
 return <>{[['knowledge',BookOpen,'Knowledge'],['architecture',Network,'Architecture']].map(([id,Icon,label])=>
  <button key={id} className={focus===id?'pinned':''} onClick={()=>F(id)}><Icon size={17}/>{label}</button>)}</>
}
const split=s=>s.split(',').map(x=>x.trim()).filter(Boolean)
function reference(t){
 const links=t.custom_fields?.filter(x=>x.id==='related_tasks').flatMap(x=>parseLinks(x.value,t.id))||[]
 return {id:'@'+t.id,record:t.id,topic:t.area,question:t.title,answer:t.description,revision:t.revision,
  path:'',sources:{[t.id]:t.revision},related:links.map(x=>'@'+x),requires:{},tasks:links,state:'reference',issues:[]}
}
function matches(e,query){
 const hay=[e.id,e.question,e.answer,e.topic,e.path,e.evidence,...e.tasks,...Object.keys(e.sources)].join(' ').toLowerCase()
 return query.toLowerCase().split(/\s+/).every(term=>hay.includes(term))
}
function connections(entries){
 const links=new Map(entries.map(e=>[e.id,new Set()]))
 for(const e of entries){
  for(const id of [...e.related,...Object.keys(e.requires),...e.tasks.map(t=>'@'+t),
   ...Object.keys(e.sources).map(t=>'@'+t),e.replacement]){
   if(id!==e.id&&links.has(id)){links.get(e.id).add(id);links.get(id).add(e.id)}
  }
 }
 return links
}
function tree(items,arch){
 const root=new Map()
 for(const e of items){
  const path=arch&&e.path?e.path:e.topic
  let parent=root
  let address=''
  for(const part of path.split('/').map(x=>x.trim()).filter(Boolean)){
   address+=(address?'/':'')+part
   if(!parent.has(part))parent.set(part,{name:part,address,items:[],children:new Map()})
   const node=parent.get(part)
   node.items.push(e)
   parent=node.children
  }
 }
 return [...root.values()]
}
function Branch({node,choose,focus,arch}){
 const children=[...node.children.values()]
 const nested=new Set(children.flatMap(c=>c.items))
 const own=node.items.filter(e=>!nested.has(e))
 const compact=arch&&children.length>0&&!own.length&&children.every(c=>!c.children.size&&c.items.length===1)
 return <div className="kBranch">
  <div className="kFork"><button className="kRoot" onClick={()=>focus(node.address)}>
    <strong>{node.name}{arch&&node.items.some(e=>e.path)?'/':''}</strong>
    <small>{node.items.length} {node.items.length===1?'entry':'entries'}</small></button></div>
  <div className="kLeaves">
   {compact?<div className="kPaths">{children.map(c=><button key={c.name} onClick={()=>choose(c.items[0])} title={c.items[0].question}>{c.name}/<Mark name={status(c.items[0])}/></button>)}</div>:
    children.map(c=><Branch key={c.name} {...{node:c,choose,focus,arch}}/>)}
   {own.map(e=><div key={e.id} className="kLeaf">
    <button className={'kQuestion '+status(e)} onClick={()=>choose(e)}>
      <span>{e.question}</span><small><Mark name={status(e)}/><span>{e.record||e.id} · r{e.revision}</span></small>
    </button></div>)}
  </div>
 </div>
}
function Trace({item,links,choose}){
 const down=new Set(Object.keys(item.requires))
 const relation=e=>down.has(e.id)?'Requires':Object.hasOwn(e.requires,item.id)?'Required by':
  e.record&&Object.hasOwn(item.sources,e.record)?'Source':item.replacement===e.id?'Replaced by':'Related'
 return <div className="kBranch kTrace">
  <div className={links.length?'kFork':''}>
   <div className="kQuestion kSelected"><strong>{item.path||item.topic}</strong>{item.question}<Mark name={status(item)}/></div>
  </div>
  <div className="kLeaves">{links.map(e=><div className="kLeaf related" key={e.id}>
   <button className="kQuestion" onClick={()=>choose(e)}>
    <small>{relation(e)} · {e.topic}</small>{e.question}<Mark name={status(e)}/>
   </button>
  </div>)}</div>
 </div>
}

function Overview({groups,drill,change}){
 const cols=Math.min(3,groups.length)
 return <div className="kOverview" style={{gridTemplateColumns:'repeat('+cols+', 360px)'}}>
  {groups.map(g=><div key={g.name} className="kGroup">
    <button onClick={()=>change({topic:g.name})}><strong>{g.name}</strong><small>{g.items.length}</small></button>
    <div className="dependencyRule"/>
    {g.items.slice(0,4).map(e=><button className="kLine" key={e.id} onClick={()=>drill(e)}>
     <span>{e.question}</span><Mark name={status(e)}/></button>)}
    {g.items.length>4&&<button className="kMore" onClick={()=>change({topic:g.name})}>View all {g.items.length} →</button>}
   </div>)}
 </div>
}
async function load(key=''){
 const r=await fetch(endpoint+'&knowledge=1'+(key?'&key='+encodeURIComponent(key):''),{cache:'no-store',signal:AbortSignal.timeout(6000)})
 if(!r.ok)throw Error('Unable to load knowledge')
 const data=await r.json()
 if(data.project!==project)throw Error('Project changed. Reload Atlas.')
 if(!Array.isArray(data.entries))throw Error('References only. Restart the Atlas Python service to enable knowledge editing.')
 return data
}
function Note({item,db,links,choose,open,close,edit,readOnly}){
 const [history,setHistory]=useState(null)
 const [failure,fail]=useState(false)
 useEffect(()=>{
  let live=true
  if(!item.record)load(item.id).then(data=>{
   if(live&&item.revision===data.entries[0]?.revision)setHistory(data.history)
  }).catch(()=>{if(live)fail(true)})
  return ()=>{live=false}
 },[item.id,item.revision])
 return <aside className="peek held kNote" aria-label="Pinned knowledge">
  <div className="top"><small>{item.record||item.id} · r{item.revision}</small><Mark name={status(item)}/><button aria-label="Close note" onClick={close}><X size={18}/></button></div>
  <div className="noteBody"><h3>{item.question}</h3>
   {item.issues.map(msg=><p key={msg} className="kWarn">{msg}</p>)}
   {item.path&&<p><b>File path</b> {item.path}</p>}
   <p>{item.answer||'No answer selected.'}</p>
   {item.evidence&&<p><b>Evidence</b> {item.evidence}</p>}
   {item.reason&&<p><b>Latest change</b> {item.reason}</p>}
   <h4>Sources</h4>
   {Object.entries(item.sources).map(([id,r])=><button className="kLink" key={id} disabled={!Object.hasOwn(db,id)} onClick={()=>open(id)}><ArrowUpRight size={16}/>{id} · r{r} · {db[id]?.title||'Unavailable'}</button>)}
   {!Object.keys(item.sources).length&&<small>No source linked</small>}
   {!!item.tasks.length&&<><h4>{item.record?'Related records':'Required for'}</h4>{item.tasks.map(id=><button className="kLink" key={id} disabled={!Object.hasOwn(db,id)} onClick={()=>open(id)}>{id} · {db[id]?.title||'Unavailable'}</button>)}</>}
   {!!links.length&&<><h4>Connected topics</h4>{links.map(e=><button className="kLink" key={e.id} onClick={()=>choose(e)}><Link2 size={15}/>{e.topic} · {e.question}</button>)}</>}
   {!item.record&&<details><summary>Revision history</summary>{failure?'History unavailable':!history?'Loading…':history.map(h=><p key={h.revision}><b>r{h.revision} · {h.action}</b> {h.at.slice(0,10)} · {h.actor}<br/>{h.reason}<br/>{h.answer}<br/>{h.evidence} {Object.entries(h.sources).map(([id,r])=>id+' r'+r).join(', ')}</p>)}</details>}
  </div>
  <div className="noteActions">{item.record?<><button onClick={()=>open(item.record)}>Open record</button>{!readOnly&&<button onClick={()=>edit('propose',null,item)}>Ask a question</button>}</>:!readOnly&&item.state!=='superseded'?<>
   <button onClick={()=>edit('flag',item)}>Request review</button><button onClick={()=>edit('propose',item)}>Propose update</button>
   {item.state==='reviewed'&&!item.issues.length&&<button onClick={()=>edit('select',item)}>Select answer</button>}
   <button onClick={()=>edit('supersede',item)}>Supersede</button>
  </>:null}</div>
 </aside>
}

function Editor({draft,close,saved}){
 const {action,item,source,db,entries}=draft
 const ref=useRef(),[error,fail]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{ref.current.showModal()},[])
 async function submit(event){
  event.preventDefault()
  if(busy)return
  const data=Object.fromEntries(new FormData(event.currentTarget))
  const {key,reason,...fields}=data
  setBusy(true)
  try{
   if(action==='propose'){
    if(fields.topic.split('/').some(part=>/^(?:\(\d+(?:\.\d+)*\)|\[\d+\]|#?\s*\d+(?:\.\d+)*(?=$|[\s.:)·•|–—-]))/.test(part.trim())))
     throw Error('Choose a topic name without a number prefix. Use an existing subject where possible.')
    const pin=(s,list)=>Object.fromEntries(split(s).map(id=>{
     const record=list.get(id)
     if(!record)throw Error('Missing record '+id)
     return [id,record.revision]
    }))
    fields.sources=pin(fields.sources,new Map(Object.entries(db)))
    fields.requires=pin(fields.requires,new Map(entries.map(e=>[e.id,e])))
    fields.tasks=split(fields.tasks)
    const removed=item?.tasks.filter(id=>!fields.tasks.includes(id))
    if(removed?.length){
     if(!window.confirm('Remove this requirement from '+removed.join(', ')+'? These tasks may proceed without it.')){setBusy(false);return}
     fields.confirm_scope_change=true
    }
    fields.related=split(fields.related)
   }
   const r=await fetch('/knowledge',{method:'POST',headers:{'Content-Type':'application/json','X-Atlas-Edit':'1'},
    body:JSON.stringify({project,action,key:key||item?.id,reason,expected_revision:item?.revision||0,fields})})
   const result=await r.json()
   if(!r.ok||!result.id)throw Error(result.error||'Save failed. Check history.')
   saved(result.id)
  }catch(e){fail(e.message);setBusy(false)}
 }
 const field=(name,label,defaultValue=item?.[name]||'',required=false,wide=false)=>
  <label>{label}{wide?<textarea name={name} defaultValue={defaultValue} required={required}/>:<input name={name} defaultValue={defaultValue} required={required}/>}</label>
 return <dialog className="kEditor" ref={ref} onCancel={close}>
  <form onSubmit={submit}>
   <div className="top"><h2>{{propose:item?'Propose update':'New question',flag:'Request independent review',select:'Select reviewed answer',supersede:'Supersede answer'}[action]}</h2>
    <button type="button" onClick={close} aria-label="Cancel"><X size={18}/></button></div>
   {item&&<p>{item.id} · r{item.revision} · {item.question}</p>}
   {item?.issues.length>0&&<p role="alert">Check current evidence before submitting. The proposal will use the latest loaded revisions. {item.issues.join(' · ')}</p>}
   {action==='propose'&&<>
    {!item&&field('key','Stable question ID','',true)}
    <label>Topic or topic / subtopic
     <input name="topic" list="topicOptions" required defaultValue={item?.topic||source?.topic||''} placeholder="Choose or name an unnumbered topic"/>
     <datalist id="topicOptions">{[...new Set(entries.filter(e=>e.state!=='superseded').map(e=>e.topic))].sort().map(t=><option value={t} key={t}/>)}</datalist>
    </label>
    {field('question','Question',undefined,true)}
    {field('path','File path, optional')}
    {field('answer','Proposed answer, blank if open',undefined,false,true)}
    {field('sources','Source task or research IDs, comma separated',source?.record||Object.keys(item?.sources||{}).join(', '))}
    {field('evidence','What the sources establish',undefined,false,true)}
    {field('related','Related question IDs',item?.related.join(', '))}
    {field('requires','Required question IDs',Object.keys(item?.requires||{}).join(', '))}
    {field('tasks','Require this answer for task IDs',item?.tasks.join(', '))}
    <p>Linked tasks pause until an independent review and owner selection. Revising a selected answer pauses them again.</p>
   </>}
   {action==='supersede'&&field('replacement','Selected replacement question ID','',true)}
   {field('reason','Reason or conflicting evidence','',true,true)}
   {error&&<p role="alert">{error}</p>}
   <button className="primary" disabled={busy}>{busy?'Saving…':'Confirm '+({propose:'proposal',flag:'review request',select:'selection',supersede:'replacement'}[action])}</button>
  </form>
 </dialog>
}

// The map owns navigation. The drawing layer stores only the user's annotations.
function useMapTools(){
 const [editing,setEditing]=useState(false)
 useEffect(()=>{
  if(!editing)return
  window.atlasEditing=true
  return ()=>{window.atlasEditing=false}
 },[editing])
 const [failure,setFailure]=useState('')
 const button=disabled=><button className="editToggle" disabled={disabled} aria-pressed={editing}
  title="Annotate this view on this device" onClick={()=>setEditing(active=>!active)}>
  {editing?<><Check size={17}/> Done</>:<><Pencil size={16}/> Edit</>}
 </button>
 return {editing,button,setFailure,warning:failure&&<div role="alert" className="kError">{failure}</div>}
}

function ZoomMap({location,...props}){
 return <MapSurface key={location} name={project+':map:'+location} {...props}/>
}

function MapSurface({children,name,controller,tools,readable=false}){
 const frame=useRef(),paper=useRef(),ink=useRef()
 const [layout]=useState(()=>{
  try{return loadEdits(name,[])}
  catch{return null}
 })
 const [visible,setVisible]=useState(!!layout?.elements.length)
 function ready(api){
  ink.current=api
  api.updateScene({elements:layout.elements})
  api.onChange(items=>{
   layout.elements=items
   setVisible(items.length>0)
   try{
    saveEdits(layout,api)
    tools.setFailure('')
   }catch{
    tools.setFailure('Could not save annotations on this device. Keep this view open.')
   }
  })
  controller.current.align?.()
 }
 useLayoutEffect(()=>{
  if(!tools.editing)ink.current?.finishText()
 },[tools.editing])
 useLayoutEffect(()=>{
  const box=frame.current,content=paper.current
  function align(){
   if(!ink.current)return
   // Leave native scrollbars accessible while the canvas is capturing pointers.
   const overlay=box.nextElementSibling
   if(overlay?.classList.contains('mapInk')){
    overlay.style.width=box.clientWidth+'px'
    overlay.style.height=box.clientHeight+'px'
   }
   const x=(content.offsetLeft-box.scrollLeft)/scale,y=(content.offsetTop-box.scrollTop)/scale
   ink.current.updateScene({appState:{scrollX:x,scrollY:y,zoom:{value:scale}}})
  }
  controller.current.align=align
  box.addEventListener('scroll',align)
  let scale=1,fitted=true,right=false,rolled=false
  function zoom(requested,x=box.clientWidth/2,y=box.clientHeight/2){
   // Measure the full frame, including space currently occupied by scrollbars.
   const w=content.offsetWidth,h=content.offsetHeight
   if(!w||!h||!box.offsetWidth||!box.offsetHeight)return
   const fit=Math.min(1,box.offsetWidth/w,box.offsetHeight/h)
   const z=Math.max(fit,Math.min(5,requested))
   const u=(box.scrollLeft+x-content.offsetLeft)/scale,v=(box.scrollTop+y-content.offsetTop)/scale
   scale=z
   fitted=z===fit
   content.style.transform='scale('+z+')'
   const plane=content.parentElement
   plane.style.width=Math.round(w*z)+'px'
   plane.style.height=Math.round(h*z)+'px'
   content.style.left=Math.max(0,(box.clientWidth-w*z)/2)+'px'
   content.style.top=Math.max(0,(box.clientHeight-h*z)/2)+'px'
   box.scrollTo(fitted?0:content.offsetLeft+u*z-x,fitted?0:content.offsetTop+v*z-y)
   align()
   controller.current.percent(Math.round(z*100))
  }
  const wheel=e=>{
   if(!e.ctrlKey&&!e.metaKey&&!right&&!(e.buttons&2)){
    if(e.target.closest('.mapInk canvas')){
     e.preventDefault()
     const unit=e.deltaMode===1?18:e.deltaMode===2?box.clientHeight:1
     box.scrollBy((e.deltaX||(e.shiftKey?e.deltaY:0))*unit,e.shiftKey?0:e.deltaY*unit)
    }
    return
   }
   if(right)rolled=true
   e.preventDefault()
   const rect=box.getBoundingClientRect()
   zoom(scale*Math.exp(-Math.max(-180,Math.min(180,e.deltaY*(e.deltaMode?18:1)))*.002),e.clientX-rect.left,e.clientY-rect.top)
  }
  const press=e=>{rolled=false;right=e.button===2}
  const release=()=>{right=false}
  const menu=e=>{if(rolled)e.preventDefault()}
  controller.current.adjust=factor=>zoom(scale*factor)
  controller.current.actualSize=()=>zoom(1)
  // A new scrollbar changes the content box, not the available map frame.
  const resize=new ResizeObserver(()=>zoom(fitted?0:scale))
  resize.observe(box,{box:'border-box'})
  resize.observe(content)
  zoom(readable?Math.min(1,box.offsetWidth/content.offsetWidth):0)
  const host=box.parentElement
  host.addEventListener('wheel',wheel,{passive:false})
  host.addEventListener('pointerdown',press)
  host.addEventListener('contextmenu',menu)
  window.addEventListener('pointerup',release)
  window.addEventListener('blur',release)
  return ()=>{
   resize.disconnect()
   delete controller.current.adjust
   delete controller.current.actualSize
   delete controller.current.align
   box.removeEventListener('scroll',align)
   host.removeEventListener('wheel',wheel)
   host.removeEventListener('pointerdown',press)
   host.removeEventListener('contextmenu',menu)
   window.removeEventListener('pointerup',release)
   window.removeEventListener('blur',release)
  }
 },[controller])
 return <div className="mapFrame">
  <div className="kViewport" ref={frame}><div className="kPlane"><div ref={paper} className="kPaper">{children}</div></div></div>
  {layout&&(tools.editing||visible)&&<div className="mapInk" data-editing={tools.editing} aria-hidden={!tools.editing}>
   <Board ready={ready} edit={tools.editing} plain viewport={frame}/>
  </div>}
  {!layout&&<div role="alert" className="kError">Saved annotations could not be loaded.</div>}
 </div>
}

export default function Knowledge(props){
 const {tasks,focus,page,change}=props
 const diagrams=useMemo(()=>diagramsFor(tasks),[tasks])
 if(focus!=='architecture')return <Questions key="questions" {...props}/>
 const pathPage=page.paths||{}
 const paths=patch=>change({paths:{...pathPage,...patch}})
 if(page.showPaths)return <Questions key="paths" {...props} page={pathPage}
    change={paths} backToMap={()=>change({showPaths:false})}/>
 return <Architecture {...props} diagrams={diagrams}/>
}

function Architecture({db,focus,F,open,page,change,diagrams}){
 const tools=useMapTools()
 const [percent,setPercent]=useState(100)
 const controller=useRef({percent:setPercent})
 const diagram=diagrams.find(d=>d.task.id===page.system)||diagrams[0]
 return <div className="canvasWrap kBoard">
  <div className="mapbar">
   {tools.button(!diagram)}
   <button onClick={()=>F('status')}>Status</button>
   <button onClick={()=>F('world')}><Globe size={17}/>Build sequence</button>
   <button onClick={()=>F('links')}><Network size={17}/>Dependencies</button>
   <KnowledgeTabs {...{focus,F}}/>
   {diagram&&<><button aria-label="Zoom out" onClick={()=>controller.current.adjust?.(.8)}><Minus size={16}/></button>
   <button aria-label="Zoom to 100%" onClick={()=>controller.current.actualSize?.()}><output>{percent}%</output></button>
   <button aria-label="Zoom in" onClick={()=>controller.current.adjust?.(1.25)}><Plus size={16}/></button>
   <button onClick={()=>controller.current.adjust?.(0)}><Maximize size={16}/>Fit all</button></>}
  </div>
  <div className="kTrail sysTrail">
   <b>{project}</b><ChevronRight size={15}/>
   {diagrams.length>1?<select aria-label="System diagram" value={diagram.task.id} onChange={e=>change({system:e.target.value})}>
    {diagrams.map(d=><option value={d.task.id} key={d.task.id}>{d.task.title}</option>)}</select>:<b>System diagram</b>}
   {diagram&&<button onClick={()=>open(diagram.task.id)}>Source · {diagram.task.id} <ArrowUpRight size={15}/></button>}
   <button onClick={()=>change({showPaths:true,paths:{}})}><FolderTree size={16}/>File paths</button>
  </div>
  {tools.warning}
  <div className="kBody">{diagram?<ZoomMap tools={tools} controller={controller} location={'diagram:'+diagram.task.id}>
   <SystemDiagram {...{diagram,open,db}}/>
  </ZoomMap>:<div className="kEmpty"><h2>No system diagram yet</h2>
    <p>Ask your AI to map components, boundaries and data flows in a task’s <code>system_diagram</code> field.</p>
    <p>Use File paths to browse the project’s reference tree.</p></div>}</div>
  {diagram&&<div className="feed">Arrows show data flow · Select a component to open its source record</div>}
 </div>
}

function Questions({tasks,db,focus,F,open,page,change,backToMap}){
 const arch=focus==='architecture'
 const [entries,setEntries]=useState([]),[err,fail]=useState(''),[tick,refresh]=useState(0)
 const [draft,setDraft]=useState(null),[percent,setPercent]=useState(100),[loading,setLoading]=useState(true)
 const controller=useRef({percent:setPercent})
 const {question='',topic='',query=''}=page
 useEffect(()=>{
  let live=true,timer
  async function poll(){
   try{
    const data=await load()
    if(live){setEntries(data.entries);fail('')}
   }catch(e){if(live)fail(e.message)}
   if(live){setLoading(false);timer=setTimeout(poll,3000)}
  }
  poll()
  return ()=>{live=false;clearTimeout(timer)}
 },[tick])
 const all=useMemo(()=>[...entries,...tasks.filter(t=>isResearch(t)).map(reference)],[entries,tasks])
 const graph=useMemo(()=>connections(all),[all])
 const selected=all.find(e=>e.id===question)
 const linked=graph.get(question)||new Set()
 const links=all.filter(e=>linked.has(e.id))
 const visible=all.filter(e=>(e.state!=='superseded'||query||e===selected||linked.has(e.id))&&(!arch||e.path||e===selected||linked.has(e.id)))
 const filtered=visible.filter(e=>matches(e,query))
 const compare=(a,b)=>a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'})
 const groups=tree([...filtered].sort((a,b)=>compare(a.question,b.question)),arch).sort((a,b)=>compare(a.name,b.name))
 const overview=!arch&&!topic&&!selected&&!query
 let group
 for(const part of topic.split('/'))group=group?group.children.get(part):groups.find(g=>g.name===part)
 const shown=group&&!selected&&!query?[group]:groups
 const drill=(entry)=>change({question:entry.id,topic:(arch&&entry.path||entry.topic).split('/')[0].trim(),query:''})
 const reset=()=>change({question:'',topic:'',query:''})
 const edit=(action,item,source)=>setDraft({action,item,source,db,entries})
 const painted=selected?[selected]:shown
 const tools=useMapTools()
 const current=selected&&selected.usable&&!err
 return <div className="canvasWrap kBoard">
  <div className="mapbar">
   {tools.button(loading||!painted.length)}
   <button onClick={()=>F('status')}>Status</button>
   <button onClick={()=>F('world')}><Globe size={17}/>Build sequence</button>
   <button onClick={()=>F('links')}><Network size={17}/>Dependencies</button>
   <KnowledgeTabs {...{focus,F}}/>
   <button aria-label="Zoom out" onClick={()=>controller.current.adjust?.(.8)}><Minus size={16}/></button>
   <button aria-label="Zoom to 100%" title="Zoom to 100%" onClick={()=>controller.current.actualSize?.()}><output>{percent}%</output></button>
   <button aria-label="Zoom in" onClick={()=>controller.current.adjust?.(1.25)}><Plus size={16}/></button>
   <button onClick={()=>controller.current.adjust?.(0)}><Maximize size={16}/>Fit all</button>
   {backToMap&&<button onClick={backToMap}><Network size={16}/>System diagram</button>}
   {!arch&&<button disabled={!!err||loading} onClick={()=>edit('propose')}><Plus size={16}/>Question</button>}
  </div>
  <div className="keyStrip">{['selected','reviewed','proposed','open','review','stale','superseded'].map(name=><Mark key={name} name={name}/>)}</div>
  <div className="kTrail"><button onClick={reset}>{project}</button><ChevronRight size={15}/>
    <button onClick={reset}>{arch?'File paths':'All topics'}</button>
    {!!topic&&<><ChevronRight size={15}/><button onClick={()=>change({topic,query:'',question:''})}>{topic}</button></>}
    {selected&&<small>{selected.record||selected.id}</small>}
    <div><Search size={16}/><input aria-label="Find a question" placeholder="Find a question…" value={query}
     onChange={e=>change({query:e.target.value,question:'',topic:''},true)}/></div>
  </div>
  {err&&<div className="kError" role="alert">{err}<button onClick={()=>refresh(x=>x+1)}>Retry</button></div>}
  {tools.warning}
  <div className="kBody">
   {loading?<p>Loading project knowledge…</p>:!painted.length?<div className="kEmpty"><h2>{query?'No matching questions':arch?'No file paths yet':'No questions yet'}</h2><p>{query?'Try a shorter search.':'Use + Question to record a topic, a source and an optional architecture path.'}</p></div>:
    <ZoomMap readable={overview} tools={tools} controller={controller} location={JSON.stringify([focus,topic,question,query])}>
     {overview?<Overview {...{groups,drill,change}}/>:selected?<Trace item={selected} links={links} choose={drill}/>:
      painted.map(node=><Branch key={node.name} {...{node,arch,choose:drill,focus:topic=>change({topic})}}/>)}
    </ZoomMap>}
   {selected&&<Note key={question+':'+selected.revision} readOnly={!!err} {...{db,item:selected,links,choose:drill,open,edit,close:()=>change({question:''})}}/>}
  </div>
  <div className="feed">{err?<><LockKeyhole size={16}/>Read only · Verify sources before use</>:selected?<>{!current&&<LockKeyhole size={16}/>}<b>{current?'Selected · Check task authorization':selected.record?'Reference only':selected.tasks.length?'Linked work paused':'No current selection'}</b> · {links.length} linked entries
    <button onClick={reset}>Show all</button></>:<>{filtered.length} entries · Ctrl + wheel to zoom · Select a question to trace links</>}
   {draft&&<Editor {...{draft,close:()=>setDraft(null),saved:id=>{setDraft(null);refresh(x=>x+1);change({question:id,topic:'',query:''})}}}/>}
  </div>
 </div>
}
