// Swiss geometric: a modular grid, primary shapes in red, blue, yellow and black on off-white, flush-left heavy
// type. The shapes are the motion: one outline morphs circle to square to triangle on snappy springs, others slide on
// the grid and stop on its lines.
'use strict';
canvasScene('swiss', (ctx, t) => {
  const P = { ground: '#f2efe8', black: '#141414', red: '#e2231a', blue: '#1f4fbf', yellow: '#f6c21c', rule: '#d6d0c4' };
  ctx.fillStyle = P.ground; ctx.fillRect(0, 0, W, H);
  const m = 70 * U, cols = pick(12, 6), gw = (W - 2 * m) / cols, rows = Math.round((H - 2 * m) / gw), gh = (H - 2 * m) / rows;
  ctx.strokeStyle = P.rule; ctx.lineWidth = 1.5 * U; ctx.beginPath();
  for (let i = 0; i <= cols; i++) { ctx.moveTo(m + i * gw, m); ctx.lineTo(m + i * gw, H - m); }
  for (let j = 0; j <= rows; j++) { ctx.moveTo(m, m + j * gh); ctx.lineTo(W - m, m + j * gh); }
  ctx.stroke();
  const gx = i => m + i * gw, gyy = j => m + j * gh;
  // a black bar and a blue block slide along grid lines and stop on them
  const k1 = Motion.spring(t - 0.1, 'snappy'), k2 = Motion.spring(t - 0.3, 'snappy');
  ctx.fillStyle = P.black; ctx.fillRect(gx(0), gyy(2), (gx(6) - gx(0)) * k1, gh * 0.35);
  ctx.fillStyle = P.blue; ctx.fillRect(gx(pick(9, 4)), Motion.lerp(H, gyy(rows - pick(4, 6)), k2), gw * 2, gh * pick(3, 3));
  // the morph: circle -> square -> triangle, each change on a snappy spring
  const cx = gx(pick(7, 3)), cy = gyy(Math.round(rows * pick(0.5, 0.48))), r = gw * pick(1.5, 1.6);
  const shapes = [Ink.ell(cx, cy, r, r, 96), Ink.rrect(cx - r, cy - r, r * 2, r * 2, 0), Ink.ngon(cx, cy + r * 0.2, r * 1.25, 3)];
  const ph = Motion.track(t, [[0, 0], [1.0, 1], [1.9, 2]], 'snappy');
  const i = Math.min(1, Math.floor(ph)), f = Math.min(1, Math.max(0, ph - i));
  const outline = Ink.morph(shapes[i], shapes[i + 1], f, 160);
  Ink.trace(ctx, outline); ctx.fillStyle = [P.red, P.yellow, P.red][Math.round(ph)] ?? P.red; ctx.fill();
  // the type: heavy, flush left on the grid, one word per beat
  const word = ['form', 'follows', 'function'];
  ctx.fillStyle = P.black; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  word.forEach((w, n) => {
    const a = Motion.ev(t, 0.4 + n * 0.35, 0.25, Motion.E.out); if (a <= 0) return;
    ctx.save(); ctx.beginPath(); ctx.rect(gx(0), gyy(rows - 3 + n * 0.75) - gh * 0.75, W, gh * 0.75); ctx.clip();
    ctx.font = `800 ${gh * 0.62}px Inter, 'Helvetica Neue', Arial, sans-serif`;
    ctx.fillText(w, gx(0), gyy(rows - 3 + n * 0.75) + (1 - a) * gh * 0.7 - gh * 0.08);
    ctx.restore();
  });
  // the look's name in the same type, top left
  ctx.font = `800 ${46 * U}px Inter, 'Helvetica Neue', Arial, sans-serif`; ctx.fillStyle = P.black;
  ctx.fillText('Swiss geometric', gx(0), gyy(1) - 16 * U);
});
