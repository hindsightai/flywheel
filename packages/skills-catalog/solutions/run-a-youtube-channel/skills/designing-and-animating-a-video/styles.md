# Styles

A look is a set of rules: palette, line, fill and texture, type, and how
things move. Choose it for the subject and the piece, write it down in the
storyboard, and keep it for the whole video. A vague brief gets the
model's default look, which is why so many AI showreels look alike; naming
the style, its references and its limits is what makes a video distinct.

Kit functions named here are in `$VIDEO_ENGINE/engine/kit/`:
`Ink` (`draw.js`), `Motion`, `Camera`, `Trans`, `Cast` (`cast.js`), `Type`,
`Pixel` (`pixel.js`), `Hose` (`hose.js`), and `Iso`, `Poly` and `Solid`
(`solid.js`). README "Canvas kit" lists them all. Every look below has a
scene in `$VIDEO_ENGINE/examples/kit-tour` (named after the look's tour
id), at 16:9, 9:16 and 1:1. Render stills of a look before choosing it.
Copy the tour into your projects folder with `cp -RL`, build it once with
`--no-voice` for the timeline, then render stills of the look's scene with
`node $VIDEO_ENGINE/engine/render.js <copy> --aspect 9:16 --stills <t>`.
Each scene lasts 3 s, in the order of its `script.py`.

The tour scenes show the API for each look. Their drawings are not art to
reuse; every video draws its own.

## Choosing a look

- Pick for the job first, then the taste. The table at the end maps
  subjects to looks.
- The channel's style rules may fix a house look. Without one, give each piece
  its own identity: a look from this file, its palette, its type, its
  texture, its camera and its motion. Change the look between videos
  rather than settling into one template.
- Write the look's rules into the storyboard before any code: the named
  colours and what each means, the line weights, the texture, how things
  move, what is banned. Then draw one style frame of the hardest subject in
  it and look at it full size before animating.
- Start from the nearest look and change the mark (what touches the
  paper), not only the colours. A recoloured flat vector is still flat
  vector.
- Each look's palette line names colour families, not values. Pick the
  exact colours for the channel or the video, and write them in the
  storyboard or the style rules. Check each pair that carries text or
  meaning with `qc contrast`.

## Rules that hold for every look

- Four to six named colours per set, plus one accent that always means the
  same thing (energy, the answer, the thing to watch). Same colour, same
  meaning, for the whole video.
- Two or three line weights. In drawn looks, lines thicken toward the
  viewer and taper at the ends.
- Depth from value, not only size: far things lighter and hazier, near
  things darker and more saturated, a blurred foreground object now and
  then.
- Texture last and light: grain, paper or halftone is the finish, not the
  content.
- Banned by default: glows and bloom, gradient orbs, neon, glassmorphism,
  coloured drop shadows, a lone centred card on an empty field, random
  floating cards, text that moves when nothing caused it, and the engine's
  legacy grid-and-glow background (off by default; `stageOptions({
  background: 'grid' })` brings it back). The channel's style rules or a look below may lift one
  of these on purpose, with a reason (glow-lit flat vector allows glow on
  things that emit light).

## Cartoon and character looks

### Flat vector characters (the "sticker" look)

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

### Glow-lit flat vector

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

### Flat infographic cartoon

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

### Rubber hose (1930s studio cartoon)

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

### Marker comic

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

### Marker on white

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

## Hand-drawn looks

### Ink and paper (hand drawn, watercolour)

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

### Storybook pencil and watercolour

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

### Crayon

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

### Ballpoint hatching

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

### Sumi-e brush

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

### Chalkboard and pencil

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

## Print and paper looks

### Cut paper

Shapes cut from coloured card, a drop shadow that shows each piece's
height above the page, a warm key light, physical props (a rubber stamp
with a handle, a paper arrow). Tour: `cutpaper`.

- Fills: `Ink.piece` with `edge: 0` for scissor cuts (or a torn white
  edge), `lift` growing with the layer's height, the light from the upper
  left for every piece.
- Depth comes from shadow offset: higher layers cast larger, softer
  shadows. A blurred foreground leaf or pencil gives depth of field
  (`Solid.blurred`).
- Moves: things slide, flip (scale x through 0) and lift like paper;
  nothing stretches. Stop-motion jitter on twos is optional.
- Avoid: drawn outlines, gradients inside pieces.
- Good for: crafts, food, children's topics, a softer alternative to flat
  vector.

### Scrapbook collage

An album page: torn cards with white fibrous edges, tape, ransom-note
letters cut from different papers, an engraved drawing, a red pen circle,
a rubber stamp. Tour: `scrapbook`.

- Palette: aged page with rust foxing, sepia ink, teal,
  dusty pink, navy, mustard, stamp red.
- Pieces: `Ink.piece` (torn edge, lift shadow), `Ink.tape` over corners,
  `Ink.torn` for any outline. Letters each on their own scrap in a
  different paper and face.
- Drawing: thin engraved lines and `Ink.hatch` in sepia.
- Moves: paper moves, ink never moves once made. Cards drop with an
  ease-out and their shadow shrinks as they land; letters strike down one
  at a time on a beat; the pen circle draws on; the stamp lands last.
- Avoid: perfect rectangles, glossy colour, more than one stamp.
- Good for: true crime, history from documents, investigations, "the
  evidence" Shorts.

### Riso and print

Risograph prints: a few fixed inks (blue, pink, yellow, green, orange,
violet) on cream paper, halftone dots, slight misregistration between inks,
no black. Tour: `riso`.

- Each ink is its own plate screened into dots and offset 1 to 2.5 px
  (`Ink.riso`). Three or four inks per scene; darks are overprints.
- Halftone pitch: 6 to 8 px at 1080 wide. Finer dots blur away in the
  platform's re-encode on a phone.
- Moves: calm and physical (eased travel, pendulums, drifting), often one
  locked frame with the world changing outside it.
- Avoid: pure black, perfectly smooth solids, resizing a screened picture.
- Good for: mood pieces, travel, slow stories, posters in motion.

### Newsprint halftone

A newspaper page: continuous tone from dot size only, black on a 45
degree screen and one orange spot colour at 15 degrees, on grey-cream
newsprint. Tour: `newsprint`.

- Palette: grey-cream newsprint, black, one orange spot colour.
- Plates: two `Ink.riso` calls (spot first, then black) at 6 px pitch with
  different angles; gradients in the coverage give the tone. Solid type sits
  over the screen in the paper colour.
- Moves: a sheet slides in on a heavy spring; the spot plate starts out of
  register and is nudged into place; headlines land on the beat.
- Avoid: more than two inks (that is riso), dots finer than 5 px.
- Good for: news, "this made headlines in 1912", propaganda and
  advertising history.

### Linocut

A carved block print: a black keyblock with white gouges that follow the
form, flat colour blocks printed a little off register under it, warm
paper. Tour: `linocut`.

- Palette: warm paper, a key black, two or three flat colours
  (ochre, vermilion, slate blue).
- Marks: the keyblock is filled black; gouges are `Ink.hatch` with
  `taper: true` in the paper colour, angled along the slope of the form and
  stopped by `keep()` before the edges; outlines wobble slightly
  (`Ink.wobble`). Colour blocks are multiplied with a 2 to 3 px offset each.
- Moves: the print is pulled: colour blocks appear behind a sweeping
  roller, then the keyblock. Afterwards, slow motion (waves rolling, a sun
  rising) keeps the carved look calm.
- Avoid: gradients, thin even lines, more than three colours.
- Good for: folklore, landscapes, labour and craft, history, a poster.

### Mid-century gouache

The 1950s studio look: flat opaque shapes with slightly ragged edges,
geometry over anatomy, dry-brush texture over the flats, a loose ink line
printed off register. Tour: `midcentury`.

- Palette: warm board, teal, turquoise, tomato, ochre, cream,
  pink; ink.
- Marks: flats with `Ink.wobble` edges, `Ink.brush` with high `dry` for the
  texture, the line offset about (+6, -5) px from its colour.
- Moves: limited animation: shapes snap between poses on springs
  (`Motion.track` with 'snappy' or 'playful'), a pose holds, the camera
  drifts. Pattern repeats (windows, leaves) are fine.
- Avoid: realism, gradients, line and colour in perfect register.
- Good for: cities, design history, economics, advertising, travel.

## Pixel and retro

### Pixel art

The default for this look is HD pixel art: high-definition pixel art with
a fine grid, real shading and the subject drawn so a viewer can see what is
being explained. Make each shot with the `pixel-art` command
(`$VIDEO_ENGINE/../pixel-art/README.md`): Codex draws the shot from a fixed
prompt and the tool traces it onto an exact grid, reduces it to a palette and
enlarges every cell to whole pixels.

- Detail per shot: `--detail hd` (the default, 5 px cells, 216 x 384 on a
  Short), `medium` (8 px) or `low` (12 px, a deliberate chunky beat). Choose
  it shot by shot; a wide shot and a cutaway in one video can differ. Codex
  often draws a full scene a little coarser (6 to 8 px); the tool keeps that
  grid rather than repeat cells, and its report says which size each shot
  got.
- One picture per call: say the subject, the pose and the framing. Keep a
  character the same across shots with `--match <approved shot>`, and the
  colours the same with `--palette <first shot>.json`. Characters that move
  over a scene are `--kind sprite` at the scene's level.
- `--engine <project> --name <id>` writes the shot for the engine, and
  `Pixel.place(ctx, id, x, y)` draws it. Code-drawn marks (labels, arrows,
  pulses, gauges) go on a `Pixel.surface` with the shot's palette
  (`Pixel.art(id).palette`), so they stay on the same grid.
- Push in on a detail with a new shot drawn for it, not by scaling a frame
  up: a 2x push turns HD cells into coarse ones.
- Check each shot at full size and at phone size, give faces a close look
  (an eye can drop out in the trace), and count legs and arms.

Drawing pixel art in code is the other way, for diagrams, gauges, titles and
a retro beat: a small grid of cells, every cell one of a declared palette,
blown up by a whole number with smoothing off. Tour: `pixel`.

- Palette: 16 colours declared up front (`Pixel.PALETTES.dusk`,
  `meadow`, or your own), four for a handheld console look (`pocket`).
- Surface: `Pixel.surface(W / k, H / k, palette)` with k 5 to 8 (216 x 384
  to 135 x 240 cells for a Short; even cell sizes survive the re-encode
  best). Draw on `px.ctx` in cell units with anything; `px.present()`
  locks every cell to the palette and blits at a whole-number scale.
- Marks: the single cell, `Pixel.sprite` for hand-placed ASCII sprites,
  `Pixel.dither` and `Pixel.bands` for half tints (a checker of two palette
  colours, never alpha), `Pixel.disc`, and `Pixel.text` (a 3 x 5 pixel
  font) for labels.

Both ways:

- Moves: held cels at 8 to 12 a second (`Pixel.step(t, 10)`), positions in
  whole cells, characters swap between drawn poses rather than tweening.
- Avoid: anti-aliased text or shapes drawn straight onto the frame,
  sub-cell motion, alpha blends, rotating sprites, and text inside a drawn
  shot (captions and labels come from the engine).
- Good for: games, computing history, internet culture, retro tech, a
  "level up" framing, and nature or science subjects drawn in HD.

## 3D-feeling looks

### Soft 3D render in 2-D

Rounded forms shaded like a render or modelling clay: one key light, a
terminator, bounce light, a specular highlight, contact shadows,
background depth of field, and a camera that never stops. Tour: `soft3d`.

- Palette: a warm studio backdrop or a real-world set in natural colour;
  saturated subjects.
- Forms: `Solid.sphere`, `Solid.capsule` (limbs, tubes), `Solid.slab`;
  `Solid.contact` under everything that touches the ground;
  `Solid.blurred` for the background and a near foreground object;
  `Solid.vignette` for the key-light falloff. Faces from `Cast.eye` and
  `Cast.mouth`.
- Moves: push-ins and slow orbits keyed to words, squash on landings
  (`Motion.land`), a cutaway that reveals the inside, then back to the real
  view.
- Avoid: flat fills next to shaded ones, outlines, shadows that disagree
  with the light. Photoreal flythroughs are out of reach; keep forms
  simple and stylised.
- Good for: "what happens inside your body", gross-out or surprising
  science, products and objects in close-up.

### Low-poly

Triangle meshes projected through a pinhole camera, each facet
flat-shaded by its normal against one low sun, hazed toward the sky with
distance. Tour: `lowpoly`.

- Palette: a dusk or dawn sky gradient (the one gradient allowed), base
  colours by height and material, warm light and cool shadow, fog in the
  sky colour.
- Meshes: `Poly.terrain` (a height function and a colour function; vary
  each facet's colour a little), `Poly.icosphere` (rocks, planets, with
  jitter), `Poly.prism` (trees, buildings; pull a ring to a point for a
  cone), `Poly.place`; `Poly.draw` with `sun`, `ambient` and `fog`.
- Moves: the camera drifts or orbits and every frame re-projects; things
  rise out of the ground; water stays flat.
- Avoid: textures and gradients on facets, scaling a rendered picture,
  smooth shading.
- Good for: geography, geology, climate, games, landscapes.

### Isometric

Flat planes on a true 2:1 grid, three tones per material by the cube rule
(top lightest, left face middle, right face darkest), no lines. Tour:
`isometric`.

- Palette: a dark or light neutral ground, a grid one step off it, and
  materials as three tones each (`Iso.create().box` derives them from one
  base colour).
- Construction: `Iso.create({ u, origin })` gives `p(x, y, z)`, `box`,
  `tile`, `cylinder`, `grid`, `poly` and `order` (painter's order by
  x + y + z). Size u so the whole lot fits the frame.
- Moves: construction is the motion: the grid rules on, blocks rise on
  springs one by one, then things travel along the grid lines. The camera
  holds or pans; it never rotates (that breaks the projection).
- Avoid: perspective, outlines, gradients.
- Good for: cities, factories, data centres, supply chains, "how a
  building works", systems with flows.

### Blueprint and technical drawing

Deep blue drafting paper, a faint grid, white lines that draw themselves
on, labels with leader lines. Tour: `blueprint`.

- Ground: `Ink.blueprint` (grid anchored to the camera so it moves with the
  world). White for structure, one colour for moving parts, one for force
  or energy. `Ink.label` for callouts.
- Thin lines on a flat field barely move pixels, so blueprint stretches
  measure as still and read as dull. Give each one filled events: a detail
  callout that opens, a part that flushes colour, a stamp, a big tinted
  shape the camera sweeps across.
- Scale line widths with zoom (divide by about zoom^0.7) so a close-up does
  not turn lines into bars.
- Good for: mechanisms, engineering, "how it works inside". Reach it from a
  real view with a scan (`Trans.scan`) so the eye stays on the same object.

## Typographic and graphic looks

### Kinetic type

Type is the subject: words arrive on their spoken times. Tour: `type`.

- One accent word per line in a second face, weight or colour. Words slam
  in, rise out of a mask line, or pop with overshoot (`Type.slam`,
  `Type.rise`, `Type.pop`); a marker highlight lands on the key word
  (`Type.highlight`); numbers roll (`Type.counter`).
- Keep counters sharp under motion blur, so the blur never shows a number
  that did not exist.
- Never repeat the narration word for word in large type over a picture;
  type carries the number, the name or the one word that matters.
- Good for: hooks, lists, quotes, product claims, a showreel cut on the bar.

### Swiss geometric

A modular grid, primary shapes, heavy flush-left sans type, generous
space. Tour: `swiss`.

- Palette: off-white, black, red, blue, yellow. Grid rules
  barely visible.
- Layout: a column grid fixed for the whole video (12 columns at 16:9, 6
  at 9:16); every shape and line of type starts and stops on grid lines.
- Shapes: `Ink.ngon`, `Ink.rrect`, `Ink.ell`; one outline morphs into the
  next (`Ink.morph`) for the shape handoff between ideas.
- Type: a heavy grotesk at its boldest weight, flush left, rising out of a mask line
  one word per beat.
- Moves: snappy springs that stop exactly on the grid; bars wipe across;
  nothing wobbles.
- Avoid: centred layouts, drop shadows, decorative texture, more than one
  typeface.
- Good for: design, economics, data, product principles, manifesto-style
  Shorts.

### Product and UI

A real interface or object, clean and lit. Tour: `product`.

- Light neutral ground (a warm white), one accent colour, one serif
  or display accent in headlines, text no smaller than about 28 px.
- Open tight on something already moving (a cursor clicking), hold while it
  completes, pull back to reveal the larger system, travel to the payoff,
  settle. Show scale spatially (one card, then a column, then a wall).
- Shapes hand off: a button becomes a card becomes a board (`Ink.morph`,
  or interpolated size and radius). Content inside a morphing box appears
  only when the box has nearly arrived, rising out of a mask line.
- Avoid: fake dashboards, receipts, stock props, dark scenes with green or
  purple glow, fades and blur-ins.
- Real data and real screens only.

## Matching looks to subjects

| Subject | Looks to consider |
|---|---|
| Nature, animals, the body | Flat vector characters, soft 3D render, storybook |
| Space, deep sea, the very small | Glow-lit flat vector, low-poly, newsprint for a period piece |
| Surprising science up close | Soft 3D render, then a cutaway in blueprint or isometric |
| Rankings, scenarios, "what would happen if" | Flat infographic cartoon, glow-lit flat vector, low-poly for scale shots |
| History re-enactment | Flat infographic cartoon in muted colours, scrapbook, linocut, newsprint |
| Science with an analogy | Marker on white, chalkboard, crayon |
| Mechanisms and engineering | Blueprint, isometric, ballpoint hatching |
| Old inventions, nostalgia, absurd stories | Rubber hose, mid-century gouache, newsprint |
| Games, computing, internet culture | Pixel art, isometric, low-poly |
| Investigations and documents | Scrapbook, newsprint, ballpoint |
| Calm, reflective, travel | Riso, sumi-e, storybook, cut paper |
| Products, apps, data | Product and UI, Swiss geometric, kinetic type |
| Action, launches, reactions | Marker comic, kinetic type |

## Mixing looks

A video can use two looks when the switch means something: the real world
and the inside view, the past and the present, the claim and the proof.
Switch with a transition that keeps the subject in place (a scan, a
registered match cut), and keep each look consistent on its own. Three or
more looks in one short video reads as a demo reel.
