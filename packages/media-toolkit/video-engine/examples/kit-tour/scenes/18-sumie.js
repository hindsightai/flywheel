// Sumi-e: one loaded brush per form, tone only from dilution, dry streaks where the brush runs out, a red seal.
// Bamboo: the stalk in segments with a dark knot at each node, then leaves flicked out and down from the nodes.
// Every stroke is drawn on along its length.
'use strict';
canvasScene('sumie', (ctx, t) => {
  Ink.paper(ctx, W, H, { color: '#f3ede0' });
  const s = U * pick(1, 1.4), x0 = W * pick(0.42, 0.36), gy = H * pick(0.95, 0.82);
  const ink = v => Ink.mix('#8a8f94', '#0f0d0c', v);           // dilution: pale grey wash to full black
  const stalk = (x, top, segs, w, v, t0, lean, seed) => {
    const segH = (gy - top) / segs, nodes = [];
    for (let i = 0; i < segs; i++) {
      const y0 = gy - i * segH, y1 = y0 - segH + 12 * s, xa = x + lean * i * segH, xb = x + lean * (i + 1) * segH;
      // the side of the brush: a paler body, its two edges loaded darker (the classic bamboo stalk)
      const path = Ink.smooth([[xa, y0 - 4 * s], [(xa + xb) / 2 + 3 * s, (y0 + y1) / 2], [xb, y1]], false, 8), p = Motion.ev(t, t0 + i * 0.14, 0.16);
      const even = u => 0.86 + 0.14 * Math.pow(Math.abs(u - 0.5) * 2, 3);
      Ink.brush(ctx, path, { w: w * s, color: ink(v * 0.3), dry: 0.4, p, seed: seed + i, profile: even, a: 0.55, bristles: Math.round(w / 3) });
      for (const side of [-1, 1]) Ink.brush(ctx, path.map(([x, y]) => [x + side * w * 0.36 * s, y]), { w: w * 0.26 * s, color: ink(v), dry: 0.5, p, seed: seed + i * 7 + side, profile: even });
      nodes.push([xb, y1]);
      if (Motion.ev(t, t0 + i * 0.14 + 0.16, 0.05) > 0) Ink.brush(ctx, [[xb - w * 0.7 * s, y1 + 6 * s], [xb, y1 + 2 * s], [xb + w * 0.7 * s, y1 + 6 * s]], { w: 7 * s, color: ink(Math.min(1, v + 0.2)), dry: 0.2, seed: seed + 30 + i, profile: u => Math.sin(Math.PI * u) });
    }
    return nodes;
  };
  // ink soaks a little into the paper: every brush mark is softened by a pixel and multiplied, so overlaps darken
  ctx.save(); ctx.filter = `blur(${0.9 * U}px)`; ctx.globalCompositeOperation = 'multiply';
  stalk(x0 + 300 * s, H * 0.34, 5, 22, 0.35, 0.0, 0.02, 3);
  const nodes = stalk(x0, H * 0.22, 6, 34, 1, 0.15, -0.025, 10);
  // leaves: thin at the node, full in the first third, a long dry point; they hang down at varied angles
  const leaves = [[1, 0.35, 260], [1, 0.9, 220], [2, 2.6, 240], [3, 0.2, 280], [3, 0.7, 230], [4, 2.85, 250], [4, 2.3, 210], [5, 0.45, 240]];
  leaves.forEach(([n, a, len], i) => {
    const [nx, ny] = nodes[n], sway = Math.sin(t * 1.4 + i * 1.3) * 0.03, L = len * s;
    const ang = a + sway, ex = nx + Math.cos(ang) * L, ey = ny + Math.sin(ang) * L;
    const bend = (Math.cos(ang) > 0 ? -1 : 1) * 0.18;              // leaves arc a little toward the ground
    const mx = (nx + ex) / 2 - Math.sin(ang) * L * bend, my = (ny + ey) / 2 + Math.abs(Math.cos(ang)) * L * 0.12;
    Ink.brush(ctx, Ink.qbez([nx, ny], [mx, my], [ex, ey], 24), { w: 38 * s, color: ink(i % 3 ? 0.95 : 0.7), dry: 0.4, p: Motion.ev(t, 1.0 + i * 0.1, 0.22, Motion.E.out), seed: 40 + i, profile: u => Math.sin(Math.PI * Math.pow(u, 0.55)) * (u < 0.06 ? u / 0.06 : 1) });
  });
  ctx.restore();
  // the seal: a red square, multiplied, with a carved pattern
  const k = Motion.ev(t, 2.0, 0.15), sx = W * pick(0.8, 0.76), sy = H * pick(0.7, 0.66), sz = 70 * s;
  if (k > 0) {
    ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.9 * k;
    ctx.fillStyle = '#b8352b'; Ink.trace(ctx, Ink.wobble(Ink.rrect(sx, sy, sz, sz, 6 * s), 1.5, 4)); ctx.fill();
    ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = '#f3ede0'; ctx.lineWidth = 5 * s; ctx.lineCap = 'square';
    ctx.beginPath(); ctx.moveTo(sx + sz * 0.25, sy + sz * 0.2); ctx.lineTo(sx + sz * 0.25, sy + sz * 0.8); ctx.moveTo(sx + sz * 0.25, sy + sz * 0.5); ctx.lineTo(sx + sz * 0.75, sy + sz * 0.5);
    ctx.moveTo(sx + sz * 0.6, sy + sz * 0.22); ctx.lineTo(sx + sz * 0.78, sy + sz * 0.22); ctx.moveTo(sx + sz * 0.6, sy + sz * 0.78); ctx.lineTo(sx + sz * 0.78, sy + sz * 0.78); ctx.stroke();
    ctx.restore();
  }
  title(ctx, 'Sumi-e brush', t, { color: '#1b1714' });
});
