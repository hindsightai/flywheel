// Marker comic: a rocket that shudders, then launches out of the panel. Cel fills with a hard shadow shape, one
// heavy contour that thickens away from the light, Ben-Day dots in the panel ground, speed lines and a burst.
'use strict';
canvasScene('comic', (ctx, t) => {
  const P = { paper: '#fbf9f3', ink: '#15122a', sky: '#3aa6ad', skyDot: '#137582', red: '#ec4a22', redS: '#b72c1a', white: '#fdf8ee', whiteS: '#c9d6e0', flame: '#ffc531' };
  const LIGHT = [-0.62, -0.78];
  ctx.fillStyle = P.paper; ctx.fillRect(0, 0, W, H);
  const m = 60 * U, top = H * 0.2, bot = H * pick(0.9, 0.78);
  const panel = Ink.rrect(m, top, W - 2 * m, bot - top, 6 * U);
  // panel ground: flat colour plus Ben-Day dots (one screened plate, multiplied)
  Ink.trace(ctx, panel); ctx.fillStyle = P.sky; ctx.fill();
  Ink.riso(ctx, W, H, c => { Ink.trace(c, panel); const g = c.createLinearGradient(0, top, 0, bot); g.addColorStop(0, 'rgba(0,0,0,0.05)'); g.addColorStop(1, 'rgba(0,0,0,0.75)'); c.fillStyle = g; c.fill(); }, { ink: P.skyDot, pitch: 14 * U, angle: 0.785, offset: [0, 0], alpha: 0.6 });
  ctx.save(); Ink.trace(ctx, panel); ctx.clip();
  // the launch: held on twos (12 drawings a second) like a printed page flipping
  const tt = Hose.twos(t), launch = 1.7, up = Math.max(0, tt - launch);
  const shake = tt < launch ? Math.sin(tt * 90) * 4 * U * Motion.ev(tt, 0.5, 0.6) : 0;
  const cx = W / 2 + shake, cy = (top + bot) / 2 + 60 * U - up * up * 1400 * U, s = U * pick(1.1, 1.3);
  // speed lines behind the rocket after launch
  if (up > 0) {
    const R = Ink.rng(Math.floor(tt * 12));
    for (let i = 0; i < 14; i++) { const x = cx + (R() - 0.5) * 380 * s, y = cy + 250 * s + R() * 500 * U; Ink.stroke(ctx, [[x, y], [x, y + 200 * U + R() * 300 * U]], { w: 10 * U, c: P.white, j: 0, taperLen: 80 }); }
  }
  // exhaust: flat flame shapes, no gradient
  const fl = 1 + 0.25 * Math.sin(tt * 60);
  for (const [k, col] of [[1, P.red], [0.68, P.flame], [0.38, P.white]]) {
    const pts = Ink.smooth([[cx - 60 * s * k, cy + 190 * s], [cx, cy + (190 + 260 * k * fl * (up > 0 ? 1.6 : 0.6)) * s], [cx + 60 * s * k, cy + 190 * s]], false, 8);
    Ink.trace(ctx, pts); ctx.fillStyle = col; ctx.fill();
  }
  // cel-shaded parts: shadow colour first, the lit colour offset toward the light, then the light-aware contour
  const cel = (pts, lit, dark, off) => {
    Ink.trace(ctx, pts); ctx.fillStyle = dark; ctx.fill();
    ctx.save(); Ink.trace(ctx, pts); ctx.clip();
    Ink.trace(ctx, pts.map(([x, y]) => [x + LIGHT[0] * off, y + LIGHT[1] * off])); ctx.fillStyle = lit; ctx.fill();
    ctx.restore();
    Ink.contour(ctx, pts, { w: 13 * s, min: 0.32, light: LIGHT, color: P.ink });
  };
  const body = Ink.smooth([[cx, cy - 250 * s], [cx + 90 * s, cy - 110 * s], [cx + 100 * s, cy + 120 * s], [cx + 70 * s, cy + 190 * s], [cx - 70 * s, cy + 190 * s], [cx - 100 * s, cy + 120 * s], [cx - 90 * s, cy - 110 * s]], true, 8);
  for (const side of [-1, 1]) cel([[cx + side * 85 * s, cy + 40 * s], [cx + side * 180 * s, cy + 200 * s], [cx + side * 150 * s, cy + 240 * s], [cx + side * 80 * s, cy + 180 * s]], P.red, P.redS, 22 * s);
  cel(body, P.white, P.whiteS, 40 * s);
  const nose = Ink.smooth([[cx, cy - 256 * s], [cx + 58 * s, cy - 176 * s], [cx + 92 * s, cy - 112 * s], [cx, cy - 98 * s], [cx - 92 * s, cy - 112 * s], [cx - 58 * s, cy - 176 * s]], true, 8);
  cel(nose, P.red, P.redS, 18 * s);
  // porthole
  ctx.beginPath(); ctx.arc(cx, cy, 46 * s, 0, Math.PI * 2); ctx.fillStyle = P.skyDot; ctx.fill(); ctx.lineWidth = 12 * s; ctx.strokeStyle = P.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx - 14 * s, cy - 14 * s, 13 * s, 0, Math.PI * 2); ctx.fillStyle = P.white; ctx.fill();
  ctx.restore();
  // panel border, then the sound effect breaking out of it
  ctx.lineWidth = 12 * U; ctx.strokeStyle = P.ink; Ink.trace(ctx, panel); ctx.stroke();
  Cast.burst(ctx, W * pick(0.72, 0.64), top + pick(220, 50) * U, 220 * U, Motion.ev(tt, launch, 0.25), { text: 'WHOOSH!', color: P.flame, size: 58 * U, rot: -0.12, seed: 4 });
  title(ctx, 'Marker comic', t, { color: P.ink });
});
