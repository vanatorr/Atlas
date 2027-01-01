"""Isolated loopback HTTP and MCP integration check, no existing registry required."""
from pathlib import Path
import json, os, subprocess, sys, tempfile, time, urllib.request, urllib.error

ROOT = Path(__file__).resolve().parent
URL = "http://127.0.0.1:47833"

def check():
    if not __debug__:
        raise RuntimeError("Run the test without Python -O")
    with tempfile.TemporaryDirectory(prefix="atlas check ") as tmp:
        env = dict(os.environ, ATLAS_MAC_HOME=str(Path(tmp).resolve()/"test data"))
        for name in ("CODEX_THREAD_ID","CLAUDE_CODE_SESSION_ID"):
            env.pop(name,None)
        http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        def request(path, data=None, trusted=True):
            headers={"X-Atlas-Edit":"1","Content-Type":"application/json","Origin":URL if trusted else "https://example.invalid"}
            req=urllib.request.Request(URL+path,headers=headers,data=None if data is None else json.dumps(data).encode())
            try:
                with http.open(req,timeout=4) as r:
                    return r.status,r.read()
            except urllib.error.HTTPError as e:
                return e.code,e.read()
        def launch():
            proc=subprocess.Popen([sys.executable,"-B",str(ROOT/"atlas.py"),"--no-browser"],
                                  cwd=tmp,env=env,stdout=subprocess.PIPE)
            if b"Atlas is ready" not in proc.stdout.readline():
                proc.terminate()
                proc.wait()
                raise RuntimeError("Close any running Atlas board before testing")
            return proc
        proc=launch()
        try:
            for path in ["/","/main.js","/main.css","/version","/favicon.ico","/projects","/notifications"]:
                code,body=request(path)
                assert code==200 and body,path
            data="/data?project=demo&compact=1"
            snapshot=json.loads(request(data)[1])
            assert snapshot["seq"]==3 and len(snapshot["tasks"])==2
            project=Path(tmp)/"Test folder"
            project.mkdir()
            subprocess.run([sys.executable,"-B",str(ROOT/"backend/projects.py"),"register","extra","Extra",str(project)],env=env,cwd=tmp,stdout=subprocess.PIPE,check=True)
            assert json.loads(request("/data?project=extra")[1])["tasks"]==[]
            entry=ROOT/"backend/mcp_server.py"
            mcp=subprocess.Popen([sys.executable,"-B","-u",str(entry)],cwd=project,env=env,
                                 stdin=subprocess.PIPE,stdout=subprocess.PIPE)
            try:
                def rpc(method,**params):
                    msg={"jsonrpc":"2.0","id":1,"method":method,"params":params}
                    mcp.stdin.write((json.dumps(msg)+"\n").encode())
                    mcp.stdin.flush()
                    return json.loads(mcp.stdout.readline())["result"]
                assert rpc("initialize",protocolVersion="2025-11-25")["serverInfo"]["name"]=="atlas-roadmap"
                tools = rpc("tools/list")["tools"]
                assert len(tools) == 22
                assert {'roadmap_knowledge', 'roadmap_knowledge_change'} <= {item["name"] for item in tools}
                def call(name,**args):
                    result=rpc("tools/call",name="roadmap_"+name,arguments=args)
                    assert not result.get("isError"), result
                    return json.loads(result["content"][0]["text"])
                assert call("query")["project"]=="extra"
                assert call("start",project="demo")["next"][0]["id"]=="GUIDE-1"
                actor=dict(project="demo",desk="smoke",task_id="GUIDE-1")
                actor.update(thread_id="isolated-local-test")
                assert call("claim",**actor,expected_revision=1,reason="Test claim")["status"]=="active"
                call("focus",**actor,step="Test focus")
                pointer="/pointer-demo-"+b"GUIDE-1".hex()+".txt"
                assert json.loads(request(pointer)[1])["step"]=="Test focus"
                assert call("release",**actor,expected_revision=2,reason="Test release")["revision"]==3
                edit=dict(project="demo",id="GUIDE-1",revision=3,patch={"title":"Check both interfaces"})
                assert request("/edit",edit,False)[0]==403
                assert request("/edit",edit)[0]==200
                assert request("/edit",edit)[0]==409
                assert call("query",project="demo",task_id="GUIDE-1")["task"]["title"]==edit["patch"]["title"]
            finally:
                mcp.stdin.close()
                mcp.wait(timeout=5)
        finally:
            proc.terminate()
            proc.wait(timeout=5)
        proc=launch()
        try:
            assert json.loads(request(data)[1])["seq"]==6
        finally:
            proc.terminate()
            proc.wait(timeout=5)
    print("PASS: HTTP, 22 MCP tools discovered, project isolation, claims, focus, revision conflicts, origin rejection, shared edits and restart.")

if __name__=="__main__":
    check()
