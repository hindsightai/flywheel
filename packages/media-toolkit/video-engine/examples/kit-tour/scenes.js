// The first five looks; scenes/*.js hold the rest (one file per look) and the shared helpers (00-tour.js).
'use strict';

// Flat vector characters: sticker fills, a big-eyed character, Rivet, a camera push and a squash landing.
canvasScene('flat', (ctx, t) => {
  const cam = Camera.create({ w: W, h: H, keys: [[0, W / 2, H / 2, 1], [0.2, W / 2, H / 2 + 20, 1.12, 2.6]], shakes: [[1.2, 14]] });
  ctx.fillStyle = '#9fe3d9'; ctx.fillRect(0, 0, W, H);
  cam.apply(ctx, t, 1);
  Ink.sticker(ctx, Ink.rrect(-W, H * 0.68, W * 3, H, 40), { fill: '#f4d7a1', seed: 2, light: 0.2 });
  const land = Motion.land(t, 1.2, 0.25);
  const y = t < 1.2 ? H * 0.25 + (H * 0.33) * Motion.E.inQuad(Math.min(1, t / 1.2)) : H * 0.58;
  ctx.save(); ctx.translate(W * 0.36, H * 0.68); ctx.scale(land.sx, land.sy); ctx.translate(-W * 0.36, -H * 0.68);
  Ink.sticker(ctx, Ink.ell(W * 0.36, y, 120 * U, 110 * U, 40), { fill: '#ff7fa8', seed: 5 });
  for (const s of [-1, 1]) Cast.eye(ctx, W * 0.36 + s * 42 * U, y - 20 * U, 30 * U, { look: [0.5, 0.2], lid: Motion.blink(t, 2), skin: '#ff7fa8', side: s });
  Cast.mouth(ctx, W * 0.36, y + 40 * U, 44 * U, t > 1.3 ? 'grin' : 'o', 0.4);
  ctx.restore();
  Cast.rivet(ctx, { x: W * 0.66, y: H * 0.56 + Math.sin(t * 3) * 8, s: 1.1 * U, face: t > 1.25 ? Cast.EXPR.shocked : Cast.EXPR.happy, look: [-0.8, 0], blink: Motion.blink(t, 5), armR: t > 1.25 ? -2.4 : 0.3 });
  Ink.grain(ctx, W, H, { a: 0.06 });
  title(ctx, 'Flat vector characters', t);
});

// Ink and paper: paper texture, tapered strokes that draw on, a watercolour wash.
canvasScene('ink', (ctx, t) => {
  Ink.paper(ctx, W, H);
  const p = Motion.ev(t, 0.2, 1.6, Motion.E.inOut);
  const cx = W / 2, cy = H * 0.55, r = 260 * U;
  Ink.wash(ctx, Ink.ell(cx, cy, r * 0.95, r * 0.8, 40), '#9fd3e0', { a: Motion.ev(t, 1.0, 0.8), seed: 3 });
  Ink.stroke(ctx, Ink.ell(cx, cy, r, r * 0.85, 60), { w: 9 * U, c: '#2e2a24', p, closed: true, seed: 4 });
  Ink.stroke(ctx, Ink.smooth([[cx - r * 0.6, cy + r * 0.2], [cx, cy - r * 0.5], [cx + r * 0.6, cy + r * 0.2]], false, 8), { w: 7 * U, c: '#c25e2e', p: Motion.ev(t, 1.2, 0.8), seed: 5 });
  Ink.letters(ctx, 'drawn on, never boiling', cx, cy + r + 70 * U, { size: 54 * U, font: 'Caveat Brush', weight: 400, color: '#2e2a24', p: Motion.ev(t, 1.6, 0.8) });
  title(ctx, 'Ink and paper', t);
});

// Riso print: paper plus two screened inks with misregistration.
canvasScene('riso', (ctx, t) => {
  Ink.paper(ctx, W, H, { color: '#f6efe0' });
  const k = Motion.E.back(Motion.clamp(t / 0.8));
  Ink.riso(ctx, W, H, c => { c.fillStyle = 'rgba(0,0,0,1)'; c.beginPath(); c.arc(W * 0.42, H * 0.55, 230 * U * k, 0, Math.PI * 2); c.fill(); }, { ink: '#ff48b0', pitch: 7, angle: 0.26 });
  Ink.riso(ctx, W, H, c => {
    const g = c.createLinearGradient(0, H * 0.3, 0, H * 0.85); g.addColorStop(0, 'rgba(0,0,0,0.15)'); g.addColorStop(1, 'rgba(0,0,0,1)');
    c.fillStyle = g; c.beginPath(); c.arc(W * 0.58 + Math.sin(t) * 30 * U, H * 0.58, 210 * U, 0, Math.PI * 2); c.fill();
  }, { ink: '#2a6fdb', pitch: 7, angle: 1.31, offset: [-1.5, 1.5] });
  title(ctx, 'Riso print', t);
});

// Blueprint: drafting grid that moves with the camera, linework drawing on, a label, the scan wipe into it.
canvasScene('blueprint', (ctx, t) => {
  const cam = Camera.create({ w: W, h: H, keys: [[0, W / 2, H / 2, 1], [0.6, W / 2 + 40, H / 2, 1.3, 2]] });
  const bp = c => {
    cam.apply(c, t, 1);
    Ink.blueprint(c, W, H, cam.view(t));
    const p = Motion.ev(t, 0.4, 1.4, Motion.E.inOut);
    Ink.stroke(c, Ink.rrect(W * 0.3, H * 0.4, W * 0.4, H * 0.25, 40 * U), { w: 6 * U, c: '#e9f6ff', p, closed: true, seed: 3 });
    const spring = []; for (let i = 0; i <= 60; i++) { const u = i / 60; spring.push([W * 0.42 + u * W * 0.16, H * 0.525 + Math.sin(u * Math.PI * 12) * 26 * U * (1 - 0.4 * Math.sin(t * 3) ** 2)]); }
    Ink.stroke(c, spring, { w: 6 * U, c: '#ff9f1c', p, taper: false, seed: 4 });
    Ink.label(c, 'spring', W * 0.62, H * 0.3, W * 0.55, H * 0.5, Motion.ev(t, 1.4, 0.6), { size: 64 * U, color: '#ff9f1c' });
  };
  const flat = c => { c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#9fe3d9'; c.fillRect(0, 0, W, H); };
  if (t < 0.7) Trans.scan(ctx, t / 0.7, W, H, flat, bp, { dir: 'down' }); else bp(ctx);
});

// Kinetic type: words rising out of a mask, a slammed word, a highlight and a counter.
canvasScene('type', (ctx, t) => {
  ctx.fillStyle = '#1a1424'; ctx.fillRect(0, 0, W, H);
  Type.highlight(ctx, W * 0.29, H * 0.4, W * 0.42, 110 * U, Motion.ev(t, 1.0, 0.4), 'rgba(255,178,29,0.9)');
  Type.words(ctx, 'every punch lands', W / 2, H * 0.28, t, { size: 96 * U, mode: 'rise', at: 0.1, stagger: 0.14, maxWidth: W * 0.9 });
  Type.words(ctx, 'TWICE', W / 2, H * 0.4, t, { size: 120 * U, mode: 'slam', at: 0.8, color: '#1a1424' });
  Type.counter(ctx, 0, 50000, Motion.ev(t, 1.4, 1.2), W / 2, H * 0.62, { size: 110 * U, suffix: ' hits', color: '#7ff3ff' });
});
