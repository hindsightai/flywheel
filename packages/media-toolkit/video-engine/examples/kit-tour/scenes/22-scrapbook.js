// Scrapbook collage: torn cards with white fibrous edges dropped onto an aged album page, each lifting a soft shadow
// that shrinks as it lands, tape over the corners, ransom-note letters cut from different papers, a red pen circle
// and a rubber stamp. Paper moves; ink never moves once made.
'use strict';
canvasScene('scrapbook', (ctx, t) => {
  const P = { page: '#e8d6b2', sepia: '#2a2019', teal: '#4f8f8a', pink: '#d9a5a0', red: '#b8322a', navy: '#22335a', mustard: '#d6a13c' };
  Ink.paper(ctx, W, H, { color: P.page, seed: 7 });
  // foxing: a few rust blooms on the page
  const R = Ink.rng(3);
  for (let i = 0; i < 9; i++) { const x = R() * W, y = R() * H, r = (30 + R() * 90) * U; const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(164,101,42,0.16)'); g.addColorStop(1, 'rgba(164,101,42,0)'); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); }
  const s = U * pick(1, 1.35), cx = W / 2, cy = H * pick(0.55, 0.48);
  // a card drops in: eased, its lift (shadow size) settling from high to resting
  const drop = (t0, pts, fill, seed, rot, edge = 7) => {
    const k = Motion.ev(t, t0, 0.45, Motion.E.out); if (k <= 0) return 0;
    const lift = 3 + 22 * (1 - k) ** 2, b = Ink.bbox(pts);
    ctx.save(); ctx.translate(b.cx, b.cy); ctx.rotate(rot * (0.4 + 0.6 * k)); const sc = 1 + 0.12 * (1 - k); ctx.scale(sc, sc); ctx.translate(-b.cx, -b.cy - (1 - k) * 60 * U);
    Ink.piece(ctx, pts, { fill, edge: edge * s, lift: lift * s, seed });
    ctx.restore();
    return k;
  };
  drop(0.1, Ink.rrect(cx - 360 * s, cy - 380 * s, 460 * s, 330 * s, 4), P.teal, 1, -0.06);
  drop(0.35, Ink.rrect(cx - 60 * s, cy - 250 * s, 400 * s, 480 * s, 4), '#f4ead6', 2, 0.05, 5);
  drop(0.6, Ink.ell(cx - 180 * s, cy + 230 * s, 190 * s, 150 * s, 40), P.pink, 3, -0.1);
  // a drawing on the cream card: an engraved-style shell made of hatching, cut on after the card lands
  const shell = Ink.smooth([[cx + 140 * s, cy - 150 * s], [cx + 260 * s, cy - 60 * s], [cx + 250 * s, cy + 80 * s], [cx + 140 * s, cy + 140 * s], [cx + 30 * s, cy + 80 * s], [cx + 20 * s, cy - 60 * s]], true, 8);
  if (t > 0.85) {
    ctx.save(); ctx.translate(cx + 140 * s, cy); ctx.rotate(0.05); ctx.translate(-cx - 140 * s, -cy);
    Ink.stroke(ctx, shell, { w: 3 * s, c: P.sepia, j: 0.8, closed: true, p: Motion.ev(t, 0.85, 0.4), seed: 4 });
    ctx.save(); ctx.beginPath(); ctx.rect(cx, cy - 200 * s, 300 * s * Motion.ev(t, 1.1, 0.5), 400 * s); ctx.clip();
    Ink.hatch(ctx, shell, { angle: 1.2, gap: 7 * s, w: 1.6 * s, color: P.sepia, seed: 5, keep: (x, y) => x > cx + 120 * s || y > cy + 40 * s });
    ctx.restore(); ctx.restore();
  }
  // tape over two corners
  if (t > 0.6) Ink.tape(ctx, cx - 340 * s, cy - 380 * s, 150 * s, 44 * s, -0.7, { seed: 2 });
  if (t > 0.8) Ink.tape(ctx, cx + 320 * s, cy - 250 * s, 150 * s, 44 * s, 0.6, { seed: 5 });
  // ransom-note letters: each a scrap of different paper, struck down one at a time on a grid of beats
  const word = 'FOUND IT', cols = [P.navy, P.mustard, '#f4ead6', P.red, P.teal, '#f4ead6', P.navy, P.mustard];
  [...word].forEach((ch, i) => {
    if (ch === ' ') return;
    const k = Motion.ev(t, 1.2 + i * 0.09, 0.12, Motion.E.out); if (k <= 0) return;
    const x = cx - 300 * s + i * 82 * s, y = cy - 300 * s + Math.sin(i * 2.3) * 14 * s, sz = 74 * s, R2 = Ink.rng(i + 9);
    const bg = cols[i], fg = bg === '#f4ead6' || bg === P.mustard ? P.sepia : '#f4ead6';
    ctx.save(); ctx.translate(x, y); ctx.rotate((R2() - 0.5) * 0.3); ctx.scale(1 + 0.3 * (1 - k), 1 + 0.3 * (1 - k));
    Ink.piece(ctx, Ink.rrect(-sz * 0.45, -sz * 0.55, sz * 0.9, sz * 1.1, 2), { fill: bg, edge: 0, lift: 3 * s, seed: 20 + i });
    Ink.letters(ctx, ch, 0, 2 * s, { size: sz * (0.8 + R2() * 0.2), color: fg, font: i % 2 ? 'Fredoka' : 'Caveat Brush', weight: i % 2 ? 700 : 400, pop: false, j: 0 });
    ctx.restore();
  });
  // red pen circle around the drawing, then the stamp
  const ring = Ink.ell(cx + 140 * s, cy - 5 * s, 190 * s, 210 * s, 50, -1.2, -1.2 + Math.PI * 2.15);
  Ink.stroke(ctx, ring, { w: 6 * s, c: P.red, j: 3, p: Motion.ev(t, 2.0, 0.45, Motion.E.inOut), seed: 30 });
  const st = Motion.ev(t, 2.45, 0.08);
  if (st > 0) {
    ctx.save(); ctx.translate(cx - 170 * s, cy + 230 * s); ctx.rotate(-0.18); ctx.scale(1 + 0.4 * (1 - st), 1 + 0.4 * (1 - st));
    ctx.globalAlpha = 0.85 * st; ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = P.red; ctx.lineWidth = 7 * s; Ink.trace(ctx, Ink.wobble(Ink.rrect(-140 * s, -50 * s, 280 * s, 100 * s, 10 * s), 1.4, 6)); ctx.stroke();
    Ink.letters(ctx, 'VERIFIED', 0, 2 * s, { size: 60 * s, color: P.red, pop: false, j: 0.4 });
    ctx.restore();
  }
  title(ctx, 'Scrapbook collage', t, { color: P.sepia });
});
