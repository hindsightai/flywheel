// Linocut: a carved black keyblock with white gouges that follow the form, flat colour blocks printed a little off
// register under it, on warm paper. The print is pulled: colour blocks first behind a sweeping roller, then the key.
'use strict';
canvasScene('linocut', (ctx, t) => {
  const P = { paper: '#efe6d1', key: '#1f1b18', sun: '#d9532b', sea: '#3d6f8f', sky: '#e9b84a' };
  Ink.paper(ctx, W, H, { color: P.paper });
  const s = U * pick(1, 1.4), cx = W / 2, top = H * pick(0.2, 0.2), bot = H * pick(0.9, 0.78);
  const x0 = W * 0.08, x1 = W * 0.92;
  const roll = (t0, d) => Motion.ev(t, t0, d, Motion.E.inOut);
  // each block is clipped to the roller's sweep so far: the print appears as the roller passes
  const pull = (k, draw) => { if (k <= 0) return; ctx.save(); ctx.beginPath(); ctx.rect(0, top - 40, W, (bot - top + 80) * k); ctx.clip(); draw(); ctx.restore(); };
  const mul = (pts, col, off) => { ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.9; Ink.trace(ctx, Ink.wobble(pts.map(([x, y]) => [x + off[0], y + off[1]]), 1.2, 3, 6)); ctx.fillStyle = col; ctx.fill(); ctx.restore(); };
  const horizon = top + (bot - top) * 0.55;
  pull(roll(0.1, 0.5), () => { mul(Ink.rrect(x0, top, x1 - x0, horizon - top, 4), P.sky, [3, -2]); mul(Ink.ell(cx + 120 * s, top + 190 * s, 110 * s, 110 * s, 40), P.sun, [-2, 3]); });
  pull(roll(0.45, 0.5), () => mul(Ink.rrect(x0, horizon, x1 - x0, bot - horizon, 4), P.sea, [2, 2]));
  // keyblock: a mountain with gouged slopes, the frame, the waves
  pull(roll(0.9, 0.7), () => {
    const mountain = [[x0, horizon + 2], [cx - 260 * s, horizon - 200 * s], [cx - 120 * s, horizon - 330 * s], [cx - 40 * s, horizon - 260 * s], [cx + 60 * s, horizon - 380 * s], [cx + 300 * s, horizon - 120 * s], [x1, horizon + 2]];
    const m = Ink.wobble(mountain, 1.4, 7, 6);
    Ink.trace(ctx, m); ctx.fillStyle = P.key; ctx.fill();
    // gouges run down the slopes away from the peak, thinner toward the base: white tapered cuts
    Ink.hatch(ctx, m, { angle: 1.15, gap: 18 * s, w: 6 * s, color: P.paper, taper: true, j: 2, seed: 4, keep: (x, y) => (y - (horizon - 380 * s)) / (380 * s) < 0.85 && x > cx - 120 * s });
    Ink.hatch(ctx, m, { angle: 2.0, gap: 18 * s, w: 6 * s, color: P.paper, taper: true, j: 2, seed: 5, keep: (x, y) => (y - (horizon - 330 * s)) / (330 * s) < 0.85 && x < cx - 40 * s });
    // snow cap carved clean
    Ink.trace(ctx, [[cx + 60 * s, horizon - 372 * s], [cx + 110 * s, horizon - 310 * s], [cx + 70 * s, horizon - 318 * s], [cx + 40 * s, horizon - 290 * s], [cx + 10 * s, horizon - 312 * s]]); ctx.fillStyle = P.paper; ctx.fill();
    // waves: rows of carved scallops
    for (let row = 0; row < 5; row++) {
      const y = horizon + 50 * s + row * 70 * s, ph = (row % 2) * 40 * s + Math.sin(t * 1.5 + row) * 12 * s;
      const pts = [];
      for (let x = x0 - 80 * s + ph; x < x1 + 80 * s; x += 80 * s) pts.push(...Ink.qbez([x, y], [x + 40 * s, y - 34 * s], [x + 80 * s, y], 8));
      ctx.save(); ctx.beginPath(); ctx.rect(x0, horizon, x1 - x0, bot - horizon); ctx.clip();
      Ink.stroke(ctx, pts, { w: 9 * s, c: P.key, j: 1.2, seed: 20 + row, taper: false });
      ctx.restore();
    }
    // the border of the block, cut by hand
    Ink.stroke(ctx, Ink.rrect(x0, top, x1 - x0, bot - top, 4), { w: 14 * s, c: P.key, j: 1.5, closed: true, taper: false, seed: 9 });
  });
  title(ctx, 'Linocut', t, { color: P.key });
});
