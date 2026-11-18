// Ballpoint hatching: one blue biro on cream paper. The contour first, then tone built only from where hatching sits:
// one direction for the half tones, a cross layer for the shadows, a third for the darkest core. Pass by pass.
'use strict';
canvasScene('ballpoint', (ctx, t) => {
  const INK = '#23379f';
  Ink.paper(ctx, W, H, { color: '#f6f2e6' });
  const s = U * pick(1.05, 1.5), cx = W / 2, cy = H * pick(0.56, 0.5), r = 200 * s;
  const LD = [-0.55, -0.65, 0.52];                 // toward the light: upper left, in front
  const tone = (x, y) => {                         // 0 lit .. 1 dark, a sphere under that light
    const dx = (x - cx) / r, dy = (y - cy) / r, z = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));
    return 1 - Math.max(0, dx * LD[0] + dy * LD[1] + z * LD[2]);
  };
  // an apple: body outline, a dimple, a stem and a leaf
  const apple = Ink.smooth([[cx, cy - r * 0.78], [cx + r * 0.6, cy - r * 1.0], [cx + r * 1.05, cy - r * 0.35], [cx + r * 0.85, cy + r * 0.7], [cx + r * 0.3, cy + r * 1.02], [cx, cy + r * 0.92], [cx - r * 0.3, cy + r * 1.02], [cx - r * 0.85, cy + r * 0.7], [cx - r * 1.05, cy - r * 0.35], [cx - r * 0.6, cy - r * 1.0]], true, 10);
  const pass = (t0, gap, ang, under) => {
    const k = Motion.ev(t, t0, 0.45);
    if (k <= 0) return;
    ctx.save(); ctx.beginPath(); ctx.rect(cx - r * 1.3, cy - r * 1.3, r * 2.6 * k, r * 2.6); ctx.clip();
    Ink.hatch(ctx, apple, { angle: ang, gap: gap * s, w: 1.7 * s, color: INK, a: 0.85, seed: Math.round(t0 * 10), keep: (x, y) => tone(x, y) > under });
    ctx.restore();
  };
  // cast shadow on the table, hatched flat
  const shadow = Ink.ell(cx + r * 0.35, cy + r * 1.02, r * 1.05, r * 0.2, 30);
  if (t > 0.9) Ink.hatch(ctx, shadow, { angle: 0.05, gap: 5 * s, w: 1.6 * s, color: INK, a: 0.8 * Motion.ev(t, 0.9, 0.3), seed: 3 });
  pass(0.6, 9, -0.95, 0.28);
  pass(1.1, 8, 0.6, 0.55);
  pass(1.6, 7, 0.05, 0.75);
  // contour, near-constant weight, gone over once more on the shadow side
  Ink.stroke(ctx, apple, { w: 3 * s, c: INK, j: 1.2, p: Motion.ev(t, 0.05, 0.6, Motion.E.inOut), closed: true, seed: 2, taper: false });
  Ink.stroke(ctx, Ink.smooth([[cx + r * 1.03, cy - r * 0.3], [cx + r * 0.85, cy + r * 0.7], [cx + r * 0.3, cy + r * 1.0]], false, 8), { w: 2.4 * s, c: INK, j: 1.5, p: Motion.ev(t, 0.5, 0.3), seed: 5, a: 0.8 });
  Ink.stroke(ctx, [[cx, cy - r * 0.78], [cx + r * 0.06, cy - r * 1.2]], { w: 5 * s, c: INK, j: 1, p: Motion.ev(t, 0.4, 0.2), seed: 6 });
  const leaf = Ink.smooth([[cx + r * 0.08, cy - r * 1.08], [cx + r * 0.4, cy - r * 1.35], [cx + r * 0.7, cy - r * 1.25], [cx + r * 0.4, cy - r * 1.05]], true, 8);
  Ink.stroke(ctx, leaf, { w: 2.6 * s, c: INK, j: 1, p: Motion.ev(t, 0.45, 0.3), closed: true, seed: 7, taper: false });
  if (t > 1.3) Ink.hatch(ctx, leaf, { angle: 0.9, gap: 5 * s, w: 1.4 * s, color: INK, a: 0.8, seed: 8 });
  // the ink bead where the pen stopped
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(cx + r * 0.06, cy - r * 1.2, 3.2 * s, 0, Math.PI * 2); ctx.fill();
  title(ctx, 'Ballpoint hatching', t, { color: INK, font: 'Caveat Brush', weight: 400 });
});
