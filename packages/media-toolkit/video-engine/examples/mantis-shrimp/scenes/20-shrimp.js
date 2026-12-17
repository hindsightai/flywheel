// The peacock mantis shrimp, as a rig. Side view facing right, origin at the middle of the head shield, about
// 640 px long at s = 1. One geometry, two looks: 'world' (colourful sticker) and 'blueprint' (white linework).
//
// State: x, y, s, rot, flip, mode, t (clock for idle motion), arm (-0.4 wind-up .. 0 guard .. 1 struck),
// swim (0..1 amount of swimming undulation), face (Cast expression), look [x, y], blink, smear (0..1 strike blur),
// tail (fan opening 0..1), bob (px), xray (blueprint only: draw the arm's insides).
'use strict';
const Shrimp = (() => {
  const S = [118, 34];          // shoulder of the raptorial arm
  const ML = 82, FL = 108;      // merus (upper arm) and forearm lengths
  const deg = d => d * Math.PI / 180;

  // Arm joint angles for a pose value: guard 0, wind-up negative, struck 1.
  function armAngles(p) {
    if (p < 0) { const k = Math.min(1, -p / 0.4); return { m: deg(100 + 14 * k), f: deg(-55 - 22 * k) }; }
    const e = Math.min(1, p);
    return { m: deg(100 - 82 * e), f: deg(-55 + 68 * e) };
  }
  function armPoints(p) {
    const a = armAngles(p);
    const E = [S[0] + Math.cos(a.m) * ML, S[1] + Math.sin(a.m) * ML];
    const C = [E[0] + Math.cos(a.f) * FL, E[1] + Math.sin(a.f) * FL];
    return { E, C, a };
  }
  // The club's position in world coordinates for a state (for impacts, labels, the camera).
  function clubWorld(st, p = st.arm ?? 0) {
    const { C } = armPoints(p);
    return local(st, C[0] + 18, C[1]);
  }
  function local(st, x, y) {
    const s = st.s ?? 1, f = st.flip ?? 1, r = st.rot ?? 0;
    const cx = x * s * f, cy = y * s;
    return [st.x + cx * Math.cos(r) - cy * Math.sin(r), st.y + (st.bob ?? 0) + cx * Math.sin(r) + cy * Math.cos(r)];
  }

  const CARAPACE = Ink.smooth([[-84, -38], [-44, -68], [40, -76], [112, -66], [152, -42], [164, -14], [152, 16], [112, 40], [20, 50], [-60, 46], [-90, 8]], true, 7);
  // Abdomen as one tapering body with plate boundaries: boundary k = 0 (at the head shield) .. 6 (at the tail).
  function abdomen(t, swim) {
    const B = [];
    for (let k = 0; k <= 6; k++) {
      const x = -78 - k * 44, wave = swim * Math.sin(t * 9 - k * 0.7) * (2 + k * 3);
      B.push({ x, top: -62 + k * 4.5 + wave, bot: 44 - k * 2.5 + wave, wave });
    }
    const top = [], bot = [];
    for (let k = 0; k < 6; k++) {
      const a = B[k], b = B[k + 1];
      top.push([a.x, a.top], [(a.x + b.x) / 2, (a.top + b.top) / 2 - 7]);
      bot.push([a.x, a.bot], [(a.x + b.x) / 2, (a.bot + b.bot) / 2 + 3]);
    }
    top.push([B[6].x, B[6].top]); bot.push([B[6].x, B[6].bot]);
    const outline = Ink.smooth([[B[0].x + 30, B[0].top + 2], ...top, [B[6].x - 14, (B[6].top + B[6].bot) / 2], ...bot.reverse(), [B[0].x + 30, B[0].bot - 2]], true, 5);
    return { B, outline };
  }

  function drawWorld(ctx, st) {
    const t = st.t ?? 0, swim = st.swim ?? 0, face = st.face || Cast.EXPR.neutral;
    const ab = abdomen(t, swim), B = ab.B;
    const tailY = (B[6].top + B[6].bot) / 2;
    const fanOpen = 0.7 + 0.3 * (st.tail ?? 1) + Motion.wander(t, 0.6, 2) * 0.05;

    // far raptorial arm (only its club peeks out behind the near one) and far legs
    drawArm(ctx, st, -1);
    for (let i = 0; i < 3; i++) leg(ctx, 10 + i * 34, 44, t, i + 4, true);

    // tail fan: uropods and telson
    const tx = B[6].x - 30, ty = tailY + 2;
    for (const side of [-1, 1]) {
      const ang = side * (0.55 * fanOpen) + Math.PI;
      const blade = Ink.xform(Ink.smooth([[0, -16], [70, -26], [118, 0], [70, 24], [0, 16]], true, 6), tx + 20, ty, 1, ang, 1);
      Ink.sticker(ctx, blade, { fill: PAL.tail, line: '#13235e', lineW: 5, seed: 60 + side, light: 0.35 });
      const tip = Ink.xform(Ink.ell(98, 0, 20, 14, 18), tx + 20, ty, 1, ang, 1);
      Ink.sticker(ctx, tip, { fill: PAL.tailTip, line: '#7a3a00', lineW: 4, seed: 62 + side, wob: 0.4 });
    }
    Ink.sticker(ctx, Ink.smooth([[tx + 34, ty - 30], [tx - 30, ty - 26], [tx - 52, ty], [tx - 30, ty + 26], [tx + 34, ty + 30]], true, 6),
      { fill: PAL.body, line: PAL.bodyLine, lineW: 5, seed: 64 });
    for (const [dx, dy] of [[-16, -10], [-24, 8], [4, 0]]) { ctx.beginPath(); ctx.arc(tx + dx, ty + dy, 5, 0, Math.PI * 2); ctx.fillStyle = '#ff5a8a'; ctx.fill(); }

    // swimmerets under the abdomen
    for (let k = 0; k < 5; k++) {
      const ph = Math.sin(t * (swim > 0.1 ? 14 : 3) - k * 0.9);
      const bx = (B[k].x + B[k + 1].x) / 2, by = (B[k].bot + B[k + 1].bot) / 2 - 2;
      const pts = Ink.smooth([[bx + 8, by], [bx + 2 + ph * 8, by + 22], [bx - 6 + ph * 14, by + 40]], false, 5);
      Ink.stroke(ctx, pts, { w: 16, c: PAL.legLine, j: 0 }); Ink.stroke(ctx, pts, { w: 10, c: PAL.leg, j: 0 });
    }
    // abdomen: one body, then the plate edges (a light rim behind each boundary and a dark seam)
    Ink.sticker(ctx, ab.outline, { fill: PAL.body, line: PAL.bodyLine, lineW: 6, seed: 70, shade: -0.25, shadeSize: 0.12, light: 0.3 });
    ctx.save(); Ink.trace(ctx, ab.outline); ctx.clip();
    for (let k = 1; k <= 6; k++) {
      const q = B[k], arc = Ink.smooth([[q.x + 8, q.top - 10], [q.x - 4, (q.top + q.bot) / 2], [q.x + 6, q.bot + 10]], false, 6);
      Ink.stroke(ctx, arc.map(([x, y]) => [x + 9, y]), { w: 12, c: PAL.bodyTop, a: 0.75, j: 0, taper: false });
      Ink.stroke(ctx, arc, { w: 5, c: PAL.bodyLine, j: 0.3, seed: 75 + k, taperLen: 30 });
      if (k < 6) { const mx = (q.x + B[k - 1].x) / 2, my = (q.top + B[k - 1].top) / 2 + 8; ctx.fillStyle = Ink.alpha(PAL.bodyTop, 0.65); ctx.beginPath(); ctx.ellipse(mx + 4, my + 6, 16, 7, 0, 0, Math.PI * 2); ctx.fill(); }
      const sx = (q.x + B[k - 1].x) / 2, sy = (q.top + q.bot) / 2 + 14;
      ctx.beginPath(); ctx.arc(sx, sy, 5.5, 0, Math.PI * 2); ctx.fillStyle = '#ff6a4d'; ctx.fill();
    }
    ctx.restore();
    // head shield with leopard spots
    Ink.sticker(ctx, CARAPACE, { fill: PAL.body, line: PAL.bodyLine, lineW: 6, seed: 80, shade: -0.22, light: 0.3 });
    ctx.save(); Ink.trace(ctx, CARAPACE); ctx.clip();
    ctx.fillStyle = Ink.alpha(PAL.bodyTop, 0.75);
    ctx.beginPath(); ctx.ellipse(30, -56, 110, 20, -0.05, 0, Math.PI * 2); ctx.fill();
    for (const [sx, sy, sr] of [[64, -30, 6], [98, -8, 5], [124, -36, 5.5], [72, 14, 4.5], [140, 2, 4], [38, -4, 4.5], [104, 24, 4]]) {
      ctx.beginPath(); ctx.arc(sx, sy, sr + 2.5, 0, Math.PI * 2); ctx.fillStyle = '#e8f7a0'; ctx.fill();
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fillStyle = PAL.spot; ctx.fill();
    }
    ctx.restore();
    // a small mouth on the front of the head, so the face can smirk and grit
    Cast.mouth(ctx, 140, -24, 30, face.mouth === 'grin' ? 'grin' : face.mouth, face.open ?? 0, { line: PAL.bodyLine, lineW: 4.5, inside: '#3b1424' });
    // near walking legs
    for (let i = 0; i < 3; i++) leg(ctx, 0 + i * 34, 46, t, i, false);
    // near raptorial arm
    drawArm(ctx, st, 1);
    // antennal scales (orange paddles)
    for (const [k, dy, a] of [[0, -8, -0.42], [1, 0, -0.16]]) {
      const wv = Motion.wander(t, 0.5, 10 + k) * 0.06;
      const pad = Ink.xform(Ink.smooth([[0, -10], [50, -24], [96, -12], [104, 6], [60, 14], [0, 8]], true, 6), 156, dy - 30, 0.95, a + wv, 1);
      Ink.sticker(ctx, pad, { fill: k ? PAL.scale : Ink.shade(PAL.scale, -0.15), line: PAL.scaleEdge, lineW: 5, seed: 90 + k, light: 0.3 });
    }
    // eyes on stalks
    drawEyes(ctx, st, face);
    // antennules: two long feelers that sway, each ending in a small fork
    for (let i = 0; i < 2; i++) {
      const base = [158 + i * 6, -56];
      const pts = [];
      for (let j = 0; j <= 10; j++) {
        const u = j / 10, w = Motion.wander(t + i * 0.4, 0.5, 20 + i) * 34 * u * u;
        pts.push([base[0] + u * (190 + i * 50) + w * 0.3, base[1] - u * (120 + i * 60) - Math.sin(u * 3.1) * (40 - i * 10) + w]);
      }
      const sm = Ink.smooth(pts, false, 4);
      Ink.stroke(ctx, sm, { w: 9, c: PAL.legLine, j: 0, taperLen: 120 });
      Ink.stroke(ctx, sm, { w: 5, c: PAL.leg, j: 0, taperLen: 120 });
      const tip = pts[7];
      const fork = Ink.smooth([tip, [tip[0] + 50, tip[1] + 20 + i * 10], [tip[0] + 96, tip[1] + 16 + i * 20]], false, 4);
      Ink.stroke(ctx, fork, { w: 4, c: PAL.leg, j: 0, taperLen: 60 });
    }
  }

  function leg(ctx, x, y, t, i, far) {
    const k = Math.sin(t * 2.2 + i * 1.3) * 3;
    const pts = [[x, y], [x + 14, y + 26 + k], [x + 4, y + 58]];
    const c = far ? Ink.shade(PAL.leg, -0.3) : PAL.leg;
    Ink.stroke(ctx, pts, { w: 15, c: PAL.legLine, taper: false, j: 0 });
    Ink.stroke(ctx, pts, { w: 9, c, taper: false, j: 0 });
  }

  // side 1: near arm, side -1: far arm (behind, darker, offset). Smear stretches the forearm along the strike.
  function drawArm(ctx, st, side) {
    const p = st.arm ?? 0;
    const { E, C, a } = armPoints(side > 0 ? p : Math.min(p, 0.15) * 0.6);
    const off = side > 0 ? [0, 0] : [-12, -5];
    const dark = side > 0 ? 0 : -0.3;
    const S0 = [S[0] + off[0], S[1] + off[1]], E0 = [E[0] + off[0], E[1] + off[1]], C0 = [C[0] + off[0], C[1] + off[1]];
    const armCol = Ink.shade(PAL.arm, dark), clubCol = Ink.shade(PAL.club, dark);
    // merus: a thick tapering segment
    const seg = (A, B, w0, w1, col, seed) => {
      const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L;
      const pts = Ink.smooth([[A[0] + nx * w0, A[1] + ny * w0], [(A[0] + B[0]) / 2 + nx * w0 * 1.1, (A[1] + B[1]) / 2 + ny * w0 * 1.1], [B[0] + nx * w1, B[1] + ny * w1],
        [B[0] + dx / L * w1, B[1] + dy / L * w1], [B[0] - nx * w1, B[1] - ny * w1], [(A[0] + B[0]) / 2 - nx * w0 * 0.9, (A[1] + B[1]) / 2 - ny * w0 * 0.9], [A[0] - nx * w0, A[1] - ny * w0], [A[0] - dx / L * w0, A[1] - dy / L * w0]], true, 5);
      Ink.sticker(ctx, pts, { fill: col, line: PAL.armLine, lineW: 5, seed, light: 0.3, shade: -0.2 });
      return pts;
    };
    const merus = seg(S0, E0, 17, 14, armCol, 100 + side);
    if (side > 0) { // leopard spots on the merus
      ctx.save(); Ink.trace(ctx, merus); ctx.clip();
      for (const u of [0.3, 0.55, 0.8]) { const x = Ink.lerp(S0[0], E0[0], u), y = Ink.lerp(S0[1], E0[1], u); ctx.beginPath(); ctx.arc(x + 5, y, 5, 0, Math.PI * 2); ctx.fillStyle = PAL.spot; ctx.fill(); }
      ctx.restore();
    }
    // forearm with smear
    const smear = side > 0 ? (st.smear ?? 0) : 0;
    if (smear > 0) {
      // ghost arcs along the swing
      for (let k = 1; k <= 4; k++) {
        const q = armPoints(Math.max(-0.4, p - k * 0.18 * smear));
        const Cg = q.C;
        ctx.save(); ctx.globalAlpha *= 0.22 * (1 - k / 5);
        ctx.beginPath(); ctx.arc(Cg[0], Cg[1], 34, 0, Math.PI * 2); ctx.fillStyle = PAL.clubFace; ctx.fill(); ctx.restore();
      }
      const arc = [];
      for (let k = 0; k <= 10; k++) { const q = armPoints(p - (1 - k / 10) * 0.9 * smear); arc.push([q.C[0] + 26, q.C[1]]); }
      for (const [dw, aa] of [[0, 0.9], [-22, 0.6], [22, 0.6]]) Ink.stroke(ctx, arc.map(([x, y]) => [x, y + dw]), { w: 10, c: '#ffffff', a: aa, taperLen: 60, j: 0 });
    }
    seg(E0, C0, 14, 12, Ink.shade(armCol, 0.12), 110 + side);
    ctx.beginPath(); ctx.arc(E0[0], E0[1], 11, 0, Math.PI * 2); ctx.fillStyle = Ink.shade(armCol, -0.15); ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = PAL.armLine; ctx.stroke();
    // the dactyl spike tucked along the forearm
    const fdx = Math.cos(a.f), fdy = Math.sin(a.f), nx = -fdy, ny = fdx;
    const spike = [[C0[0] + nx * 10, C0[1] + ny * 10], [C0[0] - fdx * 50 + nx * 26, C0[1] - fdy * 50 + ny * 26], [C0[0] - fdx * 92 + nx * 22, C0[1] - fdy * 92 + ny * 22]];
    Ink.stroke(ctx, Ink.smooth(spike, false, 6), { w: 14, c: PAL.armLine, j: 0, taperLen: 40 });
    Ink.stroke(ctx, Ink.smooth(spike, false, 6), { w: 8, c: Ink.shade(clubCol, 0.25), j: 0, taperLen: 40 });
    // the club: a round knob with a pale striking face toward the front
    const kx = C0[0] + fdx * 14, ky = C0[1] + fdy * 14;
    Ink.sticker(ctx, Ink.ell(kx, ky, 34, 31, 30), { fill: clubCol, line: PAL.armLine, lineW: 5.5, seed: 120 + side, light: 0.35, shade: -0.22 });
    ctx.save(); Ink.trace(ctx, Ink.ell(kx, ky, 34, 31, 30)); ctx.clip();
    ctx.beginPath(); ctx.ellipse(kx + fdx * 24, ky + fdy * 24, 22, 30, a.f, 0, Math.PI * 2); ctx.fillStyle = side > 0 ? PAL.clubFace : Ink.shade(PAL.clubFace, -0.3); ctx.fill();
    ctx.restore();
    if (side > 0) { ctx.beginPath(); ctx.arc(kx - 10, ky - 10, 7, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fill(); }
  }

  function drawEyes(ctx, st, face) {
    const t = st.t ?? 0;
    const look = st.look || [0.3, 0.1];
    const lid = Math.max(face.lid ?? 0, st.blink ?? 0);
    const eyes = [
      { base: [104, -60], c: [136, -140], r: 42, far: true },
      { base: [128, -60], c: [192, -150], r: 50, far: false },
    ];
    for (const e of eyes) {
      const bob = Motion.wander(t, 0.4, e.far ? 31 : 32) * 4;
      const cx = e.c[0], cy = e.c[1] + bob;
      // stalk
      const stalk = Ink.smooth([e.base, [(e.base[0] + cx) / 2 + 4, (e.base[1] + cy) / 2 + 8], [cx - 4, cy + e.r * 0.7]], false, 6);
      Ink.stroke(ctx, stalk, { w: 30, c: PAL.bodyLine, taper: false, j: 0 });
      Ink.stroke(ctx, stalk, { w: 22, c: e.far ? Ink.shade(PAL.stalk, -0.2) : PAL.stalk, taper: false, j: 0 });
      // eyeball: mint dome with the mid-band, then the cartoon eye on top
      ctx.save();
      ctx.beginPath(); ctx.ellipse(cx, cy, e.r, e.r * 1.08, 0, 0, Math.PI * 2);
      ctx.fillStyle = e.far ? Ink.shade(PAL.sclera, -0.12) : PAL.sclera; ctx.fill();
      ctx.clip();
      ctx.fillStyle = Ink.alpha('#9fe8d4', 0.55);
      ctx.fillRect(cx - e.r, cy - 5, e.r * 2, 10);
      ctx.restore();
      Cast.eye(ctx, cx, cy, e.r, {
        look, lid, tilt: face.tilt, lower: face.lower, pupil: (face.pupil ?? 0.5) * 1.05, side: 1, sclera: 'rgba(0,0,0,0)',
        iris: PAL.iris, skin: e.far ? Ink.shade(PAL.stalk, -0.2) : PAL.stalk, line: PAL.bodyLine, lineW: 5.5, ry: 1.08, spiral: face.spiral,
      });
      // a tiny brow ridge for expressions (on the near eye only)
      if (!e.far && face.brow) Cast.brow(ctx, cx, cy - 6, e.r * 0.85, face.brow[0], face.brow[1] * 0.8, 1, { color: PAL.bodyLine });
    }
  }

  // ---------- blueprint look: the same outlines as white linework ----------
  function drawBlueprint(ctx, st) {
    const t = st.t ?? 0, swim = st.swim ?? 0, p = st.prog ?? 1;
    const L = (pts, w = 4.5, c = PAL.bpLine, seed = 1, a = 1, closed = true) => Ink.stroke(ctx, pts, { w, c, closed, j: 0.8, seed, p, a });
    const ab = abdomen(t, swim), B = ab.B;
    L(ab.outline, 4.5, PAL.bpLine, 200);
    for (let k = 1; k <= 6; k++) L([[B[k].x + 8, B[k].top + 2], [B[k].x - 4, (B[k].top + B[k].bot) / 2], [B[k].x + 6, B[k].bot - 2]], 3, PAL.bpLine, 201 + k, 0.8, false);
    const tx = B[6].x - 30, ty = (B[6].top + B[6].bot) / 2 + 2;
    for (const side of [-1, 1]) L(Ink.xform(Ink.smooth([[0, -16], [70, -26], [118, 0], [70, 24], [0, 16]], true, 6), tx + 20, ty, 1, side * 0.6 + Math.PI, 1), 3.5, PAL.bpLine, 210 + side);
    L(CARAPACE, 5, PAL.bpLine, 220);
    // construction lines: centre line and dimension ticks
    Ink.stroke(ctx, [[-430, 0], [260, 0]], { w: 2, c: PAL.bpFaint, j: 0.3, p, taper: false });
    for (let i = 0; i < 3; i++) L([[0 + i * 34, 46], [14 + i * 34, 72], [4 + i * 34, 104]], 3.5, PAL.bpLine, 230 + i, 1, false);
    const { E, C, a } = armPoints(st.arm ?? 0);
    L([S, E], 5, PAL.bpCyan, 240, 1, false);
    L([E, C], 5, PAL.bpCyan, 241, 1, false);
    L(Ink.ell(C[0] + Math.cos(a.f) * 14, C[1] + Math.sin(a.f) * 14, 34, 31, 30), 5, PAL.bpCyan, 242);
    for (const [cx, cy, r] of [[136, -140, 42], [192, -150, 50]]) { L(Ink.ell(cx, cy, r, r * 1.08, 30), 4, PAL.bpLine, 250 + r); L([[cx - r, cy], [cx + r, cy]], 2, PAL.bpFaint, 260 + r, 1, false); }
    for (let i = 0; i < 2; i++) L(Ink.smooth([[150, -48], [230 + i * 30, -140 - i * 40], [300 + i * 30, -200 - i * 40]], false, 5), 3, PAL.bpLine, 270 + i, 0.9, false);
    for (const [k, a2] of [[0, -0.42], [1, -0.16]]) L(Ink.xform(Ink.smooth([[0, -10], [50, -24], [96, -12], [104, 6], [60, 14], [0, 8]], true, 6), 156, -30 - (k ? 0 : 8), 0.95, a2, 1), 3.5, PAL.bpLine, 280 + k);
    // joints as small circles, like a drafting diagram
    for (const J of [S, E]) { ctx.beginPath(); ctx.arc(J[0], J[1], 9, 0, Math.PI * 2); ctx.fillStyle = PAL.bp; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = PAL.bpOrange; ctx.globalAlpha = p; ctx.stroke(); ctx.globalAlpha = 1; }
  }

  function draw(ctx, st) {
    ctx.save();
    ctx.translate(st.x, st.y + (st.bob ?? 0));
    ctx.rotate(st.rot ?? 0);
    const s = st.s ?? 1;
    const sq = st.squash ?? 0;
    ctx.scale(s * (st.flip ?? 1) * (1 + sq * 0.6), s * (1 - sq));
    if (st.mode === 'blueprint') drawBlueprint(ctx, st); else drawWorld(ctx, st);
    ctx.restore();
  }

  return { draw, armPoints, clubWorld, local, S };
})();
