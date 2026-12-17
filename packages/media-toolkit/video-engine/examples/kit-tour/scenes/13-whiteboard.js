// Marker on white (the MinuteEarth family): wobbly felt-marker lines on white, flat scribbled fills, a stick
// figure with a round head, a numbered card and a red crossing-out. The drawing-on is most of the motion.
'use strict';
canvasScene('whiteboard', (ctx, t) => {
  const P = { white: '#fdfcf8', ink: '#2b2b33', green: '#7cc36a', brown: '#a87447', sky: '#8ec9f0', red: '#e0412f', yellow: '#ffd24a' };
  ctx.fillStyle = P.white; ctx.fillRect(0, 0, W, H);
  const s = U * pick(1, 1.4), gy = H * pick(0.78, 0.7);
  const line = (pts, p, o = {}) => Ink.stroke(ctx, pts, { w: (o.w ?? 7) * s, c: o.c ?? P.ink, j: 2.4 * s, taper: false, p, seed: o.seed ?? 3, closed: o.closed });
  const tx = W * pick(0.62, 0.64);
  // ground line, a tree drawn on, fills scribbled in after the line
  line([[W * 0.05, gy], [W * 0.95, gy]], Motion.ev(t, 0.1, 0.5), { seed: 1 });
  const crown = Ink.ell(tx, gy - 330 * s, 150 * s, 130 * s, 40);
  const trunk = [[tx - 26 * s, gy], [tx - 20 * s, gy - 210 * s], [tx + 20 * s, gy - 210 * s], [tx + 26 * s, gy]];
  const fill = (pts, col, t0, seed) => { const k = Motion.ev(t, t0, 0.5); if (k <= 0) return; const b = Ink.bbox(pts); ctx.save(); ctx.beginPath(); ctx.rect(b.x0 - 20, b.y0 - 20, (b.w + 40) * k, b.h + 40); ctx.clip(); Ink.scribble(ctx, pts, col, { w: 16 * s, angle: -0.5, seed, a: 0.85 }); ctx.restore(); };
  fill(trunk, P.brown, 0.9, 2); fill(crown, P.green, 1.0, 3);
  line(trunk, Motion.ev(t, 0.3, 0.4), { closed: true, seed: 4 });
  line(crown, Motion.ev(t, 0.5, 0.6), { closed: true, seed: 5 });
  // sun in the corner
  const sun = Ink.ell(W * 0.84, H * 0.26, 60 * s, 60 * s, 30);
  fill(sun, P.yellow, 0.7, 6); line(sun, Motion.ev(t, 0.4, 0.4), { closed: true, seed: 6 });
  // a stick figure points at the tree
  const k = Motion.ev(t, 0.6, 0.3, Motion.E.back);
  Cast.figure(ctx, { x: W * pick(0.28, 0.26), y: gy, s: s * 1.05, style: 'stick', line: P.ink, armR: [Motion.lerp(0.2, 1.75, k), 0.15], armL: [0.25, 0], face: Cast.EXPR.curious, look: [0.8, -0.3], blink: Motion.blink(t, 2) });
  // numbered card
  const ck = Motion.ev(t, 1.1, 0.35, Motion.E.back), cw = 360 * U;
  if (ck > 0) {
    ctx.save(); ctx.translate(W * 0.5, H * 0.24); ctx.rotate(-0.04); ctx.scale(ck, ck);
    const card = Ink.rrect(-cw / 2, -60 * U, cw, 120 * U, 14 * U);
    ctx.fillStyle = '#ffffff'; Ink.trace(ctx, card); ctx.fill();
    Ink.stroke(ctx, card, { w: 6 * U, c: P.ink, j: 2, taper: false, closed: true, seed: 9 });
    Ink.letters(ctx, 'REASON #1', 0, 4 * U, { size: 58 * U, font: 'Caveat Brush', weight: 400, color: P.ink, pop: false });
    ctx.restore();
  }
  // a wrong label crossed out in red, the right one written under it
  const lx = tx - 330 * s, ly = gy - pick(430, 520) * s;
  Ink.letters(ctx, 'just shade', lx, ly, { size: 56 * s, font: 'Caveat Brush', weight: 400, color: P.ink, p: Motion.ev(t, 1.4, 0.4), pop: false });
  const x0 = lx - 130 * s, x1 = lx + 130 * s;
  line([[x0, ly + 8 * s], [x1, ly - 8 * s]], Motion.ev(t, 1.9, 0.2), { c: P.red, w: 9, seed: 11 });
  line([[x0, ly - 14 * s], [x1, ly + 14 * s]], Motion.ev(t, 2.05, 0.2), { c: P.red, w: 9, seed: 12 });
  Ink.letters(ctx, 'a water pump', lx + 20 * s, ly + 70 * s, { size: 56 * s, font: 'Caveat Brush', weight: 400, color: P.red, p: Motion.ev(t, 2.2, 0.4), pop: false });
  title(ctx, 'Marker on white', t, { color: P.ink });
});
