// Draws traced art defined the way the pixel-art tool writes it (Pixel.define with base64 palette indices) and
// reads the pixels back: every cell is a solid block of its palette colour at art.cell * scale pixels, transparent
// cells leave the frame as it was, positions land on whole pixels, flip mirrors, and an unknown name says how to
// make it.
'use strict';

window.probe = () => {
  const palette = ['#102030', '#e0a040', '#40c0e0'];
  // 3 x 2 cells: row 0 = 0 1 2, row 1 = 1 transparent 0
  const cells = [0, 1, 2, 1, 255, 0];
  Pixel.define('probe-art', { cols: 3, rows: 2, cell: 4, palette, data: btoa(String.fromCharCode(...cells)) });
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const W = 60, H = 40;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const check = (box, flip) => {
    let wrong = 0, blocks = 0;
    const d = ctx.getImageData(0, 0, W, H).data;
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
      const k = cells[r * 3 + (flip ? 2 - c : c)];
      const want = k === 255 ? [255, 255, 255] : hex(palette[k]);
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const i = ((box.y + r * 8 + y) * W + box.x + c * 8 + x) * 4;
        if (d[i] !== want[0] || d[i + 1] !== want[1] || d[i + 2] !== want[2]) wrong++;
      }
      blocks++;
    }
    return { wrong, blocks };
  };
  const reset = () => { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); };
  reset();
  const box = Pixel.place(ctx, 'probe-art', 5.4, 7.6, { scale: 2 });
  const plain = check(box, false);
  reset();
  const fbox = Pixel.place(ctx, 'probe-art', 20, 10, { scale: 2, flip: true });
  const flipped = check(fbox, true);
  let missing = '';
  try { Pixel.art('nope'); } catch (e) { missing = String(e.message); }
  const a = Pixel.art('probe-art');
  return { box, plainWrong: plain.wrong, flipWrong: flipped.wrong, blocks: plain.blocks, artCols: a.cols,
    artCell: a.cell, missing };
};
