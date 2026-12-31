"""Exercise the installed renderer against a local Flywheel agent API fixture."""
import base64
import http.server
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
import uuid

ENGINE = Path(__file__).resolve().parents[1] / 'engine'
sys.path.insert(0, str(ENGINE.parents[1] / 'project-backup'))
import project_backup

TOOLS = '/api/v1/agents/me/tools'
NAME = 'elevenlabs__narrate'


class ManagedNarrationTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name)
        (self.project / 'script.py').write_text("NAME = 'hello'\nFORMAT = 'short'\nSCENES = [{'id':'intro','lines':[('first','Hi.')]}]\n")
        self.calls = []
        self.posts = []
        self.connection = str(uuid.uuid4())
        self.include_connection = True
        self.invocation = str(uuid.uuid4())
        self.status = 'ok'
        self.ready = True
        self.pending = True
        self.connected = True
        self.path = f'{TOOLS}/takes/{self.invocation}'
        audio = subprocess.check_output(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', '-f', 'mp3', '-'])
        self.take = {'audio_base64': base64.b64encode(audio).decode(), 'alignment': {
            'characters': list('Hi.'), 'character_start_times_seconds': [0.1, 0.2, 0.4],
            'character_end_times_seconds': [0.2, 0.4, 0.5]}}
        fixture = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                fixture.calls.append(self.path)
                if self.headers.get('Authorization') != 'Bearer dummy' or not self.headers.get('x-flywheel-run-id'):
                    self.send_error(401)
                elif self.path == TOOLS:
                    self.reply({'items': [{'name': NAME, 'connectionId': fixture.connection}] if fixture.ready else []})
                elif self.path == '/api/v1/agents/me/access-requests':
                    self.reply({'items': [{'identity': 'elevenlabs', 'taskId': 'task', 'status': 'pending'}] if fixture.pending else []})
                elif self.path == '/api/v1/agents/me/connections':
                    self.reply({'connections': [{'tools': [{'identity': 'elevenlabs'}]}] if fixture.connected else []})
                elif self.path == f'{TOOLS}/takes/{fixture.invocation}':
                    self.reply(fixture.take)
                else:
                    self.send_error(404)

            def do_POST(self):
                if self.path != f'{TOOLS}/{NAME}/call' or self.headers.get('x-flywheel-run-id') is None:
                    return self.send_error(404)
                fixture.posts.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                self.reply({'status': fixture.status, 'message': 'Request awaits approval.', 'invocationId': fixture.invocation,
                            'result': {'downloadPath': fixture.path, **({'connectionId': fixture.connection} if fixture.include_connection else {})}})

            def reply(self, data):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(data).encode())

            def log_message(self, *args):
                pass

        self.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.env = {'PATH': os.environ['PATH'], 'NARRATION_BACKEND': 'elevenlabs', 'FLYWHEEL_API_KEY': 'dummy',
                    'FLYWHEEL_RUN_ID': 'first', 'FLYWHEEL_TASK_ID': 'task', 'FLYWHEEL_AGENT_ID': 'agent',
                    'FLYWHEEL_API_URL': f'http://127.0.0.1:{self.server.server_port}'}

    def render(self):
        return subprocess.run([sys.executable, str(ENGINE / 'voice.py'), str(self.project)], env=self.env,
                              capture_output=True, text=True, timeout=20)

    def test_approved_take_resumes_then_renders_from_cache(self):
        self.status = 'awaiting_approval'
        pending = self.render()
        self.assertIn('approval', pending.stderr.lower())
        self.assertNotEqual(pending.returncode, 0)
        self.env['FLYWHEEL_RUN_ID'] = 'second'
        self.status = 'ok'
        for _ in range(2):
            rendered = self.render()
            self.assertEqual(rendered.returncode, 0, rendered.stderr)
            timeline = json.loads((self.project / 'build/timeline.json').read_text())
            self.assertEqual(timeline['lines'][0]['text'], 'Hi.')
            self.assertEqual(timeline['narrated_by'], 'elevenlabs nPczCjzI2devNBz1zQrb eleven_v3')
        self.assertEqual(len(self.posts), 2)
        self.assertEqual(self.posts[0], self.posts[1])
        self.assertEqual(self.posts[0].get('expectedConnectionId'), self.connection)
        uuid.UUID(self.posts[0]['clientRequestId'])
        self.assertEqual(self.posts[0]['arguments'], {'text': 'Hi.', 'voiceId': 'nPczCjzI2devNBz1zQrb',
                                                       'modelId': 'eleven_v3', 'voiceSettings': {'stability': 1.0}})
        self.assertEqual(self.calls.count(self.path), 1)
        files, _ = project_backup.voice_takes(self.project)
        self.assertEqual(sorted(f.suffix for f in files), ['.json', '.mp3'])
        self.connection = str(uuid.uuid4())
        self.assertEqual(self.render().returncode, 0)
        self.assertNotEqual(self.posts[-1]['clientRequestId'], self.posts[0]['clientRequestId'])

    def test_rejects_malformed_take_before_publishing_cache(self):
        for key, invalid in [('alignment', {**self.take['alignment'], 'character_end_times_seconds': []}),
                             ('alignment', {**self.take['alignment'], 'character_end_times_seconds': [0.2, 0.4, 8.0]}),
                             ('audio_base64', base64.b64encode(b'not an mp3').decode())]:
            original = self.take[key]
            self.take[key] = invalid
            result = self.render()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('take', result.stderr.lower())
            self.assertEqual(list((self.project / 'build/voice').glob('*.mp3')), [])
            self.take[key] = original
        self.assertEqual(len(self.posts), 3)
        self.assertEqual(self.posts, [self.posts[0]] * 3)

    def test_rejects_foreign_receipt(self):
        self.path = 'https://another.invalid/private'
        result = self.render()
        self.assertIn('receipt', result.stderr.lower())

    def test_deferred_access_uses_existing_request_without_paid_call(self):
        self.ready = False
        self.assertIn('pending', self.render().stderr.lower())
        self.assertEqual(self.posts, [])

    def test_incomplete_run_identity_cannot_use_shell_key(self):
        del self.env['FLYWHEEL_API_KEY']
        self.env.update(ELEVENLABS_API_KEY='shell-key', https_proxy='http://127.0.0.1:1')
        self.assertIn('run identity', self.render().stderr.lower())
        self.assertEqual(self.posts, [])

    def test_distinguishes_missing_connection_from_narration_grant(self):
        self.ready = self.pending = False
        self.assertIn('permission', self.render().stderr.lower())
        self.connected = False
        self.assertIn('connect elevenlabs', self.render().stderr.lower())
        self.assertEqual(self.posts, [])

    def test_failed_take_requires_an_explicit_new_generation(self):
        self.status = 'failed'
        result = self.render()
        pending, = (self.project / 'build/voice').glob('*.request')
        self.assertIn(pending.name, result.stderr)
        self.assertIn('new generation', result.stderr.lower())
        self.render()
        self.assertEqual(self.posts, [self.posts[0]] * 2)

    def test_standalone_project_reuses_its_existing_cache(self):
        self.env = {name: value for name, value in self.env.items() if not name.startswith('FLYWHEEL_')}
        cache = self.project / 'build/voice'
        cache.mkdir(parents=True)
        key = ['Hi.', 'nPczCjzI2devNBz1zQrb', 'eleven_v3', {'stability': 1.0}]
        tag = hashlib.sha256(json.dumps(key).encode()).hexdigest()[:16]
        (cache / f'{tag}.mp3').write_bytes(base64.b64decode(self.take['audio_base64']))
        (cache / f'{tag}.json').write_text(json.dumps({'text': 'Hi.', 'alignment': self.take['alignment']}))
        result = self.render()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls, [])
        self.assertEqual(self.posts, [])

    def test_receipt_must_identify_the_connection_that_owns_the_take(self):
        self.include_connection = False
        result = self.render()
        self.assertIn('receipt', result.stderr.lower())
        self.assertNotIn(self.path, self.calls)
