# Agent guide: making a video with the engine

Read `README.md` for commands and the project format. This guide covers how to write the script, time the scenes,
set the music, and avoid known failures, for every video the engine makes, Shorts and long form alike. It comes from
several rounds of review on earlier videos.

## One engine, two formats

A Short and a long-form video go through the same steps, the same kit, styles, palettes, effects, mix and checks.
The format (`FORMAT = 'short'` or `'long'` in `script.py`) sets only the values in `engine/formats.json`: the frame
shapes, the length band, the caption layout, the loudness target, whether the music loops, the beat and hook
pauses, the pace limits, the hold limit, the cold viewer's opening and whether the video has chapters. Set `FORMAT`
in every script; without it the engine infers the format once, warns, and records it in `build/timeline.json`,
where every later step and `qc` check reads it.

When you improve the engine (a look, a transition, a caption rule, a mix setting), make it the default for both
formats. Add a value to `formats.json` only when the two formats need it different, and never branch on the format
anywhere else: `tests/test_one_engine.py` fails on a comparison with `'short'`, `180` or a portrait test outside
`engine/formats.py`.

## Workflow

1. Write `script.py` and read it as plain text. Name the one key point; cut every line that does not support it.
2. Write `scenes.js`. Lay out with fractions of `W` and `H`, and with `pick(landscape, portrait)` where a vertical
   frame needs another layout, so every scene renders in both frame shapes.
3. `./build.sh <project> --no-voice` for a silent draft. Look at stills (`node engine/render.js <project> --stills 5,12,30`)
   at the moments after each cue, not only at scene starts. Fix clipping and empty stretches. `qc layout`
   reports text that overlaps, sits in the caption band or the platform margins, or is cropped.
4. Run `python3 engine/voice.py <project> --check` and fix every "likely" misreading with `SPOKEN` (for example
   `{'Resume': 'rezoom'}`). It shows the text the voice will read, numbers written out, without synthesizing anything.
5. Build with voice only when the draft is right. The channel's voice reads it, the same for the channel's Shorts and
   long form: `narration` in the team's `channel.json` (README, Channel). The engine is the local voice (`hos-say`, at
   no cost) unless `GEMINI_API_KEY` is set, which makes it Gemini; `NARRATION` overrides the voice for one video when
   its brief names another. When Gemini cannot narrate after its retries, the local voice reads the whole narration
   and the build facts say so (`narration_fallback`). Do not stop to ask how to narrate: the engine always has a voice
   while `hos-say` is installed. Check `narrated_by` and `narration_engine` in `build/short-facts.txt` and say which
   engine and voice read it. Takes are cached by text, so a reworded line re-reads only its take. The boss still has
   to listen to the voice and the music; you cannot. Cue times come from the local recognizer (about 0.1 s). When a
   `heavy` command is on PATH, renders wait for its `cpu-heavy` slot; `heavy status` shows the queue. A long-form
   final may be encoded on an Intel Arc GPU when the machine has one, else on the CPU as
   usual; the build prints `final encode: ...` and writes it to `build/short-facts.txt` (`final_encode_landscape`).
   Either encode is normal and needs nothing from you.
6. Run the checks (the build does) and read their output.

## Writing narration

Narration is creative writing for the ear: a viewer hears each line once, at speed, and cannot re-read it. The
`writing-and-reviewing-a-video-script` skill has the craft: hooks, the turn,
one idea per beat, numbers, humour, hedging and endings. Questions the next line answers, "You'd think X. But Y." turns,
a rule of three that breaks on the third item, fragments for punch and a repeated key word are all fine in narration.
This section is the engine side.

- Pace and pauses: follow the pace rule in the writing-and-reviewing-a-video-script skill (section "Pace and pauses"). The engine inserts the
  beat and hook pauses itself (the format's `pauses` in `engine/formats.json`; `BEAT_PAUSE` and `HOOK_PAUSE` in
  `script.py` override them), and `qc pace build/timeline.json` measures the pace and every pause against the
  format's limits.
- Name the one key point before writing; cut lines that do not serve it. One new term per sentence.

Cut these, which are filler in any narration:

| Pattern | Do this |
|---|---|
| Hype words: seamless, powerful, robust, game-changing, unlock, leverage | A number, a comparison or what it does |
| "In today's...", "It's worth noting", "This video shows", "Let's dive in", "Did you know" as an opener | Start with the subject doing something |
| Slogans and headline fragments ("X: the Y of Z", "No more X") | Say what happens |
| "ensuring that...", "a testament to...", "serves as" | End at the fact; use "is" and "has" |
| A question with no answer in the next line | Cut it, or answer it |
| An outro, a call to action, "thanks for watching" | End on the payoff |

Text-to-speech hygiene (engines read these unpredictably):

- No em dashes, semicolons, parentheses, slashes, ampersands or all caps in narration. Use a period or a comma.
- Write numbers and units the way they are said when the reading matters ("fifty miles an hour"); the voice reads
  "November 3" and "22%" correctly. Put respellings in `SPOKEN` only for what it gets wrong (unusual names, a code
  identifier with underscores, a foreign name that needs its accent). Captions keep the written form.
- Periods and commas set the pacing; a question mark raises the pitch.
- An unfinished last sentence (an open-loop ending) may be read with a falling pitch, or the voice may finish it
  itself. The engine cuts words the voice adds after the script's last word and prints a warning; the boss listens
  to the seam before it ships.

Titles name the topic; no part numbers. Keep every visible name fictional unless the video is about a real thing.

## Timing scenes to words

- A scene lasts from the lead before its first line to the tail after its last line. When `BEAT_PAUSE` needs more
  silence before the next scene's first word, the scene's tail grows by the difference. The picture follows the voice,
  never the other way round.
- Put `[[name]]` immediately before the word that should trigger an animation. In `scenes.js`, `cue('name')` returns that
  word's start time, so `ramp(t, cue('name'), 0.6)` starts the motion on the word. Use `cue('<line_id>')` and
  `cue('<line_id>.end')` for a line's start and end, and `wordCue(lineId, n)` for the nth word.
- Start an animation on the word, finish it within about 0.4 to 1.2 s, then hold. Do not start an element before the
  narrator names it. Elements that wait for a cue 6 s into a scene leave a blank stretch; show something at the scene
  start (`span.start + 0.2`).
- Animations start on the word, but a cut between sentences belongs in the pause before the line: about the middle
  of the pause, at least 0.25 s before the line's first word, with the outgoing shot settled. A cut at
  `cue('<next line>') - 0.1` leaves the whole pause on the old picture and lands on the word, which reads as a
  jump. `qc joins final.mp4 --timeline build/timeline.json` fails each such cut (the boss, MEDAA-417).
- Never use absolute seconds in `scenes.js`. Real voice timing differs from the `--no-voice` estimate and moves
  whenever the text changes.
- The stage has no crossfade between visual scenes and no chapter tag by default: films change sets behind a
  transition. `stageOptions({ crossfade: 0.4, chapter: true })` turns them on for a video of cards and labels.
- Voice request grouping: one request per take sounds smoother than one per line (every line restarts high pitched when
  requested alone). The engine groups lines into takes of up to 4,500 characters. Add scene ids to `TAKE_STARTS` to
  start a new take at a section change. Every take is brought to one speech level, and the time between lines is
  filled with the take's own room tone, crossfaded with each line, so a join is not heard as the background
  switching off; scraps of a neighbouring line at a clip's edge are cut away. `qc seams build/timeline.json` reports
  joins that still drop out, fall to digital silence, cut hard, leave a scrap, or jump in level between takes; move a `TAKE_STARTS` entry or reword the line at a take jump it flags.
- A frame must be a pure function of `t`: set every style it needs each call, never accumulate state between calls.
  Frames render out of order and in parallel.

## Music

- Each video's music is written for that video: write `SCORE` in `script.py` (README, Written scores; start from
  `examples/scores/`). The library styles (`MUSIC = {'style': ...}`) are a fallback, and a build that uses one warns.
  This is the default from the boss's feedback (2026-10-13): videos kept the same songs, and some did not fit their
  channel (an eerie bed under a playful explainer).
- Write for the channel and for the beats of this video. The moods come from the channel file (`channel.json`).
  Name the channel and mood in the score; the build warns when the mood, a
  section, a hit or an instrument does not fit, and when the score is too close to the channel's recent videos.
- Lock the music to the story: a section per chapter or beat, starting on its scene or cue (each section's tempo is
  fitted so it starts on a downbeat), a stab, impact or drop on the moment the picture lands, a riser into a reveal,
  and a tune that answers the narrator between lines (`'voice': 'gaps'`).
- Vary each video: its own key, tempo, instruments and motif. Run `python3 engine/compose.py <project> --check` after
  the first `--no-voice` build, and again once the narrated timeline exists, so the sections and hits sit on the
  real cue times.
- Keep percussion light under narration: no kick in long-form, soft hats and shakers, plucked and mallet sounds,
  pizzicato. Pads that lead and a bright top end that whines were rejected before. Long-form stays sparse.
- Levels. Every narrated video has the same three-bus mix: voice, music ducked under it, and the `sfx()` effects,
  with music plus effects `bed_under_voice` LU under the voice (default 15), the whole mix at the format's loudness
  target and the true peak held at the format's limit on the encoded file (`engine/formats.json`; `MIX` in
  `script.py` overrides them). A score also dips `duck` dB (default 4) under speech on its own. Do not retune the mix
  without a listener.
- Beat sync: `build/beats.json` has the real beat and bar times (a score's sections each have their own tempo) and
  the sections. `beatPhase(t)` in a scene gives 0 on each beat and `barIndex(t)` counts bars, both from those times.
- Do not add a copyrighted track. Free libraries differ in terms; some require credit. Write the score, or ask the
  owner.

## Gotchas

- A visual scene with no narration, or a script scene whose `visual` has no `scene()`, stops the render with a named
  error. Fix the name in `script.py` or `scenes.js`.
- `cue()` throws on a missing cue. A cue written in a line that is later reworded away breaks the scene; grep both files.
- Elements can overflow at one aspect ratio and not the other. Check stills for each `--aspect`, and keep important
  content out of the bottom 400 px in vertical (captions and platform controls); `qc layout` checks the text.
- Fonts differ between macOS (SF Pro) and the Docker image (Inter), so text width changes. Leave 10 percent slack in cards.
- Banding on gradients comes from the browser; keep large smooth gradients dim and low contrast.
- A one-frame flash at a cut means a layer started late. The flicker check catches it; fix by showing the layer from the
  scene start at opacity 0 rather than creating it late.
- `set()` replaces an element's whole transform, so call it once per element per frame with everything it needs.
- SVG `drawOn` needs a solid stroke; dashed strokes fade instead of drawing.
- STT differences: "500" vs "five hundred" and hyphenated compounds are harmless. A real mismatch goes on the list of
  what the boss must hear before you change text: regenerated sections often sound like a different voice.
- ElevenLabs: free tier has no commercial licence and no library voices over the API. Never print, log or commit the key;
  it comes only from `ELEVENLABS_API_KEY`.
- Do not run two builds on one project folder at once; they share `build/`.
- Never commit `build/` or `out/`. Deliver the mp4, the `.srt` and the script text.

## Canvas films

A canvas film draws every frame on one `<canvas>` with the kit in `engine/kit/` (see README, "Canvas kit"). Most
videos are built this way, Shorts and long form: any picture that needs characters, a camera and gags rather than
cards and labels. The craft (styles, motion, transitions, characters, sound, the critique) is in the `designing-and-animating-a-video`
skill; this section is the engine half. `examples/mantis-shrimp` is a finished film to study for technique; never
copy its art.

Art: every video gets its own art. Draw new backgrounds, sets, props and characters for each video in its project
folder (`<project>/scenes/*.js`). Do not copy scenes or illustrations from earlier videos, from examples or from
reference repos. Shared across a channel's videos: the mascot rig, the logo and handle, the palette, the type, the
caption style and the sound palette. Draw the channel's name and @handle with `channelName()` and `channelHandle()`
(kit/channel.js, from the team's `channel.json`), never as typed-in text. A series that deliberately shares a look says so in its brief.

Workflow:

1. Storyboard first: per beat, the time range, what the subject does, the narration, and the sound. Name the cues
   in `script.py` with `[[cue]]` on the words that trigger events.
2. Draw style frames for each look and each character, render stills and inspect them at full size and zoomed
   (`qc zoom`) before building the film. Then render the hardest frames (transitions, impacts, close-ups) first.
3. Build the film as one `scene()` that returns `t => draw(t)`. Keep state functions per character
   (`shrimpState(t)` returning position, pose, expression) and per set; draw functions read them. Every value comes
   from `t` and cue times, never from the previous frame.
4. Cameras: one `Camera.create()` per set, keys a little before the word that should land the move. Put
   something on screen at every depth (far, mid, action, near foreground) so moves show parallax.
5. Transitions: switch sets only behind a scan, an iris, a whip pan or a big camera move (no crossfades). The scan is
   the channel's signature move into the Blueprint look.
6. Sound: declare `sfx()` next to the motion it belongs to, in the scene's build function. One sound per visible
   event; whoosh peaks land on arrivals (the palette anchors handle it).
7. Check: `check_motion.py` on the finished video (no blank frames; the pace of change is the
   one the channel set in its style rules), contact sheets at phone size, the flicker check, the layout check (`qc layout`,
   run by the build), `qc pace build/timeline.json`, `qc seams build/timeline.json`, `qc loudness out/<video>.mp4`
   (the format's targets, read from the timeline). Then critique
   the sheets against reference frames, fix the three worst problems, and repeat at least twice.

Looks: the designing-and-animating-a-video skill's `styles.md` says how to choose a look and which `looks-*.md` file holds each family of looks (rubber hose, pixel art, marker comic, linocut,
scrapbook, isometric, low-poly, soft 3D render and others). Each look file describes its looks with the kit pieces for each; `examples/kit-tour` has a
scene for each one. Render the tour scene of a look before choosing it, then draw your own art in it.

Props that point (a scanner, a torch, a pointer) point along the forearm, away from the body. Aim them at the subject
instead of guessing an angle. The example mascot rig `examples/mascots/rivet.js` shows how; a channel's own mascot rig
goes in the project's `scenes/` folder the same way (the engine loads no mascot):

- `Cast.rivet(ctx, { ..., handR: 'scanner', aimR: [x, y], scanBeam: 1 })` points Rivet's right arm at (x, y) (the same
  coordinates as Rivet's own `x`, `y`) and the beam reaches that point, under any `flip`, `rot`, `s` or `squash`.
- To raise the arm into the aim, blend the angle: `armR: lerp(0.3, Cast.rivetAim(st, x, y), r)`.
- `Cast.rivetHand(st)` returns the hand's `x`, `y` and the forearm's `angle`, for attaching any other prop.
- `armR` without a target: 0 hangs down, positive swings the arm forward (the way Rivet faces), `PI / 2` is level,
  `PI` straight up, negative swings it across the body.
- Turn Rivet toward the target with `flip` first; an arm reaching back across the face reads as a mistake. Check a
  still at every scan: the beam must land on the subject.

Lessons from earlier canvas films:

- Thin linework on a flat background moves few pixels, so blueprint stretches measure as still. Give them filled
  events: a detail callout, a part that flushes colour, a stamp, a tinted disc the camera sweeps across.
- A wide horizontal diagram leaves a vertical frame half empty. Zoom it to fill the width and keep labels above the
  caption zone (portrait captions sit at about y 1340; the bottom 400 px belong to the platform; `qc layout` flags
  any text that lands there).
- Divide line widths by zoom^0.7 in drawings the camera zooms into, so lines stay drawn-looking at every scale.
- Impact flashes decay over three frames (`Trans.flash`); a single full-strength frame reads as flicker.
- `render.js --stills` names files with one decimal (0.55 becomes 0000.6.png); clear the folder between runs.
- Canvas text needs its font loaded first; the stage loads Fredoka and Caveat Brush before frame 0.
- Colours from `Ink.mix()` and `Ink.shade()` are `rgb()` strings, and every kit colour function accepts them.

## Long form: chapters

A long-form video is told in chapters, and the engine reads them from `script.py`, so they cost nothing extra:

- Give each scene a `'chapter'`; scenes in a row with the same chapter are one. `qc holds --timeline` reports the
  longest hold of each chapter, the calm bed restarts its progression at each chapter (`MUSIC['follow']`), and a
  `SCORE` section can start on `'chapters'` or a chapter name.
- Start a take at each chapter (`TAKE_STARTS`), so a reworded chapter re-reads only its own take, and check the take
  joins with `qc seams`.
- Render long pictures in parts (`render.js --from S --to S --part`, then `--join-parts`) to check one chapter
  before the next.
- The upload text lists the chapters with their start times from `build/timeline.json`.
- Put real photos and footage in every chapter, at least 2 real items each and no stretch over about 45 s without
  one (the boss, MEDAA-419): draw them with `photo()` and `footage()` (README, Real photos and footage), never plain
  `image()`, so the build records them, and run `qc realmedia <video> --timeline build/timeline.json`.

A Short can have chapters too; nothing in the engine stops it. The format's `chapters` value only sets the default
for the music.

## Before delivering

Read the script aloud once; count words against scene lengths; check stills at every cue; confirm each caption matches
the screen; check `ffprobe` duration and resolution of every output; run the checks in the designing-and-animating-a-video skill
(`review-and-checks.md`); list what a human must still review (voice, music, effects, facts).
