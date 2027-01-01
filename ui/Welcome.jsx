import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Check,Copy,PenLine,Type} from 'lucide-react'
import mark from './atlas-mark.png'
import './welcome.css'

const seenKey='atlas.welcome.v1'
function firstVisit(){
 // An incomplete setup must resume even after navigation has saved preferences.
 try{
  const state=localStorage.getItem(seenKey)
  if(state)return state==='pending'
  if(localStorage.getItem('atlas.appearance.v1'))return false
  localStorage.setItem(seenKey,'pending')
 }catch{}
 return true
}

export function useWelcome(settings,save){
 const [theme,preview]=useState(()=>firstVisit()?'paper':null)
 function close(){
  preview(null)
  try{localStorage.setItem(seenKey,'1')}catch{}
 }
 async function open(){
  if(window.atlasInlineDraft&&!await window.atlasInlineDraft.finish())return
  preview(settings.default==='plain'?'plain':'paper')
 }

 return {theme,preview,open,close,apply:()=>save({...settings,default:theme})}
}

function starter(){
 return `Help me get started with Atlas. First check whether the Atlas MCP tools are connected. If they are missing, show me how to connect them and wait.

Ask me what I want to work on. If I am starting from scratch, help me pick a name and define the first outcome. Show me a short plan and ask for approval before creating anything. If I want to join an existing project, help me find it or ask for my invitation. Confirm the project with me before opening it.

Once we have a project, call roadmap_start with its confirmed ID and full=true. Summarize the goal, progress and next step in plain language. Wait for me to assign work.

For assigned work, read the full task with roadmap_query. Check roadmap_knowledge with project and task_id before each claim, contribution, update or revert. Verify scope, sources, ownership, prerequisites and resources. Stop on conflicts or missing approval. Use roadmap_claim with the latest expected_revision and your own desk and chat identity. Re-read after writes.

Verify outcomes against the baseline, including failure, recovery and a counterexample. Record actual results, evidence, risks and next steps in roadmap_update. Submit tested work for review and call roadmap_release. Only an independent reviewer in a separate chat may mark work done. Use the current review_revision and proof with five distinct “case => observed result” checks (normal, alternate, recovery, comparison, challenge), reviewed evidence files, risks and handoff. Preserve human approval requirements.

Keep Knowledge as unnumbered questions and answers with sources. Keep system diagrams separate. Never include secrets in Atlas.`
}

function ThemeChoice({value,theme,preview,name,Icon}){
 const active=theme===value
 return <button className={'welcomeOption '+value} aria-pressed={active} onClick={()=>preview(value)}>
  <span className="welcomeSample" aria-hidden="true">
   <span><Check size={16}/> Define scope</span>
   <span><span className="welcomeDot"/> Review changes</span>
  </span>
  <span className="welcomeOptionName"><Icon size={17}/>{name}<span className="welcomeRadio">{active&&<Check size={13} strokeWidth={3}/>}</span></span>
 </button>
}

export function Welcome({theme,preview,close,apply}){
 const [second,step]=useState(false),[copyState,copied]=useState(''),[unsaved,warn]=useState(false)
 const prompt=starter(),field=useRef(),heading=useRef()
 useEffect(()=>{heading.current.focus()},[second])
 function next(){
  try{apply();warn(false)}catch{warn(true)}
  step(true)
 }
 async function copy(){
  if(copyState==='ok')return
  try{
   await navigator.clipboard.writeText(prompt)
   copied('ok')
  }catch{
   field.current?.focus()
   field.current?.select()
   copied('manual')
  }
 }
 return <main className="welcomeSpace" onKeyDown={event=>{
  event.stopPropagation()
 }}>
  <div className="welcomeSheet">
   <div className="welcomeBrand"><img width="31" height="31" alt="" src={mark}/> Atlas
    <span>Step {second?2:1} of 2</span>
   </div>
   <h1 tabIndex={-1} ref={heading}>{second?'Connect your AI':'Welcome to Atlas'}</h1>
   {!second?<><p>Track work, decisions and reviews in one place. Choose a default theme for your workspace.</p>
    <div className="welcomeOptions" role="group" aria-label="Choose a theme">
     <ThemeChoice name="Whiteboard" Icon={PenLine} value="paper" {...{theme,preview}}/>
     <ThemeChoice name="Normal" Icon={Type} value="plain" {...{theme,preview}}/>
    </div>
    <p className="welcomeHint">You can change this in Settings. Individual page preferences stay in place.</p>
   </>:<>
    <p>Paste this into a chat connected to the Atlas MCP server. Your AI will help you start a project or join one.</p>
    <div className="welcomePrompt">
     <div><b>Starter prompt</b><button onClick={copy}>{copyState==='ok'?<Check size={16}/>:<Copy size={16}/>}{copyState==='ok'?'Copied':'Copy prompt'}</button></div>
     <textarea aria-label="Starter prompt" readOnly value={prompt} ref={field} spellCheck={false} onCopy={event=>{
      const input=event.currentTarget
      if(event.isTrusted&&event.clipboardData&&input.selectionStart===0&&input.selectionEnd===prompt.length){
       event.clipboardData.setData('text/plain',prompt)
       event.preventDefault()
       copied('ok')
      }
     }}/>
    </div>
    <p className="welcomeHint" role="status">{copyState==='manual'?'Press Ctrl+C or ⌘C to copy the selected prompt.':copyState==='ok'?'Copied. Paste it into your AI chat when you’re ready.':'Copy the prompt to open your workspace.'}</p>
    {unsaved&&<p role="alert">Atlas couldn’t save this theme. It will last for this session only.</p>}
   </>}
   <div className="welcomeActions">
    {second?<button onClick={()=>step(false)}><ArrowLeft size={16}/>Back</button>:<span/>}
    <button className="welcomeNext" disabled={second&&copyState!=='ok'} onClick={second?()=>{if(copyState==='ok')close()}:next}>{second?'Open workspace':'Continue'}<ArrowRight size={17}/></button>
   </div>
  </div>
 </main>
}
