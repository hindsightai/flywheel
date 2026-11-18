// A cute sea snail: a spiral shell on a soft body with eye stalks. The shell can crack (crack 0..1 draws the
// fracture lines) and burst into pieces (burst seconds since it broke). Facing left by default (toward the shrimp).
// State: x, y, s, t, face, look, blink, crack, burst, hit (0..1 squash), flip, sweat.
'use strict';
const Snail = (() => {
  const SHELL_C = [10, -70];
  function spiral(cx, cy, r0, turns = 2.6, n = 80) {
    const pts = [];
    for (let i = 0; i <= n; i++) { const u = i / n, a = -Math.PI / 2 + u * turns * Math.PI * 2, r = r0 * (1 - u * 0.86); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
    return pts;
  }
  const CRACKS = [
    [[-4, -138], [8, -110], [-6, -90], [12, -66], [2, -40]],
    [[8, -110], [36, -100], [52, -82]],
    [[-6, -90], [-34, -86], [-52, -70], [-66, -74]],
    [[12, -66], [40, -50], [62, -48]],
  ];
  function draw(ctx, st) {
    const t = st.t ?? 0, s = st.s ?? 1, face = st.face || Cast.EXPR.neutral;
    ctx.save();
    ctx.translate(st.x, st.y);
    const hit = st.hit ?? 0;
    ctx.scale(s * (st.flip ?? 1) * (1 + hit * 0.12), s * (1 - hit * 0.15));
    // body (foot) with eye stalks, facing left
    const breathe = Math.sin(t * 2.4) * 2;
    const foot = Ink.smooth([[-120, 0], [-104, -34], [-70, -46], [40, -40], [100, -24], [120, 0], [60, 8], [-60, 8]], true, 6);
    Ink.sticker(ctx, foot, { fill: PAL.snail, line: PAL.snailLine, lineW: 5, seed: 300, light: 0.35 });
    // eye stalks and eyes
    const eyes = [[-96, -44, -120, -118 + breathe], [-78, -46, -84, -126 + breathe]];
    eyes.forEach(([bx, by, ex, ey], i) => {
      Ink.stroke(ctx, Ink.smooth([[bx, by], [ex + 6, (by + ey) / 2], [ex, ey]], false, 5), { w: 16, c: PAL.snailLine, taper: false, j: 0 });
      Ink.stroke(ctx, Ink.smooth([[bx, by], [ex + 6, (by + ey) / 2], [ex, ey]], false, 5), { w: 10, c: PAL.snail, taper: false, j: 0 });
      Cast.eye(ctx, ex, ey, 19 - i * 2, { look: st.look || [-0.6, 0.1], lid: Math.max(face.lid ?? 0, st.blink ?? 0), tilt: face.tilt, lower: face.lower,
        pupil: face.pupil, skin: PAL.snail, line: PAL.snailLine, lineW: 4, side: -1 });
    });
    Cast.mouth(ctx, -108, -18, 24, face.mouth, face.open ?? 0, { line: PAL.snailLine, lineW: 3.5 });
    if ((face.sweat ?? 0) > 0 || st.sweat) Cast.sweat(ctx, -140, -100, 0.8, Math.max(face.sweat ?? 0, st.sweat ?? 0));
    // shell, or its pieces after it bursts
    const burst = st.burst ?? -1;
    if (burst < 0) shell(ctx, st.crack ?? 0);
    else pieces(ctx, burst);
    ctx.restore();
  }
  function shell(ctx, crack) {
    const [cx, cy] = SHELL_C;
    const out = Ink.ell(cx, cy, 82, 74, 40);
    Ink.sticker(ctx, out, { fill: PAL.shell, line: PAL.shellLine, lineW: 6, seed: 310, light: 0.35, shade: -0.2 });
    ctx.save(); Ink.trace(ctx, out); ctx.clip();
    Ink.stroke(ctx, spiral(cx + 4, cy + 2, 70), { w: 16, c: PAL.shellStripe, j: 0.5, seed: 311, taperLen: 60 });
    Ink.stroke(ctx, spiral(cx + 4, cy + 2, 70), { w: 6, c: PAL.shellLine, j: 0.5, seed: 312, taperLen: 60, a: 0.6 });
    ctx.restore();
    if (crack > 0) {
      CRACKS.forEach((c, i) => {
        const p = Motion.clamp(crack * 1.6 - i * 0.25);
        if (p > 0) Ink.stroke(ctx, c.map(([x, y]) => [x + cx - 10, y + cy + 70]), { w: 6, c: PAL.ink, p, j: 0.4, taper: true, seed: 330 + i });
      });
    }
  }
  function pieces(ctx, age) {
    const [cx, cy] = SHELL_C;
    const parts = [[-40, -40, -1.3, 0.9], [40, -40, 1.2, 1.1], [-30, 30, -0.9, 0.7], [40, 30, 1.0, 0.8]];
    parts.forEach(([dx, dy, vx, spin], i) => {
      const k = Math.min(age, 1.2);
      const x = cx + dx * 0.4 + vx * 260 * k, y = cy + dy * 0.4 - 260 * k + 420 * k * k;
      ctx.save(); ctx.translate(x, y); ctx.rotate(spin * k * 6);
      const piece = Ink.smooth([[-34, -26], [10, -38], [38, -6], [20, 30], [-30, 22]], true, 4);
      Ink.sticker(ctx, piece, { fill: PAL.shell, line: PAL.shellLine, lineW: 5, seed: 340 + i, light: 0.3 });
      Ink.stroke(ctx, [[-20, -6], [18, 4]], { w: 9, c: PAL.shellStripe, j: 0.4, seed: 350 + i });
      ctx.restore();
    });
  }
  return { draw, SHELL_C };
})();
