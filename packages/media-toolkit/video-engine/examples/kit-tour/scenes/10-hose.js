// Rubber hose: an alarm clock bouncing to the beat in a 1930s kitchen. Greys only, one even ink line, noodle limbs
// that bow as the body dips, gloves and shoes, pie-cut eyes, everything held on twos, a film print over the top.
'use strict';
canvasScene('hose', (ctx, t) => {
  const G = { wall: '#cbc5b8', tile: '#e2ded3', floor: '#8a857b', body: '#7f7a71', face: '#f6f3ea', bell: '#5d5952' };
  const [wx, wy] = Hose.weave(t);
  ctx.translate(wx, wy);
  ctx.fillStyle = G.wall; ctx.fillRect(-10, -10, W + 20, H + 20);
  const gy = H * pick(0.78, 0.7);
  // checker floor in perspective-free bands, wainscot line
  ctx.fillStyle = G.floor; ctx.fillRect(-10, gy, W + 20, H);
  const tw = 90 * U;
  for (let r = 0; r < 6; r++) for (let c = -1; c < W / tw + 1; c++) if ((r + c) % 2 === 0) { ctx.fillStyle = G.tile; ctx.fillRect(c * tw + (r % 2) * 0, gy + r * tw * 0.5, tw, tw * 0.5); }
  ctx.fillStyle = Hose.INK; ctx.fillRect(-10, gy - 4 * U, W + 20, 8 * U);
  ctx.fillRect(-10, gy - 160 * U, W + 20, 5 * U);

  const s = U * pick(1.05, 1.55);
  const b = Hose.bounce(t, { bpm: 120, hop: 30 * s, squash: 0.12 });
  const lag = Hose.bounce(t - 2 / 24, { bpm: 120, hop: 30 * s });          // limbs follow two frames behind
  const cx = W / 2, R = 150 * s, hipY = gy - 150 * s - b.y;
  const cy = hipY - R * 0.8;
  // shadow under the feet, smaller while airborne
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(cx, gy + 6 * s, 150 * s * (1 - b.y / (200 * s)), 18 * s, 0, 0, Math.PI * 2); ctx.fill();
  // legs: noodles from the hips to planted shoes; they bow as the body dips
  for (const side of [-1, 1]) {
    const hip = [cx + side * 60 * s, hipY], foot = [cx + side * 120 * s, gy - 14 * s];
    Hose.limb(ctx, hip, foot, { len: 175 * s, w: 20 * s, side: side });
    Hose.shoe(ctx, foot[0] - (side < 0 ? 10 * s : -10 * s), foot[1], { s: s * 1.25, flip: side });
  }
  // body squashes about the hips
  ctx.save(); ctx.translate(cx, hipY); ctx.rotate(b.lean); ctx.scale(b.sx, b.sy); ctx.translate(-cx, -hipY);
  // arms behind the face, waving on the lagged beat
  for (const side of [-1, 1]) {
    const sh = [cx + side * R * 0.92, cy + R * 0.1];
    const swing = side * Math.sin(Math.PI * lag.phase) * (lag.beat % 2 ? 1 : -1);
    const hand = [cx + side * (R * 1.75), cy - R * 0.2 - 90 * s * swing];
    Hose.limb(ctx, sh, hand, { len: 190 * s, w: 18 * s, side: -side });
    Hose.glove(ctx, hand[0], hand[1], { s: s * 1.9, angle: side > 0 ? -0.5 - swing * 0.4 : Math.PI + 0.5 + swing * 0.4, flip: side > 0 ? 1 : -1, pose: 'open' });
  }
  // bells and hammer
  for (const side of [-1, 1]) {
    ctx.save(); ctx.translate(cx + side * R * 0.62, cy - R * 0.92); ctx.rotate(side * 0.5);
    ctx.beginPath(); ctx.arc(0, 0, R * 0.36, Math.PI, 0); ctx.closePath(); ctx.fillStyle = G.bell; ctx.fill(); ctx.lineWidth = 7 * s; ctx.strokeStyle = Hose.INK; ctx.stroke();
    ctx.restore();
  }
  ctx.lineWidth = 7 * s; ctx.strokeStyle = Hose.INK; ctx.lineCap = 'round';
  const ham = Math.sin(Hose.twos(t) * 40) * 0.5;
  ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx + Math.sin(ham) * R * 0.45, cy - R - Math.cos(ham) * R * 0.45); ctx.stroke();
  // case and face
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = G.body; ctx.fill(); ctx.lineWidth = 8 * s; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, 0, Math.PI * 2); ctx.fillStyle = G.face; ctx.fill(); ctx.lineWidth = 6 * s; ctx.stroke();
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; ctx.lineWidth = (i % 3 ? 4 : 8) * s; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * R * 0.66, cy + Math.sin(a) * R * 0.66); ctx.lineTo(cx + Math.cos(a) * R * 0.74, cy + Math.sin(a) * R * 0.74); ctx.stroke(); }
  // eyes look toward the beat, a wide grin with a tongue
  const look = [Math.sin(b.beat * 1.7) * 0.6, 0.1];
  for (const side of [-1, 1]) Hose.eye(ctx, cx + side * R * 0.24, cy - R * 0.18, R * 0.17, R * 0.27, { look, lw: 6 * s, lid: Motion.blink(Hose.twos(t), 4) });
  ctx.beginPath(); ctx.moveTo(cx - R * 0.38, cy + R * 0.2); ctx.quadraticCurveTo(cx, cy + R * 0.72, cx + R * 0.38, cy + R * 0.2); ctx.quadraticCurveTo(cx, cy + R * 0.36, cx - R * 0.38, cy + R * 0.2);
  ctx.fillStyle = Hose.INK; ctx.fill(); ctx.lineWidth = 6 * s; ctx.stroke();
  ctx.save(); ctx.clip(); ctx.beginPath(); ctx.ellipse(cx, cy + R * 0.5, R * 0.16, R * 0.1, 0, 0, Math.PI * 2); ctx.fillStyle = '#a9a39a'; ctx.fill(); ctx.restore();
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  title(ctx, 'Rubber hose', t, { color: Hose.INK });
  Hose.film(ctx, W, H, t, { grain: 0.18 });
});
