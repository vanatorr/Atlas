import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import commands
import knowledge as kb
import store


class KnowledgeTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(store, 'PROJECT', root))
        self.enterContext(patch.object(store, 'DB', root / 'test.sqlite'))
        self.enterContext(patch.dict(os.environ, CODEX_THREAD_ID='worker'))
        store.seed([dict(id=i, title='Title', area='Build', description='Description', next='Test')
                    for i in ['WORK', 'SOURCE', 'OTHER']])
        self.fields = dict(question='Who decides?', topic='Policy', answer='Owner',
                           tasks=['WORK'], sources={'SOURCE': 1}, evidence='Source decision',
                           path='core/foundations/money/')

    def propose(self):
        kb.write('propose', 'K1', 0, 'Owner draft', self.fields, owner=True)

    def select(self, key='K1'):
        kb.read(key=key)
        kb.write('review', key, 1, 'Checked against source', desk='test')
        kb.write('select', key, 2, 'Owner decision', owner=True)

    def claim(self, task='WORK'):
        return store.change('claim', task, 1, 'desk', 'Test')

    def test_whiteboard_rules_reach_agents(self):
        from agent_instructions import WHITEBOARD_RULE, DIAGRAM_FORMAT
        from mcp_server import Server
        reply = Server().handle(dict(jsonrpc='2.0', id=1, method='initialize'))
        self.assertIn(WHITEBOARD_RULE, reply['result']['instructions'])
        self.assertIn(DIAGRAM_FORMAT, reply['result']['instructions'])
        self.assertEqual(commands.call('start', {})['whiteboard'], WHITEBOARD_RULE)
        for name in ('knowledge', 'knowledge_change'):
            self.assertIn(WHITEBOARD_RULE, commands.TOOLS[name][0])

    def test_topic_rules_for_owner_and_agent(self):
        args = dict(action='propose', key='K1', expected_revision=0, reason='Draft', desk='test')
        for topic in ['01 Core', 'Core / 2. Intake', '2.4 • Rights', '(3) Policy', 'Core/#4 Release', '[4] Rules']:
            fields = dict(self.fields, topic=topic, tasks=[])
            with self.subTest(topic=topic), self.assertRaisesRegex(ValueError, 'unnumbered'):
                commands.call('knowledge_change', dict(args, fields=fields))
            with self.assertRaisesRegex(ValueError, 'unnumbered'):
                kb.write(**args, fields=fields, owner=True)
        with self.assertRaisesRegex(ValueError, 'task custom field'):
            kb.write(**args, fields=dict(self.fields, system_diagram='A'), owner=True)
        self.assertEqual(kb.read()['entries'], [])
        self.fields['topic'] = '3D Models / Shared   rules'
        self.propose()
        fields = dict(self.fields, tasks=[], topic='3d models/shared RULES', question='Who operates?')
        commands.call('knowledge_change', dict(args, key='K2', fields=fields))
        item = kb.read(key='K2')['entries'][0]
        self.assertEqual(item['topic'], '3D Models/Shared rules')
        self.assertEqual(item['path'], self.fields['path'])
        with self.assertRaisesRegex(ValueError, 'already exists'):
            kb.write('propose', 'K3', 0, 'Repeat', dict(fields, topic='3d models / Shared RULES'), owner=True)

    def test_legacy_topic_stays_readable_with_scope_and_history(self):
        with store.transaction(True) as db:
            kb.install(db)
            entry = dict(self.fields, id='K1', topic='01 Policy', revision=1, state='proposed',
                         author='local-owner', requires={}, related=[])
            db.execute('INSERT INTO knowledge(id,revision,body) VALUES(?,?,?)',
                       ('K1', 1, store.compact(entry)))
        self.assertEqual(kb.read(key='K1')['entries'][0]['topic'], '01 Policy')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            kb.write('propose', 'K2', 0, 'Duplicate', self.fields, owner=True)
        with self.assertRaisesRegex(ValueError, 'owner'):
            kb.write('propose', 'K1', 1, 'Unlink', dict(self.fields, tasks=[]), desk='test')
        kb.write('propose', 'K1', 1, 'Unnumber', self.fields, desk='test')
        self.assertEqual([e['topic'] for e in kb.read(key='K1')['history']], ['Policy', '01 Policy'])
        self.assertEqual(kb.read(task_id='WORK')['blocked'], ['K1'])

    def test_isolation_and_source_race(self):
        self.propose()
        with self.assertRaisesRegex(ValueError, 'blocked'):
            self.claim()
        self.select()
        with self.assertRaisesRegex(ValueError, 'Load'):
            self.claim()
        self.assertEqual(commands.call('knowledge', dict(task_id='WORK'))['required'], ['K1'])
        with patch.dict(os.environ, CODEX_THREAD_ID='elsewhere'), self.assertRaisesRegex(ValueError, 'Load'):
            self.claim()
        with patch.object(store, 'DB', store.DB.parent / 'other.sqlite'):
            self.assertEqual(kb.read()['entries'], [])
        self.claim('SOURCE')
        self.assertIn('SOURCE r1', kb.read(key='K1')['entries'][0]['issues'][0])
        with self.assertRaisesRegex(ValueError, 'blocked'):
            self.claim()
        self.claim('OTHER')

    def test_fresh_each_action(self):
        self.propose()
        self.select()
        kb.read(task_id='WORK')
        self.claim()
        with self.assertRaisesRegex(ValueError, 'Load'):
            store.change('update', 'WORK', 2, 'desk', 'Change', patch={'next':'More'})
        kb.read(task_id='WORK')
        store.change('update', 'WORK', 2, 'desk', 'Change', patch={'next':'More'})
        kb.write('flag', 'K1', 3, 'Conflicting evidence', desk='test')
        self.assertEqual(kb.read(task_id='WORK')['blocked'], ['K1'])
        store.change('release', 'WORK', 3, 'desk', 'Pause')

    def test_no_self_review_or_forged_owner(self):
        fields = dict(self.fields, tasks=[])
        commands.call('knowledge_change', dict(action='propose', key='K1', expected_revision=0,
                                              reason='Draft', fields=fields, desk='first'))
        with self.assertRaisesRegex(ValueError, 'independent'):
            kb.write('review', 'K1', 1, 'Trust me', desk='another')
        with self.assertRaisesRegex(ValueError, 'Owner action'):
            commands.call('knowledge_change', dict(action='select', key='K1', expected_revision=1,
                                                  reason='Accept', desk='test'))
        with self.assertRaisesRegex(ValueError, 'changed'):
            kb.write('flag', 'K1', 0, 'Old version', desk='test')
        with self.assertRaisesRegex(ValueError, 'source'):
            kb.write('propose', 'K1', 1, 'No source', dict(fields,sources={'UNKNOWN':1}), desk='test')

    def test_transitive_change_and_replacement(self):
        self.fields['tasks'] = []
        self.propose()
        self.select()
        kb.write('propose', 'K2', 0, 'Draft', dict(self.fields, tasks=['WORK'], requires={'K1':3},
                 question='Which rules?'), owner=True)
        self.select('K2')
        self.assertEqual(set(kb.read(task_id='WORK')['required']), {'K1','K2'})
        kb.write('flag','K1',3,'Disputed',owner=True)
        self.assertIn('K2',kb.read(task_id='WORK')['blocked'])
        kb.write('propose','K3',0,'Draft',dict(self.fields, tasks=['WORK'],question='Replacement?'),owner=True)
        self.select('K3')
        kb.write('supersede','K2',3,'New evidence',dict(replacement='K3'),owner=True)
        self.assertEqual(kb.read(task_id='WORK')['required'], ['K3'])
        self.claim()
        self.assertEqual(len(kb.read(key='K2')['history']),4)

    def test_legacy_writer_and_review_load(self):
        import sqlite3
        self.propose()
        with self.assertRaisesRegex(ValueError, 'Load'):
            kb.write('review','K1',1,'Did not read',desk='test')
        self.select()
        with store.transaction(True) as db:
            with self.assertRaisesRegex(sqlite3.IntegrityError, 'knowledge'):
                db.execute("""INSERT INTO events(task_id,revision,action,at,desk,thread_id,
                             attribution,reason,prior,result)
                             SELECT task_id,2,'claim',at,desk,thread_id,attribution,reason,result,
                             json_set(result,'$.revision',2) FROM events WHERE task_id='WORK'""")
        with self.assertRaisesRegex(ValueError,'Confirm removal'):
            kb.write('propose','K1',3,'Drop',dict(self.fields,tasks=[]),owner=True)
        kb.write('propose','K1',3,'Unlink',dict(self.fields,tasks=[],confirm_scope_change=True),owner=True)
        self.claim()

    def test_review_race_and_missing_evidence(self):
        self.propose()
        kb.read(key='K1')
        kb.write('review','K1',1,'Checked',desk='test')
        self.claim('SOURCE')
        with self.assertRaisesRegex(ValueError,'current independent'):
            kb.write('select','K1',2,'Changed',owner=True)
        with self.assertRaisesRegex(ValueError,'Cite'):
            kb.write('propose','K2',0,'Guess',dict(self.fields,sources={}),owner=True)
        self.assertFalse(kb.read(key='K1')['entries'][0]['usable'])
