import {createRequire} from 'node:module'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const b=await chromium.launch({channel:'chrome',headless:true})
try{
 async function page(width=1350){
  const ctx=await b.newContext({viewport:{width,height:815}})
  const p=await ctx.newPage()
  await ctx.route('http://127.0.0.1:*/transfer',r=>r.abort('blockedbyclient'))
  p.on('pageerror',e=>console.log('Error',e.message.slice(0,85)))

  p.setDefaultTimeout(4200)
  return p
 }
 const assert=(v)=>{if(!v)throw Error('Private scope failed')}
 const p=await page()
 const c=async(sel,t=p)=>t.locator(sel).click()
 const ready=async(sel,t=p)=>t.locator(sel).waitFor({timeout:4500})

 const origin='http://localhost:19350'
 const url=origin+'/p/25b9d8e3-77dc-4a68-a726-94863b3702fe'
 const api=(page,body)=>page.evaluate(async body=>{
  const r=await fetch('/api',{method:'POST',headers:{'X-Atlas-Team':'1','Content-Type':'application/json'},body:JSON.stringify({project:location.pathname.split('/').at(-1),...body})})
  return {status:r.status,data:await r.json()}
 },body)
 const check=(v,expected=200)=>{if(v.status!==expected)throw Error('Server returned '+v.status+' '+v.data.error);return v.data}
 async function enroll(tab,name){
  await ready('#authFields input',tab)
  await tab.locator('#authFields input').fill(name+'@example.test')
  await c('#accept',tab)
  await ready('text=Check your email',tab)
  const callback=await tab.context().newPage()
  await callback.route(origin+'/assets/board.js',async r=>{
   const reply=await r.fetch()
   await r.fulfill({response:reply,body:(await reply.text()).replaceAll('127.0.0.1:47832','127.0.0.1:19352').replaceAll('127.0.0.1:47833','127.0.0.1:19353')})
  })
  await callback.goto(origin+'/login?mode=signIn&oobCode='+name+'-sample-local-only')
  await callback.waitForSelector('#accept:has-text("Create passkey")',{timeout:5000})
  {
   const cdp=await tab.context().newCDPSession(callback)
   await cdp.send('WebAuthn.enable')
   await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
  }
  return callback
 }
 await p.goto(url+'#publish='+process.env.ATLAS_TEST_TICKET)
 check(await api(p,{action:'me'}),401)
 check(await api(p,{action:'read'}),401)
 check(await api(p,{action:'preview',code:'invalid'}),401)
 const owner=await enroll(p,'owner')
 await c('#accept',owner)
 await ready('input[type="email"]',owner)
 const native=await page()
 await native.goto('http://127.0.0.1:19352/?online='+url.split('/').at(-1))
 await ready('#dashboard',native)
 await ready('text=Verify desktop',native)
 const state=await native.evaluate(()=>fetch('/online-status').then(v=>v.json()))
 assert(state.email==='owner@example.test'&&!state.session&&state.project===url.split('/').at(-1))
 console.log('Real app return accepted, project opened in desktop')
 await owner.locator('input[type="email"]').fill('visitor@example.test')
 await c('#save',owner)
 const address=await owner.locator('textarea[readonly]').inputValue()
 assert(address.startsWith(url+'#access='))
 console.log('Public sign-in, mailbox binding, passkey, desktop return and email link passed')
 const other=await page()
 await other.goto(address)
 const wrong=await enroll(other,'other')
 await c('#accept',wrong)
 await ready('button:has-text("another email")',wrong)
 check(await api(wrong,{action:'read',project:'25b9d8e3-77dc-4a68-a726-94863b3702fe'}),403)
 assert(check(await api(wrong,{action:'me'})).projects.length===0)
 const mobile=await page(375)
 await mobile.goto(address)
 const joined=await enroll(mobile,'visitor')
 await c('#accept',joined)
 await ready('#dashboard',joined)
 const token=new URL(address).hash.split('=')[1]
 check(await api(joined,{action:'joinInvite',code:'25b9d8e3-77dc-4a68-a726-94863b3702fe.'+token}),403)
 assert(check(await api(joined,{action:'me'})).projects.length===1)
 const transfer=check(await api(joined,{action:'appLink'}))
 const solo=await b.newContext()
 const device=async(action,proof,project=transfer.project)=>solo.request.post(origin+'/api',{headers:{Authorization:'AtlasDevice '+proof,'X-Atlas-Team':'1','Content-Type':'application/json','Cookie':''},data:{action,project}})
 const proof=await device('claimDevice',transfer.handoff)
 if(!proof.ok())throw Error('Pairing: '+proof.status()+' '+(await proof.json()).error)
 const scoped=(await proof.json()).session
 assert(!(await device('claimDevice',transfer.handoff)).ok())
 assert((await device('read',scoped)).ok())
 assert(!(await device('read',scoped,'different')).ok())
 assert(!(await device('invite',scoped)).ok())
 check(await api(joined,{action:'logout'}))
 assert(!(await device('read',scoped)).ok())
 console.log('Wrong account rejected, invited account admitted on mobile, replay rejected, app scoped and revoked on logout')
}catch(e){
 for(const ctx of b.contexts())for(const page of ctx.pages())console.log((await page.locator('body').innerText()).replace(/https?:[^ ]+/g,'').slice(-220))
 console.log(e.message.slice(0,205));process.exitCode=1
}finally{await b.close()}
