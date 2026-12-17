// Chalkboard: slate green, off-white chalk broken by the board's tooth (a dry brush), pastel colours that each mean
// one thing, construction first (a circle and guide lines), then the clean line, then the label. A ghost of an old
// lesson stays on the board.
'use strict';
canvasScene('chalkboard', (ctx, t) => {
  const P = { board: '#1d2b27', chalk: '#ece8dc', dim: '#9aaba3', blue: '#86c9e8', yellow: '#f3c95c', pink: '#f4a48c' };
  const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) * 0.6);
  g.addColorStop(0, '#2a3a34'); g.addColorStop(1, P.board);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  Ink.grain(ctx, W, H, { a: 0.12 });
  const chalk = (pts, col, w, p, seed, a = 0.95) => Ink.brush(ctx, pts, { w: w * U, color: col, dry: 0.25, p, seed, a, bristles: Math.max(4, Math.round(w / 1.6)), profile: u => 0.9 });
  // ghost of an old lesson, smeared
  ctx.save(); ctx.globalAlpha = 0.045; ctx.filter = `blur(${10 * U}px)`; ctx.strokeStyle = P.chalk; ctx.lineWidth = 70 * U;
  for (const [x, y, r, a0, a1] of [[0.25, 0.8, 300, 3.4, 5.9], [0.8, 0.3, 220, 0.3, 2.6], [0.6, 0.85, 180, 3.0, 6.0]]) { ctx.beginPath(); ctx.arc(W * x, H * y, r * U, a0, a1); ctx.stroke(); }
  ctx.restore();
  const s = pick(1, 1.4), cx = W / 2, cy = H * pick(0.55, 0.5), r = 260 * U * s;
  // construction: centre, guide axes, the circle
  chalk([[cx - r * 1.2, cy], [cx + r * 1.2, cy]], P.dim, 4, Motion.ev(t, 0.1, 0.4), 1, 0.5);
  chalk([[cx, cy - r * 1.2], [cx, cy + r * 1.2]], P.dim, 4, Motion.ev(t, 0.3, 0.4), 2, 0.5);
  chalk(Ink.ell(cx, cy, r, r, 90), P.chalk, 8, Motion.ev(t, 0.5, 0.8, Motion.E.inOut), 3);
  // the radius and the angle, each in its meaning colour
  const ang = -0.75 * Motion.ev(t, 1.3, 0.6, Motion.E.inOut);
  chalk([[cx, cy], [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]], P.yellow, 8, Motion.ev(t, 1.2, 0.3), 4);
  if (ang < -0.05) chalk(Ink.ell(cx, cy, r * 0.25, r * 0.25, 24, ang, 0).reverse(), P.pink, 6, 1, 5);
  chalk([[cx + Math.cos(ang) * r, cy + Math.sin(ang) * r], [cx + Math.cos(ang) * r, cy]], P.blue, 6, Motion.ev(t, 1.9, 0.3), 6);
  Ink.letters(ctx, 'r', cx + Math.cos(ang / 2) * r * 0.55, cy + Math.sin(ang / 2) * r * 0.55 - 30 * U, { size: 60 * U * s, font: 'Caveat Brush', weight: 400, color: P.yellow, p: Motion.ev(t, 1.5, 0.2), pop: false });
  Ink.letters(ctx, 'sin θ', cx + Math.cos(ang) * r + 90 * U * s, cy + Math.sin(ang) * r * 0.5, { size: 56 * U * s, font: 'Caveat Brush', weight: 400, color: P.blue, p: Motion.ev(t, 2.2, 0.3), pop: false });
  title(ctx, 'Chalkboard', t, { color: P.chalk, font: 'Caveat Brush', weight: 400 });
});
