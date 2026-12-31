import {Appearance} from './controls'
import {CompletionBadge} from './completion'
import {TriangleAlert,Check,Zap,OctagonMinus,CalendarClock,ClipboardCheck,Hourglass,Pause,FlaskConical,Trash2,ArrowLeftRight} from 'lucide-react'
import React from 'react'
import {Boxes,MountainSnow,ArchiveRestore,MapPin,PackageCheck,Gamepad2,FolderGit2,CornerDownRight,ArrowRight,ChevronRight,FileBox,Route,Footprints,Car,MapPinned,Flag,DoorOpen,CloudSun,VectorSquare,Waypoints,Users,ChartSpline,Files,ShieldCheck,DatabaseBackup,Layers3} from 'lucide-react'
// CSS resolves these colours on the same frame as the rest of the theme.
const ink=c=>`var(--chart-${c.slice(1)},${c})`
export const areas={}
// Shared labels, colors and symbols for every task view.
const statusInfo={
 open:[ArrowRight,'To do','#f6c659','#ffe798'],
 waiting:[Hourglass,'Prereqs','#a2b3ce','#e1e5ec'],
 active:[Zap,'Working','#4c64ed','#bfdcff'],
 unfinished:[Pause,'Paused','#8bb8b9','#c6dfdf'],
 testing:[FlaskConical,'To test','#418ba8','#cce8f1'],
 review:[ClipboardCheck,'Review','#a8680d','#f8e3b6'],
 human_review:[TriangleAlert,'Needs you','#9042b5','#e6d4f5'],
 blocked:[OctagonMinus,'Stuck','#db583c','#ffc7bf'],
 done:[Check,'Done','#158667','#b7ebcf'],
 dropped:[Trash2,'Dropped','#93959c','#e6e7e9'],
 replaced:[ArrowLeftRight,'Replaced','#777fa8','#e1e3f1'],
 deferred:[CalendarClock,'Later','#a988c7','#eee6f3']
}
export const meta=Object.fromEntries(Object.entries(statusInfo).map(([key,[,label,ink]])=>[key,[label,ink]]))
export const badges=Object.fromEntries(Object.entries(statusInfo).map(([key,[Icon,label,,fill]])=>[key,[Icon,fill,label]]))
export const stateOf=(t,db)=>['open','unfinished'].includes(t.status)&&(!t.description||!t.next||db&&t.dependencies?.some(k=>db[k]?.status!=='done'))?'waiting':t.status
export function Pill({task:t,db}){
 const state=stateOf(t,db),[Icon,background]=badges[state]
 return <span className={'pill '+state} style={{background,color:'#12161c',border:'none'}}><Icon size={15} strokeWidth={2}/>{state==='waiting'&&(!t.description||!t.next)?'Needs brief':meta[state]?.[0]||'Prereqs'}{state==='done'&&<CompletionBadge id={t.id}/>}</span>}
export function Stats({tasks,filter}){
const db=Object.fromEntries(tasks.map(t=>[t.id,t]));let at=0;const rows=Object.entries(meta).map(([k,[name,c0]])=>{const color=ink(c0);let n=tasks.filter(t=>stateOf(t,db)===k).length,s=at;at+=n*100/Math.max(1,tasks.length);return {k,name,color,n,s,end:at}})
return <section className="stats"><h3>Task status</h3><div className="flex"><div className="donut"><Ring rows={rows}/><div><strong>{tasks.length}</strong>tasks</div></div><div style={{flex:1}}>{rows.map(r=><button key={r.k} onClick={()=>filter(r.k)}><i style={{background:r.color}}/>{r.name}<b>{r.n}</b></button>)}</div></div></section>
}
export function AreaBars({tasks,choose}){
const db=Object.fromEntries(tasks.map(t=>[t.id,t]));const a=[...new Set(tasks.map(t=>t.area))],max=Math.max(...a.map(k=>tasks.filter(t=>t.area===k).length))
return <section className="bars"><h3>Work by department</h3>{a.map(k=>{let arr=tasks.filter(t=>t.area===k);return <button key={k} onClick={()=>choose(k)}><span>{areas[k]?.[1]||k.replace(/^\d+\s+/, '')}</span><div>{Object.keys(meta).map(s=><i key={s} style={{background:ink(meta[s][1]),width:100*arr.filter(t=>stateOf(t,db)===s).length/max+'%'}}/>)}</div><b>{arr.length}</b></button>})}</section>
}












// Wobble only the radii. Angular spans and bar lengths still encode the counts.
function Ring({rows}){
 if(React.useContext(Appearance)==='plain')return <svg aria-hidden="true" viewBox="0 0 120 120" fill="none">
 <circle cx="60" cy="60" r="47" stroke={ink('#ebeff4')} strokeWidth="var(--chart-width,15)"/>
 {rows.filter(r=>r.n).map(r=><circle key={r.k} cx="60" cy="60" r="47" transform="rotate(-90 60 60)" pathLength="100" stroke={r.color} strokeWidth="var(--chart-width,15)" strokeDasharray={(r.end-r.s)+' 100'} strokeDashoffset={-r.s}/>)}
 </svg>
 const point=(turn,r)=>{
   const a=turn*Math.PI*2/100
   const radius=r+.88*Math.sin(3*a)+.55*Math.cos(5*a)+.18*Math.sin(11*a)
   return [60+radius*Math.sin(a),60-radius*Math.cos(a)]
 }
 function arc(a,b,r){
    const steps=Math.max(2,Math.ceil(Math.abs(b-a)*1.9))
    return Array.from({length:steps+1},(_,i)=>point(a+(b-a)*i/steps,r)).join(' L')
 }
 return <svg aria-hidden="true" viewBox="0 0 120 120">
 <defs><pattern id="strokes" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(36)"><path d="M1 0L1.3 4" stroke="#18233f" strokeWidth=".8" opacity=".46"/></pattern></defs>
 {rows.filter(r=>r.n).map(r=><path key={r.k} d={'M'+arc(r.s,r.end,55)+' L'+arc(r.end,r.s,38)+' Z'} fill={r.color} stroke="#22324b" strokeWidth=".85"/>)}
 <path d={'M'+arc(0,100,55)+' Z M'+arc(100,0,38)+' Z'} fill="url(#strokes)" fillRule="evenodd"/>
 <path d={'M'+arc(63,114,56.6)+' M'+arc(16,64,36.6)} stroke="#293443" fill="none" strokeWidth=".85"/>
 </svg>
}
