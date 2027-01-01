import {Picker} from './controls'
import {FolderOpen,Folder,Users} from 'lucide-react'
import React from "react"
const linkedProject=new URLSearchParams(location.search).get('project')
export const project = linkedProject||localStorage.getItem("atlas.project")||"demo"
const transitionKey='atlas.project.transition'
let entering=false
try{
 const transition=JSON.parse(sessionStorage.getItem(transitionKey)||'null')
 entering=transition?.project===project&&Date.now()-transition.at<15000
 sessionStorage.removeItem(transitionKey)
}catch{}
export const enteringProject=entering
let switching=false
export function switchProject(id,route=null){
 if(switching||id===project)return false
 switching=true
 try{localStorage.setItem('atlas.project',id);sessionStorage.setItem(transitionKey,JSON.stringify({project:id,at:Date.now()}))}catch{}
 const url=new URL(location.href)
 url.searchParams.set('project',id)
 const change=()=>{history.replaceState(route,'',url.href);location.reload()}
 if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){setTimeout(change,0)}
 else{document.documentElement.classList.add('atlasProjectLeaving');setTimeout(change,145)}
 return true
}
export const isGame=false
export const endpoint='/data?project='+encodeURIComponent(project)
export const agentName=desk=>desk==='Local-user'?'Local edit':desk
export function ProjectSwitch(){
 const [choices,C]=React.useState([])
 React.useEffect(()=>{fetch('/projects').then(r=>r.json()).then(C).catch(()=>C([]))},[])
 return <Picker title="Switch project" trigger={choices.find(c=>c.id===project)?.name||project}
 kind="projectPicker" Icon={FolderOpen} selected={project} items={[...choices.map(c=>({key:c.id,text:c.name,icon:c.id===project?FolderOpen:Folder})),
  {key:':shared',text:'Shared with me',icon:Users}]}
 onSelect={async id=>{
   if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
   if(window.atlasEditing)return
   if(id===':shared'){
    window.dispatchEvent(new Event('atlas:shared'))
    return
   }
   switchProject(id)
 }}/>
}
