// Shared by every scene file in this tour: stage options, the layout unit, a canvas scene and the look's name.
// Each look demonstrates the kit API for that style; its drawings are not meant to be reused in videos.
'use strict';
const U = Math.min(W, H) / 1080;  // layout unit: 1 at 1080 px on the short side

function canvasScene(name, draw) {
  scene(name, (root, span) => {
    root.style.top = '0px';
    const ctx = Ink.canvasLayer(root, W, H);
    const t0 = span.start;
    return t => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; draw(ctx, t - t0, t); };
  });
}
// The look's name at the top. o: color, font, weight.
function title(ctx, text, t, o = {}) {
  Type.words(ctx, text, W / 2, H * 0.12, t, { size: 64 * U, mode: 'rise', at: 0.15, color: o.color ?? '#1a1424', font: o.font, weight: o.weight, maxWidth: W * 0.9 });
}
