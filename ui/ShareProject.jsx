import React,{useState,useEffect} from 'react'
import {Share2,ArrowUpRight} from 'lucide-react'
import {Sheet} from './controls'
import {project,endpoint} from './project'
import './share.css'


// This allowlist is the entire export. The journal, local paths, agent sessions,
// attachments and private notes are never copied with the board.
export function projectFile(name,model,desktopId){
 if(model.project!==project||!Array.isArray(model.tasks))throw Error('Project changed. Reopen Share and try again.')
 const tasks=model.tasks.map(t=>({
  id:t.id,title:t.title,area:t.area||'',description:t.description||'',
  status:t.status,owner:t.owner||'',next:t.next||'',blocker:t.blocker||'',
  dependencies:t.dependencies||[]
 }))
 return JSON.stringify({format:'atlas-team-1',name,tasks,desktopId})
}


export function ShareProject(){
 const [busy,wait]=useState(false),[status,notice]=useState('')
 const [device,setDevice]=useState(null),[started,setStarted]=useState(0)
 function boardId(){
  const key='atlas.share.id.'+project
  let id=localStorage.getItem(key)
  if(!id){
   id=crypto.randomUUID()
   localStorage.setItem(key,id)
  }
  return id
 }
 useEffect(()=>{
  let timer,unmounted=false
  async function check(){
   try{
    const result=await fetch('/online-status',{cache:'no-store'})
    if(!result.ok)return
    const item=await result.json()
    if(unmounted)return
    if(item.error&&started){setStarted(0);notice(item.error);return}
    if(item.project){
     setDevice(item)
     if(item.open&&!window.atlasInlineDraft&&!document.querySelector('dialog[open]')&&
        Date.now()-item.connected<60000&&sessionStorage.getItem('atlas.lastOpen')!==String(item.connected)){
      sessionStorage.setItem('atlas.lastOpen',String(item.connected))
      location.assign('/?online='+encodeURIComponent(item.project))
      return
     }
    }else setDevice(null)
   }catch{}
   if(!unmounted)timer=setTimeout(check,started&&Date.now()-started<900000?1250:4500)
  }
  check()
  return ()=>{unmounted=true;clearTimeout(timer)}
 },[started])
 useEffect(()=>{
  const receive=()=>launch(true)
  window.addEventListener('atlas:shared',receive)
  return ()=>window.removeEventListener('atlas:shared',receive)
 },[busy])
 async function launch(receive=false){
  if(busy)return
  wait(true)
  notice('')
  try{
   if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
   if(receive){
    const reply=await fetch('/open-online',{method:'POST',headers:{'Content-Type':'application/json','X-Atlas-Edit':'1'},body:JSON.stringify({shared:true})})
    const state=await reply.json().catch(()=>({}))
    if(!reply.ok||!state.ok)throw Error(state.error||'Could not open Shared with me.')
    setStarted(Date.now())
    return
   }
   const [projects,response]=await Promise.all([fetch('/projects'),fetch(endpoint,{cache:'no-store'})])
   if(!projects.ok||!response.ok)throw Error('Atlas could not read that project.')
   const found=(await projects.json()).find(p=>p.id===project)
   if(!found)throw Error('Choose a registered project first.')
   const data=projectFile(found.name,await response.json(),boardId())
   if(new Blob([data]).size>780000)throw Error('This project is too large to share.')
   const res=await fetch('/open-online',{method:'POST',headers:{'Content-Type':'application/json','X-Atlas-Edit':'1'},body:data})
   const result=await res.json().catch(()=>({}))
   if(!res.ok||!result.ok)throw Error(result.error||'Atlas could not open your browser. Try again.')
   setStarted(Date.now())
   if(document.hasFocus()&&/Windows/.test(navigator.userAgent)){
    window.chrome?.webview?.postMessage('atlas:minimize')
   }
  }catch(e){notice(e.message)}
  finally{wait(false)}
 }
 const id=localStorage.getItem('atlas.share.id.'+project)
 const online=device?.project&&device.project===id&&device.connected>=started
 return <>
  {device?.project&&<button type="button" className="atlasShareAction" onClick={()=>location.assign('/?online='+encodeURIComponent(device.project))} title={device.email}>Open online <ArrowUpRight size={14}/></button>}
  <button type="button" title={online?'Signed in as '+device.email:'Share project'} className="atlasShareAction" aria-label="Share project" disabled={busy} onClick={()=>launch()}><Share2 size={15} strokeWidth={1.8}/><span>{busy?'Opening…':'Share'}</span></button>
  {status&&<Sheet title="Share project" kind="teamLaunch" close={()=>notice('')}>
   <div className="teamLaunchBody">
    <output role="alert">{status}</output>
    <button className="teamPrimary" type="button" disabled={busy} onClick={()=>launch()}>Try again</button>
   </div>
  </Sheet>}
 </>
}
