# Transitions

Change the content only while something covers it or while one shape
becomes the next. The viewer's eye should stay on one spot across the
change. No crossfades: a crossfade shows two half pictures at once and
reads as a slideshow. The engine's stage has no crossfade by default; build
transitions on the canvas (`Trans` in `kit/transitions.js`).

## The kinds

| Transition | How it works | Use it when |
|---|---|---|
| Covered switch | An object passes the camera (a girder, a wall of trees, a tunnel, fog, a character walking past) and the set behind it has changed when it clears | Moving on in time or place inside one story |
| Scan | A bright line sweeps across the frame; behind it the same subject is drawn in a second look at the same place and size (`Trans.scan`, `reverse` to come back) | Going inside: real view to cutaway, outside to mechanism |
| Iris | A circle closes on a point and opens on the next scene, often on a matching point (`Trans.iris`) | A punchline, a jump to a new place, an ending |
| Whip pan | The camera swings fast with a motion smear; the switch happens inside the smear (`Trans.whip`) | A quick jump to a side story or a gag and back |
| Push through | The camera dives into a detail until it fills the frame, and the detail becomes the next set | Zooming into a part, a cell, a screen |
| Match cut | The last frame's main shape sits exactly where the next scene's main shape starts (a flower becomes a logo, a club becomes a disc) | Linking two ideas that share a shape |
| Shape handoff | One element morphs (size, corner radius, colour, or outline with `Ink.morph`) into the first element of the next scene | Product and UI videos, kinetic type |
| Colour flood | A colour floods out from a click or impact point and becomes the next background | A state change, a reveal |
| Hard cut | A cut on the downbeat of the music | Showreels and fast montages cut to the bar; otherwise at most one or two per video |

## Rules

- Accelerate out of the old scene over 0.2 to 0.4 s and settle into the new
  one over 0.8 to 1.4 s. Matched moves keep their speed through the
  switch.
- Give every transition a sound: a whoosh peaking on the switch, the
  channel's signature sound on its signature move.
- Land the switch on a word: the cue word that names the new thing, or the
  start of the line that begins the new beat.
- A signature transition (a channel's scan, a show's circle window) is
  identity. Use it every time it fits so viewers learn it, and do not
  invent a second signature.
- Impact flashes decay over about three frames (`Trans.flash`). A single
  full-strength white frame reads as flicker, and more than about three
  flashes a second fails the flicker check.
- A loop ending is a transition from the last frame to the first: the final
  pose, camera and set match frame 0. Check the seam by joining the file to
  itself (see `review-and-checks.md`).
