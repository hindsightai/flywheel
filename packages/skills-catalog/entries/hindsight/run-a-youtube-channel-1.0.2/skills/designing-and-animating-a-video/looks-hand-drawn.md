# Hand-drawn looks

## Ink and paper (hand drawn, watercolour)

Lines drawn as if by a pen, washes of colour, a paper ground. Tour: `ink`.

- Lines: tapered, pressure-varied strokes that draw themselves on along
  their length (`Ink.stroke` with a progress value). A fixed wobble per
  stroke reads as hand drawn; boil (wobble that changes every few frames)
  only on the one or two hero lines.
- Colour: watercolour washes (`Ink.wash`), slightly off-register from the
  line, with darker pooled edges, on paper (`Ink.paper`).
- Hand lettering for labels (`Ink.letters`, with the hand font the stage loads
  or a similar hand).
- Moves: the drawing-on is the motion. Things appear by being drawn, a
  scene can draw itself in the first 1.5 s.
- Avoid: boil on every line (viewers called it stressful), washes that fill
  their outline exactly.
- Good for: stories, history, personal or whimsical subjects, a
  developer-tools subject that needs warmth.

## Storybook pencil and watercolour

A picture book: soft washes laid first that never quite fill their shapes,
light graphite drawn over them, warm paper, one light from the upper
left. Tour: `storybook`.

- Palette: warm paper, pale tints (rose, butter yellow, sky,
  sage, lilac), graphite. No black.
- Line: `Ink.pencil`, two or three light passes of a 2 to 3 px stroke,
  drawn after the paint.
- Fill: `Ink.wash` with an offset of 3 to 4 px so paint misses its line;
  soft blobs for clouds and smoke.
- Moves: washes spread in, then the pencil draws on; gentle idle motion
  (smoke curling, a bob of 2 px); a slow camera.
- Avoid: saturated colour, heavy outlines, fast cuts.
- Good for: children's topics, folk tales, gentle history, a calm closer.

## Crayon

A child's drawing: wax scribbled back and forth past the line, a darker
crayon on the shade side, a fat contour gone over twice. Tour: `crayon`.

- Palette: cream paper and the crayon box (red, orange, yellow,
  green, blue, sky, purple, pink, brown), shade = a darker crayon of the
  same family.
- Line: two passes of a fat wobbly stroke (6 to 8 px), the second thinner
  and lighter.
- Fill: `Ink.scribble` twice at crossed angles, a third in the shade
  colour kept to the shaded side, overshooting the line.
- Moves: fills sweep in as if coloured live; objects bob and wobble; things
  can be drawn wrong and scribbled out.
- Avoid: neat edges, gradients, adult proportions.
- Good for: subjects for children, "how a child sees it" framing, playful
  contrasts with a technical look.

## Ballpoint hatching

One blue biro on cream paper: a near-constant line, tone only from where
hatching sits (one direction, then a cross layer, then a third for the
darkest), an ink bead where a firm stroke stops. Tour: `ballpoint`.

- Palette: one ink on cream. A second ink only for one
  correction.
- Line: 2 to 3 px contour, gone over once more on the shadow side.
- Fill: `Ink.hatch` layers with `keep(x, y)` reading a tone function (for
  example a sphere lit from the upper left), gaps of 7 to 9 px at 1080 so
  they survive a phone re-encode.
- Moves: construction, contour, then hatch passes one by one; the camera
  can sit still while the drawing builds.
- Avoid: grey fills, smudged shading, gaps under 5 px (they turn to grey
  mush on a phone).
- Good for: anatomy, engineering sketches, notebooks, inventor stories,
  serious topics.

## Sumi-e brush

One loaded brush per form, tone only from dilution, dry streaks where the
brush runs out, a red seal. Tour: `sumie`.

- Palette: warm paper, ink from pale grey to black by dilution,
  one cinnabar seal (multiplied).
- Marks: `Ink.brush` with a `profile` per form (a leaf swells and tapers,
  a stalk is even), dry streaks from `dry`, the side of the brush for
  stalks (a pale body and two darker edges). Soften the marks by about a
  pixel and multiply them so overlaps darken like soaked ink.
- Moves: every stroke is drawn on along its length in the order a painter
  would make it; leaves sway slightly; lots of empty paper.
- Avoid: outlines, colour washes, filling the frame. This is one of the
  harder looks to get right in code: keep forms few and gestures large,
  and check zoomed stills for marks that read as digital streaks.
- Good for: nature, Japan and China topics, calm reflective pieces.

## Chalkboard and pencil

Dark green or charcoal board with off-white chalk lines and pastel accents,
or graphite on white paper with blue construction lines. Tour: `chalkboard`.

- Palette: a dark green or charcoal board, an off-white chalk, a dim
  grey-green, and pastels that each
  mean one thing (yellow, blue, pink, mint).
- Marks: chalk is a dry brush (`Ink.brush` with `profile: u => 0.9`, a few
  bristles, low dryness) over board grain (`Ink.grain`); ghosts of an old
  lesson stay faintly on the board.
- Show construction: circles and guide lines first, then the clean line
  over them, then the label.
- Risk: the calmest look of all, and the easiest to leave static. Keep one
  thing moving and push the camera.
- Good for: maths, geometry, teaching a method step by step.
