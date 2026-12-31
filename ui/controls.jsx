import React,{useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Settings2,Check,PenLine,Type,X,RotateCcw,ChevronDown,RefreshCw,Bell,Crosshair} from 'lucide-react'

const prefKey='atlas.appearance.v1'
const pages=['Overview','Build sequence','Status','Dependencies','Other diagrams','Tasks','Research','Departments','Task detail','History']
export const Appearance=React.createContext('paper')
export function pageName({view,id,area,focus}){
 if(id)return 'Task detail'
 if(area)return 'Departments'
 if(view!=='Whiteboard')return view
 return ({world:'Build sequence',status:'Status',links:'Dependencies'})[focus]||'Other diagrams'
}
export function useAppearance(page){
 const [settings,set]=useState(()=>{try{return JSON.parse(localStorage.getItem(prefKey))||{}}catch{return {}}})
 const save=next=>{set(next);localStorage.setItem(prefKey,JSON.stringify(next))}
 const raw=settings[page]||settings.default||'paper'
 // Tactical keeps Normal's behaviour (layout, drawing, icons); only the theme flag differs.
 const tactical=raw==='tactical'
 useLayoutEffect(()=>{
  if(tactical)document.documentElement.dataset.theme='tactical'
  else delete document.documentElement.dataset.theme
  window.dispatchEvent(new Event('atlas-theme'))
  window.chrome?.webview?.postMessage?.(tactical?'atlas:theme-dark':'atlas:theme-light')
 },[tactical])
 return {mode:tactical?'plain':raw,settings,save}
}
// Top layer keeps the note stack and canvas transforms out of the stacking order.
export function Sheet({title,children,close,anchor,kind='',focus}){
 const ref=useRef()
 const mode=React.useContext(Appearance)
 useLayoutEffect(()=>{
   const dialog=ref.current
   dialog.showModal()
   const place=()=>{
     if(!anchor?.current)return
     const r=anchor.current.getBoundingClientRect(),w=dialog.offsetWidth,h=dialog.offsetHeight
     const x=kind==='jumpPicker'?r.x+r.width/2-w/2:r.left
     const y=r.bottom+h+16<=innerHeight?r.bottom+8:Math.max(12,Math.min(innerHeight-h-12,r.top-h-8))
     dialog.style.left=Math.max(12,Math.min(innerWidth-w-12,x))+'px'
     dialog.style.top=y+'px'
   }
   place()
   const observer=new ResizeObserver(place)
   if(anchor)observer.observe(dialog)
   window.addEventListener('resize',place)
   if(focus)dialog.querySelector(focus)?.focus()
   return ()=>{observer.disconnect();window.removeEventListener('resize',place);dialog.close()}
 },[])
 return createPortal(<dialog ref={ref} className={'atlasSheet '+kind+' '+mode+(anchor?' anchored':'')} aria-label={title}
   onCancel={e=>{e.preventDefault();close()}} onPointerDown={e=>{
    if(e.target!==ref.current)return
    const r=ref.current.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
   }}>
   <div className="sheetHead"><h2>{title}</h2><button aria-label="Close" onClick={close}><X size={18}/></button></div>
   {children}
 </dialog>,document.body)
}
export function Settings({settings,save,onReload,notificationSettings}){
 const [open,show]=useState(false),[tab,setTab]=useState('appearance')
 const base=settings.default||'paper'
 function option(page,value,title,Icon){
   return <button key={value} type="button" aria-pressed={(settings[page]||(page==='default'?'paper':'auto'))===value}
      onClick={()=>{const next={...settings};if(value==='auto')delete next[page];else next[page]=value;save(next)}}>
      {Icon&&<Icon size={16}/>}{title}</button>
 }
 return <><button title="Appearance settings" aria-label="Appearance settings" onClick={()=>show(true)}><Settings2 size={18}/><span>Settings</span></button>
 {open&&<Sheet title="Settings" kind="settingsSheet" close={()=>show(false)}>
  <div className="settingsTabs" role="tablist" aria-label="Settings sections" onKeyDown={e=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)||!notificationSettings)return
   e.preventDefault();const next=e.key==='Home'?'appearance':e.key==='End'?'notifications':tab==='appearance'?'notifications':'appearance';setTab(next);e.currentTarget.querySelector(`[data-tab="${next}"]`)?.focus()
  }}><button role="tab" id="settings-appearance-tab" data-tab="appearance" aria-selected={tab==='appearance'} aria-controls="settings-content" tabIndex={tab==='appearance'?0:-1} onClick={()=>setTab('appearance')}><PenLine size={17}/> Appearance</button>{notificationSettings&&<button role="tab" id="settings-notifications-tab" data-tab="notifications" aria-selected={tab==='notifications'} aria-controls="settings-content" tabIndex={tab==='notifications'?0:-1} onClick={()=>setTab('notifications')}><Bell size={17}/> Notifications</button>}</div>
  <div className="settingsBody" id="settings-content" role="tabpanel" aria-labelledby={`settings-${tab}-tab`}>
   {tab==='appearance'||!notificationSettings?<>
    <section className="settingsDefault"><div><h3>Default for all pages</h3><p>Choose how your workspace looks.</p></div><div className="settingsDefaultChoices"><div role="group" aria-label="Default appearance">{option('default','paper','Whiteboard',PenLine)}{option('default','plain','Normal',Type)}{option('default','tactical','Tactical',Crosshair)}</div></div></section>
    <section className="settingsOverrides"><div className="settingsSectionHead"><div><h3>Page appearance</h3><p>Auto follows the workspace default.</p></div><button className="resetPrefs" title="Use default on every page" onClick={()=>save({default:base})}><RotateCcw size={15}/> Reset all</button></div>
     <div className="prefList">{pages.map(page=><div className="prefRow" key={page}><span>{page}</span><div role="group" aria-label={page}>
      {option(page,'auto','Auto')}{option(page,'paper','Whiteboard')}{option(page,'plain','Normal')}{option(page,'tactical','Tactical')}
     </div></div>)}</div>
    </section>
   </>:React.cloneElement(notificationSettings,{onPreviewClose:()=>show(false)})}
  </div>
  {onReload&&<div className="settingsFooter"><button className="reloadPreference" onClick={()=>{show(false);void onReload()}}><RefreshCw size={15}/> Reload Atlas</button></div>}
 </Sheet>}</>
}
export function Picker({title,trigger,items,selected,onSelect,Icon,kind=''}){
 const anchor=useRef(),[open,show]=useState(false)
 return <>
 <button className={'pickerButton '+kind} ref={anchor} title={title} aria-haspopup="dialog" aria-expanded={open} onClick={()=>show(true)}>{Icon&&<Icon size={16}/>}<span>{trigger}</span><ChevronDown size={15}/></button>
 {open&&<Sheet kind={'listPicker '+kind} title={title} anchor={anchor} close={()=>show(false)} focus="[aria-current=true]">
 <div className="pickList" onKeyDown={e=>{
   if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
   e.preventDefault()
   const nodes=[...e.currentTarget.querySelectorAll('button')]
   const i=nodes.indexOf(document.activeElement)
   nodes[e.key==='Home'?0:e.key==='End'?nodes.length-1:(i+(e.key==='ArrowDown'?1:-1)+nodes.length)%nodes.length].focus()
 }}>
 {items.map(({key,text,sub,icon:Glyph})=><button key={key} aria-current={key===selected} onClick={()=>{show(false);if(key!==selected)onSelect(key)}}>
 {Glyph&&<Glyph size={18}/>}<span>{text}{sub&&<small>{sub}</small>}</span>{key===selected&&<Check size={18}/>}</button>)}
 </div></Sheet>}</>
}



