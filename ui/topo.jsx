import React,{useEffect,useRef,useState} from 'react'

// Tactical theme backdrop: slowly drifting topographic contour lines (marching squares over
// layered value noise), drawn on one fixed canvas behind the app. Only mounted in Tactical.
// Panels, buttons and the sidebar stay solid above it. ~30 fps, paused when the window is hidden,
// one still frame under prefers-reduced-motion.
const mix=(a,b,t)=>a+(b-a)*t,sm=t=>t*t*(3-2*t)
let R
function prepareNoise(){
 if(R)return
 R=new Float32Array(65536)
  for(let i=0;i<R.length;i++){const s=Math.sin((i+1)*127.1+11.7)*43758.5453;R[i]=s-Math.floor(s)}
}
const vn=(x,y)=>{
 const xi=Math.floor(x),yi=Math.floor(y),u=sm(x-xi),v=sm(y-yi),q=(a,b)=>R[((b&255)<<8)+(a&255)]
 return mix(mix(q(xi,yi),q(xi+1,yi),u),mix(q(xi,yi+1),q(xi+1,yi+1),u),v)
}
const LEVELS=26

export default function Topo(){
 const ref=useRef(),[on,set]=useState(false)
 useEffect(()=>{
  const sync=()=>set(document.documentElement.dataset.theme==='tactical')
  sync();window.addEventListener('atlas-theme',sync)
  return ()=>window.removeEventListener('atlas-theme',sync)
 },[])
 useEffect(()=>{
  if(!on)return
  prepareNoise()
  const cv=ref.current,g=cv.getContext('2d'),motion=matchMedia('(prefers-reduced-motion:reduce)')
  let still=motion.matches
  let W=0,H=0,raf=0,last=0,hs=0,hx=0,hy=0,F=new Float32Array(0),nx=0,ny=0,C=11
  const m={on:false,x:0,y:0}
  const size=()=>{
   const d=Math.min(devicePixelRatio||1,1.5);W=innerWidth;H=innerHeight
   cv.width=Math.round(W*d);cv.height=Math.round(H*d);g.setTransform(d,0,0,d,0,0)
   C=W<900?10:12;nx=Math.ceil(W/C)+1;ny=Math.ceil(H/C)+1;F=new Float32Array(nx*ny)
   if(still)draw(4000)
  }
  function draw(t){
   const o=t*.000022
   hs+=((m.on?1:0)-hs)*.06
   if(m.on){hx+=(m.x-hx)*.09;hy+=(m.y-hy)*.09}
   const f=(x,y)=>vn(x*.0042+7+o,y*.0052+3)*.68+vn(x*.0105+40,y*.0125+9+o*2)*.25+vn(x*.026,y*.028+60)*.07+hs*.28*Math.exp(-((x-hx)**2+(y-hy)**2)/26000)
   for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)F[j*nx+i]=f(i*C,j*C)
   g.clearRect(0,0,W,H)
   for(let l=0;l<LEVELS;l++){
    const v=.16+l*.03,big=l%5===0
    g.beginPath()
    for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
     const a=F[j*nx+i],b=F[j*nx+i+1],c=F[(j+1)*nx+i+1],d=F[(j+1)*nx+i]
     const k=(a>v)|(b>v)<<1|(c>v)<<2|(d>v)<<3
     if(!k||k===15)continue
     const x=i*C,y=j*C
     const T=()=>[x+C*(v-a)/(b-a),y],Rr=()=>[x+C,y+C*(v-b)/(c-b)],B=()=>[x+C*(v-d)/(c-d),y+C],L=()=>[x,y+C*(v-a)/(d-a)]
     const s=(p,q)=>{g.moveTo(p[0],p[1]);g.lineTo(q[0],q[1])}
     switch(k){
      case 1:case 14:s(L(),T());break
      case 2:case 13:s(T(),Rr());break
      case 3:case 12:s(L(),Rr());break
      case 4:case 11:s(Rr(),B());break
      case 6:case 9:s(T(),B());break
      case 7:case 8:s(L(),B());break
      case 5:s(L(),T());s(Rr(),B());break
      case 10:s(T(),Rr());s(L(),B());break
     }
    }
    g.lineWidth=big?1.1:.7
    g.strokeStyle=big?'rgba(150,190,220,.30)':'rgba(120,158,190,.14)'
    g.stroke()
   }
  }
  const loop=t=>{raf=0;if(document.hidden||still)return;raf=requestAnimationFrame(loop);if(t-last<33)return;last=t;draw(t+9000)}
  const start=()=>{
   if(document.hidden){cancelAnimationFrame(raf);raf=0}
   else if(!still&&!raf)raf=requestAnimationFrame(loop)
  }
  const move=e=>{m.x=e.clientX;m.y=e.clientY;if(!m.on){hx=m.x;hy=m.y}m.on=e.pointerType!=='touch'}
  const leave=()=>{m.on=false}
  const motionChanged=()=>{
   still=motion.matches
   if(still){cancelAnimationFrame(raf);raf=0;draw(4000)}
   else start()
  }
  motion.addEventListener('change',motionChanged)
  size();start()
  addEventListener('resize',size);addEventListener('pointermove',move,{passive:true});document.addEventListener('pointerleave',leave)
  document.addEventListener('visibilitychange',start)
  return ()=>{motion.removeEventListener('change',motionChanged);cancelAnimationFrame(raf);removeEventListener('resize',size);removeEventListener('pointermove',move);document.removeEventListener('pointerleave',leave);document.removeEventListener('visibilitychange',start)}
 },[on])
 return on?<canvas ref={ref} className="topoBackdrop" aria-hidden="true"/>:null
}
