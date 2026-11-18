// Newsprint halftone: continuous tone from dot size only. Black on a 45 degree screen, one orange spot colour at
// 15 degrees that starts out of register and is nudged into place, on grey-cream newsprint. A sheet slides in.
'use strict';
canvasScene('newsprint', (ctx, t) => {
  const PAPER = '#e6dfcc', BLACK = '#1d1a17', SPOT = '#e86a2c';
  ctx.fillStyle = '#2a2622'; ctx.fillRect(0, 0, W, H);
  const k = Motion.spring(t - 0.05, 'heavy'), dy = (1 - k) * H * 0.6;
  ctx.save(); ctx.translate(0, dy);
  Ink.paper(ctx, W, H, { color: PAPER });
  ctx.restore();
  const s = U * pick(1, 1.4), cx = W / 2, cy = H * pick(0.55, 0.5) + dy, r = 230 * s;
  const reg = Motion.ev(t, 1.2, 0.5, Motion.E.inOut), off = [Motion.lerp(9, 1.2, reg) * U, Motion.lerp(-7, 1.6, reg) * U];
  // spot plate: the planet's sunlit crescent and the masthead bar
  Ink.riso(ctx, W, H, c => {
    c.fillStyle = 'rgba(0,0,0,0.9)'; c.fillRect(W * 0.08, H * 0.2 + dy, W * 0.84, 90 * U);
    const g = c.createRadialGradient(cx - r * 0.4, cy - r * 0.4, r * 0.1, cx, cy, r * 1.05);
    g.addColorStop(0, 'rgba(0,0,0,0.95)'); g.addColorStop(1, 'rgba(0,0,0,0.25)');
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
  }, { ink: SPOT, pitch: 6 * U, angle: 0.26, offset: off, alpha: 0.95 });
  // black plate: the shadow side of the planet, its ring and the headline rules
  Ink.riso(ctx, W, H, c => {
    const g = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    g.addColorStop(0, 'rgba(0,0,0,0.02)'); g.addColorStop(0.55, 'rgba(0,0,0,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0.95)');
    const ring = () => { c.translate(cx, cy); c.rotate(-0.35); c.scale(1, 0.24); };
    c.save(); ring(); c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 26 * s; c.beginPath(); c.arc(0, 0, r * 1.55, Math.PI, 0); c.stroke(); c.restore();
    // the planet hides the back of the ring: clear its disc on this plate, then lay its tone
    c.save(); c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill(); c.restore();
    c.fillStyle = g; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    c.save(); ring();
    c.strokeStyle = 'rgba(0,0,0,0.8)'; c.lineWidth = 34 * s; c.beginPath(); c.arc(0, 0, r * 1.55, 0, Math.PI); c.stroke();
    c.restore();
    c.fillStyle = 'rgba(0,0,0,1)';
    for (let i = 0; i < 6; i++) c.fillRect(W * 0.08, cy + r * 1.35 + i * 26 * U, W * (i === 5 ? 0.5 : 0.84), 10 * U);
  }, { ink: BLACK, pitch: 6 * U, angle: 0.785, offset: [0, 0], alpha: 0.95 });
  // solid type sits over the screen
  Ink.letters(ctx, 'EXTRA!', cx, H * 0.2 + dy + 47 * U, { size: 80 * U, color: PAPER, j: 0.3, pop: false, font: 'Fredoka', weight: 700 });
  title(ctx, 'Newsprint halftone', t, { color: BLACK });
});
