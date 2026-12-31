import React,{useState,useEffect} from 'react'
import {UserCheck,SquarePen,Lightbulb,Send,Undo2,FilePlus2,Route,Eye,Search,Filter,X,ChevronRight,ArrowUpRight,GitBranch} from 'lucide-react'
import {AgentIcon} from './AgentIcon'
import {agentName,endpoint} from './project'
import {Picker,Sheet} from './controls'
import {runs} from './agents.mjs'
import './journal.css'

const kinds={
 Deleted:[SquarePen,'#ffd6c8'],
 Note:[SquarePen,'#ffebac'],Edit:[SquarePen,'#d8e6fb'],
 Contribution:[UserCheck,'#c8e7db'],Permission:[Eye,'#ffebac'],Claim:[UserCheck,'#c8e7db'],Update:[SquarePen,'#d8e6fb'],Suggestion:[Lightbulb,'#ffebac'],
 Handoff:[Send,'#dce4eb'],Revert:[Undo2,'#ffd6c8'],Created:[FilePlus2,'#bdeadd'],
 'Build sequence':[Route,'#e4dbfa'],Review:[Eye,'#fbe3bd'],Hierarchy:[GitBranch,'#d5e9e4']
}
function kind(e){
 if(e.action==='hierarchy'||e.fields?.includes('parent_id'))return 'Hierarchy'
 if(e.action==='propose'||(e.action==='create'&&e.task_id.startsWith('PROP-')))return 'Suggestion'
 if(e.action==='update'&&e.fields?.includes('dependencies'))return 'Build sequence'
 if(e.action==='update'&&e.fields?.includes('status')&&['review','human_review'].includes(e.status))return 'Review'
 return ({delete:'Deleted',note:'Note',edit:'Edit',contribute:'Contribution',owner_exception:'Permission',claim:'Claim',release:'Handoff',owner_release:'Owner release',revert:'Revert',create:'Created'})[e.action]||'Update'
}
const clock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'})
const day=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',year:'numeric'})
const localDate=e=>{const d=new Date(e.at);return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}
const name=e=>e.chat||agentName(e.desk)||'Unknown desk'
function Stamp({e}){
 const at=new Date(e.at)
 return <time dateTime={e.at} title={at.toLocaleString()}>{clock.format(at)} <span>{day.format(at)}</span></time>
}
function Type({e}){
 const text=kind(e),[Icon,color]=kinds[text]
 return <span className="eventKind" data-kind={text}><i style={{background:color}}><Icon size={14}/></i>{text}</span>
}
function changes(e){
 if(e.fields)return e
 const fields=e.before&&e.after?[...new Set([...Object.keys(e.before),...Object.keys(e.after)])].filter(k=>!['revision','claim_thread'].includes(k)&&JSON.stringify(e.before[k])!==JSON.stringify(e.after[k])):[]
 return {...e,fields,status:e.after?.status}
}
function Byline({e}){
 return <span className="byline" title={[e.tool,name(e)].filter(Boolean).join(' · ')}><AgentIcon tool={e.tool} size={24}/><b>{name(e)}</b></span>
}
function displayValue(value){
 if(Array.isArray(value))return value.map(v=>typeof v==='object'?v.label+': '+v.value:String(v)).join('\n')
 return value==null?'':String(value)
}
function Group({block,db,open}){
 const [reading,read]=useState(null)
 const e=block.first, people=[...block.people.values()]
 const items=people.flat().sort((a,b)=>b.seq-a.seq)
 const summary=items.find(r=>r.seq===reading)||items[0],pos=items.indexOf(summary)
 const [record,setRecord]=useState(null)
 useEffect(()=>{
  if(reading==null||summary.after)return
  const c=new AbortController()
  fetch(endpoint+'&single=1&id='+encodeURIComponent(block.id)+'&before='+(summary.seq+1),{signal:c.signal})
   .then(r=>r.json()).then(rows=>{if(!c.signal.aborted)setRecord(rows.find(row=>row.seq===summary.seq))}).catch(()=>{})
  return ()=>c.abort()
 },[reading,summary.seq])
 const current=record?.seq===summary.seq?changes({...record,...summary}):summary
 function jump(i){if(items[i])read(items[i].seq)}
 return <article className="logSheet">
 <div className="sessionMeta"><Stamp e={e}/><small>Update #{e.seq}</small></div>
 {db&&<button className="row" onClick={()=>e.action==='note'||e.action==='delete'||!db[block.id]||db[block.id]?.status==='deleted'?read(e.seq):open(block.id)}><span>{db[block.id]?.title||block.id}</span><ArrowUpRight size={17}/></button>}
 <div className="logKind"><Type e={e}/>{db&&<small>{e.action==='note'?'Milestone':block.id}</small>}</div>
 {people.map(([r,...earlier])=><button className="workPreview" key={r.identity} onClick={()=>read(r.seq)}>
 <Byline e={r}/><span className="lines">{r.step}</span>
 <span className="readChanges">{earlier.length?'View '+(earlier.length+1)+' changes':'View change'}<ChevronRight size={15}/></span></button>)}
 {reading!=null&&<Sheet kind="recordReader" title={db?.[block.id]?.title||block.id} close={()=>read(null)}>
 <div className="sessionMeta"><Stamp e={current}/><small>Update #{current.seq}</small></div>
 <div className="readerAgent"><Byline e={current}/><Type e={current}/></div>
 <div className="readerBody" key={current.seq}>
 <div>{current.step}</div>
 {['edit','note'].includes(current.action)&&current.after&&current.fields?.map(k=>
  <p key={k}><b>{k.replaceAll('_',' ')}</b>{current.before?.[k]&&<><del>{displayValue(current.before[k])}</del><br/></>}{displayValue(current.after[k])}</p>)}
 {current.where&&<p><b>Where</b>{current.where}</p>}
 {current.action!=='edit'&&current.before?.next!==current.after?.next&&current.after?.next&&<p><b>Next</b>{current.after.next}</p>}
 <small>{[block.id,'Revision '+current.revision,...(current.fields||[]).map(f=>f==='status'?(current.status||f).replaceAll('_',' '):f)].join('  /  ')}</small>
 {current.after?.evidence?.length>0&&<details><summary>Evidence ({current.after.evidence.length})</summary>{current.after.evidence.map(f=><code key={f}>{f}</code>)}</details>}
 <details><summary>Source details</summary><small>{[current.tool,current.desk,current.thread_id].filter(Boolean).join(' · ')}</small></details>
 </div>
 {items.length>1&&<div className="readerNav"><button disabled={pos===0} onClick={()=>jump(pos-1)}>Newer</button>
 <Picker title="Go to change" kind="changePicker" trigger={(items.length-pos)+' of '+items.length} selected={pos} onSelect={jump}
 items={items.map((r,i)=>({key:i,text:clock.format(new Date(r.at))+'   '+kind(r)+'  /  '+name(r),sub:r.step}))}/>
 <button disabled={pos===items.length-1} onClick={()=>jump(pos+1)}>Older</button></div>}
 </Sheet>}</article>
}
export function WorkNotes({hist}){
 const blocks=runs(hist.map(changes))
 if(!blocks.length)return null
 return <><h3>Work history</h3><div className="journal embedded">{blocks.map(b=><Group key={b.first.seq} block={b}/>)}</div></>
}

// Only the selected change needs its full record.
async function load(signal){
 const rows=[]
 let page
 do{
  const before=rows.length?'&before='+rows.at(-1).seq:''
  const r=await fetch(endpoint+'&journal=1'+before,{signal,cache:'no-store'})
  if(!r.ok)throw Error('History unavailable')
  page=await r.json()
  if(!Array.isArray(page))throw Error('Journal unavailable')
  rows.push(...page)
 }while(page.length===200)
 return rows
}
export function Journal({seq,db,open,recent}){
 const [expanded,expand]=useState(false)
 const [rows,set]=useState(recent),[error,fail]=useState(false),[filter,F]=useState({}),[limit,L]=useState(50)
 useEffect(()=>{const c=new AbortController()
 load(c.signal).then(a=>{if(!c.signal.aborted){set(a);fail(false)}}).catch(()=>{if(!c.signal.aborted)fail(true)})
 return ()=>c.abort()},[seq])
 const scroller=React.useRef(null)
 const update=(k,v)=>{if(scroller.current)scroller.current.scrollTop=0;F({...filter,[k]:v});L(50)}
 const blocks=React.useMemo(()=>runs(rows),[rows])
 const entries=blocks.flatMap(b=>[...b.people.values()].flat())
 const pick=(key,title,fn)=>{
  const values=[...new Set(entries.map(fn).filter(Boolean))].sort()
  return <Picker title={title} trigger={filter[key]||title} items={['',...values].map(k=>({key:k,text:k||title}))} selected={filter[key]||''} onSelect={v=>update(key,v)}/>
 }
 const tokens=(filter.q||'').trim().toLowerCase().split(/\s+/)
 function matches(e){
  const t=db[e.task_id]
  const text=[e.task_id,t?.title,t?.area,e.desk,e.thread_id,name(e),e.tool,kind(e),e.step,e.where,e.seq,...(e.fields||[])].join(' ').toLowerCase()
  return tokens.every(q=>text.includes(q))&&(!filter.type||kind(e)===filter.type)&&(!filter.tool||e.tool===filter.tool)&&(!filter.person||name(e)===filter.person)&&(!filter.area||t?.area===filter.area)&&(!filter.id||e.task_id===filter.id)&&(!filter.from||localDate(e)>=filter.from)&&(!filter.to||localDate(e)<=filter.to)
 }
 const filtered=blocks.map(b=>{
  const people=new Map([...b.people].map(([k,r])=>[k,r.filter(matches)]).filter(([,r])=>r.length).sort((a,b)=>b[1][0].seq-a[1][0].seq))
  const found=[...people.values()].flat()
  return {...b,people,count:found.length,first:found[0]}
 }).filter(b=>b.count)
 const count=filtered.reduce((n,b)=>n+b.count,0)
 return <>
 <div className="journalTools">
 <div><Search size={16}/><input aria-label="Search history" type="search" placeholder="Task, chat, change or update number" value={filter.q||''} onChange={e=>update('q',e.target.value)}/></div>
 {pick('type','All changes',kind)}{pick('person','All agents',name)}{pick('tool','All tools',e=>e.tool)}
 <button className="extraFilters" aria-expanded={expanded} onClick={()=>expand(!expanded)}><Filter size={16}/>Filters {[filter.area,filter.id,filter.from,filter.to].filter(Boolean).length||''}</button>
 {expanded&&<><div className="filterBreak"/>{pick('area','Departments',e=>db[e.task_id]?.area)}{pick('id','Task ID',e=>e.task_id)}
 {['from','to'].map(k=><div key={k}>{k==='from'?'From':'To'} <input type="date" aria-label={k==='from'?'From date':'To date'} value={filter[k]||''} onChange={e=>update(k,e.target.value)}/></div>)}
 </>}
 {Object.values(filter).some(Boolean)&&<button onClick={()=>F({})}><X size={15}/> Clear</button>}
 </div>
 <div className="matchCount">{error?'History unavailable. Showing recent changes only.':count+(count===1?' change':' changes')+'　/　Local time'}</div>
 <div className="historyScroll" ref={scroller} role="region" tabIndex={0} aria-label="History entries">
 <div className="journal sessions">{filtered.slice(0,limit).map(b=><Group key={b.first.seq} {...{block:b,db,open}}/>)}</div>
 {!filtered.length&&<p>{entries.length?'No matching changes.':'No changes recorded yet.'}</p>}
 {filtered.length>limit&&<button onClick={()=>L(limit+50)}>Earlier work</button>}</div></>
}
