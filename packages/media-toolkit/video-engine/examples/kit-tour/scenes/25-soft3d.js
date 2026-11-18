// Soft 3D render: a clay-like character and props built from shaded spheres and capsules under one key light, with
// contact shadows where things touch, a blurred background shelf for depth of field, a key-light falloff and a
// slow push-in. The 2-D way to approach a rendered 3-D cartoon.
'use strict';
canvasScene('soft3d', (ctx, t) => {
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#f3e3d3'); bg.addColorStop(0.62, '#e9cdb5'); bg.addColorStop(0.63, '#d9b394'); bg.addColorStop(1, '#c79a7a');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const cam = Camera.create({ w: W, h: H, keys: [[0, W / 2, H / 2, 1], [0, W / 2, H * 0.52, 1.12, 3, Motion.E.inOut]] });
  const s = U * pick(1, 1.7), cx = W / 2, floor = H * pick(0.63, 0.6);
  // background props, out of focus
  cam.apply(ctx, t, 0.6);
  Solid.blurred(ctx, 7 * U, c => {
    Solid.slab(c, W * 0.04, floor - 300 * U, W * 0.36, 70 * U, 26 * U, '#b98a6a');
    Solid.sphere(c, W * 0.12, floor - 350 * U, 50 * U, '#7fb3a0');
    Solid.sphere(c, W * 0.86, floor - 220 * U, 80 * U, '#e8b04a');
  });
  cam.apply(ctx, t, 1);
  // a ball rolls in and stops against the character's foot
  const rk = Motion.ev(t, 0.2, 1.1, Motion.E.out), bx = Motion.lerp(W + 100 * s, cx + 230 * s, rk), br = 70 * s, by = floor + 150 * s - br;
  Solid.contact(ctx, bx, floor + 150 * s, br * 1.1, br * 0.3, 0.5);
  // the character: body capsule, head sphere, arm and leg capsules; a hop with squash on landing
  const hop = Math.max(0, Math.sin(Math.min(1, Math.max(0, (t - 1.4) / 0.5)) * Math.PI)) * 60 * s, land = Motion.land(t, 1.9, 0.14);
  const fy = floor + 150 * s;
  Solid.contact(ctx, cx, fy, 150 * s * (1 - hop / (240 * s)), 34 * s, 0.55);
  ctx.save(); ctx.translate(cx, fy); ctx.scale(land.sx, land.sy); ctx.translate(-cx, -fy - hop);
  const body = '#5d8fe0', skin = '#ffd0a8';
  for (const side of [-1, 1]) Solid.capsule(ctx, [cx + side * 40 * s, fy - 120 * s], [cx + side * 52 * s, fy - 22 * s], 26 * s, '#3d5ea8');
  Solid.capsule(ctx, [cx, fy - 260 * s], [cx, fy - 140 * s], [78 * s, 92 * s], body);
  const wave = Math.sin(t * 6) * 0.3 * Motion.ev(t, 2.0, 0.2);
  Solid.capsule(ctx, [cx - 82 * s, fy - 230 * s], [cx - 120 * s, fy - 140 * s], 22 * s, body);
  Solid.capsule(ctx, [cx + 82 * s, fy - 230 * s], [cx + 150 * s + Math.sin(wave) * 30 * s, fy - 320 * s - Math.cos(wave) * 20 * s], 22 * s, body);
  Solid.sphere(ctx, cx - 124 * s, fy - 132 * s, 26 * s, skin); Solid.sphere(ctx, cx + 156 * s + Math.sin(wave) * 30 * s, fy - 330 * s, 26 * s, skin);
  Solid.sphere(ctx, cx, fy - 370 * s, 110 * s, skin);
  for (const side of [-1, 1]) Cast.eye(ctx, cx + side * 38 * s, fy - 385 * s, 24 * s, { look: [Motion.lerp(0.6, 0.1, rk), 0.4], lid: Motion.blink(t, 6), skin, line: '#6a3d2a', lineW: 4 * s, side });
  Cast.mouth(ctx, cx, fy - 320 * s, 40 * s, t > 1.4 ? 'grin' : 'smile', 0.3, { line: '#6a3d2a' });
  ctx.restore();
  Solid.sphere(ctx, bx, by, br, '#e2483a');
  // a stripe on the ball turns with the roll
  ctx.save(); ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.clip();
  const roll = (bx - (W + 100 * s)) / br; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 14 * s; ctx.beginPath(); ctx.ellipse(bx + Math.cos(roll) * br * 0.3, by, br * Math.abs(Math.sin(roll)) * 0.4 + 4, br, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  Solid.vignette(ctx, W, H, { light: [0.3, 0.2], a: 0.3 });
  title(ctx, 'Soft 3D render', t, { color: '#3a2a20' });
});
