# Cartoon and character looks

## Flat vector characters (the "sticker" look)

Rounded shapes, saturated colour, cute
subjects with big readable eyes. Tour: `flat`.

- Fills: flat colour, a hard cel shadow on one side, a thin rim light on the
  other, a tapered outline in a dark shade of the fill (`Ink.sticker`), a
  little grain (`Ink.grain`).
- Subjects look like themselves: the right silhouette, the right colours,
  the details a viewer recognises (a mantis shrimp's eye stalks and club),
  then simplified and given a face (`Cast.eye`, `Cast.mouth`, `Cast.EXPR`).
- Backgrounds: a few flat layers at different depths, haze toward the back,
  particles drifting in the middle (bubbles, dust, pollen).
- Moves: springy, with overshoot of 4 to 8 percent and a settle.
- Avoid: gradients inside shapes, outlines of one even weight.
- Good for: nature, science, anything with a creature or a machine that can
  have a face.

## Glow-lit flat vector

Flat shapes on a deep navy or violet ground, lit by the things in the
scene: stars, windows, engines, bioluminescence. Tour: `glow`.

- Palette: navy to violet ground, purple, magenta,
  cyan and orange for the subjects, one warm light colour.
- Fills: `Ink.sticker` with the shade turned away from the light source,
  no outline or a dark one; a soft terminator on round bodies; fine grain.
- Light: `Ink.glow` only on things that emit light, with a white-hot core
  on the brightest. Reflected light is a rim, never a glow.
- Moves: elements pop in with overshoot, orbits and drifts keep the frame
  alive, stars twinkle; the camera mostly holds or pans slowly.
- Avoid: glow on things that do not emit light, cyan-and-purple gradient
  washes, lens flares.
- Good for: space, deep sea, night, the very small (cells, atoms), big
  "what if" scenarios.

## Flat infographic cartoon

Simple people in flat colour with one dark outline weight, dot eyes, and
props, cards and maps that carry the facts. Tour: `cartoon`.

- Palette: a bright sky and ground for scenarios and rankings; muted
  earth, olive and sepia for history re-enactment. One dark outline
  colour, 5 to 6 px at 1080.
- Characters: `Cast.figure` (flat style), hair or helmet for the period,
  `Cast.EXPR` faces; `Cast.walk` for a walk in. Hands return anchors for
  props (`figure()` returns `handR`).
- Cards: a year card, a map pin, a label tag, a versus card, a speech
  bubble (`Cast.bubble`) with the one-liner. Give each a shape and a
  border in the outline colour.
- Moves: limited animation (a walk in, a pose change, a reaction) carried
  by a camera that keeps moving; cards slide in on springs and hold.
- Avoid: realistic proportions, gradients, letterboxed 16:9 recuts with
  blurred bars in a vertical frame.
- Good for: history, war and survival stories, "what would happen if",
  rankings and comparisons with people in them.

## Rubber hose (1930s studio cartoon)

India ink at one pressure on cels, flat greys, noodle limbs with no
elbows, white gloves, pie-cut eyes, everything bouncing on the beat, and a
film print over the top. Tour: `hose`.

- Palette: ink, paper whites and five or six greys, the whole frame
  multiplied by a warm tone so it reads as a print. An early
  two-strip colour variant (muted reds and teals) is also period-true.
- Line: one even weight (6 to 8 px at 1080), round caps and joins; no taper
  and no thick-thin.
- Characters: limbs are `Hose.limb` arcs that keep their length, so an arm
  bows when the hand comes in and straightens when it reaches; `Hose.glove`
  (open, fist, point, wave), `Hose.shoe`, `Hose.eye` with a pie-cut pupil.
  Objects come alive: a clock, a kettle, a car with a face.
- Moves: on twos (`Hose.twos`, 12 drawings a second); `Hose.bounce` gives
  the idle bounce to a tempo, hop with stretch in the air, squash on
  landing, a lean that swings every other beat, looping every two beats;
  limbs lag the body by about two frames (sample the bounce at t - 2/24).
- Finish: `Hose.film` last (tone, grain on twos, dust, a hair, flicker, gate
  vignette) and `Hose.weave` under everything while the film runs.
- Avoid: modelled shading, gradients, smooth 30 fps motion, any existing
  cartoon character's design.
- Good for: history of an invention, old technology, nostalgic or absurd
  stories, a novelty Short.

## Marker comic

Alcohol-marker cel colour with a hard shadow shape, one heavy contour that
thickens on the side away from the light, Ben-Day dots, panels, speed
lines and sound effects. Tour: `comic`.

- Palette: a paper white, an ink, and three or four saturated
  marker colours, each with its own darker shadow colour.
- Line: `Ink.contour` with the light direction fixed for the whole video
  (heavy away from it, thin toward it). Panel borders 10 to 14 px.
- Fill: the shadow colour first, then the lit colour offset toward the
  light and clipped to the shape, so a crisp shadow shape is left on the far
  side. Grounds take a screened dot pattern (`Ink.riso` with one ink at
  12 to 16 px pitch).
- Moves: on twos for snap; anticipation (a shudder) before a big move,
  speed lines (`Ink.stroke` with taper) behind it, a `Cast.burst` with the
  sound word on the hit. Things may break out of the panel border.
- Avoid: gradients, one even line weight (that is rubber hose), small type
  inside bursts.
- Good for: action, launches, fights, loud social pieces, a reaction gag.

## Marker on white

Felt-marker lines on white, round-headed stick figures, flat colour
scribbled in, numbered cards and a red pen that crosses out the wrong
idea. Tour: `whiteboard`.

- Palette: white, a dark marker, red for corrections,
  and three soft flat colours (green, brown, sky, yellow).
- Line: even marker strokes with visible wobble (`Ink.stroke` with
  `taper: false` and `j` about 2.4), 6 to 8 px at 1080.
- Fill: `Ink.scribble` in the flat colour, overshooting the line a little;
  it fills in after the outline is drawn.
- Characters: `Cast.figure` with `style: 'stick'`; a reaction is the face
  and one arm.
- Moves: drawing on is the motion (`p` on strokes); a wrong label gets two
  red strokes through it on the word, the right one is written under it.
  Keep the camera moving across a wide drawing, because the look is the
  calmest of the cartoon looks.
- Avoid: thin uniform lines with no wobble, small drawings in a big empty
  field, static diagram Shorts.
- Good for: science with a clever analogy, ecology, "why" questions.
