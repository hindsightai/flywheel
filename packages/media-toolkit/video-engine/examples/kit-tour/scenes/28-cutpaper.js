// Cut paper: pieces cut from coloured card, each lifted off the one below by a shadow that grows with its height,
// a warm key light from the upper left, no drawn lines. Things slide, flip and lift like paper; nothing stretches.
'use strict';
canvasScene('cutpaper', (ctx, t) => {
  const P = { back: '#f3e4c4', sea: '#3d7db0', sea2: '#2c5d8a', sand: '#e1b54a', boat: '#b8302c', sail: '#fbf7ee', sun: '#f08a3a', hill: '#2f6f73' };
  ctx.fillStyle = P.back; ctx.fillRect(0, 0, W, H);
  Ink.grain(ctx, W, H, { a: 0.08, mode: 'multiply' });
  const s = U * pick(1, 1.4), gy = H * pick(0.62, 0.58);
  const piece = (pts, fill, z, seed) => Ink.piece(ctx, pts, { fill, edge: 0, lift: z * s, seed, light: [0.45, 0.8], texture: 0.3 });
  const wave = (y, amp, ph, f) => { const pts = [[-20, H + 20]]; for (let x = -20; x <= W + 40; x += 30) pts.push([x, y + Math.sin(x * f + ph) * amp]); pts.push([W + 40, H + 20]); return pts; };
  // sun slides up behind the hill, then the layers settle in from below on springs
  piece(Ink.ell(W * 0.68, H * 0.32 + (1 - Motion.spring(t, 'heavy')) * 300 * U, 110 * s, 110 * s, 48), P.sun, 3, 1);
  piece(wave(gy - 90 * s, 40 * s, 1, 0.004).map(([x, y]) => [x, y + (1 - Motion.spring(t - 0.1, 'heavy')) * 500 * U]), P.hill, 5, 2);
  // the boat bobs between the two sea layers, its sail flips from blank to striped
  const bk = Motion.spring(t - 0.5, 'default'), bx = Motion.lerp(-200 * s, W * 0.42, bk), by = gy + 30 * s + Math.sin(t * 2.4) * 10 * s, rock = Math.sin(t * 2.4 + 1) * 0.06;
  piece(wave(gy + 10 * s, 18 * s, t * 1.5, 0.012), P.sea2, 6, 3);
  ctx.save(); ctx.translate(bx, by); ctx.rotate(rock);
  piece([[-150 * s, 0], [150 * s, 0], [100 * s, 70 * s], [-110 * s, 70 * s]], P.boat, 9, 4);
  const flip = Motion.ev(t, 1.6, 0.35, Motion.E.inOut), sx = Math.cos(flip * Math.PI);
  ctx.save(); ctx.scale(Math.abs(sx) < 0.02 ? 0.02 : sx, 1);
  piece([[0, -10 * s], [0, -250 * s], [130 * s, -20 * s]], flip > 0.5 ? P.sand : P.sail, 12, 5);
  ctx.restore(); ctx.restore();
  piece(wave(gy + 70 * s, 22 * s, t * 1.2 + 2, 0.009), P.sea, 10, 6);
  piece(wave(H * 0.9, 16 * s, 3, 0.01), P.sand, 14, 7);
  title(ctx, 'Cut paper', t, { color: '#3a2a1a' });
});
