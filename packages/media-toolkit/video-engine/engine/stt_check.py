"""Transcribe a project's narration and list where the spoken words differ from the script.

Usage: python3 engine/stt_check.py <project-dir>

Transcribes build/narration.wav, saves build/stt.json, and prints each place where the transcript and the script's
spoken text disagree, with the time, so a bad read can be fixed before the video goes out.

Two recognizers do the work:
  elevenlabs  ElevenLabs speech-to-text (scribe_v1), when ELEVENLABS_API_KEY is set.
  local       faster-whisper small.en on this machine (engine/align.py), when no key is set. It uses the media
              install's venv and model ($QC_VENV, $QC_ASR_MODEL or $ASR_MODEL), or runs through uv when they are
              not there. It costs nothing and needs no account.

The result is cached in build/stt.json and reused while build/narration.wav is unchanged. The first line printed names
the recognizer. The check is skipped, with exit code 0, when there is no narration (a --no-voice build), or when no
recognizer can run and no result is cached.
"""

import difflib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import TypedDict

sys.path.insert(0, str(Path(__file__).parent))

from schema import HeardWord, expect_dict, expect_number, expect_str, field, list_of, read_json, read_timeline  # noqa: E402


class HeardStt(TypedDict):
    """One spoken word from a speech recognizer."""
    text: str
    start: float


# Short all-caps terms that the recognizer writes as one word but the script spells out as letters.
ACRONYMS = {'sql', 'api', 'cpu', 'gpu', 'llm', 'url'}


def words(s: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", s.lower().replace('’', "'"))


def read_stt_words(path: Path) -> list[HeardStt]:
    """The word entries (type 'word') of build/stt.json, checked."""
    what = str(path)
    data = expect_dict(read_json(path), what)
    out: list[HeardStt] = []
    for w in list_of(data.get('words', []), expect_dict, f"{what}['words']"):
        if w.get('type') == 'word':
            out.append({'text': field(w, 'text', expect_str, what), 'start': field(w, 'start', expect_number, what)})
    return out


def recognizer_of(path: Path) -> str:
    """The recognizer a cached build/stt.json came from. A file written before the local recognizer is ElevenLabs'."""
    data = expect_dict(read_json(path), str(path))
    engine = data.get('engine')
    return engine if isinstance(engine, str) else 'elevenlabs'


def local_available() -> bool:
    """True when the local recognizer can run here: the media install's venv and model, or uv to fetch it."""
    import align
    return align.local_whisper() or shutil.which('uv') is not None


def recognize_local(wav: Path) -> list[HeardWord]:
    """The words of the narration as faster-whisper heard them, with their times. align.py runs the recognizer."""
    import align
    return align.recognize(str(wav), 'whisper')


def local_transcript(wav: Path) -> dict[str, object]:
    """The local recognizer's words in the shape build/stt.json keeps: one {'type': 'word', 'text', 'start', 'end'}."""
    heard = recognize_local(wav)
    return {'engine': 'local', 'model': 'faster-whisper small.en',
            'words': [{'type': 'word', 'text': w['w'], 'start': w['start'], 'end': w['end']} for w in heard]}


def elevenlabs_transcript(build: Path, key: str) -> bytes:
    """ElevenLabs speech-to-text of build/narration.wav, as the JSON body it answers."""
    mp3 = build / 'narration-stt.mp3'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(build / 'narration.wav'), '-b:a', '64k', str(mp3)], check=True)
    try:
        boundary = uuid.uuid4().hex
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="model_id"\r\n\r\nscribe_v1\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="n.mp3"\r\n'
                f'Content-Type: audio/mpeg\r\n\r\n').encode() + mp3.read_bytes() + f'\r\n--{boundary}--\r\n'.encode()
        req = urllib.request.Request('https://api.elevenlabs.io/v1/speech-to-text', data=body, headers={
            'xi-api-key': key, 'Content-Type': f'multipart/form-data; boundary={boundary}'})
        with urllib.request.urlopen(req, timeout=900) as resp:
            return resp.read()
    finally:
        mp3.unlink(missing_ok=True)


def differences(expected: list[str], heard: list[HeardStt]) -> tuple[int, list[str]]:
    """The places where the heard words differ from the script's words, one printed line each."""
    # Split hyphenated words ("follow-up") so they line up with the script's word list; acronyms read as one
    # word ("GTC" for "G T C") are split into letters for the same reason.
    owners: list[HeardStt] = []
    heard_words: list[str] = []
    for w in heard:
        for part in words(w['text'].replace('-', ' ')):
            for piece in (list(part) if part.isupper() or (len(part) <= 4 and part in ACRONYMS) else [part]):
                owners.append(w)
                heard_words.append(piece)
    sm = difflib.SequenceMatcher(a=expected, b=heard_words, autojunk=False)
    lines: list[str] = []
    for op, a0, a1, b0, b1 in sm.get_opcodes():
        if op == 'equal':
            continue
        t = owners[min(b0, len(owners) - 1)]['start'] if owners else 0
        lines.append(f"{t:7.1f}s  {op:8s} script: {' '.join(expected[a0:a1])!r:40s} heard: {' '.join(heard_words[b0:b1])!r}")
    return len(lines), lines


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit('usage: python3 engine/stt_check.py <project-dir>')
    video_dir = Path(sys.argv[1]).resolve()
    build = video_dir / 'build'
    out = build / 'stt.json'
    if not read_timeline(build / 'timeline.json').get('voice', True):
        print('stt check skipped: this build has no narration (--no-voice)')
        return
    key = os.environ.get('ELEVENLABS_API_KEY', '').strip()
    stamp = build / 'stt.sha256'
    digest = hashlib.sha256((build / 'narration.wav').read_bytes()).hexdigest()
    fresh = out.exists() and stamp.exists() and stamp.read_text() == digest
    if not fresh and not key and not local_available():
        print('stt check skipped: no ELEVENLABS_API_KEY, and the local recognizer is not installed (no media install, no uv)')
        return
    from voice import load_script, parse_line, script_scenes, spoken_subs  # noqa: E402
    script = load_script(video_dir)
    subs = spoken_subs(script)
    expected: list[str] = []
    for scene in script_scenes(script):
        for line in scene.lines:
            expected += words(parse_line(line.text, subs)[1])

    if not fresh:
        try:
            if key:
                out.write_bytes(elevenlabs_transcript(build, key))
            else:
                out.write_text(json.dumps(local_transcript(build / 'narration.wav')))
            stamp.write_text(digest)
        except (urllib.error.HTTPError, urllib.error.URLError) as e:
            print(f'stt check skipped: speech-to-text request failed ({e})')
            return
        except SystemExit as e:
            # align.recognize stops with SystemExit when the recognizer fails; the build goes on without the check.
            print(f'stt check skipped: the local recognizer failed ({e})')
            return
    print(f'stt check: {recognizer_of(out)} recognizer')
    count, lines = differences(expected, read_stt_words(out))
    for line in lines:
        print(line)
    print(f'{count} differences over {len(expected)} script words')


if __name__ == '__main__':
    main()
