// Crayon: wax scribbled back and forth that overshoots the line, a darker crayon on the shade side, a fat contour
// gone over twice. A child's drawing of a sun and a rocket; the fills sweep in as if coloured live.
'use strict';
canvasScene('crayon', (ctx, t) => {
  Ink.paper(ctx, W, H, { color: '#fdf8ea' });
  const s = U * pick(1, 1.4), cx = W / 2, cy = H * pick(0.55, 0.5);
  const colour = (pts, col, shadeCol, t0, seed, ang = -0.4) => {
    const k = Motion.ev(t, t0, 0.55, Motion.E.inOut); if (k <= 0) return;
    const b = Ink.bbox(pts);
    ctx.save(); ctx.beginPath(); ctx.rect(b.x0 - 30, b.y0 - 30, b.w + 60, (b.h + 60) * k); ctx.clip();
    Ink.scribble(ctx, pts, col, { w: 11 * s, gap: 9 * s, angle: ang, seed, a: 0.95, overshoot: 7 * s });
    Ink.scribble(ctx, pts, col, { w: 8 * s, gap: 12 * s, angle: ang + 1.6, seed: seed + 1, a: 0.5, overshoot: 5 * s });
    // the shade side: a darker crayon, kept to the lower right of the shape
    ctx.save(); ctx.beginPath(); ctx.rect(b.cx - b.w * 0.05, b.cy, b.w, b.h); ctx.clip();
    Ink.scribble(ctx, pts, shadeCol, { w: 9 * s, gap: 11 * s, angle: ang - 0.7, seed: seed + 2, a: 0.6, overshoot: 4 * s });
    ctx.restore(); ctx.restore();
  };
  const fat = (pts, t0, seed, col = '#262233') => { const p = Motion.ev(t, t0, 0.5); for (let i = 0; i < 2; i++) Ink.stroke(ctx, pts, { w: (8 - i * 2) * s, c: col, j: 3 * s, p, seed: seed + i * 9, closed: true, a: 0.85 - i * 0.2 }); };
  // sun with rays
  const sx = cx + pick(560, 250) * U, sy = cy - pick(260, 520) * U, sr = 90 * s;
  const sun = Ink.ell(sx, sy, sr, sr, 32);
  colour(sun, '#ffd21f', '#f68b1f', 0.2, 1);
  fat(sun, 0.1, 2, '#f68b1f');
  for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2 + 0.2 * Math.sin(t * 2); Ink.stroke(ctx, [[sx + Math.cos(a) * sr * 1.25, sy + Math.sin(a) * sr * 1.25], [sx + Math.cos(a) * sr * 1.75, sy + Math.sin(a) * sr * 1.75]], { w: 9 * s, c: '#f68b1f', j: 2, p: Motion.ev(t, 0.5 + i * 0.05, 0.2), seed: 30 + i, taper: false }); }
  // rocket, bobbing on a wobbly path
  const ry = cy + 40 * s + Math.sin(t * 2.5) * 14 * s, rx = cx - 60 * s;
  const body = [[rx, ry - 230 * s], [rx + 80 * s, ry - 90 * s], [rx + 80 * s, ry + 130 * s], [rx - 80 * s, ry + 130 * s], [rx - 80 * s, ry - 90 * s]];
  const finL = [[rx - 80 * s, ry + 30 * s], [rx - 160 * s, ry + 170 * s], [rx - 80 * s, ry + 130 * s]];
  const finR = [[rx + 80 * s, ry + 30 * s], [rx + 160 * s, ry + 170 * s], [rx + 80 * s, ry + 130 * s]];
  colour(finL, '#e5392d', '#8d2a3a', 0.6, 5); colour(finR, '#e5392d', '#8d2a3a', 0.6, 7);
  colour(body, '#69c3f2', '#2f7de1', 0.75, 9, -0.9);
  const win = Ink.ell(rx, ry - 40 * s, 40 * s, 40 * s, 24);
  colour(win, '#fffdf4', '#ffd21f', 1.1, 11);
  // flame
  const fk = 1 + 0.2 * Math.sin(t * 20);
  const flame = [[rx - 50 * s, ry + 140 * s], [rx, ry + (140 + 170 * fk) * s], [rx + 50 * s, ry + 140 * s]];
  colour(flame, '#f68b1f', '#e5392d', 1.2, 13, 0.3);
  for (const [pts, t0, sd] of [[body, 0.3, 20], [finL, 0.45, 21], [finR, 0.5, 22], [win, 0.6, 23], [flame, 1.1, 24]]) fat(pts, t0, sd);
  title(ctx, 'Crayon', t, { color: '#262233' });
});
