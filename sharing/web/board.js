'use strict'
const $ = id=>document.getElementById(id)
const roleNames={owner:'Owner',admin:'Admin',editor:'Editor',viewer:'View only',revoke:'Revoke access'}
const labels={open:'Open',unfinished:'Unfinished',active:'Active',blocked:'Blocked',
 testing:'Testing',review:'Review',human_review:'Human review',done:'Done',dropped:'Dropped',replaced:'Replaced',deferred:'Deferred'}
const appBoard=location.protocol==='http:'&&location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).get('online')
const boardFromPath=location.pathname.match(/^\/p\/([a-zA-Z0-9_.-]{1,88})\/?$/)?.[1]
const callback=new URLSearchParams(location.search)
const emailCallback=location.pathname==='/login'&&callback.get('mode')==='signIn'&&callback.get('oobCode')
const pendingName='atlas.login.v1'
function pending(){
 try{
  const p=JSON.parse(sessionStorage.getItem(pendingName)||'null')
  if(p?.expires>Date.now())return p
 }catch{}
 return {}
}
const query=new URLSearchParams(location.hash.slice(1))
const target=boardFromPath||appBoard||new URLSearchParams(location.search).get('project')
const savedFlow=(!query.has('access')&&!query.has('desktop')&&!query.has('publish')&&!query.has('receive')&&pending().id===target)?pending():{}
let outboundShare=!!(query.has('publish')||savedFlow.outbound)
let desktopTicket=query.get('publish')||query.get('desktop')||savedFlow.ticket||''
let importedId='',manageAfterImport=false
let receiveTicket=query.get('receive')||savedFlow.receive||''
let routeProject=target
const rawInvite=query.get('access')||savedFlow.token
let joinCode=rawInvite&&routeProject?routeProject+'.'+rawInvite:rawInvite
if(location.hash||emailCallback)history.replaceState(null,'',routeProject?'/p/'+routeProject:'/')
if(!appBoard&&(receiveTicket||routeProject&&(desktopTicket||rawInvite))){
 sessionStorage.setItem(pendingName,JSON.stringify({id:routeProject,receive:receiveTicket,token:rawInvite,ticket:desktopTicket,outbound:outboundShare,expires:Date.now()+15*60000}))
}
let signInMail='', openingDevice=false

let board,account,project='',tab='All',busy=false,scheduled,draftMatches=null,stale=false
function el(tag,text,cls){
 const e=document.createElement(tag)
 if(text!=null)e.textContent=text
 if(cls)e.className=cls
 return e
}
function button(text,run){
 const b=el('button',text)
 b.type='button'
 b.onclick=()=>safely(run)
 return b
}
function problem(message){
 const e=$('panel').open?$('warning'):$('error')
 e.hidden=!message
 e.textContent=message||''
}
async function safely(run){
 problem('')
 try{await run()}catch(e){
  if(e.status===401||e.status===403&&e.message.includes('revoked')){
   clear()
   $('gate').hidden=false
   $('welcome').textContent='Access unavailable'
   $('prompt').textContent='Ask your project owner for a fresh invitation.'
  }
  problem(e.message)
 }
}
async function api(action,data={}){
 const result=await fetch(appBoard?'/cloud-api':'/api',{method:'POST',cache:'no-store',credentials:'same-origin',
  headers:{'Content-Type':'application/json','X-Atlas-Team':'1'},
  body:JSON.stringify({action,project:appBoard||project,...data}),signal:AbortSignal.timeout(14000)})
 const item=await result.json().catch(()=>({error:'Service unavailable. Refresh before retrying.'}))
 if(!result.ok)throw Object.assign(new Error(item.error||'Atlas is unavailable'),{status:result.status})
 return item
}
function clear(){
 clearTimeout(scheduled)
 project='';board=null;account=null
 $('panel').close();$('body').replaceChildren()
 $('workspace').hidden=$('dashboard').hidden=$('profile').hidden=true
 $('name').textContent=$('brief').textContent=''
 $('tasks').replaceChildren()
 $('projects').replaceChildren()
 $('sync').textContent='Signed out'
 $('sync').dataset.live='no'
}
function sync(delay=Math.min(16000,3000+idle*1200)){
 clearTimeout(scheduled)
 if(project&&!document.hidden)scheduled=setTimeout(refresh,delay)
}
async function refresh(){
 if(!project||busy)return
 const requested=project
 busy=true
 try{
  const result=await api('read',{since:board?.version,present:!document.hidden})
  if(requested!==project)return
  if(result.tasks&&(!board||result.version>board.version)){
   checkJoin(board,result);idle=0
   board=result
   render()
   if(!appBoard&&!outboundShare&&!openingDevice&&routeProject===board.id&&(desktopTicket||joinCode)){
    openingDevice=true
    connectApp(board.id).catch(()=>{})
   }
   if(manageAfterImport&&board.id===importedId&&admin()){
    manageAfterImport=false
    invitation('google')
   }
  }
  $('sync').dataset.live='yes'
  $('sync').textContent='Live · v'+board.version
  if(stale){stale=false;problem('')}
  idle++;sync()
 }catch(e){
  if(requested!==project)return
  if(e.status===401||e.status===403){
   clear()
   $('gate').hidden=false
   $('welcome').textContent='Project access ended'
   $('prompt').textContent='Ask the project owner for a new invitation.'
  }else{
   stale=true
   $('sync').dataset.live='no'
   $('sync').textContent='Offline · retrying'
   problem('Connection lost. Your changes must be confirmed by the server before they’re shared.')
   sync(5500)
  }
 }finally{
  busy=false
  if(requested!==project&&project)sync(0)
 }
}

let mode, idle=0, chime, sinceCheck=0, muted=localStorage.getItem('quiet')==='1'
const date=s=>new Date(s*1000).toLocaleString()
const admin=()=>['owner','admin'].includes(board?.member.role)
function notice(message){
 $('toast').textContent=message
 $('toast').hidden=false
 clearTimeout(notice.timer)
 notice.timer=setTimeout(()=>$('toast').hidden=true,6500)
}
function enableAudio(){
 if(muted||!window.AudioContext)return
 chime??=new AudioContext()
 if(chime.state==='suspended')chime.resume().catch(()=>{})
}
function ping(){
 if(!chime||muted||chime.state!=='running')return
 const t=chime.currentTime
 const wave=chime.createOscillator(),gain=chime.createGain()
 wave.frequency.setValueAtTime(480,t)
 wave.frequency.exponentialRampToValueAtTime(1240,t+.13)
 gain.gain.setValueAtTime(.001,t)
 gain.gain.exponentialRampToValueAtTime(.09,t+.012)
 gain.gain.exponentialRampToValueAtTime(.001,t+.29)
 wave.connect(gain).connect(chime.destination)
 wave.start(t);wave.stop(t+.3)
}
document.addEventListener('pointerdown',enableAudio)
document.addEventListener('keydown',enableAudio)
function checkJoin(old,current){
 const a=current.arrival
 if(!old||!a||a.id===old.arrival?.id||a.person===account.id||!admin())return
 notice(a.name+' joined '+current.name+' · '+roleNames[a.role])
 ping()
}
function showSignIn(title,help,action,run){
 clear()
 $('gate').hidden=false
 $('welcome').textContent=title
 $('prompt').textContent=help
 $('authFields').replaceChildren()
 $('authHelp').replaceChildren()
 $('accept').hidden=!action
 $('accept').textContent=action||''
 $('accept').disabled=false
 $('accept').onclick=()=>safely(async()=>{
  if($('accept').disabled)return
  $('accept').disabled=true
  try{await run()}finally{$('accept').disabled=false}
 })
}
function bytes(str){
 return Uint8Array.from(atob(str.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
}
function encoded(buf){
 return btoa(String.fromCharCode(...new Uint8Array(buf))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
async function unlock(code=''){
  if(!window.PublicKeyCredential)throw Error('Open Atlas in your default browser to use a passkey.')
 const email=signInMail||account?.name||mode.email
 const challenge=await api('challenge',{code,email})
 if(challenge.verifyEmail){await waitForInbox();return {pending:true}}
 const {nonce,register,options}=challenge
 options.challenge=bytes(options.challenge)
 if(register)options.user.id=bytes(options.user.id)
 for(const c of options.allowCredentials||[])c.id=bytes(c.id)
 const key=await (register?navigator.credentials.create({publicKey:options}):navigator.credentials.get({publicKey:options}))
 const response={}
 for(const k of ['attestationObject','clientDataJSON','authenticatorData','signature','userHandle']){
  if(key.response[k])response[k]=encoded(key.response[k])
 }
 if(register)response.transports=key.response.getTransports?.()||[]
 const credential={id:key.id,type:key.type,rawId:encoded(key.rawId),response,clientExtensionResults:key.getClientExtensionResults()}
 const result=await api('unlock',{nonce,credential,code,email})
 sinceCheck=Date.now()
 return result
}
async function pairingCode(token){
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))
 return Array.from(digest.slice(0,6),b=>String.fromCharCode(65+b%26)).join('')
}

let identityLibrary
function identityClient(){
 if(window.google?.accounts?.id)return Promise.resolve(google.accounts.id)
 if(!identityLibrary)identityLibrary=new Promise((resolve,reject)=>{
  const script=document.createElement('script')
  if(!document.querySelector('link[data-google-style]')){
  const style=el('link')
  style.rel='stylesheet'
  style.href='https://accounts.google.com/gsi/style'
  style.dataset.googleStyle='1'
  document.head.append(style)
 }
  script.src='https://accounts.google.com/gsi/client'
  script.async=true
  script.referrerPolicy='strict-origin'
  script.onload=()=>window.google?.accounts?.id?resolve(google.accounts.id):script.onerror()
  script.onerror=()=>{
   identityLibrary=null
   script.remove()
   reject(Error('Google sign-in could not load. Try again.'))
  }
  document.head.append(script)
 })
 return identityLibrary
}
let activeGoogle, googleBusy=false
async function googleButton(slot,onSignedIn,again=''){
 const fresh=await fetch('/auth-mode',{cache:'no-store'}).then(r=>r.json())
 if(!fresh.clientId||fresh.clientId!==mode.clientId||!fresh.nonce)throw Error('Refresh Atlas to sign in again.')
 mode.nonce=fresh.nonce
 const id=await identityClient()
 if(!slot.isConnected||slot===$('authFields')&&($('gate').hidden||!slot.querySelector('span')))return
 if(activeGoogle!==mode.nonce){
  const nonce=mode.nonce
  id.initialize({
   client_id:mode.clientId,nonce,auto_select:false,ux_mode:'popup',context:'signin',
   itp_support:true,callback:async({credential})=>{
    if(googleBusy||!activeGoogleAction||nonce!==mode.nonce||!activeGoogleAction.mount.isConnected)return
    const current=activeGoogleAction
    googleBusy=true
    try{
     const reply=await api('googleLogin',{credential,again:current.again})
     sinceCheck=Date.now()
     signInMail=reply.email
     await current.complete()
    }catch(e){
     problem(e.message)
    }finally{googleBusy=false}
   }
  })
  activeGoogle=nonce
 }
 const mount=el('div',null,'googlePicker')
 activeGoogleAction={complete:onSignedIn,again,mount}
 slot.replaceChildren(mount)
 id.renderButton(mount,{type:'standard',theme:'outline',shape:'rectangular',
  size:'large',text:'continue_with',logo_alignment:'left',
  width:Math.min(380,Math.max(200,Math.floor(slot.getBoundingClientRect().width)))})
}
let activeGoogleAction
async function chooseAccount(){
 if(!mode?.clientId)return requestAccount()
 showSignIn(joinCode?'Join a project':'Sign in to Atlas',
  joinCode?'Choose the Google account that received this invitation.':
   desktopTicket?'Sign in to share this project.':'Use your Google account to open your workspace.',null,null)
 const slot=$('authFields')
 const alternate=button('Use another email',()=>requestAccount(true))
 $('authHelp').append(alternate)
 const note=el('span','Connecting to Google…')
 slot.append(note)
 try{
  await googleButton(slot,()=>completeLogin({}))
 }catch(e){
  note.replaceWith(button('Retry Google sign-in',chooseAccount))
  problem(e.message)
 }
}
async function confirmAction(){
 if(account?.method!=='google')return unlock()
 const target=account.id
 const modal=panel('Confirm your Google account',null)
 modal.append(el('p',account.name))
 const slot=el('div')
 modal.append(slot)
 await new Promise((resolve,reject)=>{
  const dialog=$('panel')
  let complete=false
  dialog.addEventListener('close',()=>{
   if(!complete)reject(Error('Sign-in canceled.'))
  },{once:true})
  googleButton(slot,async()=>{
   complete=true
   dialog.close()
   resolve()
  },target).catch(reject)
 })
}
function requestAccount(again=false){
 const saved=localStorage.getItem('atlas.signin')||''
 showSignIn(joinCode?'Join a project':'Sign in to Atlas',
  joinCode?'Use the email your invitation was sent to.':'Enter your email to continue.',
  'Continue',async()=>{
    if(!input.reportValidity())return
    delete $('gate').dataset.waiting
    signInMail=input.value.trim().toLowerCase()
    if(!signInMail)return
    await finishSignIn()
  })
 const label=el('label','Email'),input=el('input')
 input.type='email';input.required=true;input.autocomplete='username webauthn'
 input.maxLength=253;input.value=again?'':saved
 input.placeholder='you@example.com'
 label.append(input);$('authFields').append(label)
 input.onkeydown=e=>{if(e.key==='Enter')$('accept').click()}
 if(desktopTicket&&!outboundShare)pairingCode(desktopTicket).then(code=>{
  if(input.isConnected)$('authHelp').textContent='Desktop sign-in · '+code
 })
 if(mode.clientId)$('authHelp').append(button('Continue with Google',chooseAccount))
 input.focus()
 if(input.value)input.select()
}
async function waitForInbox(){
 if(!signInMail)throw Error('Enter your email to continue.')
 const mailbox=signInMail
 const res=await api('emailStart',{email:mailbox})
 $('gate').dataset.waiting='yes'
 showSignIn('Check your email','Open the link sent to '+mailbox+' in this browser. Then create your Atlas passkey.','Send a new link',waitForInbox)
 $('authHelp').append(button('Change email',()=>requestAccount(true)))
}
async function confirmMail(){
 const reply=await api('emailConfirm',{oob:emailCallback})
 signInMail=reply.email
 $('gate').dataset.waiting='verified'
 // The original tab holds the invitation and desktop pairing request.
 const started=pending()
 if(!started.id&&'BroadcastChannel' in window){
  const channel=new BroadcastChannel('atlas-login')
  const flow=await new Promise(resolve=>{
   const timeout=setTimeout(()=>resolve(null),500)
   channel.onmessage=({data})=>{
    if(data?.email===reply.email&&data.flow?.expires>Date.now()){
     clearTimeout(timeout);resolve(data.flow)
    }
   }
   channel.postMessage({verified:reply.email})
  })
  channel.close()
  if(flow){
   receiveTicket=flow.receive||''
   routeProject=flow.id
   desktopTicket=flow.ticket||''
   outboundShare=!!flow.outbound
   joinCode=flow.token?flow.id+'.'+flow.token:''
   sessionStorage.setItem(pendingName,JSON.stringify(flow))
   history.replaceState(null,'',flow.id?'/p/'+flow.id:'/')
  }
 }
 showSignIn('Email verified',reply.email,'Create passkey and continue',finishSignIn)
}
async function finishSignIn(){
 const result=await unlock(mode.public?'':joinCode||'')
 if(result?.pending)return
 return completeLogin(result)
}
async function completeLogin(result){
 localStorage.setItem('atlas.signin',signInMail)
 localStorage.removeItem('atlas.pendingEmail')
 if(mode.public&&joinCode){
  try{
   const joined=await api('joinInvite',{project:routeProject,code:joinCode})
   return boot(joined.joined)
  }catch(e){account=await api('me');showDenied(e.message);return}
 }
 await boot(result.joined||routeProject)
}
function showDenied(message){
 showSignIn('Can’t join this project',message,mode.clientId?'Use another Google account':'Use another email',async()=>{
  if(account)await api('logout').catch(()=>{})
  signInMail=''
  if(mode.clientId)return chooseAccount()
  requestAccount(true)
 })
 $('authHelp').textContent='A project link only works for the approved email.'
}
// Both desktop editions accept only this exact origin and a project-bound proof.
const desktopEndpoints=['http://127.0.0.1:47832/transfer','http://127.0.0.1:47833/transfer']
let activeEndpoint
async function localTransfer(body,tag,timeout){
 for(const endpoint of activeEndpoint?[activeEndpoint]:desktopEndpoints){
  const result=await fetch(endpoint,{
   method:'POST',mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
   headers:{'X-Atlas-Transfer':tag},body,signal:AbortSignal.timeout(timeout)
  }).catch(()=>null)
  if(result?.ok){
   activeEndpoint=endpoint
   return result
  }
 }
 return null
}
async function localAccessGranted(){
 if(!navigator.permissions?.query)return false
 // A new permission prompt must never interrupt signing in or opening a board.
 try{return (await navigator.permissions.query({name:'local-network-access'})).state==='granted'}
 catch{return false}
}
async function connectApp(id){
 if(!await localAccessGranted())return
 const send=(payload,tag)=>localTransfer(payload,tag,4200)
 if(!desktopTicket){
  if(!/Windows|Macintosh|Linux x86_64/.test(navigator.userAgent))return
  const found=await send(null,'installed')
  if(!found?.ok||!(await found.json()).installed)return
 }
 if(project!==id||(!desktopTicket&&document.hidden))return
 const link=await api('appLink',{project:id})
 if(project!==id)return
 const response=await send(JSON.stringify({...link,open:!desktopTicket}),desktopTicket?'owner:'+desktopTicket:'open')
 if(!response?.ok)return
 const reply=await response.json()
 if(reply.connected&&!desktopTicket){
  notice('Opened in Atlas')
 }
}
async function start(){
 const info=await fetch('/auth-mode',{cache:'no-store'})
 if(!info.ok)throw Error('Your sign-in expired. Refresh Atlas.')
 mode=await info.json()
 if(appBoard){
  if(appBoard!==routeProject)throw Error('Open this project from Atlas again.')
  mode.app=true;return boot(routeProject)
 }
 if(!mode.google){
  if(joinCode)throw Error('Ask for a new invitation sent to your email.')
  return location.replace(mode.base)
 }
 if(emailCallback){
  try{await confirmMail()}catch(e){
   await chooseAccount();problem(e.message)
  }
  return
 }
 const self=await api('me').catch(e=>{if(e.status!==401)throw e})
 if(self){
  account=self
  signInMail=self.name
  if(joinCode&&(!routeProject||!self.projects.some(m=>m.id===routeProject))){
   try{
    const preview=await api('preview',{code:joinCode})
    if(routeProject&&preview.project!==routeProject)throw Error('Use the original project invitation.')
    if(!self.recent&&self.method==='google')return chooseAccount()
    const joined=self.recent
      ?await api('joinInvite',{code:joinCode,project:preview.project})
      :await unlock(joinCode)
    await boot(joined.joined)
   }catch(e){showDenied(e.message)}
   return
  }
  return boot(routeProject)
 }
 if(mode.public)return chooseAccount()
 signInMail=mode.email
 showSignIn('Sign in to Atlas',mode.email,joinCode?'Verify passkey and join':'Continue with a passkey',finishSignIn)
 if(desktopTicket)$('accept').click()
}
function routeMenu(open){
 $('workspace').classList.toggle('showRail',open)
 $('veil').hidden=!open
}
function switchProject(id){
 routeMenu(false)
 if($('panel').open)$('panel').close()
 board=null;project=id;tab='All';idle=0
 $('dashboard').hidden=$('access').hidden=true
 $('sync').textContent='Connecting'
 $('sync').dataset.live='no'
 for(const b of $('projects').children)b.setAttribute('aria-current',String(b.dataset.id===id))
 $('find').value=''
 $('here').textContent=account.projects.find(m=>m.id===id)?.name||'My projects'
 if(!appBoard)history.replaceState(null,'',id?'/p/'+id:'/')
 if(id)refresh()
}
async function publishFromApp(){
 if(!routeProject||!/^[-A-Za-z0-9_]{43}$/.test(desktopTicket))throw Error('Reopen Share in Atlas.')
 showSignIn('Sharing project','Connecting to the Atlas app…',null,null)
 const until=Date.now()+115000
 let tries=0
 while(Date.now()<until){
  const progress=await api('startShare',{project:routeProject,ticket:desktopTicket})
  if(progress.ready){
   importedId=routeProject
   manageAfterImport=true
   desktopTicket=''
   return
  }
  if(tries===2)$('prompt').textContent='Publishing the project from your desktop…'
  await new Promise(done=>setTimeout(done,Math.min(2750,520+tries++*240)))
 }
 throw Error('The app didn’t respond. Reopen Share on your computer.')
}
async function importDesktop(){
 if(!account.creator||!account.verified)throw Error('Sign in to Atlas to share this project.')
 if(!/^[a-zA-Z0-9_-]{43}$/.test(desktopTicket))throw Error('Reopen Share in Atlas.')
 if(!await localAccessGranted())throw Error('Your Atlas service needs an update. Restart the desktop service, then press Share.')
 const result=await localTransfer(null,desktopTicket,12000)
 if(!result?.ok)throw Error('The project transfer expired. Reopen Share on your computer.')
 const data=await result.json()
 if(data.format!=='atlas-team-1'||!Array.isArray(data.tasks))throw Error('Invalid desktop project.')
 if(routeProject&&routeProject!==data.desktopId)throw Error('This sign-in request is for a different project.')
 const created=await api('create',{name:data.name,tasks:data.tasks,desktopId:data.desktopId})
 importedId=created.id
 manageAfterImport=true
}
function sharedProjects(){
 const {projects,name}=account
 const shared=projects.filter(p=>p.role!=='owner')
 if(!shared.length){
  showSignIn('Shared with me','Accept your invitation with '+name+' first.','Refresh projects',()=>boot())
 }else{
  showSignIn('Shared with me','Choose a project to open on the computer where you started this request. Signed in as '+name+'.',null,null)
  for(const p of shared){
   const pick=button(p.name,()=>openShared(p.id))
   pick.className='sharedProject'
   pick.append(el('span','Open in Atlas'))
   $('authFields').append(pick)
  }
 }
 $('authHelp').append(button('Use another account',async()=>{
  await api('logout')
  chooseAccount()
 }))
}
async function openShared(id){
 if(!/^[-A-Za-z0-9_]{43}$/.test(receiveTicket))throw Error('Reopen Shared with me in Atlas.')
 showSignIn('Opening in Atlas','Waiting for your desktop app…',null,null)
 try{
  const until=Date.now()+60000
  while(Date.now()<until){
   const state=await api('startOpen',{project:id,ticket:receiveTicket})
   if(state.ready){
    receiveTicket=''
    sessionStorage.removeItem(pendingName)
    showSignIn('Opened in Atlas','You can return to the app now.','Open in browser',()=>boot(id))
    return
   }
   await new Promise(resolve=>setTimeout(resolve,1300))
  }
  throw Error('Reopen Shared with me in the Atlas app.')
 }catch(e){
  showSignIn('Couldn’t connect to Atlas',e.message,'Open in browser',()=>{
   sessionStorage.removeItem(pendingName)
   receiveTicket=''
   return boot(id)
  })
 }
}
async function boot(preferred){
 account=await api('me')
 signInMail=account.name
 if(receiveTicket&&!appBoard&&!desktopTicket&&!joinCode)return sharedProjects()
 if(outboundShare&&desktopTicket&&!importedId&&!joinCode){
  try{
   await publishFromApp()
  }catch(e){
   if(e.status===401)return chooseAccount()
   showSignIn('Couldn’t share this project',e.message,'Try again',()=>boot(preferred))
   return
  }
  account=await api('me')
  preferred=importedId
 }
 if(desktopTicket&&!importedId&&!joinCode){
  const existing=account.projects.find(m=>m.id===routeProject&&m.role==='owner')
  if(existing){importedId=existing.id;manageAfterImport=true}
  else{
  await importDesktop()
  account=await api('me')
  preferred=importedId
  }
 }
 if(!appBoard&&preferred)sessionStorage.removeItem(pendingName)
 if(account.recent&&!sinceCheck)sinceCheck=Date.now()-530000
 $('workspace').hidden=$('profile').hidden=false
 $('gate').hidden=true
 $('profile').textContent=account.name
 $('projects').replaceChildren(el('div','Projects','sectionTitle'))
 for(const item of account.projects){
  const b=button(item.name,()=>switchProject(item.id));b.dataset.id=item.id
  $('projects').append(b)
 }
 $('create').hidden=!account.creator
 const next=preferred?account.projects.find(m=>m.id===preferred)?.id:account.projects[0]?.id
 if(preferred&&!next)throw Error('You don’t have access to this project. Ask for a new invitation.')
 $('first').hidden=!!next
 $('history').hidden=!next
 if(next)switchProject(next)
 else{
  $('sync').textContent='Online'
  if(!account.creator){
   $('first').querySelector('h1').textContent='No active projects'
   $('first').querySelector('p').textContent='Use a fresh invitation to join a project.'
   $('newBoard').hidden=$('fromPC').hidden=true
  }
 }
}
function render(){
 const {name,member,brief}=board
 $('dashboard').hidden=false
 $('name').textContent=name
 $('role').textContent=roleNames[member.role]
 $('brief').textContent=brief||'No project brief yet.'
 $('access').hidden=!['owner','admin'].includes(member.role)
 $('editBrief').hidden=$('add').hidden=member.role==='viewer'
 if($('panel').open&&draftMatches&&(!draftMatches(board)||member.role==="viewer")){
  $('save').disabled=true
  problem('This project changed while you were editing. Your draft is still here. Copy your changes and reopen the latest version.')
 }
 $('privacy').textContent=board.shared?'Allowed emails only':'Private'
 renderTasks()
}
function renderTasks(){
 const all=Object.values(board.tasks)
 const q=$('find').value.toLowerCase().trim()
 const tests={All:()=>true,Active:r=>['active','testing'].includes(r.status),Blocked:r=>r.status==='blocked',
  Review:r=>['review','human_review'].includes(r.status),Done:r=>r.status==='done'}
 $('tabs').replaceChildren()
 for(const [name,test] of Object.entries(tests)){
  const b=button(name+' '+all.filter(test).length,()=>{tab=name;renderTasks()})
  b.setAttribute('aria-pressed',String(tab===name))
  $('tabs').append(b)
 }
 const list=all.filter(t=>tests[tab](t)&&[t.id,t.title,t.area,t.next,t.owner,t.description].join(' ').toLowerCase().includes(q))
 const nodes=list.map(task=>{
  const row=button('',()=>edit(task))
  row.className='task'
  const info=el('span',null,'info')
  info.append(el('strong',task.title),el('span',task.next||task.description||'','next'))
  row.append(el('small',task.id),info,el('span',task.area||'—','meta'),el('span',labels[task.status],'status '+task.status))
  return row
 })
 $('tasks').replaceChildren(...nodes)
 if(!nodes.length)$('tasks').append(el('p',all.length?'No tasks match this view.':'This project has no tasks yet.','empty'))
}
function panel(title,confirm,submit,hint=''){
 const box=$('panel')
 $('title').textContent=title
 $('hint').textContent=hint
 $('save').hidden=!confirm
 $('save').textContent=confirm||''
 $('save').disabled=false
 $('body').replaceChildren()
 $('warning').hidden=true
 draftMatches=null
 $('editor').onsubmit=async e=>{
  e.preventDefault()
  if(!submit||$('save').disabled)return
  $('save').disabled=true
  const handler=$('editor').onsubmit
  try{
   await submit()
   if($('editor').onsubmit===handler)box.close()
  }catch(error){problem(error.message);if(error.status===409)await refresh()}
  finally{$('save').disabled=!!(draftMatches&&board&&!draftMatches(board))}
 }
 if(!box.open)box.showModal()
 return $('body')
}
function field(label,value='',type='text',limit=160,required=false){
 const l=el('label',label)
 const input=el(type==='textarea'?'textarea':'input')
 if(type!=='textarea')input.type=type
 input.required=required;if(type!=='file')input.maxLength=limit;input.value=value||''
 l.append(input);$('body').append(l)
 return input
}
function select(choices,value){
 const e=el('select')
 for(const [id,caption] of Object.entries(choices))e.add(new Option(caption,id))
 e.value=value
 return e
}
function createProject(importing=false){
 let tasks=[]
 panel(importing?'Import from desktop':'New private project','Create project',async()=>{
  if(paste.value.trim()&&!tasks.length)loadProject(paste.value)
 const created=await api('create',{name:name.value,brief:brief.value,tasks})
  await boot(created.id)
 })
 const name=field('Project name','','text',96,true)
 const brief=field('Project brief · context for people and agents','','textarea',8000)
 const paste=field('Optional · paste a project from Atlas','','textarea',790000)
 paste.placeholder='Choose Share project on your PC, then copy and paste the project here.'
 const file=field('Or select an exported Atlas file','','file')
 file.accept='.json'
 const note=el('p','Imported tasks become a separate shared project. Everyone on the team should use this board after import.')
 $('body').append(note)
 for(const node of [paste.parentNode,file.parentNode,note])node.hidden=!importing
 if(!importing)$('body').append(button('Import from desktop',()=>createProject(true)))
 function loadProject(raw){
  const data=JSON.parse(raw)
  if(data.format!=='atlas-team-1'||!Array.isArray(data.tasks))throw Error('Choose a project export from Atlas Share.')
  tasks=data.tasks
  name.value=data.name
  brief.value=data.brief||''
  note.textContent=tasks.length+' tasks ready. This creates a shared board. The original stays local.'
 }
 paste.oninput=()=>safely(()=>{
  tasks=[]; file.value=''
  if(paste.value.trim())loadProject(paste.value)
  else note.textContent='Choose tasks or start empty.'
 })
 file.onchange=()=>safely(async()=>{
  tasks=[];paste.value=''
  const chosen=file.files[0]
  if(!chosen)return
  if(chosen.size>790000)throw Error('Project is too large to import.')
  loadProject(await chosen.text())
 })
}
// Membership events and unrelated tasks advance the project version. A task's
// revision still has to match. Never resubmit over changes to the same record.
async function saveDraft(action,body){
 const current=board
 try{return await api(action,{...body,version:current.version})}
 catch(e){
  if(e.status!==409||!draftMatches||current.id!==project)throw e
  const latest=await api('read')
  if(current.id!==project||!draftMatches(latest)||latest.member.role==='viewer')throw e
  return api(action,{...body,version:latest.version})
 }
}
function edit(old){
 const revision=old?.revision||0,viewer=board.member.role==='viewer'
 const box=panel(old?.id||'New task',viewer?'':'Save task',async()=>{
  const fields=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value]))
  fields.status=state.value
  fields.dependencies=deps.value.split(',').map(x=>x.trim()).filter(Boolean)
  await saveDraft('save',{id:id.value,revision,fields})
  await refresh()
 },viewer?'View only':'Project revision '+board.version)
 draftMatches=latest=>!old||latest.tasks[old.id]?.revision===revision
 const id=field('Task ID',old?.id,'text',88,true)
 id.disabled=!!old
 const inputs={}
 for(const [key,label,n] of [['title','Title',160],['area','Department',100],['owner','Assigned to',100]]){
  inputs[key]=field(label,old?.[key],'text',n,key==='title')
 }
 const l=el('label','Status'),state=select(labels,old?.status||'open')
 l.append(state);box.append(l)
 for(const [key,label,n] of [['description','Description',4096],['next','Next action',2048],['blocker','Blocker',2048],['evidence','Evidence',8192]]){
  inputs[key]=field(label,old?.[key],'textarea',n)
 }
 const deps=field('Depends on · task IDs separated by commas',(old?.dependencies||[]).join(', '),'text',5000)
 if(viewer)box.querySelectorAll('input,textarea,select').forEach(e=>e.disabled=true)
}
function copyField(label,value){
 const input=field(label,value,'textarea',5000)
 input.readOnly=true
 $('body').append(button('Copy',async()=>{
  input.select()
  try{await navigator.clipboard.writeText(value)}catch{if(!document.execCommand('copy'))throw Error('Select the text and copy it.')}
  $('hint').textContent='Copied'
 }))
}
async function activity(){
 const {events}=await api('history')
 const body=panel('Recent activity',null)
 for(const item of events){
  const row=el('div',null,'line'),group=el('span')
  group.append(el('time',new Date(item.at).toLocaleString()),el('strong',item.actor+(item.agent?' · AI':'')),
   document.createTextNode(' · '+item.action+(item.task?' · '+item.task:'')))
  row.append(group);body.append(row)
 }
}

function group(node,label,detail,cls='line'){
 const row=el('div',null,cls),col=el('span')
 col.append(el('strong',label),el('small',detail))
 row.append(col);node.append(row);return row
}
function picker(box,label,options,value){
 const l=el('label',label),input=select(options,value)
 l.append(input);box.append(l);return input
}
async function protectedAction(action,data={}){
 if(appBoard)throw Error('Open Share in the browser to manage invitations.')
 if(account.verified&&Date.now()-sinceCheck>530000)await confirmAction()
 try{return await api(action,data)}
 catch(e){
  if(e.status!==428)throw e
  await confirmAction()
  return api(action,data)
 }
}
function invitation(kind='google'){
 const agent=kind==='agent'
 const body=panel(agent?'Connect an AI agent':'Invite to '+board.name,agent?'Create key':'Copy link',async()=>{
  const result=await protectedAction(agent?'agent':'invite',{security:kind,name:agent?identity.value:'',email:agent?'':identity.value.trim(),role:role.value,minutes:Number(expiry?.value||60)})
  const out=panel(agent?'Agent connected':'Invite to '+board.name,null)
  if(agent){
   out.append(el('p','Save this project key now. It expires in 7 days. You can revoke it under Share.'))
   copyField('ATLAS_AGENT_KEY',result.token)
   copyField('ATLAS_PROJECT_ID',project)
   copyField('ATLAS_TEAM_URL',result.url)
  }else{
   out.append(el('p',roleNames[role.value]+' · One use · Expires '+date(result.expires)))
   copyField('One-time project link',result.url)
   try{await navigator.clipboard.writeText(result.url);$('hint').textContent='Link copied'}catch{}
   if(navigator.share)out.append(button('Share link',()=>navigator.share({title:board.name,url:result.url})))
   out.append(el('p','Only '+identity.value+' can use this link.'))
  }
  out.append(button('Back to sharing',access))
  await refresh()
 })
 const identity=agent?field('AI agent name','','text',64,true):field('Email address','','email',253,true)
 if(!agent){
  identity.autocomplete='email'
  identity.placeholder='name@example.com'
  identity.focus()
 }
 const roles={viewer:'View only',editor:'Edit'}
 if(!agent)roles.admin='Admin'
 const role=picker(body,'Permission',roles,'viewer')
 const expiry=agent?null:picker(body,'Link expires after',{15:'15 minutes',60:'1 hour',1440:'1 day'},'60')
 body.append(el('p',agent?'Each key is limited to this project. Agents must submit work for human review.':'Editors can change tasks and the brief. Admins can also invite people, view devices and manage access.'))
}
function deviceItem(body,d,person){
 const row=group(body,d.label+(d.current?' · This device':''),d.ip+' · Last active '+date(d.seen),'device')
 row.append(el('small',d.online?'Online':'Offline','presence'+(d.online?' online':'')))
 if(!person){
  row.append(button('Sign out',async()=>{
   const result=await api('disconnect',{device:d.id})
   if(result.current)location.replace('/')
   else await devices()
  }))
 }
}
async function devices(){
 routeMenu(false)
 const result=await api('devices')
 const body=panel('My devices',null)
 body.append(el('p','Signed-in browsers for '+account.name+'. Online means active within the past four minutes.'))
 for(const d of result.devices)deviceItem(body,d)
 body.append(button('Sign out everywhere',async()=>{
  if(!confirm('Sign out all your devices? Guests need a new invite to reconnect.'))return
  await protectedAction('signout_all')
  location.replace('/')
 }))
}
async function access(tab='People'){
 if(appBoard){
  await fetch('/open-online',{method:'POST',headers:{'Content-Type':'application/json','X-Atlas-Edit':'1'},body:JSON.stringify({resume:appBoard})})
  return
 }
 const snapshot=project
 const {members,invitations}=await api('members')
 if(snapshot!==project||!admin())return
 const body=panel('Share project',null,null,board.name)
 const nav=el('div',null,'sharebar')
 for(const label of ['People','Invitations','Agents']){
  const b=button(label,()=>access(label))
  b.setAttribute('aria-pressed',String(label===tab))
  nav.append(b)
 }
 body.append(nav)
 if(tab==='Invitations'){
  body.append(el('p','Cancel an invitation to remove its pending email. Each link works once.'))
  if(!invitations.length)body.append(el('p','No pending invitations.'))
  for(const i of invitations){
   const row=group(body,i.email,roleNames[i.role]+' · Expires '+date(i.expires))
   row.append(button('Remove email',async()=>{
    if(!confirm('Remove '+i.email+' and invalidate their invitation?'))return
    await protectedAction('cancelInvite',{id:i.id})
    await access(tab)
   }))
  }
 }else{
  const agent=tab==='Agents'
  const top=el('div',null,'line')
  const add=button(agent?'Connect agent':'Invite someone',()=>invitation(agent?'agent':'google'))
  add.className='primary'
  top.append(el('strong',agent?'Project agents':'Allowed emails'),add)
  body.append(top)
  if(!agent)body.append(el('p','Only the invited email can use each link. Removing an email ends access on all devices.'))
  for(const m of members.filter(m=>!!m.agent===agent)){
   const detail=m.agent?'AI agent · expires '+date(m.expires):'Verified email'
   const row=group(body,(m.email||m.name)+(m.id===account.id?' (you)':''),detail+(m.joined?' · Joined '+date(m.joined):''))
   if(m.role==='owner'||m.id===account.id)row.append(el('b',roleNames[m.role]))
   else{
    const choices={viewer:'View only',editor:'Edit'}
    if(m.verified&&!m.agent)choices.admin='Admin'
    choices.revoke='Remove access'
    const role=select(choices,m.role)
    role.setAttribute('aria-label','Access for '+(m.email||m.name))
    role.onchange=()=>safely(async()=>{
     const next=role.value
     role.value=m.role
     const who=m.email||m.name
     if(!confirm(next==='revoke'?'Remove '+who+' from '+board.name+'? This ends access on all devices.':roleNames[next]+' · '+who+'?'))return
     await protectedAction('access',{id:m.id,role:next})
     await access(tab)
    })
    row.append(role)
   }
   for(const d of m.devices||[])deviceItem(body,d,m)
  }
 }
 body.append(button('Refresh list',()=>access(tab)))
}
function changeSound(){
 $('sound').textContent=muted?'Join sound off':'Join sound on'
 $('sound').setAttribute('aria-pressed',String(!muted))
}
changeSound()
$('sound').onclick=()=>{muted=!muted;localStorage.setItem('quiet',muted?'1':'0');changeSound();enableAudio();ping()}
$('devices').onclick=()=>safely(devices)
$('menu').textContent='☰'
$('menu').onclick=()=>routeMenu(true)
$('hideRail').onclick=$('veil').onclick=()=>routeMenu(false)
$('profile').onclick=()=>safely(async()=>{
 const body=panel(account.name,null)
 body.append(el('p','This session ends '+date(account.expires)+'. '+(account.verified?'Use the same account on your other devices.':'After signing out, you’ll need another invitation.')))
 body.append(button('My devices',devices),button('Sign out',async()=>{await api('logout');localStorage.removeItem('atlas.signin');clear();location.replace('/')}))
})
$('access').onclick=()=>safely(access)
$('create').onclick=$('newBoard').onclick=()=>createProject()
$('fromPC').onclick=()=>createProject(true)
$('history').onclick=()=>safely(activity)
$('editBrief').onclick=()=>{
 const before=board.brief
 panel('Project brief','Save brief',async()=>{await saveDraft('brief',{brief:brief.value});await refresh()})
 const brief=field('Decisions, constraints and current focus',board.brief,'textarea',8000)
 draftMatches=latest=>latest.brief===before
}
$('close').onclick=()=>$('panel').close()
$('panel').onclose=()=>{$('body').replaceChildren();draftMatches=null}
$('add').onclick=()=>edit()
$('find').oninput=renderTasks
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();else clearTimeout(scheduled)})
window.addEventListener('online',refresh)
if(appBoard){
 $('devices').hidden=true
 $('profile').onclick=()=>location.replace('/')
 $('profile').title='Back to Atlas'
}
if(!appBoard&&'BroadcastChannel' in window){
 const signal=new BroadcastChannel('atlas-login')
 signal.onmessage=e=>{
  if(e.data?.verified===signInMail&&$('gate').hidden===false&&$('gate').dataset.waiting==='yes'){
   const flow=pending()
   if(flow.id||flow.receive)signal.postMessage({email:signInMail,flow})
   $('prompt').textContent='Finish signing in in the tab you just opened.'
  }
 }
}
safely(start)
