// Storybook pencil and watercolour: washes that never quite fill their outlines go down first, light graphite is
// drawn over them, a curl of smoke drifts. Warm paper, a soft palette, the light from the upper left.
'use strict';
canvasScene('storybook', (ctx, t) => {
  Ink.paper(ctx, W, H, { color: '#fbf6ea' });
  const s = U * pick(1, 1.45), cx = W / 2, gy = H * pick(0.78, 0.66);
  const wash = (pts, col, t0, seed, a = 0.85) => Ink.wash(ctx, pts, col, { a: a * Motion.ev(t, t0, 0.6), seed, off: 4 });
  const graphite = (pts, t0, d, seed, o = {}) => Ink.pencil(ctx, pts, { w: 3 * s, color: '#3d3437', p: Motion.ev(t, t0, d, Motion.E.inOut), seed, closed: o.closed, a: 0.75 });
  // sky and hill washes
  wash(Ink.smooth([[W * 0.08, gy], [W * 0.05, H * 0.42], [W * 0.3, H * 0.24], [W * 0.7, H * 0.22], [W * 0.95, H * 0.36], [W * 0.92, gy]], true, 10), '#a9c8e6', 0.0, 1, 0.55);
  const hill = Ink.smooth([[W * 0.02, gy + 40 * s], [W * 0.2, gy - 50 * s], [W * 0.55, gy - 20 * s], [W * 0.98, gy - 70 * s], [W * 0.98, gy + 160 * s], [W * 0.02, gy + 160 * s]], true, 8);
  wash(hill, '#a9cfa6', 0.15, 2);
  // the cottage: wall, roof, door, window
  const wall = [[cx - 150 * s, gy], [cx - 150 * s, gy - 190 * s], [cx + 150 * s, gy - 190 * s], [cx + 150 * s, gy]];
  const roof = [[cx - 190 * s, gy - 180 * s], [cx, gy - 330 * s], [cx + 190 * s, gy - 180 * s]];
  const door = Ink.rrect(cx - 40 * s, gy - 120 * s, 80 * s, 120 * s, 36 * s);
  const win = Ink.rrect(cx + 60 * s, gy - 140 * s, 60 * s, 56 * s, 8 * s);
  const chimney = [[cx + 70 * s, gy - 270 * s], [cx + 70 * s, gy - 340 * s], [cx + 120 * s, gy - 340 * s], [cx + 120 * s, gy - 230 * s]];
  wash(chimney, '#cf8291', 0.35, 3); wash(wall, '#f3d577', 0.3, 4); wash(roof, '#f2899c', 0.4, 5);
  wash(door, '#6f93c4', 0.5, 6); wash(win, '#fffaf3', 0.5, 7, 1);
  // a tree to one side
  const tx = cx - pick(290, 250) * s;
  wash(Ink.ell(tx, gy - 260 * s, 90 * s, 120 * s, 30), '#7fae7a', 0.45, 8);
  wash([[tx - 14 * s, gy], [tx - 10 * s, gy - 150 * s], [tx + 10 * s, gy - 150 * s], [tx + 14 * s, gy]], '#b88a5e', 0.45, 9);
  // pencil over the paint, drawn on
  graphite(wall, 0.8, 0.5, 11, { closed: true }); graphite(roof, 0.95, 0.4, 12, { closed: true });
  graphite(door, 1.1, 0.4, 13, { closed: true }); graphite(win, 1.15, 0.3, 14, { closed: true });
  graphite(chimney, 1.2, 0.3, 15);
  graphite(Ink.ell(tx, gy - 260 * s, 86 * s, 116 * s, 30), 1.0, 0.5, 16, { closed: true });
  graphite([[tx - 6 * s, gy], [tx - 4 * s, gy - 140 * s]], 1.2, 0.3, 17);
  graphite([[W * 0.04, gy + 14 * s], [cx - 160 * s, gy]], 0.7, 0.3, 18); graphite([[cx + 160 * s, gy], [W * 0.96, gy - 12 * s]], 0.85, 0.3, 19);
  // smoke: soft wash puffs that drift up and fade, each one a pure function of t
  for (let i = 0; i < 4; i++) {
    const u = ((t * 0.35 + i / 4) % 1), a = Motion.ev(t, 1.3, 0.4) * Math.sin(Math.PI * u);
    if (a <= 0) continue;
    const x = cx + 95 * s + Math.sin(u * 5 + i) * 30 * s, y = gy - 360 * s - u * 260 * s, r = (24 + u * 40) * s;
    Ink.wash(ctx, Ink.ell(x, y, r, r * 0.8, 20), '#c9d2e4', { a: a * 0.8, seed: 20 + i });
  }
  title(ctx, 'Storybook watercolour', t, { color: '#3d3437', font: 'Caveat Brush', weight: 400 });
});
