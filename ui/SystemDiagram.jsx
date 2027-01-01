import React from 'react'
import { ArrowUpRight, Box, CircleCheck, Globe, Layers3 } from 'lucide-react'
import './systemDiagram.css'

export function diagramsFor(tasks){
 return tasks.flatMap(task=>{
  const field=task.custom_fields?.find(f=>f.id==='system_diagram')
  if(!field?.value||['replaced','dropped'].includes(task.status))return []
  const nodes=field.value.trim().split(/\r?\n/).map(line=>{
   const [id,zone,title,caption,state,source,outputs='']=line.split('|').map(s=>s.trim())
   const edges=outputs.split(',').filter(Boolean).map(item=>{
    const [to,...rest]=item.split('=')
    return {to:to.trim(),label:rest.join('=').trim()}
   })
   return {id,zone,title,caption,state,source,edges}
  })
  const ids=new Set(nodes.map(n=>n.id))
  const invalid=ids.size!==nodes.length||nodes.some(n=>!n.title||!n.source||!n.zone||n.edges.some(e=>!ids.has(e.to)))
  return [{task,nodes,invalid}]
 })
}

const width=214,height=114,step=330,pitch=178,top=62
function positions(nodes){
 const groups=new Map()
 for(const n of nodes){
  if(!groups.has(n.zone))groups.set(n.zone,[])
  groups.get(n.zone).push(n)
 }
 const columns=[...groups.entries()]
 const rows=Math.max(1,...columns.map(([,items])=>items.length))
 const items=columns.flatMap(([,list],col)=>list.map((n,i)=>({...n,x:col*step+12,
  y:top+(i+(rows-list.length)/2)*pitch})))
 return {items,columns,w:(columns.length-1)*step+width+24,h:top+height+(rows-1)*pitch+18}
}

function route(a,b){
 if(a.x===b.x){
  const dir=b.y>a.y?1:-1,x=a.x+width/2
  const y=a.y+(dir>0?height:0),end=b.y+(dir<0?height:0)
  if(Math.abs(b.y-a.y)>pitch)return {d:'M'+(a.x+width)+' '+(a.y+height/2)+'h34 V'+(b.y+height/2)+'h-34',x:a.x+width+34,y:(a.y+b.y+height)/2}
  return {d:'M'+x+' '+y+' V'+end,x,y:(y+end)/2}
 }
 const dir=b.x>a.x?1:-1
 const x=a.x+(dir>0?width:0),tx=b.x+(dir<0?width:0),y=a.y+height/2,ty=b.y+height/2
 const mid=(x+tx)/2
 if(Math.abs(a.x-b.x)>step){
  const elbow=x+dir*34,into=tx-dir*34
  return {d:'M'+x+' '+y+' H'+elbow+' V38 H'+into+' V'+ty+' H'+tx,x:mid,y:38}
 }
 return {d:'M'+x+' '+y+' H'+mid+' V'+ty+' H'+tx,x:mid,y:ty===y?y:ty-14}
}

function Node({node:n,open,db,inline=false}){
 const Icon=({external:Globe,implemented:CircleCheck,existing:Layers3})[n.state]||Box
 return <button type="button" className={'sysNode '+n.state} disabled={!db[n.source]}
  style={inline?undefined:{left:n.x,top:n.y,width,height}} onClick={()=>open(n.source)}
  title={n.caption+' · '+n.source}>
  <span className="sysTitle"><Icon size={18}/>{n.title}<ArrowUpRight size={15}/></span>
  <span className="sysText">{n.caption}</span>
  <span className="sysMeta">{inline&&n.zone+' · '}{n.state}</span>
 </button>
}

export default function SystemDiagram({diagram,open,db}){
 if(diagram.invalid)return <button onClick={()=>open(diagram.task.id)}>Check the diagram definition in {diagram.task.id}</button>
 const connected=new Set(diagram.nodes.flatMap(n=>n.edges.flatMap(e=>[n.id,e.to])))
 const standalone=diagram.nodes.filter(n=>!connected.has(n.id))
 const {items,columns,w,h}=positions(diagram.nodes.filter(n=>connected.has(n.id)))
 const index=new Map(items.map(n=>[n.id,n]))
 const lines=items.flatMap(n=>n.edges.map(e=>({...route(n,index.get(e.to)),label:e.label,from:n.title,to:index.get(e.to).title})))
 return <section className="sysDiagram" aria-label="System diagram">
  {!!items.length&&<div className="sysGrid" style={{width:w,height:h}}>
   {columns.map(([name],i)=><div key={name} className="sysZone" style={{left:i*step,width:width+24}}><span>{name}</span></div>)}
   <svg width={w} height={h} aria-label="Data flows">
    <defs><marker id="sysArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4 0 8Z" fill="#36736b"/></marker></defs>
    {lines.map(({d},i)=><path key={i} d={d} stroke="#36736b" strokeWidth="1.9" strokeLinejoin="round" fill="none" markerEnd="url(#sysArrow)"/>)}
    {lines.map(({x,y,label,from,to},i)=><g key={i} transform={'translate('+x+','+y+')'}><title>{from} → {to} · {label}</title>
     <text textAnchor="middle" dy="4.5" textLength={label.length>13?101:undefined} lengthAdjust="spacingAndGlyphs">{label}</text>
    </g>)}
   </svg>
   {items.map(n=><Node key={n.id} node={n} {...{open,db}}/>)}
  </div>}
  {standalone.map(n=><Node key={n.id} node={n} {...{open,db}} inline/>)}
 </section>
}
