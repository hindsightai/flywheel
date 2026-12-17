// Glow-lit flat vector (the Kurzgesagt family at night): flat shapes with a cel shade and rim light on a deep navy
// ground, colour from purple, magenta, cyan and orange, and glow only on things that emit light (a star, windows,
// an engine). Things pop in with overshoot; a satellite orbits; the stars twinkle.
'use strict';
canvasScene('glow', (ctx, t) => {
  const bg = ctx.createRadialGradient(W * 0.3, H * 0.3, 0, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.7);
  bg.addColorStop(0, '#2a1d5c'); bg.addColorStop(1, '#0b0d2a');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const R = Ink.rng(2);
  for (let i = 0; i < 120; i++) { const x = R() * W, y = R() * H, r = (0.8 + R() * 2.2) * U, tw = 0.5 + 0.5 * Math.sin(t * (1 + R() * 3) + i); ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.6 * tw * R()})`; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  const s = U * pick(1, 1.4), cx = W / 2, cy = H * pick(0.55, 0.5);
  // the star: a glow (it emits light), a flat disc, a hot core
  const sx = W * pick(0.82, 0.8), sy = H * pick(0.25, 0.24);
  Ink.glow(ctx, sx, sy, 300 * s, '#ff9d4a', { a: 0.7, core: 0.6 });
  ctx.fillStyle = '#ffd27a'; ctx.beginPath(); ctx.arc(sx, sy, 60 * s, 0, Math.PI * 2); ctx.fill();
  // a satellite on an orbit tilted across the planet: drawn before the planet while on the far half
  const q = t * 1.3 + 1, ox = Math.cos(q) * 330 * s, oy = Math.sin(q) * 90 * s, behind = Math.sin(q) < 0;
  const sat = () => {
    const x = cx + ox, y = cy + oy - ox * 0.25;
    ctx.save(); ctx.translate(x, y); ctx.rotate(-0.25);
    Ink.sticker(ctx, Ink.rrect(-60 * s, -14 * s, 40 * s, 28 * s, 4 * s), { fill: '#56c7ff', line: false, shade: -0.25, light: 0.3, wob: 0, texture: 0 });
    Ink.sticker(ctx, Ink.rrect(20 * s, -14 * s, 40 * s, 28 * s, 4 * s), { fill: '#56c7ff', line: false, shade: -0.25, light: 0.3, wob: 0, texture: 0 });
    Ink.sticker(ctx, Ink.rrect(-18 * s, -20 * s, 36 * s, 40 * s, 8 * s), { fill: '#f2f0ff', line: false, shade: -0.3, light: 0.2, wob: 0, texture: 0 });
    ctx.restore();
    Ink.glow(ctx, x + 22 * s, y + 4 * s, 22 * s, '#ff5fa2', { a: 0.9 * (0.5 + 0.5 * Math.sin(t * 8)) });
  };
  if (behind) sat();
  // the planet pops in: sticker fill, shade away from the star, a thin atmosphere ring lit on the star side
  const k = Motion.E.back(Motion.clamp((t - 0.15) / 0.6)), r = 210 * s * k;
  if (r > 1) {
    Ink.glow(ctx, cx, cy, r * 1.35, '#56c7ff', { a: 0.35, mode: 'screen' });
    Ink.sticker(ctx, Ink.ell(cx, cy, r, r, 64), { fill: '#7b4fd8', shade: -0.35, shadeDir: [-0.6, 0.7], shadeSize: 0.3, light: 0.35, lightSize: 0.05, line: false, texture: 0.25, wob: 0, seed: 3 });
    // continents as flat shapes clipped to the planet
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    for (const [dx, dy, rx, ry, c] of [[-0.3, -0.25, 0.35, 0.22, '#ff5fa2'], [0.35, 0.2, 0.3, 0.38, '#ff5fa2'], [-0.15, 0.5, 0.25, 0.12, '#ffb84a']]) {
      Ink.trace(ctx, Ink.wobble(Ink.ell(cx + dx * r, cy + dy * r, rx * r, ry * r, 30), 6 * s, 9, 10)); ctx.fillStyle = c; ctx.fill();
    }
    // night side: a soft terminator shadow, with lit cities that glow
    const sh = ctx.createLinearGradient(cx + r * 0.5, cy - r * 0.6, cx - r * 0.8, cy + r * 0.8);
    sh.addColorStop(0, 'rgba(10,8,40,0)'); sh.addColorStop(0.55, 'rgba(10,8,40,0.15)'); sh.addColorStop(1, 'rgba(10,8,40,0.7)');
    ctx.fillStyle = sh; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
    for (const [dx, dy] of [[-0.45, 0.35], [-0.2, 0.6], [-0.55, 0.05]]) Ink.glow(ctx, cx + dx * r, cy + dy * r, 26 * s, '#ffd27a', { a: 0.8 * Motion.ev(t, 0.9, 0.4) });
  }
  if (r > 1 && !behind) sat();
  Ink.grain(ctx, W, H, { a: 0.05 });
  title(ctx, 'Glow-lit flat vector', t, { color: '#f2f0ff' });
});
