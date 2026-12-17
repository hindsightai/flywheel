// The Blueprint layer: paper, drafting grid, hand-lettered labels, the arm-mechanism plate and the cavitation
// close-up. The plate and the close-up share one drawing ("blueprint world"): the close-up sits at the club's
// struck position at a quarter scale, so the camera can zoom from the whole arm into the gap in front of the club
// without a cut. Line widths shrink with zoom (lw()) so they stay drawn-looking at every scale.
'use strict';
const BP = (() => {
  const O = [150, 820];            // shoulder joint
  const E = [720, 820];            // elbow joint
  const FL = 330, CR = 70;         // forearm length, club radius
  const FOLD = -96 * Math.PI / 180, OPEN = 18 * Math.PI / 180;
  const SHELL = [1420, 922], SHELL_R = 200;
  let Z = 1;                       // current camera zoom, for line widths
  const lw = w => w / Math.pow(Z, 0.72);

  function setZoom(z) { Z = z; }
  function clubAt(ang) { return [E[0] + Math.cos(ang) * FL, E[1] + Math.sin(ang) * FL]; }

  // Blueprint paper (kit) with the drafting grid anchored to this drawing, so it moves with the camera.
  function paper(ctx, t, cam, W, H) {
    cam.apply(ctx, t, 1);
    Ink.blueprint(ctx, W, H, cam.view(t), { ground: PAL.bp, deep: PAL.bpDeep });
  }
  // Labels (kit) with line widths that follow the current zoom.
  function label(ctx, text, x, y, ax, ay, p, o = {}) { Ink.label(ctx, text, x, y, ax, ay, p, { color: PAL.bpLine, ...o, zoom: Z }); }

  // ---------- the mechanism plate ----------
  // st: draw (0..1 lines drawn on), latch (0 open .. 1 shut), squeeze (0..1 spring compression), energy (0..1),
  //     strain (0..1 muscle face), ang (forearm angle), smear (0..1), t, labels {muscle, spring, latch} 0..1
  function plate(ctx, st) {
    const t = st.t, p = st.draw ?? 1;
    const L = (pts, w, c = PAL.bpLine, seed = 1, closed = false, extra = {}) => Ink.stroke(ctx, pts, { w: lw(w), c, p, closed, j: 0.7, seed, ...extra });
    // merus tube, cut away: outline, end hatching, wall thickness line
    const tube = Ink.rrect(110, 700, 650, 240, 110);
    L(tube, 6, PAL.bpLine, 11, true);
    L(Ink.rrect(128, 718, 614, 204, 94), 2.5, PAL.bpFaint, 12, true);
    for (let i = 0; i < 9; i++) L([[180 + i * 60, 700], [205 + i * 60, 718]], 2.5, PAL.bpFaint, 20 + i);
    for (let i = 0; i < 9; i++) L([[180 + i * 60, 922], [205 + i * 60, 940]], 2.5, PAL.bpFaint, 40 + i);
    // muscle: a striated blob that bulges as it pulls
    const bulge = 1 + 0.12 * (st.strain ?? 0), shorten = 1 - 0.08 * (st.strain ?? 0);
    const mcx = 330, mcy = 820, mrx = 175 * shorten, mry = 82 * bulge;
    const muscle = Ink.smooth([[mcx - mrx, mcy], [mcx - mrx * 0.6, mcy - mry], [mcx + mrx * 0.6, mcy - mry * 0.95], [mcx + mrx, mcy], [mcx + mrx * 0.6, mcy + mry * 0.95], [mcx - mrx * 0.6, mcy + mry]], true, 6);
    ctx.save(); ctx.globalAlpha = p; Ink.trace(ctx, muscle); ctx.fillStyle = Ink.mix('#1d4f86', '#e0567a', Motion.clamp(st.strain ?? 0) * 0.85); ctx.fill(); ctx.restore();
    L(muscle, 5, PAL.bpLine, 60, true);
    for (let i = -2; i <= 2; i++) L(Ink.smooth([[mcx - mrx * 0.75, mcy + i * mry * 0.32], [mcx, mcy + i * mry * 0.38], [mcx + mrx * 0.75, mcy + i * mry * 0.32]], false, 6), 2, PAL.bpFaint, 61 + i);
    // tendon to the spring
    L([[mcx + mrx, mcy], [560 - 60 * (st.squeeze ?? 0) * 0, mcy]], 4, PAL.bpLine, 70);
    // saddle spring: a curved saddle that narrows as it is squeezed; orange as it stores energy
    const sq = st.squeeze ?? 0, sw = 120 * (1 - 0.42 * sq) * (1 + 0.25 * Motion.wob(t, st.releaseT ?? 1e9, 26, 7)), scx = 640 - sw * 0.1;
    const energyCol = Ink.mix(PAL.bpLine, PAL.bpOrange, Motion.clamp(st.energy ?? 0));
    const saddle = (dy, sgn) => Ink.smooth([[scx - sw / 2, 820 + dy], [scx, 820 + dy + sgn * 36 * (1 + sq * 0.6)], [scx + sw / 2, 820 + dy]], false, 8);
    L(saddle(-80, 1), 6, energyCol, 80); L(saddle(80, -1), 6, energyCol, 81);
    L([[scx - sw / 2, 740], [scx - sw / 2, 900]], 5, energyCol, 82); L([[scx + sw / 2, 740], [scx + sw / 2, 900]], 5, energyCol, 83);
    for (let i = 1; i < 4; i++) L(Ink.smooth([[scx - sw / 2, 740 + i * 40], [scx, 740 + i * 40 + 22 - i * 10], [scx + sw / 2, 740 + i * 40]], false, 6), 2.5, energyCol, 84 + i);
    // the forearm and club
    const ang = st.ang ?? FOLD;
    const C = clubAt(ang);
    const nx = -Math.sin(ang), ny = Math.cos(ang);
    const fw = 52;
    const fore = [[E[0] + nx * fw, E[1] + ny * fw], [C[0] + nx * fw * 0.8, C[1] + ny * fw * 0.8], [C[0] - nx * fw * 0.8, C[1] - ny * fw * 0.8], [E[0] - nx * fw, E[1] - ny * fw]];
    if ((st.smear ?? 0) > 0) {
      for (let k = 1; k <= 5; k++) {
        const a2 = ang - k * 0.16 * st.smear, C2 = clubAt(a2);
        ctx.save(); ctx.globalAlpha = 0.35 * (1 - k / 6);
        ctx.beginPath(); ctx.arc(C2[0], C2[1], CR, 0, Math.PI * 2); ctx.fillStyle = PAL.bpCyan; ctx.fill(); ctx.restore();
      }
      for (const r of [FL + CR * 0.7, FL - CR * 0.5]) {
        const arc = [];
        for (let k = 0; k <= 12; k++) { const a3 = ang - (1 - k / 12) * 1.6 * st.smear; arc.push([E[0] + Math.cos(a3) * r, E[1] + Math.sin(a3) * r]); }
        Ink.stroke(ctx, arc, { w: lw(9), c: '#ffffff', a: 0.8, taperLen: 80, j: 0 });
      }
    }
    L(fore, 6, PAL.bpCyan, 90, true);
    ctx.save(); ctx.globalAlpha = 0.55 * p; ctx.beginPath(); ctx.arc(C[0], C[1], CR, 0, Math.PI * 2); ctx.fillStyle = '#2f73b5'; ctx.fill(); ctx.restore();
    L(Ink.ell(C[0], C[1], CR, CR, 40), 7, PAL.bpCyan, 91, true);
    L(Ink.ell(C[0] + Math.cos(ang) * 18, C[1] + Math.sin(ang) * 18, CR * 0.62, CR * 0.62, 30), 3, PAL.bpCyan, 92, true, { a: 0.7 });
    // joints
    for (const J of [O, E]) {
      ctx.save(); ctx.globalAlpha = p;
      ctx.beginPath(); ctx.arc(J[0], J[1], lw(16) + 6, 0, Math.PI * 2); ctx.fillStyle = PAL.bp; ctx.fill();
      ctx.lineWidth = lw(6); ctx.strokeStyle = PAL.bpOrange; ctx.stroke(); ctx.restore();
    }
    // latch: a hook that swings up into a notch at the forearm's base
    const la = (1 - (st.latch ?? 0)) * 0.75;
    ctx.save(); ctx.translate(690, 960); ctx.rotate(la);
    L([[0, 0], [0, -70], [-26, -86], [-30, -62]], 7, PAL.bpOrange, 100);
    ctx.restore();
    ctx.save(); ctx.globalAlpha = p; ctx.beginPath(); ctx.arc(690, 960, lw(9) + 3, 0, Math.PI * 2); ctx.fillStyle = PAL.bpOrange; ctx.fill(); ctx.restore();
    // muscle face
    const strain = st.strain ?? 0;
    if (strain > 0.02) {
      ctx.save(); ctx.globalAlpha = Motion.clamp(strain * 3) * p;
      const face = Cast.blend('neutral', 'strain', Motion.clamp(strain));
      const jit = strain > 0.5 ? Math.sin(t * 60) * 2 : 0;
      for (const side of [-1, 1]) Cast.eye(ctx, mcx + side * 40 + jit, mcy - 14, 26, { lid: face.lid, tilt: face.tilt, lower: face.lower, pupil: 0.45, side, skin: '#3a6aa0', line: PAL.bpLine, lineW: 4, sclera: '#ffffff', pupilColor: PAL.bpDeep });
      Cast.mouth(ctx, mcx + jit, mcy + 34, 54, 'teeth', 0.3 + strain * 0.4, { line: PAL.bpLine, lineW: 4 });
      if (strain > 0.4) { Cast.sweat(ctx, mcx + 108, mcy - 60 + ((t * 80) % 30), 1, 1); }
      ctx.restore();
    }
    // stored energy bar
    const e = Motion.clamp(st.energy ?? 0);
    if ((st.bar ?? 0) > 0) {
      const a = st.bar;
      ctx.save(); ctx.globalAlpha = a;
      Ink.letters(ctx, 'stored energy', 330, 380, { size: 54, font: 'Caveat Brush', weight: 400, color: PAL.bpLine, seed: 9, pop: false });
      ctx.lineWidth = lw(5); ctx.strokeStyle = PAL.bpLine;
      Ink.trace(ctx, Ink.rrect(110, 420, 440, 56, 28)); ctx.stroke();
      if (e > 0.01) { Ink.trace(ctx, Ink.rrect(120, 430, 420 * e, 36, 18)); ctx.fillStyle = PAL.bpOrange; ctx.fill(); }
      ctx.restore();
    }
  }

  // ---------- cavitation close-up (in the gap between the struck club and the shell) ----------
  // st: flow (0..1 lines visible), tear (0..1 lines tear open in front of the club), bubbles [{x, y, r, born, die}],
  //     t, shellHit (time of the second hit), crack (0..1)
  function closeup(ctx, st) {
    const t = st.t;
    const C = clubAt(OPEN);
    // shell surface: a tinted disc edge and a big arc with growth lines
    ctx.save(); ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.arc(SHELL[0], SHELL[1], SHELL_R, 0, Math.PI * 2); ctx.fillStyle = '#2a6aa8'; ctx.fill(); ctx.restore();
    Ink.stroke(ctx, Ink.ell(SHELL[0], SHELL[1], SHELL_R, SHELL_R, 90, Math.PI * 0.62, Math.PI * 1.38), { w: lw(7), c: PAL.bpLine, j: 0.4, seed: 300 });
    for (let k = 1; k <= 3; k++) Ink.stroke(ctx, Ink.ell(SHELL[0], SHELL[1], SHELL_R + k * 9, SHELL_R + k * 9, 60, Math.PI * 0.7, Math.PI * 1.3), { w: lw(2.5), c: PAL.bpFaint, j: 0.4, seed: 301 + k });
    Ink.letters(ctx, 'shell', SHELL[0] - SHELL_R + 26, SHELL[1] + 128, { size: 15, font: 'Caveat Brush', weight: 400, color: PAL.bpLine, rot: -1.2, pop: false, a: st.flow ?? 0 });
    // water flow lines bending around the club front
    const flow = st.flow ?? 0, tear = st.tear ?? 0;
    if (flow > 0) {
      for (let i = -6; i <= 6; i++) {
        const y0 = C[1] + i * 13;
        const pts = [];
        for (let k = 0; k <= 30; k++) {
          const x = C[0] - 60 + k * 6;
          const dx = x - C[0], dy = y0 - C[1], d = Math.hypot(dx, dy);
          const push = d < CR + 30 ? (CR + 30 - d) * 0.8 : 0;
          pts.push([x, y0 + Math.sign(dy || 1) * push]);
        }
        // tearing: a gap opens in each line right in front of the club
        const gap = tear * (0.25 + 0.15 * Math.sin(i * 1.7));
        const cut = Math.floor(pts.length * (0.45 + 0.08 * Math.sin(i)));
        const a = pts.slice(0, Math.max(2, cut - Math.round(gap * 12))), b = pts.slice(Math.min(pts.length - 2, cut + Math.round(gap * 12)));
        for (const seg of [a, b]) Ink.stroke(ctx, seg, { w: lw(2.6), c: Ink.alpha('#bfe6ff', 0.75), p: flow, j: 0.3, seed: 400 + i, taperLen: 12 });
        // tracer dots carried along each line (water moving past)
        ctx.fillStyle = '#ffffff';
        for (let k = 0; k < 3; k++) {
          const u = ((t * (0.35 + 0.05 * (i % 3)) + k / 3 + i * 0.13) % 1);
          const idx = Math.floor(u * (pts.length - 1));
          if (gap > 0.05 && Math.abs(idx - cut) < gap * 12 + 1) continue;
          const [px, py] = pts[idx];
          ctx.globalAlpha = flow; ctx.beginPath(); ctx.arc(px, py, lw(4.5), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
        }
      }
    }
    // bubbles with eyes
    for (const b of st.bubbles || []) {
      const age = t - b.born;
      if (age < 0) continue;
      let r = b.r * Motion.E.back(Motion.clamp(age / 0.18));
      const dying = b.die !== undefined ? t - b.die : -1;
      if (dying >= 0) {
        if (dying > 0.14) { // collapse ring
          const ra = dying - 0.14;
          if (ra < 0.35) { ctx.save(); ctx.globalAlpha = 1 - ra / 0.35; ctx.lineWidth = lw(3); ctx.strokeStyle = '#ffffff'; ctx.beginPath(); ctx.arc(b.x, b.y, b.r * (0.3 + ra * 6), 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
          continue;
        }
        r *= 1 - Motion.E.in(dying / 0.14);
      }
      const wob = 1 + 0.06 * Math.sin(age * 22 + b.x);
      ctx.save();
      ctx.beginPath(); ctx.ellipse(b.x, b.y, r * wob, r / wob, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(200,240,255,0.18)'; ctx.fill();
      ctx.lineWidth = lw(3); ctx.strokeStyle = '#e9f6ff'; ctx.stroke();
      if (r > b.r * 0.5) {
        const er = r * 0.17, look = b.look || [0.4, 0];
        for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(b.x + s * r * 0.3 + look[0] * er, b.y - r * 0.08 + look[1] * er, er, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.beginPath(); ctx.arc(b.x + s * r * 0.3 + look[0] * er * 1.4, b.y - r * 0.08, er * 0.55, 0, Math.PI * 2); ctx.fillStyle = PAL.bpDeep; ctx.fill(); }
        ctx.beginPath(); ctx.ellipse(b.x, b.y + r * 0.32, r * 0.1, r * 0.13, 0, 0, Math.PI * 2); ctx.fillStyle = PAL.bpDeep; ctx.fill();
      }
      ctx.restore();
    }
  }

  // ---------- the club's layered inside (for the magnifier in beat 9) ----------
  // A stack of thin fibre sheets seen from slightly above, each turned a little from the one below (a helicoid, like
  // a twisted deck of cards). hit: time of the impact wave (the stack squeezes and springs back); crackP 0..1 draws
  // a crack that twists down through the layers and stops.
  function layers(ctx, x, y, w, h, t, { p = 1, hit = 1e9, crackP = 0 } = {}) {
    const n = 8, cx = x + w / 2, base = y + h - 70, a = Math.min(w, h) * 0.3;
    const squeeze = 1 - 0.35 * Math.max(0, Motion.wob(t, hit, 18, 5)) - 0.2 * (t > hit && t < hit + 0.08 ? 1 : 0);
    const gap = 40 * squeeze;
    const proj = (px, py, th, cy) => { const c = Math.cos(th), s = Math.sin(th); const rx = px * c - py * s, ry = px * s + py * c; return [cx + rx, cy + ry * 0.36]; };
    for (let i = 0; i < n; i++) {
      const vis = Motion.clamp(p * n - i);
      if (vis <= 0) break;
      const th = i * 0.4 + 0.2 + t * 0.3, cy = base - i * gap - (1 - vis) * 40;
      const quad = [[-a, -a], [a, -a], [a, a], [-a, a]].map(([u, v]) => proj(u, v, th, cy));
      ctx.save(); ctx.globalAlpha = vis;
      // sheet thickness
      ctx.beginPath(); quad.forEach(([qx, qy], k) => (k ? ctx.lineTo(qx, qy + 10) : ctx.moveTo(qx, qy + 10))); ctx.closePath();
      ctx.fillStyle = '#0a2342'; ctx.fill();
      Ink.trace(ctx, quad); ctx.fillStyle = i % 2 ? '#1d5591' : '#1a4c82'; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = '#e9f6ff'; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.lineWidth = 2.5; ctx.strokeStyle = i % 2 ? '#bfe6ff' : '#ffffff';
      ctx.beginPath();
      for (let k = -4; k <= 4; k++) { const v = k * a / 4.6; const p0 = proj(-a * 0.92, v, th, cy), p1 = proj(a * 0.92, v, th, cy); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); }
      ctx.stroke();
      ctx.restore();
    }
    if (crackP > 0) {
      const pts = [];
      for (let i = n - 1; i >= 3; i--) { const th = i * 0.4 + 0.2 + t * 0.3; pts.push(proj(a * 0.55, 0, th + 0.6, base - i * gap)); }
      Ink.stroke(ctx, pts, { w: 8, c: PAL.bpOrange, p: crackP, j: 0.4, seed: 9, taperLen: 30 });
      if (crackP > 0.95) { const e = pts[pts.length - 1]; ctx.lineWidth = 6; ctx.strokeStyle = PAL.bpOrange; ctx.beginPath(); ctx.moveTo(e[0] - 18, e[1] + 8); ctx.lineTo(e[0] + 18, e[1] + 8); ctx.stroke(); }
    }
  }

  // A "DETAIL" callout: a lighter disc that pops open at (cx, cy) in screen space and shows draw(ctx) magnified
  // around the plate point (px, py) at scale k. p 0..1 opens it.
  function detail(ctx, cam, t, p, cx, cy, r, px, py, k, title, draw) {
    if (p <= 0.001) return;
    const R = r * Motion.E.back(Math.min(1, p));
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    const [ax, ay] = cam.toScreen(t, px, py);
    ctx.lineWidth = 4; ctx.strokeStyle = PAL.bpCyan; ctx.setLineDash([12, 10]);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(cx, cy); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = '#1d5591'; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.translate(cx, cy); ctx.scale(k, k); ctx.translate(-px, -py);
    const z0 = Z; Z = k; draw(ctx); Z = z0;
    ctx.restore();
    ctx.lineWidth = 8; ctx.strokeStyle = PAL.bpLine; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    if (p > 0.5) Ink.letters(ctx, title, cx, cy - R - 34, { size: 46, color: PAL.bpCyan, font: 'Fredoka', weight: 600, p: Motion.clamp((p - 0.5) * 2), seed: 2, sp: 4 });
    ctx.restore();
  }

  return { detail, paper, label, plate, closeup, layers, setZoom, clubAt, O, E, FL, CR, FOLD, OPEN, SHELL, SHELL_R, lw };
})();
