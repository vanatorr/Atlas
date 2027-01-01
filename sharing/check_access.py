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
  assert not transaction.wrote,'read after write'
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
 subprocess.run(["node","verifySharing.mjs"],cwd=root.parent/"ui",check=True)
finally:
 for host in servers:host.shutdown()
