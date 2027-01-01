"""Disposable Whiteboard integration fixture. Run via verifyKnowledgeUI.mjs only."""
import os
from pathlib import Path
import sys
import tempfile
import threading

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import serve
import projects
import knowledge
import store


def run():
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        projects.HOME = root/'Atlas'
        projects.DEMO = root/'demo'
        projects.DEMO.mkdir()
        for name in ['example','second']:
            (root/name).mkdir()
            projects.register_project(name, name.title(), root/name)
        projects.select_project('example')
        os.environ['CODEX_THREAD_ID'] = 'fixture-review'
        store.seed([dict(id='R-1',area='Research',title='Decision evidence',description='Design review',next='Verify')])
        paths = {'foundations':'identifiers money time units geography provenance',
                 'entities':'organizations relationships ownership',
                 'domains':'procurement expenditure supply_chain sanctions financial geopolitical'}
        def draft(key, topic, question, path='', related=None, answer=''):
            fields = dict(topic=topic,question=question,path=path,answer=answer,
                          evidence='Review notes' if answer else '',sources={'R-1':1},related=related or [])
            knowledge.write('propose',key,0,'Example',fields,owner=True)
        draft('K1','Core','How is the core divided?',answer='Independent libraries')
        knowledge.read(key='K1')
        knowledge.write('review','K1',1,'Checked evidence',desk='review')
        knowledge.write('select','K1',2,'Example only',owner=True)
        draft('K2','Data','What belongs in storage?')
        draft('K3','Infrastructure','How would AWS be organized?')
        draft('K4','Security','Where could an attack originate?',related=['K2','K3'])
        for group,names in paths.items():
            for name in names.split():
                draft(name,group.title(),'What belongs in '+name.replace('_',' ')+'?',
                      'core/'+group+'/'+name+'/', ['K1'])
        serve.DIST = serve.UI/'stage'
        with serve.AtlasServer((serve.HOST,0),serve.View) as httpd:
            serve.PORT = httpd.server_port
            threading.Thread(target=httpd.serve_forever,daemon=True).start()
            print(serve.PORT,flush=True)
            for cmd in sys.stdin:
                if cmd.strip()=='edit':
                    with serve.lock:
                        projects.select_project('example')
                        store.change('claim','R-1',1,'tester','New source revision')
                else:
                    break
            httpd.shutdown()


if __name__ == '__main__':
    run()
