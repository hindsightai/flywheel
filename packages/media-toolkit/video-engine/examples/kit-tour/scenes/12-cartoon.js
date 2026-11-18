// Flat explainer cartoon (the Infographics Show and Simple History family): flat fills, one dark outline weight,
// simple people with dot eyes, a year card and a speech bubble. Limited animation: a walk in, a pose change, a
// reaction, while the camera keeps moving.
'use strict';
canvasScene('cartoon', (ctx, t) => {
  const P = { sky: '#9fd0e6', hill: '#8fbf6a', hill2: '#6fa255', ground: '#d8b47a', line: '#26211c', card: '#f4e6c4', red: '#c8483a' };
  const cam = Camera.create({ w: W, h: H, keys: [[0, W / 2, H / 2, 1], [0.1, W / 2 + 40 * U, H / 2 + 20 * U, 1.08, 2.6]] });
  ctx.fillStyle = P.sky; ctx.fillRect(0, 0, W, H);
  cam.apply(ctx, t, 0.5);
  const gy = H * pick(0.78, 0.68);
  const hill = (y, col, amp, f) => { const pts = [[-W, H * 2]]; for (let x = -W; x <= W * 2; x += 40) pts.push([x, y - amp * (0.6 + 0.4 * Math.sin(x * f))]); pts.push([W * 2, H * 2]); Ink.trace(ctx, pts); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 5 * U; ctx.strokeStyle = P.line; ctx.stroke(); };
  hill(gy - 120 * U, P.hill2, 90 * U, 0.004); hill(gy - 40 * U, P.hill, 60 * U, 0.007);
  cam.apply(ctx, t, 1);
  ctx.fillStyle = P.ground; ctx.fillRect(-W, gy, W * 3, H); ctx.lineWidth = 5 * U; ctx.strokeStyle = P.line; ctx.beginPath(); ctx.moveTo(-W, gy); ctx.lineTo(W * 2, gy); ctx.stroke();
  const s = U * pick(1.1, 1.6);
  // a legionary walks in and stops; a farmer reacts
  const arrive = 1.3, k = Motion.E.out(Motion.clamp(t / arrive));
  const xa = Motion.lerp(-W * 0.1, W * 0.36, k);
  const w = t < arrive ? Cast.walk(t, { speed: 2.2, stride: 0.42 }) : { legL: [0, 0], legR: [0, 0], armL: [0.1, 0.2], armR: [0.1, 0.2], bob: 0 };
  const wave = Motion.ev(t, arrive + 0.15, 0.25, Motion.E.back);
  Cast.figure(ctx, { x: xa, y: gy, s, ...w, armR: t > arrive ? [Motion.lerp(0.1, 2.7, wave), Motion.lerp(0.2, 0.5 * Math.sin(t * 14), wave)] : w.armR,
    skin: '#e9b48a', shirt: P.red, pants: '#5a4632', hair: '#9a9a9a', hairStyle: 'helmet', face: Cast.EXPR.happy, blink: Motion.blink(t, 3) });
  const shock = Motion.ev(t, arrive + 0.35, 0.15);
  Cast.figure(ctx, { x: W * 0.68, y: gy - 18 * U * Motion.wob(t, arrive + 0.35, 16, 6), s, flip: -1, skin: '#f0c69e', shirt: '#6f8f4a', pants: '#4b3b2a', hair: '#6b4423', hairStyle: 'short',
    face: shock > 0.5 ? Cast.EXPR.shocked : Cast.EXPR.neutral, look: [0.8, 0], blink: Motion.blink(t, 9), armL: [0.1 + 1.6 * shock, 0.6 * shock], armR: [0.1 + 1.2 * shock, 0.4 * shock], talk: 0 });
  Cast.bubble(ctx, W * 0.66, gy - 420 * s, 300 * U, 130 * U, W * 0.64, gy - 300 * s, Motion.ev(t, arrive + 0.5, 0.3), { line: P.line });
  Ink.letters(ctx, 'Taxes?!', W * 0.66, gy - 420 * s, { size: 64 * U, color: P.line, p: Motion.ev(t, arrive + 0.6, 0.3), pop: false });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // the year card slides in from the side and holds
  const yk = Motion.spring(t - 0.3, 'playful');
  const cw = 300 * U, ch = 120 * U, cx = Motion.lerp(-cw, 70 * U, yk), cy = H * 0.2;
  Ink.trace(ctx, Ink.rrect(cx, cy, cw, ch, 18 * U)); ctx.fillStyle = P.card; ctx.fill(); ctx.lineWidth = 6 * U; ctx.strokeStyle = P.line; ctx.stroke();
  Ink.letters(ctx, '27 BC', cx + cw / 2, cy + ch / 2, { size: 70 * U, color: P.line, pop: false, j: 0 });
  title(ctx, 'Flat explainer cartoon', t, { color: P.line });
});
