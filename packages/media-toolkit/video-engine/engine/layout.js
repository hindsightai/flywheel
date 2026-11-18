// Text boxes for the layout check (qc, `qc layout`). Exposed as window.Layout. render.js turns it on for the
// picture pass and collects one list of items per frame; finished lists go to build/layout.json.
//
// Every fillText and strokeText on a canvas in the page is recorded with its box in output pixels: the glyphs'
// measured bounds (measureText actualBoundingBox*, plus half the line width for a stroke) through the context's
// transform and the canvas's place on the page. Not recorded: text drawn on a canvas outside the page (offscreen
// buffers such as the whip pan's or a Pixel surface, composited later at a place this cannot know), text at
// globalAlpha under 0.05, DOM text (card scenes; the caption layer is measured separately by render.js), and clipping
// (text half hidden by a scan wipe's clip counts whole).
//
// The kit groups the calls that make one piece of text into one item, so the letters of a hand-lettered word are
// not reported as colliding with each other: Layout.begin(text, kind) ... Layout.end(). Groups nest; the outermost
// names the item. kind is 'label', 'title' or 'other' ('caption' is for the caption layer). A scene can group a
// block it designs as one piece (a number with its caption under it) the same way. Outside a group, a stroke and a
// fill of the same text at about the same place count as one item.
'use strict';
(function () {
  const proto = CanvasRenderingContext2D.prototype;
  const fillText = proto.fillText, strokeText = proto.strokeText;
  const MIN_ALPHA = 0.05;
  let on = false, items = [], group = null, depth = 0;
  let places = new Map(); // canvas -> where it sits on the page, measured once per frame

  function place(canvas) {
    let p = places.get(canvas);
    if (!p) {
      const r = canvas.getBoundingClientRect();
      p = { x: r.left, y: r.top, sx: canvas.width ? r.width / canvas.width : 1, sy: canvas.height ? r.height / canvas.height : 1,
        shown: r.width > 0 && r.height > 0 };
      places.set(canvas, p);
    }
    return p;
  }

  // The output-pixel box [x, y, w, h] of the local rectangle (l, t)-(r, b) under ctx's current transform.
  function outBox(ctx, l, t, r, b) {
    const m = ctx.getTransform(), p = place(ctx.canvas);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of [[l, t], [r, t], [l, b], [r, b]]) {
      const X = m.a * x + m.c * y + m.e, Y = m.b * x + m.d * y + m.f;
      x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y);
    }
    return [p.x + x0 * p.sx, p.y + y0 * p.sy, (x1 - x0) * p.sx, (y1 - y0) * p.sy];
  }

  function textBox(ctx, text, x, y, maxWidth, pad) {
    const m = ctx.measureText(text);
    let l = x - m.actualBoundingBoxLeft, r = x + m.actualBoundingBoxRight;
    if (maxWidth !== undefined && m.width > maxWidth && m.width > 0) {
      // the browser squeezes the text to maxWidth about its alignment point
      const k = maxWidth / m.width;
      l = x + (l - x) * k; r = x + (r - x) * k;
    }
    return outBox(ctx, l - pad, y - m.actualBoundingBoxAscent - pad, r + pad, y + m.actualBoundingBoxDescent + pad);
  }

  const union = (a, b) => {
    if (!a) return b;
    const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
    return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
  };
  const overlapShare = (a, b) => {
    const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
    const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / Math.min(a[2] * a[3], b[2] * b[3]);
  };

  function push(text, kind, box) {
    const same = items.find(i => i.text === text && i.kind === kind && overlapShare(i.box, box) > 0.5);
    if (same) same.box = union(same.box, box);
    else items.push({ text, kind, box });
  }

  function note(ctx, text, x, y, maxWidth, stroke) {
    const canvas = ctx.canvas;
    if (!on || !canvas.isConnected || ctx.globalAlpha < MIN_ALPHA) return;
    const s = String(text);
    if (!s.trim() || !place(canvas).shown) return;
    const box = textBox(ctx, s, x, y, maxWidth, stroke ? ctx.lineWidth / 2 : 0);
    if (depth > 0) group.box = union(group.box, box);
    else push(s, 'other', box);
  }

  proto.fillText = function (text, x, y, maxWidth) {
    note(this, text, x, y, maxWidth, false);
    return fillText.apply(this, arguments);
  };
  proto.strokeText = function (text, x, y, maxWidth) {
    note(this, text, x, y, maxWidth, true);
    return strokeText.apply(this, arguments);
  };

  function begin(text, kind = 'other') {
    if (depth++ === 0) group = { text: String(text), kind, box: null };
  }
  function end() {
    if (depth === 0) return;
    if (--depth === 0) {
      if (group.box && group.text.trim()) push(group.text, group.kind, group.box);
      group = null;
    }
  }

  // render.js: enable() once, then per frame reset(), renderAt(t), take().
  function enable() { on = true; }
  function reset() { items = []; group = null; depth = 0; places = new Map(); }
  function take() {
    const out = items.map(i => ({ text: i.text, kind: i.kind, box: i.box.map(v => Math.round(v * 10) / 10) }));
    reset();
    return out;
  }

  window.Layout = { begin, end, enable, reset, take };
})();
