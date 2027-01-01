import {createRequire} from 'node:module'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const b=await chromium.launch({channel:'chrome',headless:true})
try{
 let transferCalls=0
 async function page(width=1350){
  const ctx=await b.newContext({viewport:{width,height:815}})
  const p=await ctx.newPage()
  await ctx.route('http://127.0.0.1:*/transfer',r=>{transferCalls++;return r.abort('blockedbyclient')})
  p.on('pageerror',e=>console.log('Error',e.message.slice(0,85)))

  p.setDefaultTimeout(4200)
  return p
 }
 const assert=(v)=>{if(!v)throw Error('Private scope failed')}
 const c=async(sel,t)=>t.locator(sel).click()
 const ready=async(sel,t=p)=>t.locator(sel).waitFor({timeout:4500})

 const origin='http://localhost:19350'
 const url=origin+'/p/25b9d8e3-77dc-4a68-a726-94863b3702fe'
 const api=(page,body)=>page.evaluate(async body=>{
  const r=await fetch('/api',{method:'POST',headers:{'X-Atlas-Team':'1','Content-Type':'application/json'},body:JSON.stringify({project:location.pathname.split('/').at(-1),...body})})
  return {status:r.status,data:await r.json()}
 },body)
 const check=(v,expected=200)=>{if(v.status!==expected)throw Error('Server returned '+v.status+' '+v.data.error);return v.data}
 // The browser receives a local stand-in for the Google-rendered account button.
 async function withGoogle(tab,name){
  await tab.route(origin+'/assets/board.js',async r=>{
   const reply=await r.fetch()
   await r.fulfill({response:reply,body:(await reply.text()).replaceAll('127.0.0.1:47832','127.0.0.1:19352').replaceAll('127.0.0.1:47833','127.0.0.1:19353')})
  })
  await tab.route('https://accounts.google.com/gsi/client',r=>r.fulfill({
   contentType:'text/javascript',body:`
    window.google={accounts:{id:{
     initialize(opts){this.config=opts},
     renderButton(node){
      const cfg=this.config
      if(cfg.ux_mode!=='popup'||cfg.auto_select||!cfg.client_id||!cfg.nonce)throw Error('Account picker options')
      const go=document.createElement('button')
      go.textContent='Continue with Google'
      go.onclick=async()=>{
       const reply=await fetch('/test-only/google-credential?user=${name}&nonce='+encodeURIComponent(cfg.nonce))
       await cfg.callback(await reply.json())
      }
      node.append(go)
     }
    }}}
   `
  }))
 }
 const googleOwner=await page()
 await withGoogle(googleOwner,'google-owner')
 await googleOwner.goto(url+'#publish='+process.env.ATLAS_TEST_TICKET)
 const pick='button:has-text("Continue with Google")'
 await ready(pick,googleOwner)
 assert(await googleOwner.locator('input[type="email"]').count()===0)
 await c(pick,googleOwner)
 await ready('input[type="email"]',googleOwner)
 assert(transferCalls===0)
 const current=url.split('/').at(-1)
 const start={action:'startShare',ticket:process.env.ATLAS_TEST_TICKET,project:current}
 assert(check(await api(googleOwner,start)).ready)
 check(await api(googleOwner,{...start,project:current.replace(/^./,current[0]==='b'?'c':'b')}),403)
 await googleOwner.locator('input[type="email"]').fill('google-recipient@example.test')
 await c('#save',googleOwner)
 const link=await googleOwner.locator('textarea[readonly]').inputValue()
 const outsider=await page()
 await withGoogle(outsider,'google-other')
 await outsider.goto(link)
 await c(pick,outsider)
 await ready('button:has-text("another Google account")',outsider)
 assert(check(await api(outsider,{action:'me'})).projects.length===0)
 check(await api(outsider,start),403)
 const approved=await page(375)
 await withGoogle(approved,'google-recipient')
 await approved.goto(link)
 await c(pick,approved)
 await ready('#dashboard',approved)
 assert(check(await api(approved,{action:'me'})).projects.length===1)
 assert(transferCalls===0)
 const app=await page()
 const local='http://127.0.0.1:19352'
 const started=await app.request.post(local+'/open-online',{headers:{Origin:local,'X-Atlas-Edit':'1'},data:{shared:true}})
 assert(started.ok()&&(await started.json()).ok)
 const {ticket}=await (await app.request.get(origin+'/test-only/open-desktop')).json()
 const open={action:'startOpen',ticket,project:current}
 check(await api(outsider,open),403)
 await approved.goto(origin+'/#receive='+ticket)
 await ready('.sharedProject',approved)
 assert(await approved.locator('.sharedProject').count()===1)
 await c('.sharedProject',approved)
 await ready('text=Opened in Atlas',approved)
 check(await api(googleOwner,open),403)
 const status=await (await app.request.get(local+'/online-status')).json()
 assert(status.project===current&&status.open&&status.email==='google-recipient@example.test')
 await app.goto(local+'/?online='+current)
 await ready('#dashboard',app)
 await ready('text=Verify desktop',app)
 const user=await app.evaluate(async project=>{
  const result=await fetch('/cloud-api',{method:'POST',headers:{'X-Atlas-Team':'1','Content-Type':'application/json'},body:JSON.stringify({project,action:'me'})})
  return result.json()
 },current)
 assert(user.projects.length===1&&user.projects[0].id===current&&user.projects[0].role!=='owner')
 assert(transferCalls===0)
 console.log('Recipient desktop opened the invited project through its scoped session. Other account denied.')
 console.log('No local transfer requested. Google picker returned to Share, denied the wrong Google account and opened the invitation on mobile')
}catch(e){
 for(const ctx of b.contexts())for(const page of ctx.pages())console.log((await page.locator('body').innerText()).replace(/https?:[^ ]+/g,'').slice(-220))
 console.log(e.message.slice(0,205));process.exitCode=1
}finally{await b.close()}
