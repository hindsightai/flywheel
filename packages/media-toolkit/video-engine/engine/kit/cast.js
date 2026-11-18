// Character kit: big cartoon eyes, brows, mouths, expression presets, look-at, mouth movement from the narration's
// loudness, and gag props (sweat drop, dizzy stars, impact burst, speech bubble). Build any big-eyed character from
// these (see examples/mascots/rivet.js for a full rig).
// Exposed as window.Cast. Characters are draw functions of a state object, so a frame is a pure function of t.
// Needs kit/draw.js (Ink) and kit/motion.js (Motion).
//
// The state-function pattern and the expression glyph swaps follow headroom-animation film/story.js (MIT,
// Copyright (c) 2026 Garm Tech BV); the face parameters follow anidoodle's face presets (Apache-2.0); the code is
// written for this engine. See video-engine/THIRD_PARTY_NOTICES.md.
'use strict';
(function () {
  const { clamp, lerp } = Motion;
  const INK = '#2a1f2d';

  // Face parameters. lid: top lid closure 0..1. tilt: lid angle (positive drops the inner corner: angry; negative
  // lifts it: worried). lower: bottom lid (squint). pupil: pupil radius as a share of the eye. brow: [height, angle].
  // mouth: shape name; open: 0..1. sweat, blush, spiral: extras.
  const EXPR = {
    neutral: { lid: 0.12, tilt: 0, lower: 0, pupil: 0.52, brow: [0, 0], mouth: 'smile', open: 0 },
    happy: { lid: 0, tilt: 0, lower: 0.28, pupil: 0.55, brow: [0.2, -0.1], mouth: 'grin', open: 0.5, blush: 1 },
    curious: { lid: 0, tilt: -0.08, lower: 0, pupil: 0.58, brow: [0.35, -0.15], mouth: 'o', open: 0.25 },
    shocked: { lid: 0, tilt: 0, lower: 0, pupil: 0.3, brow: [0.6, -0.2], mouth: 'open', open: 1 },
    smug: { lid: 0.48, tilt: 0.05, lower: 0.18, pupil: 0.5, brow: [-0.1, 0.12], mouth: 'smirk', open: 0 },
    nervous: { lid: 0.1, tilt: -0.25, lower: 0, pupil: 0.4, brow: [0.3, -0.35], mouth: 'wavy', open: 0.15, sweat: 1 },
    determined: { lid: 0.32, tilt: 0.3, lower: 0.1, pupil: 0.5, brow: [-0.2, 0.4], mouth: 'flat', open: 0 },
    proud: { lid: 0.3, tilt: -0.05, lower: 0.25, pupil: 0.5, brow: [0.25, -0.05], mouth: 'grin', open: 0.35, blush: 1 },
    sad: { lid: 0.3, tilt: -0.3, lower: 0, pupil: 0.5, brow: [0.15, -0.4], mouth: 'frown', open: 0 },
    dizzy: { lid: 0, tilt: 0, lower: 0, pupil: 0.5, brow: [0.1, 0], mouth: 'wavy', open: 0.3, spiral: 1 },
    strain: { lid: 0.62, tilt: 0.35, lower: 0.35, pupil: 0.45, brow: [-0.25, 0.45], mouth: 'teeth', open: 0.4, sweat: 1 },
    unimpressed: { lid: 0.55, tilt: 0, lower: 0, pupil: 0.45, brow: [-0.05, 0], mouth: 'flat', open: 0 },
  };
  // Blend two presets (k = 0 gives a, 1 gives b); shape names switch at k = 0.5.
  function blend(a, b, k) {
    const A = typeof a === 'string' ? EXPR[a] : a, B = typeof b === 'string' ? EXPR[b] : b;
    const out = {};
    for (const key of new Set([...Object.keys(A), ...Object.keys(B)])) {
      const x = A[key] ?? (typeof B[key] === 'number' ? 0 : B[key]), y = B[key] ?? (typeof A[key] === 'number' ? 0 : A[key]);
      if (Array.isArray(x)) out[key] = x.map((v, i) => lerp(v, y[i], k));
      else if (typeof x === 'number' && typeof y === 'number') out[key] = lerp(x, y, k);
      else out[key] = k < 0.5 ? x : y;
    }
    return out;
  }
  // Expression over time from keys [[t, name], ...], each change blended over d seconds.
  function exprAt(t, keys, d = 0.14) {
    let cur = EXPR[keys[0][1]] ? keys[0][1] : 'neutral';
    let out = EXPR[cur];
    for (let i = 1; i < keys.length; i++) {
      if (t < keys[i][0]) break;
      const k = clamp((t - keys[i][0]) / d);
      out = blend(out, keys[i][1], k);
    }
    return out;
  }
  // Look direction (unit-ish vector, length up to 1) from an eye at (x, y) toward a target.
  function lookAt(x, y, tx, ty, reach = 260) { const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy) || 1; const m = Math.min(1, d / reach); return [dx / d * m, dy / d * m]; }
  // Mouth opening from the narration loudness envelope written by voice.py (timeline.envelope), smoothed a little.
  function talk(t, env, gain = 1.2) {
    if (!env) return 0;
    const i = t * env.fps, a = Math.floor(i), f = i - a, v = env.values;
    const s = k => v[clamp(k, 0, v.length - 1)] || 0;
    const raw = lerp(s(a), s(a + 1), f) * 0.6 + (s(a - 1) + s(a + 2)) * 0.2;
    return clamp((raw - 0.15) * gain * 1.4);
  }

  // One cartoon eye. o: look [x, y], lid, tilt, lower, pupil, side (-1 left eye, 1 right eye: mirrors tilt),
  // sclera, iris (colour ring, optional), skin (lid colour), line, lineW, ry (height ratio), spiral, shine.
  function eye(ctx, x, y, r, o = {}) {
    const ry = r * (o.ry ?? 1.12), side = o.side ?? 1, look = o.look || [0, 0];
    const lid = clamp(o.lid ?? 0), lower = clamp(o.lower ?? 0), tilt = (o.tilt ?? 0) * side;
    ctx.save();
    ctx.beginPath(); ctx.ellipse(x, y, r, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = o.sclera || '#ffffff'; ctx.fill();
    ctx.save(); ctx.clip();
    const px = x + look[0] * r * 0.38, py = y + look[1] * ry * 0.34;
    const pr = r * (o.pupil ?? 0.52);
    if (o.spiral) {
      ctx.strokeStyle = INK; ctx.lineWidth = r * 0.09; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let a = 0; a < Math.PI * 6; a += 0.15) { const rr = r * 0.08 + a / (Math.PI * 6) * r * 0.75; const q = a + (o.spin ?? 0); ctx.lineTo(x + Math.cos(q) * rr, y + Math.sin(q) * rr); }
      ctx.stroke();
    } else {
      if (o.iris) { ctx.beginPath(); ctx.arc(px, py, pr * 1.35, 0, Math.PI * 2); ctx.fillStyle = o.iris; ctx.fill(); }
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fillStyle = o.pupilColor || '#1d1830'; ctx.fill();
      if (o.shine !== false) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(px - pr * 0.38, py - pr * 0.42, pr * 0.36, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(px + pr * 0.38, py + pr * 0.36, pr * 0.15, 0, Math.PI * 2); ctx.fill();
      }
    }
    // lids: skin-coloured shapes from the top and bottom with a tilted edge
    const skin = o.skin || '#f3d9b8';
    const drawLid = (closure, top) => {
      if (closure <= 0.001) return;
      const edge = top ? -ry + 2 * ry * closure : ry - 2 * ry * closure;
      ctx.save();
      ctx.translate(x, y); ctx.rotate(top ? tilt : -tilt * 0.5);
      ctx.beginPath();
      if (top) { ctx.rect(-r * 2, -ry * 2, r * 4, ry * 2 + edge); } else { ctx.rect(-r * 2, edge, r * 4, ry * 2); }
      ctx.fillStyle = skin; ctx.fill();
      ctx.beginPath(); ctx.moveTo(-r * 1.2, edge); ctx.lineTo(r * 1.2, edge);
      ctx.strokeStyle = o.line || INK; ctx.lineWidth = (o.lineW ?? r * 0.12) * 0.9; ctx.stroke();
      ctx.restore();
    };
    drawLid(lid, true);
    drawLid(lower, false);
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(x, y, r, ry, 0, 0, Math.PI * 2);
    ctx.strokeStyle = o.line || INK; ctx.lineWidth = o.lineW ?? r * 0.12; ctx.stroke();
    ctx.restore();
  }
  // A tapered brow above an eye. h: lift (-1..1 of r), a: angle (positive: inner end down, angry).
  function brow(ctx, x, y, r, h, a, side = 1, o = {}) {
    const cy = y - r * (1.45 + h * 0.6);
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10 - 0.5;
      pts.push([x + u * r * 1.5, cy - Math.cos(u * Math.PI) * r * 0.12 + u * side * -a * r * 1.1]);
    }
    Ink.stroke(ctx, pts, { w: o.w ?? r * 0.26, c: o.color || INK, j: 0, taperLen: r * 0.4, seed: 5 });
  }
  // Mouth shapes centred at (x, y) with width w. open 0..1 opens talking shapes.
  function mouth(ctx, x, y, w, shape = 'smile', open = 0, o = {}) {
    const line = o.line || INK, lw = o.lineW ?? Math.max(3, w * 0.12);
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = line; ctx.lineWidth = lw;
    const inside = o.inside || '#5a1f2e', tongue = o.tongue || '#ff7a8a';
    const filled = (pts) => {
      Ink.trace(ctx, pts); ctx.fillStyle = inside; ctx.fill();
      ctx.save(); ctx.clip();
      ctx.beginPath(); ctx.ellipse(x, y + w * 0.32 + open * w * 0.25, w * 0.32, w * 0.2, 0, 0, Math.PI * 2); ctx.fillStyle = tongue; ctx.fill();
      ctx.restore();
      Ink.trace(ctx, pts); ctx.stroke();
    };
    if (open > 0.08 && (shape === 'smile' || shape === 'flat' || shape === 'neutral')) shape = 'talk';
    switch (shape) {
      case 'smile': ctx.beginPath(); ctx.arc(x, y - w * 0.25, w * 0.5, 0.25 * Math.PI, 0.75 * Math.PI); ctx.stroke(); break;
      case 'frown': ctx.beginPath(); ctx.arc(x, y + w * 0.4, w * 0.45, 1.25 * Math.PI, 1.75 * Math.PI); ctx.stroke(); break;
      case 'flat': ctx.beginPath(); ctx.moveTo(x - w * 0.35, y); ctx.lineTo(x + w * 0.35, y); ctx.stroke(); break;
      case 'smirk': ctx.beginPath(); ctx.moveTo(x - w * 0.35, y + w * 0.02); ctx.quadraticCurveTo(x + w * 0.05, y + w * 0.16, x + w * 0.42, y - w * 0.16); ctx.stroke(); break;
      case 'wavy': {
        ctx.beginPath();
        for (let i = 0; i <= 16; i++) { const u = i / 16; ctx.lineTo(x - w * 0.4 + u * w * 0.8, y + Math.sin(u * Math.PI * 3) * w * 0.07); }
        ctx.stroke(); break;
      }
      case 'o': { const r = w * (0.14 + open * 0.2); ctx.beginPath(); ctx.ellipse(x, y, r * 0.85, r, 0, 0, Math.PI * 2); ctx.fillStyle = inside; ctx.fill(); ctx.stroke(); break; }
      case 'grin': {
        const h = w * (0.22 + open * 0.25);
        filled([...Ink.qbez([x - w * 0.45, y - h * 0.3], [x, y - h * 0.15], [x + w * 0.45, y - h * 0.3], 10), ...Ink.qbez([x + w * 0.45, y - h * 0.3], [x, y + h * 1.6], [x - w * 0.45, y - h * 0.3], 14)]);
        break;
      }
      case 'teeth': {
        const h = w * (0.16 + open * 0.16);
        Ink.trace(ctx, Ink.rrect(x - w * 0.42, y - h, w * 0.84, h * 2, h * 0.6)); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.stroke();
        ctx.lineWidth = lw * 0.6; ctx.beginPath(); ctx.moveTo(x - w * 0.42, y); ctx.lineTo(x + w * 0.42, y);
        for (let k = -1; k <= 1; k++) { ctx.moveTo(x + k * w * 0.18, y - h); ctx.lineTo(x + k * w * 0.18, y + h); }
        ctx.stroke(); break;
      }
      case 'open': case 'talk': default: {
        const h = w * (0.08 + open * 0.42);
        filled(Ink.ell(x, y + h * 0.3, w * (shape === 'open' ? 0.3 : 0.32), h, 24));
      }
    }
    ctx.restore();
  }

  // ---------- gag props ----------
  function sweat(ctx, x, y, s = 1, a = 1) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha *= a; ctx.translate(x, y); ctx.scale(s, s);
    ctx.beginPath(); ctx.moveTo(0, -22); ctx.bezierCurveTo(14, -4, 14, 12, 0, 14); ctx.bezierCurveTo(-14, 12, -14, -4, 0, -22);
    ctx.fillStyle = '#9fe6ff'; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = '#2a6b8f'; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(-4, 2, 3, 6, 0.3, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.restore();
  }
  function star(ctx, x, y, r, rot = 0, color = '#ffd84a', line = INK, pts = 5, inner = 0.48) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < pts * 2; i++) { const a = i / (pts * 2) * Math.PI * 2 - Math.PI / 2, rr = i % 2 ? r * inner : r; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    ctx.closePath(); ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = Math.max(2, r * 0.14); ctx.lineJoin = 'round'; ctx.strokeStyle = line; ctx.stroke();
    ctx.restore();
  }
  // Stars orbiting a head (dizzy). phase is time in seconds.
  function dizzy(ctx, x, y, rx, phase, n = 3, a = 1) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha *= a;
    for (let i = 0; i < n; i++) {
      const q = phase * 4 + i / n * Math.PI * 2;
      star(ctx, x + Math.cos(q) * rx, y + Math.sin(q) * rx * 0.3, 14 + 4 * Math.sin(q), q);
    }
    ctx.restore();
  }
  // Comic impact burst with optional text. p 0..1 scales it in; a fades it.
  function burst(ctx, x, y, r, p, { text, color = '#fff36b', line = INK, seed = 1, spikes = 12, size, rot = 0, textColor = '#e8344e' } = {}) {
    if (p <= 0) return;
    const R = Ink.rng(seed);
    const pts = [];
    for (let i = 0; i < spikes * 2; i++) { const a = i / (spikes * 2) * Math.PI * 2; const rr = (i % 2 ? r * (0.55 + R() * 0.1) : r * (0.9 + R() * 0.25)); pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]); }
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(Motion.E.back(clamp(p)), Motion.E.back(clamp(p))); ctx.translate(-x, -y);
    // outline and lettering scale with the burst, so it reads the same inside a zoomed drawing
    const ts = size || r * 0.5;
    Ink.trace(ctx, pts); ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = r * 0.05; ctx.lineJoin = 'round'; ctx.strokeStyle = line; ctx.stroke();
    if (text) Ink.letters(ctx, text, x, y + ts * 0.06, { size: ts, color: textColor, stroke: ts * 0.18, strokeColor: line, seed, j: 0.8 });
    ctx.restore();
  }
  // Rounded speech or thought bubble with a tail toward (tx, ty).
  function bubble(ctx, x, y, w, h, tx, ty, p = 1, { fill = '#ffffff', line = INK } = {}) {
    if (p <= 0) return;
    const s = Motion.E.back(clamp(p));
    ctx.save(); ctx.translate(tx, ty); ctx.scale(s, s); ctx.translate(-tx, -ty);
    const r = Math.min(w, h) * 0.45;
    const body = Ink.rrect(x - w / 2, y - h / 2, w, h, r);
    const bx = clamp(tx, x - w / 2 + r, x + w / 2 - r);
    const tail = [[bx - 18, y + h / 2 - 4], [tx, ty], [bx + 18, y + h / 2 - 4]];
    ctx.beginPath(); Ink.trace(ctx, body); ctx.fillStyle = fill; ctx.fill();
    Ink.trace(ctx, tail); ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = line; ctx.lineJoin = 'round';
    Ink.trace(ctx, body); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tail[0][0], tail[0][1]); ctx.lineTo(tail[1][0], tail[1][1]); ctx.lineTo(tail[2][0], tail[2][1]); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tail[0][0] + 3, tail[0][1] - 3); ctx.lineTo(tail[2][0] - 3, tail[2][1] - 3); ctx.strokeStyle = fill; ctx.lineWidth = 8; ctx.stroke();
    ctx.restore();
  }

  // ---------- a flat human puppet ----------
  // A simple person for flat cartoon looks (explainer cartoons, history re-enactments, stick-figure explainers).
  // (x, y) is the ground point between the feet; about 260 px tall at s = 1. State:
  //   x, y, s, flip (-1 faces left), rot, style 'flat' (outlined flat shapes) | 'stick' (line limbs, round head)
  //   skin, shirt, pants, shoes, hair (colour), hairStyle 'short' | 'long' | 'bald' | 'bun' | 'cap' | 'helmet', line
  //   face (EXPR preset), eyes 'dot' | 'big', look [x, y], blink 0..1, talk 0..1
  //   armL, armR, legL, legR: [upper, lower] in radians. upper: 0 hangs down, positive swings forward (the way the
  //   figure faces), PI/2 level; lower bends the elbow or knee relative to the upper (positive forward).
  //   lean (radians, from the hips), bob (px up)
  // Returns the hands and head in the caller's coordinates: { handL, handR, head } as [x, y], to attach props.
  const FIG = { head: 36, neck: 182, shoulder: 168, hip: 100, upper: 46, lower: 42, thigh: 52, shin: 48, w: 30 };
  function figure(ctx, st) {
    const s = st.s ?? 1, flip = st.flip ?? 1, line = st.line ?? INK, stick = st.style === 'stick';
    const skin = st.skin ?? '#f2c6a0', shirt = st.shirt ?? '#3f7fd8', pants = st.pants ?? '#2d3550', shoes = st.shoes ?? '#2a1f2d';
    const lw = stick ? 7 : 5;
    const M = new DOMMatrix().translate(st.x, st.y - (st.bob ?? 0)).rotate((st.rot ?? 0) * 180 / Math.PI).scale(s * flip, s);
    const lean = st.lean ?? 0;
    const B = M.translate(0, -FIG.hip).rotate(lean * 180 / Math.PI);    // the body above the hips leans
    // joint chain: from origin (ox, oy) in frame F, upper and lower angles, segment lengths -> points in that frame
    const chain = (ox, oy, [a, b], l1, l2) => { const k = [ox + Math.sin(a) * l1, oy + Math.cos(a) * l1]; return [[ox, oy], k, [k[0] + Math.sin(a + b) * l2, k[1] + Math.cos(a + b) * l2]]; };
    const legPts = side => chain(side * 12, 0, st[side < 0 ? 'legL' : 'legR'] ?? [0, 0], FIG.thigh, FIG.shin).map(([x, y]) => [x, y]);
    const armPts = side => chain(side * 20, -(FIG.shoulder - FIG.hip), st[side < 0 ? 'armL' : 'armR'] ?? [0.12, -0.1], FIG.upper, FIG.lower);
    const limb = (F, pts, color, w) => {
      ctx.save(); ctx.setTransform(ctx.getTransform().multiply(F));
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const path = () => { ctx.beginPath(); ctx.moveTo(...pts[0]); ctx.lineTo(...pts[1]); ctx.lineTo(...pts[2]); };
      if (stick) { path(); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.stroke(); }
      else { path(); ctx.strokeStyle = line; ctx.lineWidth = w + lw * 2; ctx.stroke(); path(); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); }
      ctx.restore();
    };
    const L = M.translate(0, -FIG.hip);      // hips frame for legs (legs do not lean)
    const foot = (F, pts) => {
      if (stick) return;
      ctx.save(); ctx.setTransform(ctx.getTransform().multiply(F));
      const [x, y] = pts[2];
      ctx.beginPath(); ctx.ellipse(x + 8, y + 4, 17, 9, 0, 0, Math.PI * 2); ctx.fillStyle = shoes; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke();
      ctx.restore();
    };
    const hand = (F, pts) => {
      ctx.save(); ctx.setTransform(ctx.getTransform().multiply(F));
      const [x, y] = pts[2];
      ctx.beginPath(); ctx.arc(x, y, stick ? 5 : 11, 0, Math.PI * 2); ctx.fillStyle = stick ? line : skin; ctx.fill();
      if (!stick) { ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke(); }
      ctx.restore();
    };
    const lL = legPts(-1), lR = legPts(1), aL = armPts(-1), aR = armPts(1);
    // back arm, legs, body, head, front arm
    limb(B, aL, shirt, FIG.w * 0.62); hand(B, aL);
    limb(L, lL, pants, FIG.w * 0.72); foot(L, lL);
    limb(L, lR, pants, FIG.w * 0.72); foot(L, lR);
    ctx.save(); ctx.setTransform(ctx.getTransform().multiply(B));
    const top = -(FIG.neck - FIG.hip);
    if (stick) { ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, top + 6); ctx.strokeStyle = line; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.stroke(); }
    else {
      Ink.trace(ctx, Ink.rrect(-30, top + 2, 60, -top + 14, 22)); ctx.fillStyle = shirt; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke();
      ctx.fillStyle = Ink.shade(shirt, -0.18); ctx.fillRect(-28, -2, 56, 6);
    }
    // head
    const hy = top - FIG.head + 6, hr = FIG.head;
    const hs = st.hairStyle ?? 'short', hair = st.hair ?? '#3a2a20';
    if (!stick && hs === 'long') { ctx.beginPath(); ctx.ellipse(-6, hy + 10, hr * 1.08, hr * 1.2, 0, 0, Math.PI * 2); ctx.fillStyle = hair; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke(); }
    ctx.beginPath(); ctx.arc(0, hy, hr, 0, Math.PI * 2); ctx.fillStyle = stick ? (st.skin ?? '#ffffff') : skin; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke();
    if (!stick && hs !== 'bald') {
      ctx.save(); ctx.beginPath(); ctx.arc(0, hy, hr + lw / 2, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = hair;
      if (hs === 'cap' || hs === 'helmet') { ctx.beginPath(); ctx.ellipse(0, hy - hr * 0.35, hr * 1.1, hr * 0.75, 0, Math.PI, 0); ctx.fill(); }
      else { ctx.beginPath(); ctx.ellipse(-hr * 0.15, hy - hr * 0.62, hr * 1.05, hr * 0.62, -0.15, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(-hr * 1.1, hy - hr * 0.5, hr * 0.42, hr * 0.7); }
      ctx.restore();
      ctx.beginPath(); ctx.arc(0, hy, hr, 0, Math.PI * 2); ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.stroke();
      if (hs === 'cap') { ctx.beginPath(); ctx.ellipse(hr * 0.75, hy - hr * 0.38, hr * 0.55, hr * 0.14, 0, 0, Math.PI * 2); ctx.fillStyle = hair; ctx.fill(); ctx.stroke(); }
      if (hs === 'helmet') { ctx.beginPath(); ctx.ellipse(0, hy - hr * 0.3, hr * 1.35, hr * 0.16, 0, 0, Math.PI * 2); ctx.fillStyle = hair; ctx.fill(); ctx.stroke(); }
      if (hs === 'bun') { ctx.beginPath(); ctx.arc(-hr * 0.8, hy - hr * 0.8, hr * 0.38, 0, Math.PI * 2); ctx.fillStyle = hair; ctx.fill(); ctx.stroke(); }
    }
    // face, on the side the figure faces
    const face = st.face || EXPR.neutral, look = st.look || [0.4, 0], lid = Math.max(face.lid ?? 0, clamp(st.blink ?? 0));
    const ex = hr * 0.42, ey = hy - hr * 0.05;
    if (st.eyes === 'big') {
      for (const side of [-1, 1]) { eye(ctx, ex * 0.55 + side * hr * 0.36, ey, hr * 0.26, { look, lid, tilt: face.tilt, lower: face.lower, pupil: face.pupil, side, skin: stick ? '#ffffff' : skin, line, lineW: 3.5 }); }
    } else {
      for (const side of [-1, 1]) {
        const x = ex * 0.55 + side * hr * 0.32 + look[0] * 3, y = ey + look[1] * 3;
        if (lid > 0.6) { ctx.beginPath(); ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.strokeStyle = line; ctx.lineWidth = 3.5; ctx.stroke(); }
        else { ctx.beginPath(); ctx.ellipse(x, y, 4.2, 5.6 * (1 - lid), 0, 0, Math.PI * 2); ctx.fillStyle = line; ctx.fill(); }
        brow(ctx, x, y + 4, 9, (face.brow?.[0] ?? 0) - 0.5, face.brow?.[1] ?? 0, side, { color: line, w: 3 });
      }
    }
    mouth(ctx, ex * 0.6, hy + hr * 0.45, hr * 0.5, face.mouth, Math.max(face.open ?? 0, st.talk ?? 0), { line, lineW: 3.5 });
    ctx.restore();
    limb(B, aR, shirt, FIG.w * 0.62); hand(B, aR);
    const at = (F, [x, y]) => { const q = F.transformPoint(new DOMPoint(x, y)); return [q.x, q.y]; };
    return { handL: at(B, aL[2]), handR: at(B, aR[2]), head: at(B, [0, hy]) };
  }
  // A walk cycle for figure(): leg and arm angles from t. stride (radians of hip swing), speed (steps a second).
  // Feet plant on the down beat; the body bobs twice a cycle. Returns { legL, legR, armL, armR, bob }.
  function walk(t, { speed = 1.8, stride = 0.45, bob = 6 } = {}) {
    const ph = t * speed * Math.PI, sw = Math.sin(ph);
    const leg = k => [stride * k, -Math.max(0, -Math.cos(ph) * k) * 0.9 - 0.08];
    return { legL: leg(sw), legR: leg(-sw), armL: [-stride * 0.8 * sw, 0.35], armR: [stride * 0.8 * sw, 0.35], bob: bob * Math.abs(Math.cos(ph)) };
  }

  window.Cast = { EXPR, blend, exprAt, lookAt, talk, eye, brow, mouth, sweat, star, dizzy, burst, bubble, figure, walk, INK };
})();
