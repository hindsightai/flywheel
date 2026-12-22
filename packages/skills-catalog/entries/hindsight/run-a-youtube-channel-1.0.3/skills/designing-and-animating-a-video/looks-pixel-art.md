# Pixel and retro

## Pixel art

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
