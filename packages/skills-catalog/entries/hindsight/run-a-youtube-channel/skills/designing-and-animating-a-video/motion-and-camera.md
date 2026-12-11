# Motion and camera

Every frame is a pure function of time: compute each value from `t` and
cue times, never from the previous frame. Frames render in parallel and out
of order. Physics (a rope, sloshing water, a pendulum) is integrated once at
load into a table and read by `t`.

Kit: `Motion` (`motion.js`) and `Camera` (`camera.js`). README "Canvas kit"
has the full list.

## Easing is a claim about mass

| Motion | Use |
|---|---|
| Ease out (fast start, soft stop) | Things arriving, labels landing, the camera settling |
| Ease in (slow start, fast end) | Things leaving, falling, a push that accelerates into a cut |
| Ease in-out | Camera travel between two holds |
| Spring with overshoot (damping about 0.5 to 0.75) | Light, lively things: pops, UI, cartoon characters. One overshoot of 4 to 8 percent, then settle |
| Critically damped spring (damping 1.0) | Heavy things that stop without bouncing |
| `settle` (damped cosine that lands exactly) | A thing that lands and wobbles to rest |
| `wob` impulses (decaying sine) | Antennae, a lamp swinging, a hit reaction, a landing squash |
| `wander` (seeded sine stacks) | Flame, smoke, water, idle drift; never `Math.random` |
| Linear | Only for constant machines (a conveyor, a clock hand) |

A fade or a scale with no cause looks like a template. Every motion needs a
reason: something pushed, pulled, fell, or was named.

## Principles that sell a move

- Anticipation: a small move the other way before a big one (a wind-up,
  a crouch). `Motion.strike` gives anticipation, hit and recovery.
- Squash and stretch: squash on landing and impact (keep volume: when height
  goes to 0.92, width goes up), stretch on fast travel.
- Follow-through: parts lag the body by a frame or two (antennae, ears, a
  tail, a hat that keeps going and falls back). The environment reacts too:
  a branch whips when the bird leaves, sand puffs when the club lands.
- Smear frames on very fast moves: one or two frames of a stretched shape or
  speed lines read faster than any easing.
- Holds: start a move on the word, finish it within about 0.4 to 1.2 s, then
  let it hold. Actions complete during holds, and a payoff needs half a
  second of stillness to land.
- Idle life: blinks on a seeded schedule (never a fixed interval), a slow
  bob, breathing, drifting particles. Idle motion keeps a frame from
  reading as frozen without competing with the action.
- Physical sync: a sound may lag its picture by up to about 40 ms but should
  not lead it by more than 20 ms.

## The camera

- Build a world larger than the frame (2 to 3 times) and move a camera
  through it with keys `[t, x, y, zoom, duration, ease]`, each key a little
  before the word that should land the move.
- Zoom in log space (equal steps feel equal) around a fixed point.
- Push in on the detail being named; pull back to show scale or a
  consequence; travel to the next subject instead of cutting to it.
- Put something at four depths (far background, mid, the action, a near
  foreground object) so every move shows parallax: screen x = centre +
  (world x - camera x) * depth.
- Shake is a sum of decaying impulses with a 2-frame attack, 12 to 30 px
  for impacts, with a touch of rotation. Use it for impacts only.
- A follow camera lags its subject by 0.1 to 0.2 s.
- Scale stroke widths with zoom in drawings the camera enters, or close-ups
  turn hairlines into bars.
- Motion blur (several subframes averaged) suits fast moves only; it
  multiplies render time.

## Framing per aspect ratio

- 9:16: one large subject filling most of the width; stack depth
  vertically (sky, subject, ground, foreground). A wide diagram needs
  zooming and travel, never a small band with empty space above and below.
  Keep the subject and labels above the caption band (about 70 percent
  down) and out of the bottom 400 px.
- 16:9: room for the subject plus context side by side, a character
  reacting at one side, labels with leader lines. Thirds work; a centred
  subject still needs something at the edges for parallax.
- 1:1: frame tighter than 16:9; re-key the camera rather than letterbox.

## Pace

- The pace of change is the channel's, in "How this channel does it" in
  `SKILL.md`. The team sets it from a measurement, not a feeling: run
  `$VIDEO_ENGINE/engine/check_motion.py` on videos of comparable channels
  that do well, and on the channel's own best and worst videos. Fast
  channels change in nearly every half-second. A slow, eerie channel may
  hold longer on purpose. `check_motion.py` measures either way.
- Long-form channels often show something new every 2 to 4 s. That is one
  pace among others. Never hold a static frame longer than about 1.5 beats
  of the music unless it is a deliberate pause.
- Vary rhythm: a run of quick events, then a hold, then a big move. The same
  interval every time reads as mechanical.
