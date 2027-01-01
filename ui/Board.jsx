import React,{useLayoutEffect,useRef,useState} from 'react'
import {MousePointer2,Hand,PenLine,Type,Square,Circle,MoveUpRight,Minus,Eraser,Undo2,Redo2,Trash2} from 'lucide-react'
import {pick,render,font} from './drawing.mjs'
import '@fontsource/architects-daughter/latin-400.css'

const tools=[
 ['select',MousePointer2,'v'],['hand',Hand,'h'],['freedraw',PenLine,'p'],['text',Type,'t'],
 ['rectangle',Square,'r'],['ellipse',Circle,'o'],['line',Minus,'l'],['arrow',MoveUpRight,'a'],['eraser',Eraser,'e']
]
function attach(canvas,viewport){
 const host=canvas.parentElement
 const state={width:host.clientWidth,height:host.clientHeight,scrollX:0,scrollY:0,zoom:{value:1}}
 const changes=new Set(),scroll=new Set(),selected=new Set(),past=[],future=[]
 let items=[],raf=0,drag,editor,editing,disposed=false
 const repaint=()=>{
  if(raf||disposed)return
  raf=requestAnimationFrame(()=>{raf=0;render(canvas,state,items,selected,editing)})
 }
 const scrollChanged=()=>{repaint();for(const f of scroll)f(state.scrollX,state.scrollY,state.zoom)}
 const notify=()=>{repaint();for(const f of changes)f(items,state)}
 const listen=list=>fn=>{list.add(fn);return ()=>list.delete(fn)}
 function remember(){past.push(items);if(past.length>60)past.shift();future.length=0}
 const commit=next=>{remember();items=next;notify()}
 const unselect=()=>{selected.clear();repaint()}
 function action(type){
   finishText()
   if(type==='delete'&&selected.size){commit(items.filter(e=>!selected.has(e.id)));unselect()}
   if(type==='undo'||type==='redo'){
     const [src,dest]=type==='undo'?[past,future]:[future,past]
     if(src.length){dest.push(items);items=src.pop();unselect();notify()}
   }
 }
 const point=e=>{const box=canvas.getBoundingClientRect(),z=state.zoom.value;return [(e.clientX-box.x)/z-state.scrollX,(e.clientY-box.y)/z-state.scrollY]}
 const shape=(type,x,y)=>({id:'draw-'+crypto.randomUUID(),x,y,type,strokeColor:api.ink,strokeWidth:api.weight})
 function finishText(cancel=false){
   if(!editor)return
   const input=editor,el=editing
   editor=editing=null;state.editingTextElement=null
   const value=input.value.trimEnd()
   input.remove()
   if(!cancel&&value&&el.text!==value){
     const next={...el,text:value,originalText:value,width:undefined}
     commit(items.includes(el)?items.map(e=>e===el?next:e):[...items,next])
   }
   repaint()
 }
 function write(el){
   editing=el;state.editingTextElement=el
   const input=editor=document.createElement('textarea'),z=state.zoom.value
   input.value=el.text||'';input.setAttribute('aria-label','Write on board')
   const left=(el.x+state.scrollX)*z,top=(el.y+state.scrollY)*z
   Object.assign(input.style,{position:'absolute',zIndex:6,left:Math.max(0,Math.min(left,state.width-180))+'px',top:Math.max(0,Math.min(top,state.height-110))+'px',width:Math.max(180,Math.min(520,state.width-left-8))+'px',height:'108px',font:font({...el,fontSize:Math.max(15,el.fontSize*z)}),color:el.strokeColor,background:'#fffefa',border:'1px solid #6498ae',borderRadius:'4px'})
   input.onblur=()=>finishText()
   input.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'||(e.key==='Enter'&&!e.shiftKey)){e.preventDefault();finishText(e.key==='Escape');canvas.focus()}}
   host.append(input);input.focus();repaint()
 }
 function press(e){
   if(e.button!==0)return
   const [x,y]=point(e),tool=api.tool
   if(!api.edit&&e.target!==canvas)return
   const hit=pick(items,x,y,state.zoom.value)
   if(!api.edit&&hit?.groupIds?.length)return
   canvas.focus({preventScroll:true})
   if(api.edit&&tool==='text'){e.preventDefault();write(hit?.type==='text'?hit:{...shape('text',x,y),fontSize:24,fontFamily:api.plain?2:5});return}
   const kind=!api.edit||tool==='hand'?'pan':tool
   drag={id:e.pointerId,x,y,cx:e.clientX,cy:e.clientY,ox:state.scrollX,oy:state.scrollY,left:viewport?.current?.scrollLeft,top:viewport?.current?.scrollTop,kind,base:items}
   if(kind==='select'||kind==='eraser'){
     if(!e.shiftKey&&!selected.has(hit?.id))unselect()
     if(!hit){drag.kind='pan'}
     else{
       const group=hit.groupIds?.at(-1)
       for(const a of items)if(a===hit||group&&a.groupIds?.includes(group))selected.add(a.id)
       if(kind==='eraser'){action('delete');drag=null;return}
     }
   }else if(kind!=='pan'){unselect();drag.shape=shape(kind,x,y);drag.points=[[0,0]]}
   canvas.setPointerCapture(e.pointerId);state.draggingElement=drag;repaint()
 }
 function move(e){
   if(!drag||drag.id!==e.pointerId)return
   const [a,b]=point(e),{kind,x,y,base,shape,points}=drag,dx=a-x,dy=b-y
   if(kind==='pan'){
    if(viewport?.current){
      viewport.current.scrollTo(drag.left+drag.cx-e.clientX,drag.top+drag.cy-e.clientY)
      return
    }
    state.scrollX=drag.ox+(e.clientX-drag.cx)/state.zoom.value
    state.scrollY=drag.oy+(e.clientY-drag.cy)/state.zoom.value
    scrollChanged();return
   }
   if(kind==='select')items=base.map(el=>selected.has(el.id)?{...el,x:el.x+dx,y:el.y+dy}:el)
   else if(kind==='freedraw'){points.push([dx,dy]);items=[...base,{...shape,points}]}
   else if(kind==='line'||kind==='arrow')items=[...base,{...shape,points:[[0,0],[dx,dy]]}]
   else items=[...base,{...shape,x:Math.min(x,a),y:Math.min(y,b),width:Math.abs(dx),height:Math.abs(dy),roundness:true}]
   repaint()
 }
 function finish(e){
   if(!drag||drag.id!==e.pointerId)return
   const base=drag.base
   drag=state.draggingElement=null
   if(e.type==='pointercancel'){items=base;repaint()}
   else if(items!==base){const next=items;items=base;commit(next)}
 }
 function wheel(e){
   if(e.target!==canvas)return
   e.preventDefault()
   const [x,y]=point(e),z=state.zoom.value
   if(e.ctrlKey||e.metaKey){
     const next=Math.max(.1,Math.min(5,z*Math.exp(-e.deltaY*.002)))
     state.scrollX+=(x+state.scrollX)*(z/next-1)
     state.scrollY+=(y+state.scrollY)*(z/next-1)
     state.zoom={value:next}
   }else{
    state.scrollX-=(e.shiftKey?e.deltaY:e.deltaX)/z
    state.scrollY-=(e.shiftKey?0:e.deltaY)/z
   }
   scrollChanged()
 }
 const resize=()=>{state.width=host.clientWidth;state.height=host.clientHeight;scrollChanged()}
 const observer=new ResizeObserver(resize);observer.observe(host)
 const api={
  ink:'#17263b',weight:2,tool:'select',edit:false,plain:false,action,finishText,
  getSceneElements:()=>items,getAppState:()=>state,onScrollChange:listen(scroll),onChange:listen(changes),
  updateScene({elements,appState}){
   Object.assign(state,appState)
   if(elements){items=elements;unselect();notify()}
   scrollChanged()
  },
  history:{clear(){past.length=future.length=0}},
  dispose(){finishText();disposed=true;observer.disconnect();cancelAnimationFrame(raf);canvas.removeEventListener('wheel',wheel)},
  input:{onPointerDown:press,onPointerMove:move,onPointerUp:finish,onPointerCancel:finish,onLostPointerCapture:finish,
   onDoubleClick(e){if(!api.edit||api.tool!=='select')return;const hit=pick(items,...point(e),state.zoom.value);if(hit?.type==='text')write(hit)}}
 }
 if(!viewport)canvas.addEventListener('wheel',wheel,{passive:false})
 document.fonts.load('24px "Architects Daughter"').then(repaint)
 return api
}
export function Board({ready,edit,plain,viewport}){
 const ref=useRef(),[api,set]=useState(null),[tool,choose]=useState('select'),[ink,Ink]=useState('#17263b'),[weight,Weight]=useState(2)
 useLayoutEffect(()=>{const a=attach(ref.current,viewport);ready(a);set(a);return ()=>a.dispose()},[])
 useLayoutEffect(()=>{
  if(!api)return
  Object.assign(api,{edit,tool,ink,weight,plain})
  if(!edit)return
  function key(e){
   if(e.target.closest('textarea,input,dialog')||document.querySelector('dialog[open]'))return
   const k=e.key.toLowerCase()
   if(e.ctrlKey||e.metaKey){
    if(k==='z'||k==='y'){e.preventDefault();api.action(k==='y'||e.shiftKey?'redo':'undo')}
    return
   }
   if(k==='delete'||k==='backspace'){e.preventDefault();api.action('delete')}
   const found=tools.find(([,_,shortcut])=>shortcut===k)
   if(found||k==='escape')choose(found?.[0]||'select')
  }
  window.addEventListener('keydown',key)
  return ()=>window.removeEventListener('keydown',key)
 },[api,edit,tool,ink,weight,plain])
 return <><canvas className="atlasCanvas" tabIndex={viewport&&!edit?-1:0} aria-label="Atlas drawing surface" ref={ref} {...api?.input} style={{cursor:edit?tool==='select'?'default':tool==='hand'?'grab':'crosshair':'default'}}/>
 {edit&&api&&<div role="toolbar" aria-label="Board tools" className="drawingKit">
 {tools.map(([name,Icon,key])=><button key={name} title={(name==='freedraw'?'Pen':name)+' ('+key.toUpperCase()+')'} aria-pressed={tool===name} onClick={()=>choose(name)}><Icon size={17}/></button>)}
 <input aria-label="Ink color" type="color" value={ink} onChange={e=>Ink(e.target.value)}/>
 <input aria-label="Line width" type="range" min="1" max="8" value={weight} onChange={e=>Weight(+e.target.value)}/>
 {[[Undo2,'undo'],[Redo2,'redo'],[Trash2,'delete']].map(([Icon,k])=><button key={k} title={k} onClick={()=>api.action(k)}><Icon size={16}/></button>)}
 </div>}</>
}


