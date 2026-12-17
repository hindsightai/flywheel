# 3D-feeling looks

## Soft 3D render in 2-D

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

## Low-poly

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

## Isometric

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

## Blueprint and technical drawing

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
