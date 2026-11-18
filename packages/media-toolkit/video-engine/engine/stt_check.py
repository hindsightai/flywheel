"""Transcribe a project's narration and list where the spoken words differ from the script.

Usage: python3 engine/stt_check.py <project-dir>

Sends build/narration.wav to ElevenLabs speech-to-text (key in ELEVENLABS_API_KEY), saves build/stt.json, and prints
each place where the transcript and the script's spoken text disagree, with the time, so a bad read can be fixed
before rendering. The result is cached in build/stt.json and reused while build/narration.wav is unchanged.

The check is skipped, with exit code 0, when there is no narration (a --no-voice build) or no key and no cached result.
"""

import difflib
import hashlib
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import TypedDict

from schema import expect_dict, expect_number, expect_str, field, list_of, read_json, read_timeline


class HeardStt(TypedDict):
    """One spoken word from ElevenLabs speech-to-text."""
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
    if not fresh and not key:
        print('stt check skipped: ELEVENLABS_API_KEY is not set')
        return
    sys.path.insert(0, str(Path(__file__).parent))
    from voice import load_script, parse_line, script_scenes, spoken_subs  # noqa: E402
    script = load_script(video_dir)
    subs = spoken_subs(script)
    expected: list[str] = []
    for scene in script_scenes(script):
        for line in scene.lines:
            expected += words(parse_line(line.text, subs)[1])

    if not fresh:
        mp3 = build / 'narration-stt.mp3'
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(build / 'narration.wav'), '-b:a', '64k', str(mp3)], check=True)
        boundary = uuid.uuid4().hex
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="model_id"\r\n\r\nscribe_v1\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="n.mp3"\r\n'
                f'Content-Type: audio/mpeg\r\n\r\n').encode() + mp3.read_bytes() + f'\r\n--{boundary}--\r\n'.encode()
        req = urllib.request.Request('https://api.elevenlabs.io/v1/speech-to-text', data=body, headers={
            'xi-api-key': key, 'Content-Type': f'multipart/form-data; boundary={boundary}'})
        try:
            with urllib.request.urlopen(req, timeout=900) as resp:
                out.write_bytes(resp.read())
            stamp.write_text(digest)
        except (urllib.error.HTTPError, urllib.error.URLError) as e:
            print(f'stt check skipped: speech-to-text request failed ({e})')
            return
        finally:
            mp3.unlink(missing_ok=True)
    # Split hyphenated words ("follow-up") so they line up with the script's word list; acronyms read as one
    # word ("GTC" for "G T C") are split into letters for the same reason.
    heard: list[HeardStt] = []
    heard_words: list[str] = []
    for w in read_stt_words(out):
        for part in words(w['text'].replace('-', ' ')):
            for piece in (list(part) if part.isupper() or (len(part) <= 4 and part in ACRONYMS) else [part]):
                heard.append(w)
                heard_words.append(piece)
    sm = difflib.SequenceMatcher(a=expected, b=heard_words, autojunk=False)
    issues = 0
    for op, a0, a1, b0, b1 in sm.get_opcodes():
        if op == 'equal':
            continue
        t = heard[min(b0, len(heard) - 1)]['start'] if heard else 0
        issues += 1
        print(f"{t:7.1f}s  {op:8s} script: {' '.join(expected[a0:a1])!r:40s} heard: {' '.join(heard_words[b0:b1])!r}")
    print(f'{issues} differences over {len(expected)} script words')


if __name__ == '__main__':
    main()
