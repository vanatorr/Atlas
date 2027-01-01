"""Loopback-only browser tests use synthetic identities, a passkey authenticator,
and in-memory documents. No Cloud project or account is accessed.
"""
import sys,os,time,hashlib,threading,traceback
from pathlib import Path
import subprocess
root=Path(__file__).resolve().parent
sys.path.insert(0,str(root))
os.environ.pop('K_SERVICE',None)
os.environ['ATLAS_ORIGIN']=os.environ['GOOGLE_ORIGIN']='http://localhost:19350'
os.environ['QUICK_ORIGIN']='http://127.0.0.1:19351'
import service as s,authn as a
from copy import deepcopy
from flask import request
from werkzeug.serving import make_server,WSGIRequestHandler
s.app.config['TESTING']=True
for func in ['generate_registration_options','generate_authentication_options','verify_authentication_response','verify_registration_response']:
 def adapt(*args,orig=getattr(a.webauthn,func),**kw):
  for name in ['rp_id','expected_rp_id']:
   if name in kw:kw[name]=kw[name].split(':')[0]
  return orig(*args,**kw)
 setattr(a.webauthn,func,adapt)
s.app.logger.error=lambda *args:traceback.print_exc()
class Doc:
 def __init__(self,path,data=None):
  self.path=path
  self.id=path.split('/')[-1]
  self.data=data
 @property
 def parent(self):return Doc(self.path.rsplit('/',1)[0])
 @property
 def reference(self):return Doc(self.path)
 def collection(self,x):return Doc(self.path+'/'+x)
 def document(self,x=None):return self.collection(x or s.uid())
 def get(self,k=None,transaction=None):
  if k:return self.data.get(k)
  assert not transaction or not transaction.wrote,'read after write'
  return Doc(self.path,deepcopy(store.get(self.path)))
 def to_dict(self):return self.data
 def stream(self,transaction):
  assert not transaction.wrote,'query after write'
  for p,v in list(store.items()):
   if p.rsplit('/',1)[0]==self.path:
    if hasattr(self,'w'):
     f=self.w
     if f.op_string=='==' and v.get(f.field_path)!=f.value:continue
     if f.op_string=='>' and v.get(f.field_path,0)<=f.value:continue
    yield Doc(p,deepcopy(v))
 def limit(self,n):return self
 def order_by(self,*args,**kwargs):return self
 def where(self,filter):self.w=filter;return self
store={}
class Tx:
 wrote=False
 def create(self,r,data):
  assert r.path not in store
  self.set(r,data)
 def set(self,r,data,merge=False):
  self.wrote=True
  if not merge or r.path not in store:store[r.path]={}
  for k,v in data.items():
   if isinstance(v,s.firestore.Increment):v=store[r.path].get(k,0)+v.value
   store[r.path][k]=deepcopy(v)
 def update(self,r,data):
  assert r.path in store
  self.set(r,data,True)
 def delete(self,r):
  self.wrote=True
  store.pop(r.path,None)
class Memory:
 def collection(self,key):return Doc(key)
 def transaction(self,**kw):return Tx()
s.db=Memory()
s.firestore.transactional=lambda f:f
def mock_identity():
 # The real service has no header-based test identity. These users exist on loopback only.
 account=request.headers.get('X-Atlas-Test-Identity','owner')
 assert account in ('owner','visitor','other')
 return dict(subject={'owner':'a','visitor':'b','other':'c'}[account]*64,email=account+'@example.test',owner=account=='owner')
a.google_user=mock_identity
@s.app.before_request
def identity():
 a.GUEST=request.host.endswith(':19351')
 a.ORIGIN=os.environ["QUICK_ORIGIN" if a.GUEST else "GOOGLE_ORIGIN"]
 a.DOMAIN=request.host
@s.app.errorhandler(400)
def bad(e):
 traceback.print_exception(e.__context__,limit=5) if e.__context__ else print(e)
 return s.error_response(e)
class Quiet(WSGIRequestHandler):
 def log_request(self,*args):pass
servers=[make_server('127.0.0.1',n,s.app,request_handler=Quiet) for n in (19350,19351)]
for host in servers: threading.Thread(target=host.serve_forever,daemon=True).start()

try:

 # Test-only mailbox exchange on localhost. All real web credentials are validated
 # by the passkey library using Chrome's virtual authenticator.
 issued={}
 def mail(action,params):
  if action=='sendOobCode':
   email=params['email']
   assert email.endswith('@example.test')
   issued[email.split('@')[0]+'-sample-local-only']=email
   return {}
  if action=='signInWithEmailLink':
   email=issued.pop(params['oobCode'])
   assert params['email']==email
   return dict(localId=email,idToken=email)
  assert action=='lookup'
  email=params['idToken']
  return dict(users=[dict(localId=email,email=email,emailVerified=True)])
 s.signin.provider=mail
 s.signin.PUBLIC=True

 # Test the production verifier against an isolated issuer with ephemeral test keys.
 # The test browser receives only the signed fixture and never receives the key.
 from cryptography.hazmat.primitives.asymmetric import rsa
 from types import SimpleNamespace
 import jwt
 test_key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
 client_id='194701500531-mockclientidentity123.apps.googleusercontent.com'
 s.signin.GOOGLE_ID=client_id
 s.signin.GOOGLE_KEYS.get_signing_key=lambda key:SimpleNamespace(key=test_key.public_key())
 def credential(challenge,**changes):
  fields=dict(sub='google-owner-login',iat=int(time.time()),exp=int(time.time())+300,iss='https://accounts.google.com',aud=client_id,
              nonce=challenge,email='google-owner@example.test',hd='example.test',email_verified=True)
  fields.update(changes)
  return jwt.encode(fields,test_key,algorithm='RS256',headers={'kid':'unit-test'})
 @s.app.get('/test-only/open-desktop')
 def test_open_desktop():
  return dict(ticket=desktop.test_ticket)
 @s.app.get('/test-only/google-credential')
 def fake_google():
  name=request.args.get('user')
  assert name in ('google-owner','google-recipient','google-other')
  return dict(credential=credential(request.args['nonce'],email=name+'@example.test',sub=name+'-login'))
 @s.app.after_request
 def test_port(r):
  if 'Content-Security-Policy' in r.headers:
   r.headers['Content-Security-Policy']=r.headers['Content-Security-Policy'].replace('127.0.0.1:47832','127.0.0.1:19352')
  return r
 s.app.after_request_funcs[None].insert(0,s.app.after_request_funcs[None].pop())
 with s.app.test_client() as test:
  site=a.ORIGIN
  def google_api(data):
   return test.post('/api',base_url=site,headers={'Origin':site,'X-Atlas-Team':'1'},json=data)
  nonce=test.get('/auth-mode',base_url=site).json['nonce']
  for change in [dict(nonce='mismatch'),dict(aud='another-app'),dict(email_verified=False),dict(iss='https://invalid.test'),dict(azp='unknown'),dict(exp=int(time.time())-120),dict(hd=None)]:
   assert google_api(dict(action='googleLogin',credential=credential(nonce,**change))).status_code==403
  token=credential(nonce)
  assert google_api(dict(action='googleLogin',credential=token)).status_code==200
  assert google_api(dict(action='googleLogin',credential=token)).status_code!=200
  assert not google_api(dict(action='me')).json['projects']
  challenge=test.get('/auth-mode',base_url=site).json['nonce']
  assert google_api(dict(action='googleLogin',credential=credential(challenge,sub='mismatched-google-account'))).status_code==403
  assert google_api(dict(action='googleLogin',credential=credential(challenge))).status_code==200
  assert google_api(dict(action='me')).json['method']=='google'
 print('Google verification: audience, issuer, expiry, selected account, nonce, reuse and account binding passed.',flush=True)
 sys.path.insert(0,str(root.parent))
 import serve as desktop
 import json
 desktop.PORT=19352
 def capture_workspace(token,project_id=None):
  assert not project_id and len(token)==43
  desktop.test_ticket=token
 desktop.open_workspace=capture_workspace
 desktop.ONLINE=a.ORIGIN='http://localhost:19350'
 def loopback(token,body):
  with s.app.test_client(use_cookies=False) as client:
   r=client.post('/api',base_url=desktop.ONLINE,json=body,headers={'Authorization':'AtlasDevice '+token,'X-Atlas-Team':'1'})
   return r.status_code,r.json
 desktop._online.send=loopback
 sample_board=dict(format='atlas-team-1',name='Share desktop import',desktopId='25b9d8e3-77dc-4a68-a726-94863b3702fe',tasks=[{'id':'TEST','title':'Verify desktop','status':'open'}])
 ticket=desktop.stage_board(sample_board)
 assert len(ticket)==43
 import os
 os.environ['ATLAS_TEST_TICKET']=ticket
 desktop.View.log_message=lambda *args:None
 server=desktop.AtlasServer((desktop.HOST,desktop.PORT),desktop.View)
 threading.Thread(target=server.serve_forever,daemon=True).start()
 subprocess.run(["node","verifyGoogle.mjs"],cwd=root.parent/"ui",check=True)
finally:
 if 'server' in globals():
  server.shutdown()
  server.server_close()
 for host in servers:host.shutdown()
