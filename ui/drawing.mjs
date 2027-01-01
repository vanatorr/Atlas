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
function paint(c,e,box){
 const {type,x,y,width:w,height:h}=e
 c.save()
 if(e.angle){let cx=box[0]+box[2]/2,cy=box[1]+box[3]/2;c.translate(cx,cy);c.rotate(e.angle);c.translate(-cx,-cy)}
 c.translate(x,y)
 c.strokeStyle=e.strokeColor||'#1b2941';c.lineWidth=e.strokeWidth||1;c.globalAlpha=(e.opacity??100)/100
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
    if(e.backgroundColor&&e.backgroundColor!=='transparent'){c.fillStyle=e.backgroundColor;c.fill()}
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
   if(selected.has(e.id)){c.save();c.strokeStyle='#207caa';c.lineWidth=1.4/z;c.setLineDash([5/z,3/z]);c.strokeRect(l-4,t-4,b+8,k+8);c.restore()}
 }
}
