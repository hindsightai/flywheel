// Isometric: a little block of a town assembled on a true 2:1 grid. No lines, three tones per material by the cube
// rule, crisp edges, painter's order. Construction is the motion: the grid rules on, blocks rise into place one by
// one, then a van drives down the street.
'use strict';
canvasScene('isometric', (ctx, t) => {
  const P = { bg: '#1b2030', grid: '#333d57', road: '#2b3246', lawn: '#4f8f5a', brick: '#a9573a', plaster: '#c9bba0', roof: '#e0662c', glass: '#7fc8e8', tank: '#8fa3b8', van: '#ffc531' };
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H);
  const u = Math.min(W * 0.92 / 17, H * 0.8 / 13);  // the 8 x 8 lot and its tallest block fit the frame
  const I = Iso.create({ u, origin: [W / 2, H * pick(0.36, 0.4)] });
  // grid rules on first
  const g = Motion.ev(t, 0, 0.5);
  ctx.save(); ctx.globalAlpha = g; I.grid(ctx, -1, -1, 9, 9, P.grid, 1.5 * U); ctx.restore();
  // ground: lawn tiles and a road along x = 4
  I.tile(ctx, 0, 0, 8, 8, P.lawn);
  I.tile(ctx, 3.6, 0, 1.2, 8, P.road);
  for (let y = 0.4; y < 8; y += 1.2) I.tile(ctx, 4.15, y, 0.1, 0.5, '#d8d0b8', 0.001);
  // buildings rise in turn; each is drawn in painter's order (smaller x + y first)
  const items = [
    { x: 0.5, y: 0.5, dx: 2.4, dy: 2.4, dz: 3.2, c: P.brick, t0: 0.3 },
    { x: 0.5, y: 4.8, dx: 2.4, dy: 2.6, dz: 1.8, c: P.plaster, t0: 0.5 },
    { x: 5.3, y: 0.6, dx: 2.2, dy: 1.8, dz: 2.2, c: P.plaster, t0: 0.7 },
    { x: 5.4, y: 4.6, dx: 2.0, dy: 2.8, dz: 4.4, c: P.brick, t0: 0.9 },
    { x: 6.3, y: 3.0, r: 0.6, dz: 1.6, c: P.tank, t0: 1.1, cyl: true },
  ];
  // the van drives along the road (y grows toward the viewer)
  const vy = -1.5 + Motion.ev(t, 1.5, 1.4, Motion.E.inOut) * 9;
  const van = { x: 3.8, y: vy, z: 0 };
  const draw = [...items.map(it => ({ ...it, z: 0 })), { ...van, van: true }];
  for (const it of I.order(draw)) {
    if (it.van) { if (vy > -1.4 && vy < 8.5) { I.box(ctx, it.x, it.y, 0, 0.8, 1.4, 0.7, P.van); I.box(ctx, it.x, it.y + 1.0, 0.7, 0.8, 0.4, 0.3, P.glass); } continue; }
    const k = Motion.spring(t - it.t0, 'default'), h = Math.max(0.01, it.dz * k);
    if (it.cyl) { if (k > 0.01) I.cylinder(ctx, it.x, it.y, 0, it.r, h, it.c); continue; }
    I.box(ctx, it.x, it.y, 0, it.dx, it.dy, h, it.c);
    if (k > 0.98) {
      // windows on the two visible faces, a roof slab
      for (let z = 0.5; z < it.dz - 0.4; z += 0.9) {
        for (let q = 0.35; q < it.dy - 0.3; q += 0.8) I.poly(ctx, [[it.x + it.dx, it.y + q, z], [it.x + it.dx, it.y + q + 0.4, z], [it.x + it.dx, it.y + q + 0.4, z + 0.5], [it.x + it.dx, it.y + q, z + 0.5]], Ink.shade(P.glass, -0.25));
        for (let q = 0.35; q < it.dx - 0.3; q += 0.8) I.poly(ctx, [[it.x + q, it.y + it.dy, z], [it.x + q + 0.4, it.y + it.dy, z], [it.x + q + 0.4, it.y + it.dy, z + 0.5], [it.x + q, it.y + it.dy, z + 0.5]], P.glass);
      }
      I.box(ctx, it.x + 0.2, it.y + 0.2, it.dz, it.dx - 0.4, it.dy - 0.4, 0.18, P.roof);
    }
  }
  title(ctx, 'Isometric', t, { color: '#e8eef5' });
});
