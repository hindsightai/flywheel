"""Word times for a narration take from a local speech recognizer, matched back onto the script text.

Usage: python3 engine/align.py <audio> <text-file> [--asr parakeet|whisper] > words.json

Prints {"words": [...], "extra": [...], "cut_after": seconds or null}. words has one {"w", "offset", "start", "end"}
per script word, where offset is the word's character position in the text, so voice.py can build per-character times
with alignment_from_words(); words the recognizer missed or heard differently get times interpolated between their
matched neighbours. extra lists words the voice said after the script's last word (a TTS model may finish an
unfinished last sentence, such as a loop ending on "stay away from"), and cut_after is the quietest moment just before
the first of them, where voice.py ends the take.

The recognizer runs in its own uv environment, so the engine itself stays standard library only:
  parakeet  Parakeet TDT 0.6B v3 through parakeet-mlx (Apple silicon; the default on macOS arm64 without the media
            install)
  whisper   faster-whisper small.en on the CPU (the default elsewhere, and the default everywhere when the media
            install's venv and model are there). It uses that venv and local model ($QC_VENV, default /opt/qc-venv;
            $QC_ASR_MODEL or $ASR_MODEL, default /opt/qc-models/faster-whisper-small.en), so nothing is downloaded;
            without them it runs through uv with the same pinned faster-whisper. Audio is decoded by ffmpeg,
            because faster-whisper's PyAV decoding broke with a newer PyAV (av.open() lost an argument).
Model downloads are cached by Hugging Face in its usual cache.
"""

import argparse
import array
import difflib
import math
import json
import os
import platform
import re
import subprocess
import sys
from pathlib import Path

from schema import AlignedWord, AlignResult, HeardWord, list_of, read_heard_word

ASR_SCRIPT = r'''
import json, sys
kind, audio, model_name = sys.argv[1], sys.argv[2], sys.argv[3]
out = []
if kind == "parakeet":
    from parakeet_mlx import from_pretrained
    model = from_pretrained("mlx-community/parakeet-tdt-0.6b-v3")
    res = model.transcribe(audio)
    for s in res.sentences:
        cur = None
        for tok in s.tokens:
            text = tok.text
            if cur is None or text.startswith(" "):
                if cur:
                    out.append(cur)
                cur = {"w": text.strip(), "start": tok.start, "end": tok.end}
            else:
                cur["w"] += text
                cur["end"] = tok.end
        if cur:
            out.append(cur)
else:
    import subprocess
    import numpy as np
    from faster_whisper import WhisperModel
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    # Decode with ffmpeg, not faster-whisper's PyAV path, which breaks across PyAV releases.
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", audio, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    segs, _ = model.transcribe(np.frombuffer(pcm, dtype=np.float32), word_timestamps=True, beam_size=5)
    for s in segs:
        for w in s.words:
            out.append({"w": w.word.strip(), "start": w.start, "end": w.end})
print(json.dumps(out))
'''

UV_DEPS = {'parakeet': ['parakeet-mlx'], 'whisper': ['faster-whisper==1.2.1']}
QC_VENV = Path(os.environ.get('QC_VENV', '/opt/qc-venv'))
QC_ASR_MODEL = Path(os.environ.get('QC_ASR_MODEL') or os.environ.get('ASR_MODEL') or '/opt/qc-models/faster-whisper-small.en')
ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
        'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']


def number_words(n: int) -> list[str]:
    """Spell a non-negative integer below a million, the way a narrator reads it."""
    if n < 20:
        return [ONES[n]]
    if n < 100:
        return [TENS[n // 10]] + ([ONES[n % 10]] if n % 10 else [])
    if n < 1000:
        return [ONES[n // 100], 'hundred'] + (number_words(n % 100) if n % 100 else [])
    return number_words(n // 1000) + ['thousand'] + (number_words(n % 1000) if n % 1000 else [])


def norm_tokens(word: str) -> list[str]:
    """A recognizer or script word as comparable tokens: lower case, no punctuation, digits spelled out."""
    w = word.lower().replace('’', "'")
    w = re.sub(r"[^a-z0-9' -]", '', w).replace('-', ' ')
    out: list[str] = []
    for part in w.split():
        if part.replace(',', '').isdigit():
            out += number_words(int(part.replace(',', '')))
        else:
            out.append(part.strip("'"))
    return [t for t in out if t]


def local_whisper() -> bool:
    """True when the media install's venv and faster-whisper model are on this machine."""
    return (QC_VENV / 'bin' / 'python').exists() and QC_ASR_MODEL.is_dir()


def recognize(audio: str, kind: str) -> list[HeardWord]:
    local_python = QC_VENV / 'bin' / 'python'
    if kind == 'whisper' and local_whisper():
        cmd = [str(local_python), '-I', '-c', ASR_SCRIPT, kind, str(audio), str(QC_ASR_MODEL)]
    else:
        cmd = ['uv', 'run', '--quiet', '--no-project']
        for dep in UV_DEPS[kind]:
            cmd += ['--with', dep]
        cmd += ['python', '-I', '-c', ASR_SCRIPT, kind, str(audio), 'small.en']
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise SystemExit(f'{kind} recognizer failed: {res.stderr[-800:]}')
    return list_of(json.loads(res.stdout.strip().splitlines()[-1]), read_heard_word, f'{kind} recognizer output')


def align(text: str, heard: list[HeardWord]) -> tuple[list[AlignedWord], int, int, list[HeardWord]]:
    """Match script words to recognized words. Each script word gets the times of the recognized tokens it matched."""
    script_words = [(m.group(), m.start()) for m in re.finditer(r'\S+', text)]
    s_tok: list[str] = []
    s_owner: list[int] = []
    for i, (w, _) in enumerate(script_words):
        for t in norm_tokens(w):
            s_tok.append(t)
            s_owner.append(i)
    h_tok: list[str] = []
    h_owner: list[int] = []
    for j, h in enumerate(heard):
        for t in norm_tokens(h['w']):
            h_tok.append(t)
            h_owner.append(j)
    times: list[list[float] | None] = [None] * len(script_words)
    sm = difflib.SequenceMatcher(a=s_tok, b=h_tok, autojunk=False)
    last_heard = -1
    for a, b, n in sm.get_matching_blocks():
        if n:
            last_heard = max(last_heard, h_owner[b + n - 1])
        for k in range(n):
            i, j = s_owner[a + k], h_owner[b + k]
            st, en = heard[j]['start'], heard[j]['end']
            prev = times[i]
            times[i] = [st, en] if prev is None else [min(prev[0], st), max(prev[1], en)]
    matched = sum(t is not None for t in times)
    # Words heard after the script's last word count as added only when that last word was itself heard; otherwise
    # they are probably the last word misheard, and cutting them would cut the script.
    last_word_heard = bool(times) and times[-1] is not None
    # Interpolate unmatched words between their neighbours, spread by character count. spans gets every word's
    # times in order: the matched ones as they are, the others filled in.
    spans: list[list[float]] = []
    i = 0
    while i < len(times):
        known = times[i]
        if known is not None:
            spans.append(known)
            i += 1
            continue
        j = i
        while j < len(times) and times[j] is None:
            j += 1
        after = times[j] if j < len(times) else None  # the next matched word, if any
        lo = spans[-1][1] if spans else (after[0] - 0.3 * (j - i) if after is not None else 0.0)
        hi = after[0] if after is not None else lo + 0.3 * (j - i)
        lens = [len(script_words[k][0]) for k in range(i, j)]
        tot, acc = sum(lens), 0
        for ln in lens:
            spans.append([lo + (hi - lo) * acc / tot, lo + (hi - lo) * (acc + ln) / tot])
            acc += ln
        i = j
    words: list[AlignedWord] = [{'w': w, 'offset': off, 'start': round(t[0], 3), 'end': round(t[1], 3)}
                                for (w, off), t in zip(script_words, spans)]
    extra = heard[last_heard + 1:] if last_heard >= 0 and last_word_heard else []
    return words, matched, len(script_words), extra


def frame_levels(audio: str, hop: float = 0.01) -> list[float]:
    """Level in dB of each 10 ms frame of the audio, decoded to 16 kHz mono by ffmpeg."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(audio), '-ac', '1', '-ar', '16000', '-f', 's16le', '-'],
                         capture_output=True, check=True).stdout
    pcm = array.array('h', raw)
    n = int(16000 * hop)
    out: list[float] = []
    for i in range(0, len(pcm) - n + 1, n):
        acc = sum(v * v for v in pcm[i:i + n]) / n
        out.append(10 * math.log10(acc / 32768 ** 2 + 1e-12))
    return out


def refine(words: list[AlignedWord], audio: str, below: float = 24.0, hop: float = 0.01) -> list[AlignedWord]:
    """Pull each word's start forward and end back to the voiced audio inside its span.

    Recognizers such as Parakeet end a word where the next one starts, which hides the pauses between sentences.
    A frame counts as silent when it is more than `below` dB under the take's median voiced level."""
    lv = frame_levels(audio, hop)
    voiced = sorted(v for v in lv if v > -60)
    if not voiced:
        return words
    floor = voiced[len(voiced) // 2] - below
    for w in words:
        a, b = int(w['start'] / hop), min(int(w['end'] / hop), len(lv))
        while a < b - 5 and lv[a] < floor:
            a += 1
        while b > a + 5 and lv[b - 1] < floor:
            b -= 1
        w['start'], w['end'] = round(a * hop, 3), round(b * hop, 3)
    return words


def cut_before(levels: list[float], t: float, before: float = 0.08, after: float = 0.12, hop: float = 0.01) -> float:
    """The quietest 10 ms frame near time t (where an unwanted word starts): where to end a take."""
    lo, hi = max(0, int((t - before) / hop)), min(len(levels), int((t + after) / hop))
    if hi <= lo:
        return t
    i = min(range(lo, hi), key=lambda k: levels[k])
    return round(i * hop, 3)


def default_asr() -> str:
    """whisper when the media install has it here, so nothing is downloaded; else parakeet on Apple silicon."""
    if local_whisper():
        return 'whisper'
    return 'parakeet' if sys.platform == 'darwin' and platform.machine() == 'arm64' else 'whisper'


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('audio')
    ap.add_argument('text')
    ap.add_argument('--asr', choices=sorted(UV_DEPS), default=default_asr())
    a = ap.parse_args()
    audio: str = a.audio
    asr: str = a.asr
    text = Path(a.text).read_text()
    heard = recognize(audio, asr)
    words, matched, total, extra = align(text, heard)
    words = refine(words, audio)
    cut: float | None = None
    msg = f'align: {matched}/{total} script words matched by {asr}'
    if extra:
        cut_at = cut_before(frame_levels(audio), extra[0]['start'])
        cut = cut_at
        msg += f"; the voice added {' '.join(e['w'] for e in extra)!r} after the script, take ends at {cut_at:.2f} s"
        words = [{**w, 'end': min(w['end'], cut_at)} for w in words]
    print(msg, file=sys.stderr)
    result: AlignResult = {'words': words, 'extra': extra, 'cut_after': cut}
    print(json.dumps(result))


if __name__ == '__main__':
    main()
