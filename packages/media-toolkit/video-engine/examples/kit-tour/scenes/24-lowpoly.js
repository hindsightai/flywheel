// Low-poly: triangle meshes projected through a pinhole camera, each facet flat-shaded by its normal against one low
// sun, warm light and cool shadow, hazed toward the sky with distance. A lake below a snowy ridge at dusk. The
// camera drifts, so every frame re-projects the meshes (never scale a rendered picture).
'use strict';
canvasScene('lowpoly', (ctx, t) => {
  const SKY = ['#262c5c', '#5b4f8a', '#d98f98', '#f6bf92'];
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  SKY.forEach((c, i) => sky.addColorStop(i / 3, c));
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  const a = -0.18 + t * 0.06;
  const cam = Poly.camera({ eye: [Math.sin(a) * 18, 3.2, 14 + Math.cos(a) * 4], target: [0, 2.6, -6], fov: pick(0.7, 1.15), w: W, h: H });
  // sun low over the ridge
  const [sx, sy] = cam.project([6, 6, -40]);
  ctx.fillStyle = '#ffe2b0'; ctx.beginPath(); ctx.arc(sx, sy, 60 * U, 0, Math.PI * 2); ctx.fill();
  const ridge = (x, z) => {
    const back = Math.max(0, Math.min(1, (-z - 6) / 10));       // rises toward the back
    const peaks = Math.max(0, Ink.noise2(x * 0.12 + 7, 3.3) * 1.2 + Math.sin(x * 0.18) * 0.4);
    return back * (3 + peaks * 9);
  };
  const lake = (x, z) => Math.max(0, 1 - Math.hypot(x / 9, (z - 2) / 6));
  const hf = (x, z) => {
    const ground = ridge(x, z) + (Ink.noise2(x * 0.35, z * 0.35) - 0.5) * 1.2 + 0.6;
    const l = lake(x, z);
    return l > 0.25 ? 0 : ground * (1 - l * 3) + 0;   // the lake bed is flat at 0
  };
  const R = Ink.rng(5);
  const col = (x, y, z) => {
    const jit = (R() - 0.5) * 0.12;                          // each facet a little different, as cut by hand
    const base = lake(x, z) > 0.25 ? '#4a6fa5' : y > 6.5 ? '#f2eef0' : y > 3.2 ? '#8a7f8f' : y > 1.2 ? '#4f7f4a' : '#7aa860';
    return Ink.shade(base, jit);
  };
  const land = Poly.terrain(26, 48, hf, col);
  const rocks = [Poly.icosphere(0.9, 1, { seed: 3, jitter: 0.25, color: '#9a8f86', center: [-4.5, 0.6, 6] }), Poly.icosphere(0.6, 1, { seed: 5, jitter: 0.3, color: '#8a8278', center: [-3.4, 0.4, 7] })];
  const trees = [[-7, 3], [-8.5, 0.5], [7.5, 1.5], [8.6, 4], [6.5, -2.5], [-6.5, -2]].map(([x, z], i) => {
    const y0 = hf(x, z), cone = Poly.prism(Ink.ngon(0, 0, 0.8, 6), 0, 0.01, i % 2 ? '#23463b' : '#2c5545');
    cone.v = cone.v.map((p, j) => (j >= 6 ? [0, 2.6, 0] : p));   // the top ring pulled to a point
    return Poly.place(cone, { at: [x, y0, z], rot: [0, i, 0] });
  });
  Poly.draw(ctx, cam, [land, ...rocks, ...trees], { sun: [-0.6, 0.35, -0.7], ambient: 0.45, fog: ['#d98f98', 18, 60] });
  title(ctx, 'Low-poly', t, { color: '#fff4e6' });
});
