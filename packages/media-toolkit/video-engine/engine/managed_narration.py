"""Use a Flywheel run's tool grant to request and cache one timed ElevenLabs take."""
import base64
import binascii
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
import urllib.error
import urllib.request
import uuid

from schema import expect_dict, expect_list, expect_str

TOOLS = '/api/v1/agents/me/tools'
TOOL_NAME = 'elevenlabs__narrate'
MAX_RESPONSE = 32 * 1024 * 1024


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """An agent credential may only be sent to the configured API."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def in_run() -> bool:
    return any(name in os.environ for name in ('FLYWHEEL_RUN_ID', 'FLYWHEEL_AGENT_ID', 'FLYWHEEL_TASK_ID', 'FLYWHEEL_API_KEY'))


def api(path: str, body: dict[str, object] | None = None) -> dict[str, object]:
    origin = os.getenv('FLYWHEEL_API_URL', '').rstrip('/')
    token = os.getenv('FLYWHEEL_API_KEY')
    run = os.getenv('FLYWHEEL_RUN_ID')
    if not origin or not token or not run:
        raise SystemExit('Managed ElevenLabs narration requires the Flywheel run identity (API URL, agent key and run ID).')
    req = urllib.request.Request(origin + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': f'Bearer {token}', 'x-flywheel-run-id': run,
                                          'Content-Type': 'application/json'})
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=180) as resp:
            data = resp.read(MAX_RESPONSE + 1)
        if len(data) > MAX_RESPONSE:
            raise SystemExit('Flywheel narration response exceeded the size limit.')
        return expect_dict(json.loads(data), 'Flywheel narration response')
    except urllib.error.HTTPError as err:
        raise SystemExit(f'Flywheel denied access (HTTP {err.code}).' if err.code in (401, 403)
                         else f'Flywheel narration request returned HTTP {err.code}.') from None
    except (OSError, ValueError) as err:
        raise SystemExit(f'Could not read the Flywheel narration response ({type(err).__name__}). Rerun to recover the same take.') from None


def connection_id() -> str:
    tools = [expect_dict(tool, 'tool') for tool in expect_list(api(TOOLS).get('items'), 'tools')]
    for tool in tools:
        if tool.get('name') == TOOL_NAME:
            return expect_str(tool.get('connectionId'), 'Flywheel narration connection ID')
    requests = api('/api/v1/agents/me/access-requests')
    for item in expect_list(requests.get('items'), 'access requests'):
        req = expect_dict(item, 'access request')
        if req.get('identity') == 'elevenlabs' and req.get('taskId') == os.getenv('FLYWHEEL_TASK_ID') and req.get('status') == 'pending':
            raise SystemExit('ElevenLabs access for this task is pending. Resume after the operator acts on its existing request.')
    reached = expect_list(api('/api/v1/agents/me/connections').get('connections'), 'connections')
    if any(expect_dict(item, 'connection tool').get('identity') == 'elevenlabs'
           for conn in reached for item in expect_list(expect_dict(conn, 'connection').get('tools'), 'connection tools')):
        raise SystemExit('This agent lacks permission to narrate with ElevenLabs. Check its narration grant.')
    raise SystemExit('No ElevenLabs connection is available to this agent. Connect ElevenLabs or grant access to an existing connection.')


def request_id(path: Path) -> str:
    """Publish a complete ID before a paid call. Concurrent renders converge on the first published ID."""
    if not path.exists():
        with tempfile.NamedTemporaryFile(dir=path.parent) as pending:
            pending.write(str(uuid.uuid4()).encode())
            pending.flush()
            os.fsync(pending.fileno())
            try:
                os.link(pending.name, path)
            except FileExistsError:
                pass
            directory = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    try:
        return str(uuid.UUID(path.read_text()))
    except ValueError:
        raise SystemExit('Saved narration request ID is invalid. Review its invocation before generating again.') from None


def validate_timing(text: str, timing: object) -> float:
    alignment = expect_dict(timing, 'take alignment')
    starts = expect_list(alignment.get('character_start_times_seconds'), 'take start times')
    ends = expect_list(alignment.get('character_end_times_seconds'), 'take end times')
    if (not text or alignment.get('characters') != list(text) or len(text) != len(starts) or len(text) != len(ends)):
        raise SystemExit('Narration take timing does not match the submitted text.')
    prev_start, prev_end = 0.0, 0.0
    for start, end in zip(starts, ends):
        if (not isinstance(start, (float, int)) or not isinstance(end, (float, int))
                or isinstance(start, bool) or isinstance(end, bool)
                or not math.isfinite(start) or not math.isfinite(end)
                or not prev_start <= start <= end or end < prev_end):
            raise SystemExit('Narration take contains invalid character times.')
        prev_start, prev_end = start, end
    return prev_end


def take(cache: Path, text: str, voice: str, model: str, settings: dict[str, float]) -> tuple[Path, Path]:
    connection = connection_id()
    arguments = {'text': text, 'voiceId': voice, 'modelId': model, 'voiceSettings': settings}
    tag = hashlib.sha256(json.dumps([connection, arguments], sort_keys=True).encode()).hexdigest()[:16]
    meta, mp3 = cache / f'{tag}.json', cache / f'{tag}.mp3'
    if meta.is_file() and mp3.is_file():
        return meta, mp3
    request = cache / f'{tag}.request'
    result = api(f'{TOOLS}/{TOOL_NAME}/call', {'arguments': arguments, 'clientRequestId': request_id(request),
                                              'expectedConnectionId': connection})
    if result.get('status') != 'ok':
        message = expect_str(result.get('message'), 'narration tool message')
        if result.get('status') == 'failed':
            message += (f' Rerunning keeps this request. If you choose a new generation, '
                        f'move {request} aside before rerunning.')
        raise SystemExit(f'Flywheel narration ({result.get("status")}): {message}')
    receipt = expect_dict(result.get('result'), 'narration receipt')
    try:
        invocation = str(uuid.UUID(str(result.get('invocationId'))))
    except ValueError:
        raise SystemExit('Invalid narration receipt invocation ID.') from None
    path = f'{TOOLS}/takes/{invocation}'
    if receipt.get('downloadPath') != path or receipt.get('connectionId') != connection:
        raise SystemExit('Narration receipt does not match the expected take or connection.')
    data = api(path)
    alignment = data.get('alignment')
    end_time = validate_timing(text, alignment)
    try:
        audio = base64.b64decode(expect_str(data.get('audio_base64'), 'take audio'), validate=True)
    except (ValueError, binascii.Error):
        raise SystemExit('Narration take contains invalid base64 audio.') from None
    with tempfile.TemporaryDirectory(dir=cache) as temporary:
        tmp = Path(temporary)
        raw = tmp / 'take.mp3'
        raw.write_bytes(audio)
        valid = subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-progress', 'pipe:1', '-f', 'mp3', '-i', str(raw),
                                '-map', '0:a:0', '-f', 'null', '-'], capture_output=True, text=True)
        if valid.returncode:
            raise SystemExit('Narration take does not contain playable MP3 audio.')
        # ffmpeg reports the duration of decoded samples, including for MP3 streams without a duration header.
        elapsed = [line.removeprefix('out_time_us=') for line in valid.stdout.splitlines() if line.startswith('out_time_us=')]
        if not elapsed or not elapsed[-1].isdigit() or int(elapsed[-1]) / 1_000_000 + 0.05 < end_time:
            raise SystemExit('Narration take timing extends past its audio.')
        metadata = tmp / 'take.json'
        metadata.write_text(json.dumps({'text': text, 'alignment': alignment}))
        raw.replace(mp3)
        metadata.replace(meta)
    return meta, mp3
