# Print and paper looks

## Cut paper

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

## Scrapbook collage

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

## Riso and print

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

## Newsprint halftone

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

## Linocut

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

## Mid-century gouache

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
