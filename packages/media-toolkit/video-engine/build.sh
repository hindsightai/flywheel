#!/bin/bash
# Build a video project end to end: narration, music, picture, captions, mix, checks.
#
#   ./build.sh <project-dir> [--format short|long] [--no-voice] [--aspect 16:9|9:16|1:1[,...]] [--workers N]
#              [--draft] [--allow-qwen-last-resort ISSUE]
#
#   --format     short or long, when script.py has no FORMAT (engine/formats.json: the few values the formats differ
#                in). Without either the format is inferred from the frame and length, with a warning
#   --no-voice   no narration requests: estimated line timing and a music-only soundtrack (works without a key)
#   --allow-qwen-last-resort ISSUE   the board's last resort only: when Gemini cannot narrate, the TTS service's Qwen
#                reads it (never the voice Ryan), recorded with the board issue in the build facts. Without it a
#                Gemini quota failure stops the build with exit status 3 (narration held for the board)
#   --aspect     frame shape, default 16:9 (1920x1080). 9:16 is 1080x1920 for Shorts and TikTok. A comma list
#                renders several shapes from one narration, for example --aspect 16:9,9:16
#   --workers    parallel Chromium renderers (default: CPU count, at most 12; also the WORKERS env var)
#   --draft      a review-round draft: the picture captured at half scale with DRAFT on every frame, about 2.3 times
#                faster, finished as out/<NAME>-draft.mp4. The full render (no --draft) deletes it and says whether
#                the final was made from the same script, scenes and narration as the last draft
#
# Output goes to <project-dir>/out/. Narration takes are cached by text in <project-dir>/build/voice/.
# On the server, the render steps wait for a cpu-heavy slot from the job coordinator (the `heavy` command on the
# runner's PATH), run at the lowest CPU and I/O priority, and use at most the slot's HEAVY_THREADS workers. Elsewhere
# they run directly.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
engine="$root/engine"

project="" ; voice=1 ; draft=() ; aspects="16:9" ; aspect_given=() ; format_args=() ; workers="${WORKERS:-}" ; last_resort=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-voice) voice=0 ;;
    --draft) draft=(--draft) ;;
    --aspect) aspects="${2:?--aspect needs a value}"; aspect_given=(--aspect "$aspects"); shift ;;
    --format) format_args=(--format "${2:?--format needs short or long}"); shift ;;
    --workers) workers="${2:?--workers needs a value}"; shift ;;
    --allow-qwen-last-resort) last_resort=(--allow-qwen-last-resort "${2:?--allow-qwen-last-resort needs the board issue}"); shift ;;
    -h|--help) sed -n 2,23p "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    --*) echo "unknown option: $1" >&2; exit 2 ;;
    *) if [ -n "$project" ]; then echo "unexpected argument: $1" >&2; exit 2; fi; project="$1" ;;
  esac
  shift
done
[ -n "$project" ] || { echo "usage: ./build.sh <project-dir> [--format short|long] [--no-voice] [--aspect 16:9|9:16|1:1[,...]] [--workers N] [--draft] [--allow-qwen-last-resort ISSUE]" >&2; exit 2; }
[ -f "$project/script.py" ] && [ -f "$project/scenes.js" ] || { echo "$project must contain script.py and scenes.js" >&2; exit 2; }
project="$(cd "$project" && pwd)"

# A loud warning when this engine is not a git checkout of media-network-tools (a private copy).
[ "${VIDEO_ENGINE_PHASE:-}" = render ] || python3 "$engine/checkout.py" --warn

for tool in ffmpeg ffprobe node python3; do
  command -v "$tool" >/dev/null || { echo "missing required tool: $tool" >&2; exit 1; }
done
[ -d "$root/node_modules/playwright" ] || { echo "run 'npm ci && npx playwright install chromium' in $root first" >&2; exit 1; }

# music.py needs numpy: use the python3 on PATH if it has it, otherwise fall back to uv.
if python3 -c 'import numpy' 2>/dev/null; then
  numpy_python=(python3)
elif command -v uv >/dev/null; then
  numpy_python=(uv run --quiet --no-project --with numpy python)
else
  echo "numpy is not installed: run 'pip install -r $root/requirements.txt' (or install uv)" >&2; exit 1
fi

# Each step of the build prints "stage: <name>", the same steps for every format (tests/test_one_engine.py).
stage() { echo "stage: $*"; }

# Text that collides, sits in the caption band or the platform margins, or is cropped (`qc layout`), from the
# boxes render.js logged to build/layout.json. A warning only, like the other checks; skipped where qc is not
# next to the engine (the engine's own Docker image).
layout_check() {
  local qc="$root/../qc/qc.py" status=0
  if [ ! -f "$qc" ] || [ ! -f "$project/build/layout.json" ]; then
    echo "note: layout check skipped (no $qc or no build/layout.json)" >&2
    return 0
  fi
  python3 "$qc" layout "$project/build/layout.json" --aspect "$1" || status=$?
  if [ "$status" = 1 ]; then echo "warning: layout check flagged text in $1 (qc layout above)" >&2
  elif [ "$status" != 0 ]; then echo "warning: layout check could not run for $1" >&2; fi
}

# Picture, captions, mix and the flicker check for every aspect: the CPU-heavy part of the build.
render_phase() {
  if [ -n "${HEAVY_THREADS:-}" ] && { [ -z "$workers" ] || [ "$workers" -gt "$HEAVY_THREADS" ]; }; then
    workers="$HEAVY_THREADS"
  fi
  IFS=',' read -r -a aspect_list <<< "$aspects"
  worker_args=(); [ -n "$workers" ] && worker_args=(--workers "$workers")
  echo "rendering with ${workers:-the default number of} workers${HEAVY_SLOT:+ in a $HEAVY_SLOT slot}"
  outputs=()
  for aspect in "${aspect_list[@]}"; do
    stage "picture $aspect"
    node "$engine/render.js" "$project" --aspect "$aspect" ${worker_args[@]+"${worker_args[@]}"} ${draft[@]+"${draft[@]}"}
    stage "captions $aspect"
    node "$engine/render.js" "$project" --aspect "$aspect" --captions
    stage "finish $aspect"
    python3 "$engine/finish.py" "$project" --aspect "$aspect" ${draft[@]+"${draft[@]}"} | tee "$project/build/finish.log"
    outputs+=("$(sed -n 's/^wrote //p' "$project/build/finish.log")")
    stage "layout check $aspect"
    layout_check "$aspect"
  done
  # Checks report problems but do not fail the build.
  for f in "${outputs[@]}"; do
    stage "flicker and motion checks $(basename "$f")"
    python3 "$engine/check_flicker.py" "$f" || echo "warning: flicker check flagged $f" >&2
    # Visual change per half second, still stretches, blank frames and phone-size contact sheets (numpy + pillow).
    sheets="$project/build/sheets-$(basename "$f" .mp4)"
    if python3 -c 'import numpy, PIL' 2>/dev/null; then
      python3 "$engine/check_motion.py" "$f" --sheets "$sheets" --timeline "$project/build/timeline.json" || echo "warning: motion check flagged $f" >&2
    elif command -v uv >/dev/null; then
      uv run --quiet --no-project --with numpy --with pillow python "$engine/check_motion.py" "$f" --sheets "$sheets" \
        --timeline "$project/build/timeline.json" || echo "warning: motion check flagged $f" >&2
    fi
  done
}

if [ "${VIDEO_ENGINE_PHASE:-}" = render ]; then
  render_phase
  exit 0
fi

# Narration is outside the slot: the TTS service takes its own slot, and ElevenLabs runs elsewhere.
stage voice
voice_args=(${format_args[@]+"${format_args[@]}"} ${aspect_given[@]+"${aspect_given[@]}"})
if [ "$voice" = 1 ]; then voice_args+=(${last_resort[@]+"${last_resort[@]}"}); else voice_args+=(--no-voice); fi
python3 "$engine/voice.py" "$project" ${voice_args[@]+"${voice_args[@]}"}
stage music
"${numpy_python[@]}" "$engine/music.py" "$project"

heavy="$(command -v heavy || true)"
if [ -z "${HEAVY_TICKET:-}" ] && [ -n "$heavy" ]; then
  # --optional: without a coordinator (a laptop) this runs at once, at low priority.
  # A draft is a small edit: --priority 1 (higher runs first, default 0) lets it pass the finals waiting in the queue.
  queue_priority=(); [ -z "${draft[*]-}" ] || queue_priority=(--priority 1)
  VIDEO_ENGINE_PHASE=render "$heavy" run --optional --slot cpu-heavy ${queue_priority[@]+"${queue_priority[@]}"} \
    --label "video-engine $(basename "$project")" \
    -- "$root/build.sh" "$project" --aspect "$aspects" ${workers:+--workers "$workers"} ${draft[@]+"${draft[@]}"}
else
  render_phase
fi

stage "speech check"
python3 "$engine/stt_check.py" "$project" || echo "warning: stt check failed to run" >&2
echo "done in ${SECONDS}s. Output in $project/out/"
