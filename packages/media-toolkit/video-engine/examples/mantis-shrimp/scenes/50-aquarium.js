// Beat 10's set: a living room with an aquarium on a stand. Drawn in screen-like world coordinates (1080 x 1920
// around the tank). Crack: radial and ring cracks from an impact point, drawn on over a fraction of a second.
'use strict';
const Tank = (() => {
  const T = { x: 150, y: 560, w: 780, h: 560 };   // tank glass rectangle
  let room = null;

  function build() {
    const cv = document.createElement('canvas'); cv.width = 1600; cv.height = 2400;
    const c = cv.getContext('2d');
    c.translate(260, 240);
    // wall with soft stripes
    c.fillStyle = PAL.wall; c.fillRect(-260, -240, 1600, 1700);
    for (let i = -4; i < 20; i++) { c.fillStyle = PAL.wallStripe; c.fillRect(i * 110, -240, 46, 1700); }
    c.save(); c.globalCompositeOperation = 'multiply'; c.globalAlpha = 0.3; c.fillStyle = c.createPattern(Ink.grainTile(), 'repeat'); c.fillRect(-260, -240, 1600, 1700); c.restore();
    // a framed picture of a snail (a little in-joke) and a lamp
    Ink.sticker(c, Ink.rrect(640, 120, 250, 200, 14), { fill: '#7a4a2c', line: '#3a2010', lineW: 6, seed: 5 });
    Ink.sticker(c, Ink.rrect(662, 142, 206, 156, 6), { fill: '#bfe9f0', line: '#3a2010', lineW: 4, seed: 6, shade: -0.08 });
    c.save(); c.translate(765, 250); c.scale(0.42, 0.42); Snail.draw(c, { x: 0, y: 0, s: 1, t: 0, flip: -1, face: Cast.EXPR.happy }); c.restore();
    // floor
    c.fillStyle = PAL.floor; c.fillRect(-260, 1460, 1600, 700);
    for (let i = 0; i < 9; i++) { c.fillStyle = Ink.shade(PAL.floor, -0.08); c.fillRect(-260, 1480 + i * 80, 1600, 6); }
    // stand
    Ink.sticker(c, Ink.rrect(110, 1140, 860, 360, 18), { fill: '#8a5a3c', line: '#3a2010', lineW: 7, seed: 7 });
    Ink.sticker(c, Ink.rrect(150, 1190, 370, 260, 12), { fill: '#9c6a48', line: '#3a2010', lineW: 5, seed: 8 });
    Ink.sticker(c, Ink.rrect(560, 1190, 370, 260, 12), { fill: '#9c6a48', line: '#3a2010', lineW: 5, seed: 9 });
    for (const x of [490, 600]) { c.beginPath(); c.arc(x, 1320, 12, 0, Math.PI * 2); c.fillStyle = '#ffd34a'; c.fill(); c.lineWidth = 4; c.strokeStyle = '#3a2010'; c.stroke(); }
    room = cv;
  }

  // Water, sand, plants and the frame of the tank; the occupant is drawn between back() and glass().
  function back(ctx, t) {
    ctx.drawImage(room, -260, -240);
    ctx.save();
    Ink.trace(ctx, Ink.rrect(T.x, T.y, T.w, T.h, 10)); ctx.clip();
    const g = ctx.createLinearGradient(0, T.y, 0, T.y + T.h);
    g.addColorStop(0, '#7fe0e4'); g.addColorStop(1, '#2aa3b8');
    ctx.fillStyle = g; ctx.fillRect(T.x, T.y, T.w, T.h);
    ctx.fillStyle = PAL.sand; ctx.beginPath(); ctx.moveTo(T.x, T.y + T.h - 70);
    for (let x = 0; x <= T.w; x += 40) ctx.lineTo(T.x + x, T.y + T.h - 70 + Math.sin(x * 0.02) * 10);
    ctx.lineTo(T.x + T.w, T.y + T.h); ctx.lineTo(T.x, T.y + T.h); ctx.closePath(); ctx.fill();
    Reef.seagrass(ctx, t, T.x + 90, T.y + T.h - 50, 5, 150, 4);
    Reef.seagrass(ctx, t, T.x + T.w - 110, T.y + T.h - 50, 6, 190, 7);
    Reef.bubbleStream(ctx, t, T.x + T.w - 60, T.y + T.h - 30, { rate: 2, seed: 3, size: 0.8, height: T.h - 40 });
    ctx.restore();
  }
  function glass(ctx, t) {
    ctx.save();
    // glass sheen
    ctx.globalAlpha = 0.35; ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(T.x + 60, T.y + 20); ctx.lineTo(T.x + 140, T.y + 20); ctx.lineTo(T.x + 40, T.y + T.h - 20); ctx.lineTo(T.x + 20, T.y + T.h - 20); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(T.x + 170, T.y + 20); ctx.lineTo(T.x + 200, T.y + 20); ctx.lineTo(T.x + 100, T.y + T.h - 20); ctx.lineTo(T.x + 70, T.y + T.h - 20); ctx.closePath(); ctx.fill();
    ctx.restore();
    // frame
    ctx.lineWidth = 22; ctx.strokeStyle = '#2a2f3a'; Ink.trace(ctx, Ink.rrect(T.x, T.y, T.w, T.h, 10)); ctx.stroke();
    ctx.lineWidth = 6; ctx.strokeStyle = '#5c6478'; Ink.trace(ctx, Ink.rrect(T.x + 4, T.y + 4, T.w - 8, T.h - 8, 8)); ctx.stroke();
    Ink.sticker(ctx, Ink.rrect(T.x - 20, T.y - 36, T.w + 40, 40, 10), { fill: '#3a4152', line: '#1a1d26', lineW: 6, seed: 12 });
  }

  // Deterministic crack pattern around (0, 0): radial cracks with jitter and branches, plus ring segments.
  const CRACK = (() => {
    const r = Ink.rng(77), rays = [], rings = [];
    for (let i = 0; i < 13; i++) {
      const a0 = i / 13 * Math.PI * 2 + r() * 0.3, len = 600 + r() * 900, pts = [[0, 0]];
      let a = a0, x = 0, y = 0;
      for (let k = 1; k <= 12; k++) { a += (r() - 0.5) * 0.35; x += Math.cos(a) * len / 12; y += Math.sin(a) * len / 12; pts.push([x, y]); }
      rays.push(pts);
      if (r() < 0.6) { const k = 3 + Math.floor(r() * 5), b = pts[k]; const ab = a0 + (r() < 0.5 ? 0.7 : -0.7); rays.push([b, [b[0] + Math.cos(ab) * 160, b[1] + Math.sin(ab) * 160], [b[0] + Math.cos(ab + 0.2) * 300, b[1] + Math.sin(ab + 0.2) * 300]]); }
    }
    for (const rad of [60, 150, 290]) for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2 + r(), span = 0.4 + r() * 0.3; rings.push(Ink.ell(0, 0, rad * (0.9 + r() * 0.2), rad * (0.9 + r() * 0.2), 8, a, a + span)); }
    return { rays, rings };
  })();
  // p: 0..1 how far the crack has spread; scale stretches it.
  function crack(ctx, x, y, p, scale = 1) {
    if (p <= 0) return;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    for (const [i, pts] of CRACK.rays.entries()) {
      const q = Motion.clamp(p * 1.3 - (i % 3) * 0.08);
      Ink.stroke(ctx, pts, { w: 9 / scale, c: 'rgba(20,30,40,0.55)', p: q, j: 0.6, seed: i, taperLen: 90 });
      Ink.stroke(ctx, pts.map(([a, b]) => [a - 2, b - 2]), { w: 5 / scale, c: '#ffffff', p: q, j: 0.6, seed: i, taperLen: 90 });
    }
    for (const [i, pts] of CRACK.rings.entries()) {
      const q = Motion.clamp(p * 2 - 0.3 - (i % 9) * 0.04);
      Ink.stroke(ctx, pts, { w: 4 / scale, c: '#ffffff', p: q, j: 0.6, seed: 50 + i, a: 0.9 });
    }
    ctx.restore();
  }

  return { build, back, glass, crack, T };
})();
