// Rubber-hose kit: the 1930s studio cartoon. Limbs are single noodle arcs with no elbow that keep their length
// (bring the hand closer and the arm bows), white four-finger gloves, pie-cut eyes, big oval shoes, a bouncy idle
// cycle held on twos, and a film-print finish. Exposed as window.Hose. Needs kit/draw.js (Ink) for colour helpers.
//
//   const b = Hose.bounce(t, { bpm: 120 });                     // y (px up), sx, sy, lean, beat phase; held on twos
//   Hose.limb(ctx, [sx, sy], [hx, hy], { len: 160, w: 16, side: 1 });   // noodle arm, bows when the hand comes in
//   Hose.glove(ctx, hx, hy, { s: 1, angle, pose: 'open' | 'fist' | 'point' | 'wave' });
//   Hose.shoe(ctx, x, y, { s: 1, flip: 1 });
//   Hose.eye(ctx, x, y, rx, ry, { look: [0.3, 0], lid: 0 });
//   Hose.film(ctx, W, H, t, { tone: '#ecdfc6' });               // grain, dust, flicker and gate vignette, last
//
// Technique follows anidoodle's rubber-hose plate (Apache-2.0, Copyright 2026 Alex Greenshpun): one even ink line,
// limbs as one arc from shoulder to wrist, gloves, pie-cut pupils, key poses on the beat on twos with squash on
// landing, and a film print. Written for this engine; no code copied. See THIRD_PARTY_NOTICES.md.
'use strict';
(function () {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const INK = '#16130f';

  // Time held on twos: drawings change every other frame at 24 fps (12 a second), the hand-inked cadence.
  const twos = (t, fps = 12) => Math.floor(t * fps + 1e-6) / fps;

  // Idle bounce to a beat, held on twos. Each beat: a hop of `hop` px with stretch in the air and a squash on
  // landing (sy down to 1 - squash), a lean that swings side to side every two beats. Loops exactly every two beats.
  function bounce(t, { bpm = 120, hop = 26, squash = 0.12, lean = 0.06, onTwos = true, offset = 0 } = {}) {
    const tt = (onTwos ? twos(t) : t) + offset, beat = 60 / bpm;
    const ph = ((tt / beat) % 1 + 1) % 1, n = Math.floor(tt / beat);
    // air for the first 70% of the beat, ground contact for the rest
    let y = 0, sy = 1;
    if (ph < 0.7) { const u = ph / 0.7; y = hop * 4 * u * (1 - u); sy = 1 + squash * 0.6 * Math.sin(Math.PI * u); }
    else { const u = (ph - 0.7) / 0.3; sy = 1 - squash * Math.sin(Math.PI * u); }
    const side = n % 2 === 0 ? 1 : -1;
    return { y, sx: 1 / sy, sy, lean: lean * side * Math.sin(Math.PI * ph), phase: ph, beat: n };
  }

  // Quadratic arc length, sampled.
  function arcLen(a, c, b) {
    let L = 0, px = a[0], py = a[1];
    for (let i = 1; i <= 16; i++) { const t = i / 16, u = 1 - t; const x = u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], y = u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]; L += Math.hypot(x - px, y - py); px = x; py = y; }
    return L;
  }
  // The control point that bows the arc from a to b sideways (side +1 bows to the left of a->b, -1 to the right)
  // until its length is len. A straight reach longer than len stretches the limb instead (cartoon stretch).
  function bow(a, b, len, side = 1) {
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, nx = -dy / d * side, ny = dx / d * side;
    if (d >= len) return [mx, my];
    let lo = 0, hi = len;
    for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (arcLen(a, [mx + nx * m, my + ny * m], b) < len) lo = m; else hi = m; }
    return [mx + nx * lo, my + ny * lo];
  }
  // A noodle limb: one quadratic arc of even width from a (shoulder or hip) to b (wrist or ankle). o: len (rest
  // length; default the current distance), w, color (solid black by default), side (which way it bows), outline.
  function limb(ctx, a, b, o = {}) {
    const len = o.len ?? Math.hypot(b[0] - a[0], b[1] - a[1]);
    const c = o.control || bow(a, b, len, o.side ?? 1);
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const path = () => { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]); };
    if (o.color && o.color !== INK) { path(); ctx.strokeStyle = o.line || INK; ctx.lineWidth = (o.w ?? 16) + 2 * (o.lineW ?? 4); ctx.stroke(); }
    path(); ctx.strokeStyle = o.color || INK; ctx.lineWidth = o.w ?? 16; ctx.stroke();
    ctx.restore();
    return c;
  }

  // Shapes with the even ink line: fill, then a uniform stroke.
  function inked(ctx, build, fill, lw = 5, line = INK) {
    ctx.beginPath(); build(); if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
  }

  // White four-finger glove at the wrist (x, y), pointing along angle (radians, 0 = +x). pose: 'open' (fingers
  // spread), 'fist', 'point', 'wave' (open, tilted). Three stitch lines on the back and a flared cuff.
  function glove(ctx, x, y, { s = 1, angle = 0, pose = 'open', fill = '#ffffff', line = INK, lw = 4.5, flip = 1 } = {}) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(s, s * flip);
    // cuff
    inked(ctx, () => { ctx.moveTo(-4, -14); ctx.lineTo(8, -10); ctx.lineTo(8, 10); ctx.lineTo(-4, 14); ctx.closePath(); }, fill, lw, line);
    // fingers first, palm on top so contours stop where the palm starts
    const fingers = pose === 'fist' ? [] : pose === 'point' ? [[0.0, 34]] : [[-0.55, 26], [-0.18, 30], [0.18, 30], [0.62, 22]];
    for (const [a, l] of fingers) {
      ctx.save(); ctx.translate(26, 0); ctx.rotate(a);
      inked(ctx, () => { ctx.ellipse(l * 0.55, 0, l * 0.62, 7.5, 0, 0, Math.PI * 2); }, fill, lw, line);
      ctx.restore();
    }
    if (pose !== 'fist') { // thumb
      ctx.save(); ctx.translate(18, -12); ctx.rotate(-1.0);
      inked(ctx, () => { ctx.ellipse(8, 0, 11, 7, 0, 0, Math.PI * 2); }, fill, lw, line);
      ctx.restore();
    }
    inked(ctx, () => { ctx.ellipse(22, 0, pose === 'fist' ? 17 : 16, 15, 0, 0, Math.PI * 2); }, fill, lw, line);
    ctx.lineWidth = lw * 0.6; ctx.strokeStyle = line; ctx.beginPath();
    for (const dy of [-5, 0, 5]) { ctx.moveTo(14, dy); ctx.lineTo(24, dy * 1.2); }
    ctx.stroke();
    ctx.restore();
  }

  // Big oval shoe with one shine, toe toward +x (flip -1 for -x). (x, y) is the ankle.
  function shoe(ctx, x, y, { s = 1, flip = 1, fill = INK, shine = '#ffffff', angle = 0 } = {}) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(s * flip, s);
    inked(ctx, () => { ctx.ellipse(18, 10, 34, 18, 0, 0, Math.PI * 2); }, fill, 4, INK);
    ctx.beginPath(); ctx.ellipse(28, 3, 9, 4.5, -0.3, 0, Math.PI * 2); ctx.fillStyle = shine; ctx.fill();
    ctx.restore();
  }

  // Tall oval eye with a pie-cut pupil (a black oval with a wedge cut out, which reads as a highlight). look [x, y]
  // moves the pupil (-1..1); lid 0..1 closes from the top.
  function eye(ctx, x, y, rx, ry, { look = [0, 0], lid = 0, white = '#ffffff', line = INK, lw = 4.5, skin } = {}) {
    ctx.save();
    inked(ctx, () => ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2), white, lw, line);
    ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
    const px = x + look[0] * rx * 0.42, py = y + look[1] * ry * 0.38 + ry * 0.12, pr = rx * 0.58, pry = ry * 0.62;
    ctx.beginPath(); ctx.moveTo(px, py);
    ctx.ellipse(px, py, pr, pry, 0, -Math.PI * 0.62, -Math.PI * 0.38, true);
    ctx.closePath(); ctx.fillStyle = line; ctx.fill();
    if (lid > 0.01) { ctx.fillStyle = skin || white; ctx.fillRect(x - rx * 1.2, y - ry * 1.2, rx * 2.4, ry * 2.4 * clamp(lid)); ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(x - rx, y - ry * 1.2 + ry * 2.4 * clamp(lid)); ctx.lineTo(x + rx, y - ry * 1.2 + ry * 2.4 * clamp(lid)); ctx.stroke(); }
    ctx.restore();
    ctx.restore();
  }

  // Film-print finish, drawn last over the whole frame: a warm tone multiplied in, grain that changes on twos,
  // a few specks of dust and a hair, a soft lamp flicker and the rounded gate vignette. Deterministic in t.
  function film(ctx, w, h, t, { tone = '#ecdfc6', grain = 0.12, dust = 6, flicker = 0.035, gate = true } = {}) {
    const f = Math.floor(t * 12 + 1e-6);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = tone; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    const fl = flicker * Math.sin(f * 2.7) * Math.sin(f * 1.3 + 1);
    if (fl > 0) { ctx.fillStyle = `rgba(255,250,235,${fl})`; ctx.fillRect(0, 0, w, h); } else { ctx.fillStyle = `rgba(20,16,10,${-fl})`; ctx.fillRect(0, 0, w, h); }
    ctx.restore();
    Ink.grain(ctx, w, h, { a: grain, shift: f, mode: 'overlay', seed: 7 });
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    const R = Ink.rng(f * 31 + 7);
    for (let i = 0; i < dust; i++) {
      if (R() < 0.5) continue;
      const x = R() * w, y = R() * h, r = 1.5 + R() * 4, dark = R() < 0.7;
      ctx.fillStyle = dark ? 'rgba(20,16,10,0.55)' : 'rgba(255,252,240,0.6)';
      ctx.beginPath(); ctx.ellipse(x, y, r, r * (0.5 + R()), R() * 3, 0, Math.PI * 2); ctx.fill();
    }
    if (R() < 0.25) { // a hair across the gate for a few frames
      const x = R() * w, y = R() * h; ctx.strokeStyle = 'rgba(20,16,10,0.45)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x + 40, y - 30, x + 20, y + 60, x + 70, y + 50); ctx.stroke();
    }
    if (gate) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.38, w / 2, h / 2, Math.hypot(w, h) * 0.56);
      g.addColorStop(0, 'rgba(15,10,5,0)'); g.addColorStop(1, 'rgba(15,10,5,0.55)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }
  // Gate weave: a sub-pixel jitter of the whole picture while the film runs ([dx, dy] in px). Apply as a translate
  // under everything else; leave it out on held stills.
  function weave(t, amp = 1.6) { const f = Math.floor(t * 12 + 1e-6); return [Math.sin(f * 1.7) * amp * 0.6, Math.sin(f * 2.3 + 1) * amp]; }

  window.Hose = { INK, twos, bounce, bow, limb, glove, shoe, eye, film, weave };
})();
