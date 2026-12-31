// Atlas board. World geometry is independent of display scale and device pixel ratio.
export function sceneItems(pieces){
 return pieces.map((p,i)=>({...p,id:p.id||'ink-'+p.type+'-'+Math.round(p.x*10)+'-'+Math.round(p.y*10)+'-'+i}))
}
export const font=e=>(e.fontSize||20)+'px '+([2,3].includes(e.fontFamily)?'Arial':'"Architects Daughter", "Segoe Print", cursive')
export function bounds(e){
 let {x,y,width:w=0,height:h=0,points}=e
 if(e.type==='text'){
   const lines=e.text.split('\n')
   w=e.width||Math.max(...lines.map(l=>l.length))*e.fontSize*.57
   h=lines.length*e.fontSize*(e.lineHeight||1.25)
 }else if(points?.length){
   let l=0,t=0,r=0,b=0
   for(const [a,c] of points){l=Math.min(a,l);t=Math.min(c,t);r=Math.max(a,r);b=Math.max(c,b)}
   return [x+l,y+t,r-l,b-t]
 }
 return [Math.min(x,x+w),Math.min(y,y+h),Math.abs(w),Math.abs(h)]
}
export function pick(list,x,y,z){
 const tol=5/z
 for(let i=list.length-1;i>=0;i--){
   const e=list[i],[l,t,w,h]=bounds(e)
   if(e.locked||x<l-tol||x>l+w+tol||y<t-tol||y>t+h+tol)continue
   if(!e.points)return e
   let px=x-e.x,py=y-e.y
   for(let j=1;j<e.points.length;j++){
    let [a,b]=e.points[j-1],dx=e.points[j][0]-a,dy=e.points[j][1]-b
    const k=Math.max(0,Math.min(1,((px-a)*dx+(py-b)*dy)/(dx*dx+dy*dy||1)))
    if(Math.hypot(px-a-k*dx,py-b-k*dy)<tol+(e.strokeWidth||1))return e
   }
 }
}
function strokePath(c,e){
 const p=e.points
 if(!p?.length)return
 c.moveTo(...p[0])
 if(e.roughness&&p.length===4)c.bezierCurveTo(...p[1],...p[2],...p[3])
 else if(e.type==='freedraw'){
   for(let j=1;j<p.length-1;j++){
     const [x,y]=p[j], [a,b]=p[j+1]
     c.quadraticCurveTo(x,y,(a+x)/2,(b+y)/2)
   }
   c.lineTo(...p.at(-1))
 }else for(let j=1;j<p.length;j++)c.lineTo(...p[j])
 c.stroke()
 if(e.type==='arrow'&&p.length>1){
   const [x,y]=p.at(-1),[a,b]=p.at(-2),n=Math.min(23,Math.max(8,7*e.strokeWidth),.6*Math.hypot(x-a,y-b))
   c.translate(x,y);c.rotate(Math.atan2(y-b,x-a));c.setLineDash([]);c.beginPath()
   c.moveTo(-n,-n*.43);c.lineTo(0,0);c.lineTo(-n,n*.43);c.stroke()
 }
}
// Tactical theme: the canvas draws with hard-coded ink, so remap it (light<->dark) when painting.
const toneCache=new Map()
function tone(color,kind='fg'){
 if(!color||color==='transparent'||typeof document==='undefined'||document.documentElement.dataset.theme!=='tactical')return color
 const key=kind+color;let out=toneCache.get(key);if(out)return out
 let r,g,b,a=''
 const hex=/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color)
 if(hex){
  const value=hex[1].length<6?[...hex[1]].map(x=>x+x).join(''):hex[1]
  ;[r,g,b]=[0,2,4].map(i=>parseInt(value.slice(i,i+2),16))
  a=value.slice(6)
 }else{
  const rgb=/^rgba?\(([^)]+)\)$/.exec(color)
  if(!rgb)return color
  const parts=rgb[1].trim().split(/[ ,/]+/)
  if(parts.length!==3&&parts.length!==4)return color
  ;[r,g,b]=parts.slice(0,3).map(Number)
  if(![r,g,b].every(n=>Number.isFinite(n)&&n>=0&&n<=255))return color
  if(parts.length===4){
   const opacity=parts[3],alpha=opacity.endsWith('%')?Number(opacity.slice(0,-1))/100:Number(opacity)
   if(!Number.isFinite(alpha))return color
   a=Math.round(Math.min(1,Math.max(0,alpha))*255).toString(16).padStart(2,'0')
  }
 }
 const mx=Math.max(r,g,b)/255,mn=Math.min(r,g,b)/255,l=(mx+mn)/2,d=mx-mn,sat=d===0?0:d/(1-Math.abs(2*l-1))
 let h=0;if(d){const R=r/255,G=g/255,B=b/255;h=mx===R?((G-B)/d)%6:mx===G?(B-R)/d+2:(R-G)/d+4;h=(h*60+360)%360}
 const neutral=sat<.3||l>.97||l<.03
 let nl,ns
 if(kind==='bg'){nl=neutral?.045+.86*(1-l):Math.min(.3,.1+.35*(1-l));ns=neutral?.1*(1-Math.abs(2*nl-1)):Math.min(sat*.7,.55)}
 else{ // ink (lines, arrows, text): always bright enough to read on black
  nl=neutral?(l>.6?Math.max(.16,.045+.86*(1-l)):Math.max(.72,.045+.86*(1-l))):Math.max(.68,Math.min(.84,1-l*.6))
  ns=neutral?.1*(1-Math.abs(2*nl-1)):sat*.8}
 const nh=neutral?214:h
 const f=n=>{const k=(n+nh/30)%12,c=ns*Math.min(nl,1-nl);return Math.round(255*(nl-c*Math.max(-1,Math.min(k-3,9-k,1))))}
 out='#'+[f(0),f(8),f(4)].map(x=>x.toString(16).padStart(2,'0')).join('')+a
 toneCache.set(key,out);return out
}
function paint(c,e,box){
 const {type,x,y,width:w,height:h}=e
 c.save()
 if(e.angle){let cx=box[0]+box[2]/2,cy=box[1]+box[3]/2;c.translate(cx,cy);c.rotate(e.angle);c.translate(-cx,-cy)}
 c.translate(x,y)
 c.strokeStyle=tone(e.strokeColor||'#1b2941');c.lineWidth=e.strokeWidth||1;c.globalAlpha=(e.opacity??100)/100
 if(type==='text'){
   c.fillStyle=c.strokeStyle;c.font=font(e);c.textBaseline='alphabetic'
   c.textAlign=e.textAlign||'left'
   const start=e.textAlign==='right'?w:e.textAlign==='center'?w/2:0
   e.text.split('\n').forEach((l,i)=>c.fillText(l,start,(.94+i*(e.lineHeight||1.25))*e.fontSize))
 }else{
   c.beginPath()
   if(e.strokeStyle==='dashed')c.setLineDash([7,6])
   if(e.points)strokePath(c,e)
   else{
    if(type==='ellipse')c.ellipse(w/2,h/2,Math.abs(w/2),Math.abs(h/2),0,0,Math.PI*2)
    else if(type==='diamond'){c.moveTo(w/2,0);c.lineTo(w,h/2);c.lineTo(w/2,h);c.lineTo(0,h/2);c.closePath()}
    else c.roundRect(0,0,w,h,e.roundness?Math.min(11,Math.abs(h/5)):0)
    if(e.backgroundColor&&e.backgroundColor!=='transparent'){c.fillStyle=tone(e.backgroundColor,'bg');c.fill()}
    c.stroke()
   }
 }
 c.restore()
}
export function render(el,s,items,selected,editing){
 const {width:w,height:h,scrollX:x,scrollY:y}=s,z=s.zoom.value,d=Math.min(window.devicePixelRatio||1,2)
 if(w<=0||h<=0)return
 const W=Math.round(w*d),H=Math.round(h*d)
 if(el.width!==W||el.height!==H){el.width=W;el.height=H}
 const c=el.getContext('2d')
 c.resetTransform();c.clearRect(0,0,W,H)
 c.setTransform(d*z,0,0,d*z,d*z*x,d*z*y)
 c.lineJoin=c.lineCap='round'
 for(const e of items){
   const box=bounds(e),[l,t,b,k]=box
   if(e===editing||e.id===s.inlineHidden||e.isDeleted)continue
   if(!e.angle&&((l+x+b)*z< -50||(t+y+k)*z< -50||(l+x)*z>w+50||(t+y)*z>h+50))continue
   paint(c,e,box)
   if(selected.has(e.id)){c.save();c.strokeStyle=tone('#207caa');c.lineWidth=1.4/z;c.setLineDash([5/z,3/z]);c.strokeRect(l-4,t-4,b+8,k+8);c.restore()}
 }
}
