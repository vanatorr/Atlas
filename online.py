"""Atlas browser-to-desktop return. Browser cookies and session tokens stay separate."""
import base64
import hashlib
import http.client
import secrets
import json
import re
import threading
import time
from urllib.parse import urlsplit


class OnlineProjects:
    def __init__(self, origin):
        self.origin = origin
        self.lock = threading.Lock()
        self.sessions = {}
        self.cancel = threading.Event()
        self.current = None
        self.last_error = None

    def prepare(self, data=None):
        # Only a derived browser ticket leaves in the URL. The independent
        # device proof stays in this process for the lifetime of the transfer.
        proof = secrets.token_urlsafe(32)
        ticket = base64.urlsafe_b64encode(hashlib.sha256(
            (('atlas-open-v1:' if data is None else 'atlas-publish-v1:') + proof).encode('ascii')
        ).digest()).decode('ascii').rstrip('=')
        with self.lock:
            self.cancel.set()
            stop = self.cancel = threading.Event()
            self.last_error = None
        worker = threading.Thread(target=self.publish, args=(proof, data, stop), daemon=True)
        worker.start()
        return ticket

    def publish(self, proof, data, stop):
        project = data['desktopId'] if data is not None else None
        until = time.monotonic() + 900
        delay = .45
        while not stop.wait(delay) and time.monotonic() < until:
            request = dict(action='shareProbe',project=project) if project else dict(action='openShared')
            status, response = self.send(proof, request)
            if stop.is_set():
                return
            if not project and status == 200 and response.get('session'):
                self.attach(response['project'], response, True, stop)
                return
            if project and status == 200 and response.get('ready'):
                # A verified browser has authorized this exact board. Existing
                # boards stay authoritative, even when reopened from another PC.
                upload = dict(action='publishShare',project=project)
                if response.get('upload'):
                    upload.update(name=data['name'],tasks=data['tasks'])
                status, response = self.send(proof, upload)
                if status == 200 and response.get('session'):
                    self.attach(project, response, False, stop)
                    return
            if status in (400,401,403,409,410,413) or (status==200 and response.get('error')):
                with self.lock:
                    if not stop.is_set():
                        self.last_error = response.get('error') or 'Reopen Share in Atlas.'
                return
            delay = min(10, delay * 1.4) if status!=200 else min(4, delay * 1.18)

    def _prune(self):
        now = time.time()
        self.sessions = {k: v for k, v in self.sessions.items() if v['expires'] > now}

    def status(self):
        with self.lock:
            self._prune()
            if self.last_error:
                return dict(error=self.last_error)
            project = self.current
            data = self.sessions.get(project)
            if not data:
                return {}
            return dict(project=project, email=data['email'], open=data['open'],
                        connected=data['connected'], expires=data['expires'])

    def paired(self, project):
        with self.lock:
            self._prune()
            return isinstance(project, str) and project in self.sessions

    def send(self, token, body):
        # No redirects, caller headers, workspace snapshots or browser cookies.
        conn = http.client.HTTPSConnection(urlsplit(self.origin).hostname, timeout=11)
        try:
            conn.request('POST', '/api', json.dumps(body, ensure_ascii=False,separators=(',',':')).encode('utf-8'), {
                'Authorization': 'AtlasDevice ' + token,
                'Content-Type': 'application/json',
                'X-Atlas-Team': '1',
            })
            result = conn.getresponse()
            payload = result.read(3000001)
            if len(payload) > 3000000 or result.headers.get_content_type() != 'application/json':
                raise ValueError('Unexpected response from Atlas.')
            return result.status, json.loads(payload)
        except (http.client.HTTPException, OSError, ValueError):
            return 503, {'error': 'Atlas is offline. Try again.'}
        finally:
            conn.close()

    def pair(self, tag, body):
        if not isinstance(body, dict):
            return False
        project, handoff = body.get('project'), body.get('handoff')
        if (not isinstance(project, str) or not re.fullmatch(r'[a-zA-Z0-9_.-]{1,88}', project)
                or not isinstance(handoff, str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}', handoff)):
            return False
        if tag != 'open' or body.get('open') is not True:
            return False
        status, record = self.send(handoff, dict(action='claimDevice', project=project))
        return self.attach(project, record, True) if status==200 else False

    def attach(self, project, record, should_open, stop=None):
        if not record.get('session') or record.get('expires', 0) <= time.time():
            return False
        with self.lock:
            self._prune()
            if stop is not None and stop.is_set():
                return False
            if self.current and self.sessions.get(self.current, {}).get('email') != record['email']:
                self.sessions.clear()
            self.current = project
            record.update(open=should_open, connected=time.time_ns()//1000000)
            self.sessions[project] = record
        return True

    def api(self, data):
        if not isinstance(data, dict) or not isinstance(data.get('project'), str):
            return 400, {'error':'Open an Atlas project.'}
        if data.get('action') not in ('me', 'read', 'brief', 'save', 'history', 'members'):
            return 403, {'error':'Manage this project in the browser.'}
        with self.lock:
            self._prune()
            current = self.sessions.get(data['project'])
        if not current:
            return 401, {'error':'Open this project from your invitation again.'}
        status, reply = self.send(current['session'], data)
        if status == 401 or status == 403 and data['action'] in ('read','me'):
            with self.lock:
                if current is self.sessions.get(data['project']):
                    self.sessions.pop(data['project'], None)
        return status, reply
