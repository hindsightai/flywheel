// Draws text with the kit and with plain canvas calls, and returns what engine/layout.js recorded for the frame:
// one item per hand-lettered word or label, a stroke and fill of the same text as one item, boxes through the
// context transform and the canvas's place on the page, and nothing from offscreen or invisible text.
'use strict';

window.probe = async () => {
  await document.fonts.ready;
  const c = document.createElement('canvas'); c.width = 800; c.height = 600;
  Object.assign(c.style, { position: 'absolute', left: '50px', top: '20px' });
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  Layout.enable();
  Layout.reset();

  Ink.letters(ctx, 'spring', 200, 100, { size: 60, font: 'sans-serif', stroke: 8 });
  Ink.label(ctx, 'latch', 500, 100, 450, 200, 1, { size: 50, font: 'sans-serif' });
  ctx.font = '40px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = 6; ctx.strokeText('HIT', 100, 300); ctx.fillText('HIT', 100, 300);
  const plain = ctx.measureText('HIT');
  ctx.save(); ctx.translate(400, 400); ctx.scale(2, 2); ctx.fillText('big', 0, 0); ctx.restore();
  const big = ctx.measureText('big');
  ctx.globalAlpha = 0; ctx.fillText('hidden', 100, 500); ctx.globalAlpha = 1;
  const off = document.createElement('canvas').getContext('2d');
  off.font = '40px sans-serif'; off.fillText('offscreen', 10, 50);
  Type.words(ctx, 'two words', 400, 520, 10, { size: 40, font: 'sans-serif', mode: 'pop' });

  return {
    items: Layout.take(),
    hit: [plain.actualBoundingBoxLeft, plain.actualBoundingBoxRight, plain.actualBoundingBoxAscent, plain.actualBoundingBoxDescent],
    big: [big.actualBoundingBoxLeft, big.actualBoundingBoxRight, big.actualBoundingBoxAscent, big.actualBoundingBoxDescent],
    after: Layout.take().length,
  };
};
