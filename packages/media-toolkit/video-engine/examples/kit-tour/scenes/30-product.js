// Product and UI: a warm-white canvas, one accent colour, a real-looking control at a size that reads on a phone.
// A cursor clicks a button; the button becomes a card (a shape handoff, its contents arriving only when the box has
// nearly landed); the camera pushes in on the one detail that matters.
'use strict';
canvasScene('product', (ctx, t) => {
  const P = { canvas: '#f6f5f1', ink: '#1a1a1a', muted: '#6b6b6b', accent: '#ff5a1f', card: '#ffffff', line: '#e4e1d8', good: '#1e8e5a' };
  ctx.fillStyle = P.canvas; ctx.fillRect(0, 0, W, H);
  const cam = Camera.create({ w: W, h: H, keys: [[0, W / 2, H / 2, 1], [1.7, W / 2, H / 2 - 40 * U, 1.18, 0.8]] });
  cam.apply(ctx, t, 1);
  const s = U * pick(1, 1.45), cx = W / 2, cy = H / 2;
  const font = (wt, px) => `${wt} ${px}px Inter, 'Helvetica Neue', Arial, sans-serif`;
  // the button, pressed at 0.9 s, then morphing into a card
  const click = 0.9, press = Math.max(0, 1 - Math.abs(t - click) / 0.12) * 0.06;
  const m = Motion.spring(t - click - 0.1, 'default');
  const bw = 360 * s, bh = 96 * s, cw = Math.min(760 * s, W * 0.8 / 1.18), ch = 520 * s;
  const w = Motion.lerp(bw, cw, m), h = Motion.lerp(bh, ch, m), r = Motion.lerp(bh / 2, 28 * s, m);
  ctx.save(); ctx.translate(cx, cy); ctx.scale(1 - press, 1 - press);
  ctx.shadowColor = 'rgba(30,25,15,0.12)'; ctx.shadowBlur = 40 * s; ctx.shadowOffsetY = 14 * s;
  Ink.trace(ctx, Ink.rrect(-w / 2, -h / 2, w, h, r)); ctx.fillStyle = m < 0.5 ? P.accent : P.card; ctx.fill();
  ctx.shadowColor = 'transparent';
  if (m < 0.5) { ctx.fillStyle = '#ffffff'; ctx.font = font(700, 40 * s); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.globalAlpha = 1 - m * 2; ctx.fillText('Run check', 0, 0); ctx.globalAlpha = 1; }
  else { ctx.lineWidth = 2 * s; ctx.strokeStyle = P.line; ctx.stroke(); }
  // contents arrive only when the card has nearly landed, rising out of a mask line row by row
  const rows = [['Uptime', '99.98%'], ['Median latency', '41 ms'], ['Failed jobs', '0']];
  rows.forEach(([k, v], i) => {
    const a = Motion.ev(t, click + 0.55 + i * 0.12, 0.3); if (a <= 0 || m < 0.97) return;
    const y = -h / 2 + 120 * s + i * 120 * s;
    ctx.save(); ctx.beginPath(); ctx.rect(-w / 2, y - 50 * s, w, 80 * s); ctx.clip();
    const dy = (1 - a) * 60 * s;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = P.muted; ctx.font = font(500, 34 * s); ctx.fillText(k, -w / 2 + 50 * s, y + dy);
    ctx.textAlign = 'right'; ctx.fillStyle = i === 2 ? P.good : P.ink; ctx.font = font(800, 44 * s); ctx.fillText(v, w / 2 - 50 * s, y + dy);
    ctx.restore();
    if (i < 2) { ctx.fillStyle = P.line; ctx.fillRect(-w / 2 + 50 * s, y + 60 * s, (w - 100 * s) * a, 2 * s); }
  });
  ctx.restore();
  // the cursor travels in on an eased arc, clicks, and leaves
  const ck = Motion.ev(t, 0.1, 0.75, Motion.E.inOut), out = Motion.ev(t, click + 0.3, 0.6, Motion.E.in);
  const px = Motion.lerp(cx + 420 * s, cx + 60 * s, ck) + out * 500 * s, py = Motion.lerp(cy + 380 * s, cy + 20 * s, ck) + Math.sin(ck * Math.PI) * -60 * s + out * 300 * s;
  ctx.save(); ctx.translate(px, py); ctx.scale(s * (1 - press * 2), s * (1 - press * 2));
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 46); ctx.lineTo(12, 35); ctx.lineTo(22, 56); ctx.lineTo(30, 52); ctx.lineTo(20, 32); ctx.lineTo(36, 32); ctx.closePath();
  ctx.fillStyle = P.ink; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#ffffff'; ctx.stroke();
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = P.ink; ctx.font = font(800, 56 * U); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('Product and UI', W / 2, H * 0.12);
});
