/**
 * The small commands that `flywheel media install` writes into `<instance>/media`. Each shell wrapper in `bin`
 * runs its Python script in `lib` with the media venv, so an agent runs `flywheel-say` and `flywheel-transcribe` like any
 * other command.
 */

/** Reads text aloud with the Kokoro voice on this machine. It costs nothing per use and needs no account. */
export const FLYWHEEL_SAY_PY = `"""Read text aloud with the Kokoro voice on this machine, and write a WAV file.

    flywheel-say --out line.wav --text "Text to read."
    flywheel-say --out narration.wav --text-file script.txt --voice af_heart --speed 1.0 --lang en-us
    flywheel-say --list-voices

The voice runs on this computer. It costs nothing per use and needs no account.
Made by flywheel media install.
"""

import argparse
import sys
import wave

import numpy as np
from kokoro_onnx import Kokoro


def main() -> int:
    parser = argparse.ArgumentParser(prog="flywheel-say", description="Read text aloud with the Kokoro voice on this machine.")
    parser.add_argument("--model", required=True, help=argparse.SUPPRESS)
    parser.add_argument("--voices-file", required=True, help=argparse.SUPPRESS)
    parser.add_argument("--text", help="the text to read")
    parser.add_argument("--text-file", help="a file with the text to read")
    parser.add_argument("--out", help="the WAV file to write")
    parser.add_argument("--voice", default="af_heart", help="the voice (default af_heart; --list-voices lists them)")
    parser.add_argument("--speed", type=float, default=1.0, help="0.5 to 2.0 (default 1.0)")
    parser.add_argument("--lang", default="en-us", help="the language of the text (default en-us)")
    parser.add_argument("--list-voices", action="store_true", help="list the voices and stop")
    args = parser.parse_args()

    kokoro = Kokoro(args.model, args.voices_file)
    if args.list_voices:
        print("\\n".join(sorted(kokoro.get_voices())))
        return 0
    if not args.out:
        parser.error("--out is required")
    if args.text_file:
        with open(args.text_file, encoding="utf-8") as f:
            text = f.read()
    elif args.text is not None:
        text = args.text
    else:
        text = sys.stdin.read()
    text = text.strip()
    if not text:
        parser.error("there is no text to read")
    if args.voice not in kokoro.get_voices():
        parser.error(f"there is no voice {args.voice!r}; run flywheel-say --list-voices")

    samples, rate = kokoro.create(text, voice=args.voice, speed=args.speed, lang=args.lang)
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
    with wave.open(args.out, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(pcm.tobytes())
    print(f"wrote {args.out} ({len(pcm) / rate:.2f} s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
`;

/** Gives the time of each spoken word in an audio or video file, for captions. */
export const FLYWHEEL_TRANSCRIBE_PY = `"""Write the time of each spoken word in an audio or video file, as JSON.

    flywheel-transcribe --audio narration.wav --out words.json

It runs faster-whisper small.en on the CPU, on this computer. ffmpeg decodes the file.
Made by flywheel media install.
"""

import argparse
import json
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel


def main() -> int:
    parser = argparse.ArgumentParser(prog="flywheel-transcribe", description="Write the time of each spoken word in a file.")
    parser.add_argument("--model", required=True, help=argparse.SUPPRESS)
    parser.add_argument("--audio", required=True, help="the audio or video file")
    parser.add_argument("--out", required=True, help="the JSON file to write")
    args = parser.parse_args()

    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", args.audio, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(np.frombuffer(pcm, dtype=np.float32), word_timestamps=True, beam_size=5)
    out = {"language": info.language, "duration": info.duration, "segments": []}
    for s in segments:
        out["segments"].append({
            "start": s.start, "end": s.end, "text": s.text.strip(),
            "words": [{"word": w.word.strip(), "start": w.start, "end": w.end} for w in (s.words or [])],
        })
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1)
    words = sum(len(s["words"]) for s in out["segments"])
    print(f"wrote {args.out} ({words} words)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
`;

/** The shell wrapper of one script: it finds the media folder from its own place, so the instance can move. */
export function wrapper(script: string, args: string): string {
  return [
    "#!/bin/sh",
    "# Made by flywheel media install.",
    'media="$(cd "$(dirname "$0")/.." && pwd)"',
    `exec "$media/venv/bin/python" -I "$media/lib/${script}" ${args} "$@"`,
    "",
  ].join("\n");
}

export const FLYWHEEL_SAY = wrapper("flywheel_say.py", '--model "$media/models/kokoro/kokoro-v1.0.onnx" --voices-file "$media/models/kokoro/voices-v1.0.bin"');
export const FLYWHEEL_TRANSCRIBE = wrapper("flywheel_transcribe.py", '--model "$media/models/faster-whisper-small.en"');
