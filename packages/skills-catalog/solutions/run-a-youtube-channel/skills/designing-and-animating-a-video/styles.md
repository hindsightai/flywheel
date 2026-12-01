# Styles

A look is a set of rules: palette, line, fill and texture, type, and how
things move. Choose it for the subject and the piece, write it down in the
storyboard, and keep it for the whole video. A vague brief gets the
model's default look, which is why so many AI showreels look alike; naming
the style, its references and its limits is what makes a video distinct.

Kit functions named here are in `$VIDEO_ENGINE/engine/kit/`:
`Ink` (`draw.js`), `Motion`, `Camera`, `Trans`, `Cast` (`cast.js`), `Type`,
`Pixel` (`pixel.js`), `Hose` (`hose.js`), and `Iso`, `Poly` and `Solid`
(`solid.js`). README "Canvas kit" lists them all. Every look in the look files has a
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
- The look is the channel's choice, in "How this channel does it" in
  `SKILL.md`. That section may fix a house look, or leave the look to each
  video. When it leaves the look open, give each piece its own identity: a
  look from the look files, its palette, its type, its texture, its camera
  and its motion.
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
  background: 'grid' })` brings it back). "How this channel does it", the channel's style rules or the section of a look may lift one
  of these on purpose, with a reason (glow-lit flat vector allows glow on
  things that emit light).

## The looks

Each family of looks has its own file in this folder. Open the file of the family you consider, and read the section of each look in it. Each section gives the look's palette, line, texture, type, motion, kit pieces and tour scene, what to avoid and what the look is good for.

| File | Looks |
|---|---|
| `looks-cartoon.md` | Flat vector characters, glow-lit flat vector, flat infographic cartoon, rubber hose, marker comic, marker on white |
| `looks-hand-drawn.md` | Ink and paper, storybook pencil and watercolour, crayon, ballpoint hatching, sumi-e brush, chalkboard and pencil |
| `looks-print-and-paper.md` | Cut paper, scrapbook collage, riso and print, newsprint halftone, linocut, mid-century gouache |
| `looks-pixel-art.md` | Pixel art, and the `pixel-art` command |
| `looks-with-depth.md` | Soft 3D render in 2-D, low-poly, isometric, blueprint and technical drawing |
| `looks-type-and-graphic.md` | Kinetic type, Swiss geometric, product and UI |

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
