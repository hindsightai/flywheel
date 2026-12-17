// Measures the look helpers: the pixel palette lock and integer scaling, the rubber-hose limb length and bounce
// cycle, the isometric cube rule, low-poly shading and occlusion, outline morphing, and the flat figure's hand
// anchors. Each check renders with the kit and reads pixels back, so it tests what reaches the frame.
'use strict';

function canvas(w, h, bg = '#ffffff') {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  return [c, ctx];
}
const px = (ctx, x, y) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3));
const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

function pixelArt() {
  const pal = Pixel.PALETTES.dusk, k = 6;
  const s = Pixel.surface(60, 40, pal);
  s.clear(1);
  const c = s.ctx;
  // anti-aliased shapes, a gradient and a translucent fill: all must come out on the palette
  c.fillStyle = '#ff9933'; c.beginPath(); c.arc(20.3, 18.7, 11.4, 0, Math.PI * 2); c.fill();
  const g = c.createLinearGradient(30, 0, 58, 0); g.addColorStop(0, '#102040'); g.addColorStop(1, '#f0f0e0');
  c.fillStyle = g; c.fillRect(30, 4, 28, 14);
  c.fillStyle = 'rgba(200,60,60,0.6)'; c.fillRect(33.5, 22.5, 20, 10);
  Pixel.dither(c, 0, 32, 16, 8, pal[2], pal[9], 0.5);
  const [out, octx] = canvas(60 * k + 7, 40 * k + 5, '#000000');
  s.present(octx, 3.4, 2.6, k);
  const d = octx.getImageData(3, 3, 60 * k, 40 * k).data, W = 60 * k;
  const allowed = new Set(pal.map(h => hexRgb(h).join(',')));
  let off = 0, mixed = 0;
  for (let i = 0; i < d.length; i += 4) if (!allowed.has(`${d[i]},${d[i + 1]},${d[i + 2]}`)) off++;
  for (let cy = 0; cy < 40; cy++) for (let cx = 0; cx < 60; cx++) {
    const i0 = ((cy * k) * W + cx * k) * 4;
    for (let j = 0; j < k && !mixed; j++) for (let i = 0; i < k; i++) {
      const q = ((cy * k + j) * W + cx * k + i) * 4;
      if (d[q] !== d[i0] || d[q + 1] !== d[i0 + 1] || d[q + 2] !== d[i0 + 2]) { mixed++; break; }
    }
  }
  // the dither block: half its cells each colour
  const dd = s.lock().getContext('2d').getImageData(0, 32, 16, 8).data, b = hexRgb(pal[9]).join(',');
  let nb = 0; for (let i = 0; i < dd.length; i += 4) if (`${dd[i]},${dd[i + 1]},${dd[i + 2]}` === b) nb++;
  save('pixel', out);
  return { offPalette: off, mixedCells: mixed, ditherShare: nb / (16 * 8) };
}

function hose() {
  // a limb of rest length 160 keeps its length as the hand comes in, and bows the way it is told
  const a = [100, 100], lens = [];
  for (const d of [150, 120, 80, 40]) {
    const b = [100 + d, 140], c = Hose.bow(a, b, 160, 1);
    let L = 0, p = a; for (let i = 1; i <= 200; i++) { const t = i / 200, u = 1 - t; const q = [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]; L += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; }
    lens.push(L);
  }
  // the bounce: loops every two beats, holds each drawing for two frames at 24 fps, stretches in the air and
  // squashes on the ground
  const bpm = 120, beat = 0.5;
  let loops = true, held = true, airStretch = true, groundSquash = true;
  for (let f = 0; f < 48; f++) {
    const t = f / 24, A = Hose.bounce(t, { bpm }), B = Hose.bounce(t + 2 * beat, { bpm });
    if (Math.abs(A.y - B.y) > 1e-6 || Math.abs(A.sy - B.sy) > 1e-6 || Math.abs(A.lean - B.lean) > 1e-6) loops = false;
    if (f % 2 === 0) { const C = Hose.bounce(t + 1 / 24, { bpm }); if (C.y !== A.y || C.sy !== A.sy) held = false; }
    if (A.phase > 0.15 && A.phase < 0.55 && !(A.sy > 1)) airStretch = false;
    if (A.phase > 0.75 && A.phase < 0.95 && !(A.sy < 1 && A.y === 0)) groundSquash = false;
  }
  const [c, ctx] = canvas(500, 300);
  Hose.limb(ctx, [100, 80], [180, 200], { len: 190, w: 18 });
  Hose.glove(ctx, 180, 200, { angle: 1.2, pose: 'open' });
  Hose.eye(ctx, 340, 120, 30, 46, { look: [0.3, 0.1] });
  Hose.shoe(ctx, 330, 230, {});
  save('hose', c);
  return { lens, loops, held, airStretch, groundSquash };
}

function iso() {
  const [c, ctx] = canvas(600, 500);
  const I = Iso.create({ u: 60, origin: [300, 300] });
  I.box(ctx, 0, 0, 0, 2, 2, 2, '#4b8fd8');
  const top = I.p(1, 1, 2), left = I.p(0.5, 2, 1), right = I.p(2, 0.5, 1);
  const a = I.p(0, 0, 0), b = I.p(1, 0, 0), up = I.p(0, 0, 1);
  save('iso', c);
  return { top: lum(px(ctx, ...top)), left: lum(px(ctx, ...left)), right: lum(px(ctx, ...right)), slope: (b[1] - a[1]) / (b[0] - a[0]), vertical: up[0] - a[0] };
}

function poly() {
  const [c, ctx] = canvas(800, 600);
  const cam = Poly.camera({ eye: [0, 0, 10], target: [0, 0, 0], fov: 0.8, w: 800, h: 600 });
  const far = Poly.icosphere(1.4, 2, { color: '#3060ff', jitter: 0, center: [0.5, 0, -2] });
  const near = Poly.icosphere(1.2, 2, { color: '#ff3030', jitter: 0, center: [-0.5, 0, 1] });
  Poly.draw(ctx, cam, [near, far], { sun: [-1, 1, 1] });
  const n = cam.project([-0.5, 0, 1]), f = cam.project([0.5, 0, -2]);
  // where they overlap (between their centres) the near red sphere must win
  const mid = [(n[0] + f[0]) / 2 + 10, (n[1] + f[1]) / 2];
  const [r, , bl] = px(ctx, ...mid);
  // lit side (toward the sun, up-left) brighter than the far side of the same sphere
  const R = 1.2 * 0.75, lit = cam.project([-0.5 - R * 0.6, R * 0.6, 1 + R * 0.5]), dark = cam.project([-0.5 + R * 0.6, -R * 0.6, 1 + R * 0.5]);
  save('poly', c);
  return { overlapRed: r > bl, lit: lum(px(ctx, lit[0], lit[1])), dark: lum(px(ctx, dark[0], dark[1])) };
}

function morph() {
  const a = Ink.ell(200, 200, 80, 80, 64), b = Ink.rrect(100, 120, 240, 160, 20);
  const n = 120, m0 = Ink.morph(a, b, 0, n), m1 = Ink.morph(a, b, 1, n), mh = Ink.morph(a, b, 0.5, n);
  // every point of the k = 1 outline lies on b's outline (within 1.5 px)
  const segDist = (p, q, r) => { const dx = r[0] - q[0], dy = r[1] - q[1], t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - q[0] - t * dx, p[1] - q[1] - t * dy); };
  const onB = m1.every(p => { let best = Infinity; for (let i = 0; i < b.length; i++) best = Math.min(best, segDist(p, b[i], b[(i + 1) % b.length])); return best < 1.5; });
  const onA = m0.every(p => Math.abs(Math.hypot(p[0] - 200, p[1] - 200) - 80) < 1.5);
  return { counts: [m0.length, m1.length, mh.length], onA, onB };
}

function figure() {
  const out = [];
  const [c, ctx] = canvas(900, 400);
  for (const [i, flip] of [[0, 1], [1, -1]]) {
    for (const [j, arm] of [[0, [1.2, 0.3]], [1, [2.6, 0]], [2, [-0.4, -0.6]]]) {
      const x = 120 + (i * 3 + j) * 130, st = { x, y: 360, s: 0.8, flip, armR: arm, armL: [0.2, 0], face: Cast.EXPR.happy, skin: '#ffcc99' };
      const a = Cast.figure(ctx, st);
      const p = px(ctx, a.handR[0], a.handR[1]);
      out.push({ flip, arm, hand: p });
    }
  }
  save('figure', c);
  return out;
}

// A closed stroke around a plain polygon (first point not repeated) closes along its last edge and draws no chord.
function closedStroke() {
  const [c, ctx] = canvas(300, 300);
  Ink.stroke(ctx, [[50, 50], [250, 50], [250, 250], [50, 250]], { w: 8, c: '#000000', closed: true, j: 0, taper: false });
  return { centre: lum(px(ctx, 150, 150)), offDiagonal: lum(px(ctx, 150, 120)), lastEdge: lum(px(ctx, 50, 150)) };
}

window.probe = async () => ({ closedStroke: closedStroke(), pixel: pixelArt(), hose: hose(), iso: iso(), poly: poly(), morph: morph(), figure: figure() });
