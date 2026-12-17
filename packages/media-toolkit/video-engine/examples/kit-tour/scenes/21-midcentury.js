// Mid-century gouache (the 1950s studio look): flat opaque shapes with slightly ragged edges, geometry over anatomy,
// dry-brush texture over the flats, a loose ink line printed off register. Limited animation: shapes snap between
// poses on springs while the camera drifts.
'use strict';
canvasScene('midcentury', (ctx, t) => {
  const P = { board: '#f1e1b8', teal: '#244e4a', turq: '#56aba2', tomato: '#d2462a', ochre: '#e2a73a', cream: '#f5e8c8', pink: '#e8a296', line: '#2b2320' };
  ctx.fillStyle = P.board; ctx.fillRect(0, 0, W, H);
  const s = U * pick(1, 1.4), cx = W / 2, gy = H * pick(0.8, 0.72);
  const flat = (pts, col, seed) => { Ink.trace(ctx, Ink.wobble(pts, 1.6, seed, 5)); ctx.fillStyle = col; ctx.fill(); };
  const line = (pts, seed, closed) => Ink.stroke(ctx, pts.map(([x, y]) => [x + 6 * U, y - 5 * U]), { w: 3.5 * s, c: P.line, j: 1.6, seed, closed, a: 0.9 });
  const dry = (pts, col, seed, w) => Ink.brush(ctx, pts, { w: w * s, color: col, dry: 0.75, seed, a: 0.55 });
  // big geometric ground shapes
  flat([[0, gy], [W, gy - 120 * s], [W, H], [0, H]], P.teal, 1);
  dry([[0, gy + 60 * s], [W, gy - 50 * s]], P.turq, 2, 70);
  flat(Ink.ell(W * 0.78, H * 0.3, 120 * s, 120 * s, 40), P.ochre, 3);
  // a stylised city: rectangles and a triangle tree, slid in on springs
  const blocks = [[-330, 260, 150, P.tomato], [-170, 380, 120, P.cream], [-40, 300, 130, P.pink], [100, 420, 110, P.turq], [220, 240, 140, P.tomato]];
  blocks.forEach(([dx, h, w, col], i) => {
    const k = Motion.spring(t - 0.1 - i * 0.08, 'playful'), y = gy - (h * s) * k;
    const pts = [[cx + dx * s, gy], [cx + dx * s, y], [cx + (dx + w) * s, y], [cx + (dx + w) * s, gy]];
    flat(pts, col, 10 + i);
    // windows as a pattern of small dabs
    ctx.fillStyle = P.line;
    for (let wy = y + 30 * s; wy < gy - 30 * s; wy += 46 * s) for (let wx = cx + (dx + 22) * s; wx < cx + (dx + w - 20) * s; wx += 36 * s) ctx.fillRect(wx, wy, 12 * s, 18 * s);
    line(pts, 30 + i, true);
  });
  // a cat on the roofline: a few flat shapes, its tail swinging between two poses
  const cxCat = cx + 160 * s, cyCat = gy - 420 * s * Motion.spring(t - 0.42, 'playful');
  const pose = Motion.track(t, [[0, 0], [1.2, 1], [1.8, 0], [2.4, 1]], 'snappy');
  const tail = Ink.qbez([cxCat - 40 * s, cyCat - 10 * s], [cxCat - 120 * s, cyCat - 80 * s - pose * 40 * s], [cxCat - 70 * s + pose * 60 * s, cyCat - 150 * s], 16);
  Ink.stroke(ctx, tail, { w: 14 * s, c: P.line, j: 0.5, seed: 50, taper: false });
  flat(Ink.ell(cxCat, cyCat - 40 * s, 50 * s, 40 * s, 30), P.line, 51);
  flat([[cxCat + 10 * s, cyCat - 70 * s], [cxCat + 30 * s, cyCat - 140 * s], [cxCat + 60 * s, cyCat - 110 * s], [cxCat + 90 * s, cyCat - 140 * s], [cxCat + 100 * s, cyCat - 70 * s]], P.line, 52);
  for (const ex of [40, 74]) { ctx.fillStyle = P.ochre; ctx.beginPath(); ctx.ellipse(cxCat + ex * s, cyCat - 100 * s, 9 * s, 6 * s, 0, 0, Math.PI * 2); ctx.fill(); }
  // dry brush over the flats and the off-register line on the sun
  dry([[W * 0.66, H * 0.28], [W * 0.9, H * 0.33]], P.cream, 60, 40);
  line(Ink.ell(W * 0.78, H * 0.3, 120 * s, 120 * s, 40), 61, true);
  Ink.grain(ctx, W, H, { a: 0.08 });
  title(ctx, 'Mid-century gouache', t, { color: P.line });
});
