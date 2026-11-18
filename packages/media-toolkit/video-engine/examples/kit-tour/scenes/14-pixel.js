// Pixel art: a night street at one sixth of the frame size, every cell locked to a sixteen-colour palette and blown
// up 6x (8x in portrait) with no smoothing. A dithered sky, lit windows, a robot that walks in whole cells on held cels (10 a
// second), and the pixel font.
'use strict';
canvasScene('pixel', (ctx, t) => {
  const K = pick(6, 8), cols = Math.floor(W / K), rows = Math.floor(H / K);
  const px = Pixel.surface(cols, rows, Pixel.PALETTES.dusk), c = px.ctx, C = px.color;
  const tt = Pixel.step(t, 10);
  px.clear(0);
  const gy = Math.round(rows * pick(0.8, 0.72));
  Pixel.bands(c, 0, 0, cols, gy, [C(0), C(1), C(2), C(3), C(13)]);
  // stars that twinkle on the held cels
  const R = Ink.rng(4);
  for (let i = 0; i < 40; i++) { const x = Math.floor(R() * cols), y = Math.floor(R() * gy * 0.6), on = R() + Math.sin(tt * 3 + i) * 0.3 > 0.5; if (on) { c.fillStyle = C(i % 3 ? 15 : 5); c.fillRect(x, y, 1, 1); } }
  Pixel.disc(c, cols * 0.78, rows * 0.18, Math.round(Math.min(cols, rows) * 0.07), C(9));
  Pixel.disc(c, cols * 0.78 + 3, rows * 0.18 - 2, Math.round(Math.min(cols, rows) * 0.07) - 1, C(15));
  // skyline: buildings with window grids; windows switch on and off on a seeded schedule
  const RB = Ink.rng(11);
  let x = -4;
  while (x < cols) {
    const bw = 14 + Math.floor(RB() * 16), bh = Math.round(gy * (0.25 + RB() * 0.35)), col = RB() < 0.5 ? 1 : 2;
    c.fillStyle = C(col); c.fillRect(x, gy - bh, bw, bh);
    c.fillStyle = C(col + 1); c.fillRect(x, gy - bh, 1, bh);
    for (let wy = gy - bh + 3; wy < gy - 4; wy += 5) for (let wx = x + 3; wx < x + bw - 3; wx += 4) {
      const lit = Ink.noise2(wx * 0.7, wy * 0.9 + Math.floor(tt * 0.8)) > 0.5;
      c.fillStyle = lit ? C(10) : C(0); c.fillRect(wx, wy, 2, 3);
    }
    x += bw + 1;
  }
  // street
  c.fillStyle = C(1); c.fillRect(0, gy, cols, rows - gy);
  c.fillStyle = C(3); c.fillRect(0, gy, cols, 1);
  for (let sx = (Math.floor(tt * 10) * -2) % 12; sx < cols; sx += 12) { c.fillStyle = C(9); c.fillRect(sx, gy + 8, 6, 1); }
  // a street lamp with a dithered pool of light (a half tint is a checker of two palette colours, never alpha)
  const lx = Math.round(cols * 0.72);
  Pixel.dither(c, lx - 18, gy, 37, 6, C(1), C(11), (x, y) => 0.9 - Math.abs(x - lx) / 20);
  c.fillStyle = C(3); c.fillRect(lx, gy - 46, 2, 46); c.fillRect(lx - 4, gy - 48, 8, 3);
  c.fillStyle = C(10); c.fillRect(lx - 3, gy - 45, 6, 2);
  // a robot sprite: two walking poses swapped on the held cels, moving in whole cells
  const pose = Math.floor(tt * 10) % 2;
  const body = [
    '......aa......', '......bb......', '...bbbbbbbb...', '..bccccccccb..', '..bcddccddcb..', '..bcddccddcb..',
    '..bccccccccb..', '..bccbbbbccb..', '...bbbbbbbb...', '....beeeeb....', '..bbeeeeeebb..', '.beebffffbeeb.',
    '.beebffffbeeb.', '.bb.beeeeb.bb.', '....beeeeb....', '....bbbbbb....'];
  const legs = pose ? ['....b....b....', '...bb....bb...', '..bbb.....bb..'] : ['.....b..b.....', '....bb..bb....', '....bb..bb....'];
  const rx = Math.round(cols * 0.12 + tt * 14), ry = gy - body.length - legs.length;
  const map = { a: C(12), b: C(0), c: C(5), d: C(10), e: C(4), f: C(11) };
  Pixel.sprite(c, body.concat(legs), rx, ry, map);
  // the pixel font for the title, a box behind it
  const label = 'PIXEL ART', wl = label.length * 4 * 2 + 6;
  c.fillStyle = C(0); c.fillRect(Math.round(cols / 2 - wl / 2), Math.round(rows * 0.1) - 3, wl, 16);
  Pixel.text(c, label, cols / 2, rows * 0.1, C(15), { scale: 2, align: 'center' });
  Pixel.text(c, 'LEVEL 1', cols / 2, rows * 0.1 + 18, C(10), { align: 'center' });
  px.present(ctx, (W - cols * K) / 2, (H - rows * K) / 2, K);
});
