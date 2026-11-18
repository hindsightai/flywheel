# Third-party notices

Code in this engine that was ported or adapted from other projects, and bundled fonts, with their licenses.
Sound files are not in git: the library lives at `$SFX_LIBRARY` (see `engine/sfx/library.py`); its Kenney packs
are CC0 1.0 and listed with URLs and SHA-256 in the library's `SOURCES.md`. Synthesized effects and the score are
own work. Written scores play sampled instruments from GeneralUser GS 2.0.3 by S. Christian Collins
(https://github.com/mrbumpy409/GeneralUser-GS), kept in the library's `soundfonts/` with its `LICENSE.txt`: free to
use for music creation, private or commercial, with no credit required. Its author notes that some samples came from
other freely available banks, all of which allow use in music production. `engine/sf2.py`, which plays it, is own
work written from the SoundFont 2.04 specification.

## Ported code

| File here | Source | What was taken | License |
|---|---|---|---|
| `engine/kit/draw.js` | headroom-animation `shared/engine.js` | value noise, Catmull-Rom smoothing, resampling, the tapered ink ribbon (`ink` as `stroke`), the watercolour wash, the paper texture (`makeTextures`) and hand-set lettering; modified (context passed in, no line boil, sizes per call) | MIT, Copyright (c) 2026 Garm Tech BV |
| `engine/kit/draw.js` `riso()` | riso-windowseat print kit (approach only) | screening a coverage plate into halftone dots with misregistration; written new | MIT, Copyright (c) 2026 sevenevesai |
| `engine/kit/motion.js` | claude-motion-director `templates/project/src/motion.js` | the closed-form spring, presets and `track()`; modified (no GSAP) | MIT, Copyright (c) 2026 Abdullatif |
| `engine/kit/motion.js` | headroom-animation `shared/engine.js` | the eases (back, elastic) and `wob()` impulse | MIT, Copyright (c) 2026 Garm Tech BV |
| `engine/kit/motion.js` | riso-windowseat `docs/motion.md` | `settle()` and `wander()` written from their descriptions | MIT, Copyright (c) 2026 sevenevesai |
| `engine/kit/camera.js`, `engine/kit/cast.js`, `engine/kit/transitions.js` | headroom-animation, anidoodle (`camera.ts`, face presets) | approaches only (shake as decaying impulses times noise, state-function characters, face parameters); no code copied | MIT (headroom); Apache-2.0, Copyright 2026 Alex Greenshpun (anidoodle) |
| `engine/kit/pixel.js`, `engine/kit/hose.js`, `engine/kit/solid.js`; in `engine/kit/draw.js` `hatch`, `scribble`, `torn`, `piece`, `brush`, `contour` | anidoodle style plates (`pixelArt`, `rubberHose`, `isometric`, `lowPoly`, `koi`, `scrapbook`, `sumiE`, `balloon`, `midCentury`) | approaches only (palette-locked cells blown up by a whole number, ordered dither; noodle limbs, gloves, pie-cut eyes, a bounce on twos, the film print; the 2:1 projection with three tones per material; flat-shaded facets in painter's order; a contour that thickens away from the light; torn edges with lift shadows; bristle dry brush; scribbled fills); written new, no code copied | Apache-2.0, Copyright 2026 Alex Greenshpun |
| `engine/check_motion.py` | riso-windowseat `tools/review.mjs`, Papermorph `check_blank.py` | the still-stretch and blank-frame checks, written new | MIT |
| `engine/sfx/synth.py`, `index.py`, `mix.py` | `research/sfx/scripts` in this repo | own work, moved here | n/a |

## Fonts

| File | Font | License |
|---|---|---|
| `engine/fonts/Fredoka.ttf` | Fredoka (The Fredoka Project Authors) | SIL Open Font License 1.1, `engine/fonts/fredoka-OFL.txt` |
| `engine/fonts/CaveatBrush.ttf` | Caveat Brush (Copyright 2015 Google Inc.) | SIL Open Font License 1.1, `engine/fonts/caveatbrush-OFL.txt` |

## License texts

### headroom-animation

MIT License

Copyright (c) 2026 Garm Tech BV

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

### claude-motion-director

MIT License

Copyright (c) 2026 Abdullatif

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

### riso-windowseat

MIT License

Copyright (c) 2026 sevenevesai

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

### anidoodle

Ideas only, no code copied. anidoodle is licensed under the Apache License, Version 2.0 (Copyright 2026 Alex
Greenshpun); see https://www.apache.org/licenses/LICENSE-2.0.
