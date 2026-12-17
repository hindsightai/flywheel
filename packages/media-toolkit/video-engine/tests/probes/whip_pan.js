// Runs Trans.whip in its default mode and in pan mode over two solid scenes and returns, for each p, the share of
// the frame left transparent (bare background). Pan mode keeps A and B side by side, so no frame should show the
// background (MEDAA-263: the default mode's middle frames were near-blank and made a luma pop).
'use strict';

window.probe = async () => {
  const W = 320, H = 180;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const drawA = g => { g.fillStyle = '#c04020'; g.fillRect(0, 0, W, H); };
  const drawB = g => { g.fillStyle = '#2040c0'; g.fillRect(0, 0, W, H); };
  const bare = () => {
    const d = ctx.getImageData(0, 0, W, H).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 128) n++;
    return n / (W * H);
  };
  const run = pan => {
    const out = [];
    for (let k = 0; k <= 20; k++) {
      const p = k / 20;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      const side = Trans.whip(ctx, p, W, H, drawA, drawB, { dir: 1, pan });
      out.push({ p, side, bare: bare() });
      if (pan && k === 10) save('pan-middle', c);
    }
    return out;
  };
  return { plain: run(false), pan: run(true) };
};
