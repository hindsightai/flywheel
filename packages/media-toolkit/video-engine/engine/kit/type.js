// Kinetic type for canvas scenes: words that land on their spoken time with weight, a marker highlight, and a
// rolling counter. Exposed as window.Type. Needs kit/draw.js and kit/motion.js.
//
//   Type.words(ctx, wordsOf('l3'), W / 2, 400, t, { size: 120, mode: 'slam', maxWidth: W - 160, accent: ['spring'] })
//
// words: [{w, start}] (wordsOf() from the timeline gives this) or a string with the start time in opts.at. Each word
// enters at its start time with one of: 'rise' (rises out of a mask line, the usual headline move), 'slam' (drops in
// big and squashes on landing, for one or two hard words), 'pop' (springs up from small), 'type' (appears letter by
// letter). Accent words get opts.accentColor. Layout wraps at maxWidth and centres each line on x (or align 'left').
'use strict';
(function () {
  const { clamp, E } = Motion;
  // The layout check's text grouping (engine/layout.js): one call's words are one item. A no-op without it.
  const LOG = window.Layout || { begin() {}, end() {} };

  function layout(ctx, list, size, font, weight, maxWidth, gap) {
    ctx.save(); ctx.font = `${weight} ${size}px ${font}`;
    const space = ctx.measureText(' ').width * gap;
    const lines = [[]];
    let width = 0;
    for (const item of list) {
      const w = ctx.measureText(item.w).width;
      if (lines[lines.length - 1].length && width + space + w > maxWidth) { lines.push([]); width = 0; }
      const line = lines[lines.length - 1];
      item.width = w; item.dx = line.length ? width + space : 0;
      width = item.dx + w; line.push(item); line.width = width;
    }
    ctx.restore();
    return lines;
  }

  function words(ctx, input, x, y, t, o = {}) {
    const size = o.size ?? 96, font = o.font ?? 'Fredoka', weight = o.weight ?? 700, mode = o.mode ?? 'rise';
    const list = (typeof input === 'string'
      ? input.split(/\s+/).map((w, i) => ({ w, start: (o.at ?? 0) + i * (o.stagger ?? 0.12) }))
      : input.map(q => ({ w: q.w, start: q.start }))).filter(q => q.w);
    const lines = layout(ctx, list, size, font, weight, o.maxWidth ?? 900, o.gap ?? 1);
    const lh = size * (o.lineHeight ?? 1.08);
    const accent = new Set((o.accent || []).map(a => a.toLowerCase()));
    LOG.begin(list.map(q => q.w).join(' '), o.kind ?? 'title');
    lines.forEach((line, li) => {
      const ly = y + li * lh;
      const lx = (o.align ?? 'center') === 'left' ? x : x - line.width / 2;
      for (const q of line) {
        const a = t - q.start;
        if (a < 0) continue;
        const out = o.until !== undefined ? 1 - clamp((t - o.until) / 0.25) : 1;
        if (out <= 0) continue;
        const color = accent.has(q.w.toLowerCase().replace(/[^a-z0-9']/g, '')) ? (o.accentColor ?? '#ffb21d') : (o.color ?? '#ffffff');
        const cx = lx + q.dx + q.width / 2;
        ctx.save();
        if (mode === 'rise') {
          const k = E.outQuint(clamp(a / 0.35)), dy = (1 - k) * size * 0.9;
          ctx.beginPath(); ctx.rect(cx - q.width, ly - size * 0.8, q.width * 2, size * 1.25); ctx.clip();
          draw(ctx, q.w, cx, ly + dy + (1 - out) * size, size, font, weight, color, o, out);
        } else if (mode === 'slam') {
          const k = clamp(a / 0.12), land = Motion.land(t, q.start + 0.12, 0.22, 20, 7);
          const sc = k < 1 ? 1 + 1.4 * (1 - E.in(k)) : 1;
          ctx.translate(cx, ly + size * 0.35); ctx.scale(sc * (k < 1 ? 1 : land.sx), sc * (k < 1 ? 1 : land.sy)); ctx.translate(-cx, -(ly + size * 0.35));
          draw(ctx, q.w, cx, ly, size, font, weight, color, o, clamp(k * 3) * out);
        } else if (mode === 'pop') {
          const k = E.back(clamp(a / 0.3));
          ctx.translate(cx, ly); ctx.scale(k, k); ctx.translate(-cx, -ly);
          draw(ctx, q.w, cx, ly, size, font, weight, color, o, clamp(a / 0.1) * out);
        } else {
          const n = Math.floor(clamp(a / Math.max(0.05, q.w.length * 0.04)) * q.w.length);
          draw(ctx, q.w.slice(0, n), lx + q.dx, ly, size, font, weight, color, { ...o, align: 'left' }, out);
        }
        ctx.restore();
      }
    });
    LOG.end();
    return lines.length * lh;
  }

  function draw(ctx, text, x, y, size, font, weight, color, o, a) {
    ctx.globalAlpha *= a;
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.textAlign = o.align === 'left' ? 'left' : 'center'; ctx.textBaseline = 'middle';
    if (o.stroke) { ctx.lineJoin = 'round'; ctx.lineWidth = o.stroke; ctx.strokeStyle = o.strokeColor ?? '#1a1424'; ctx.strokeText(text, x, y); }
    if (o.shadow) { ctx.fillStyle = o.shadow; ctx.fillText(text, x, y + size * 0.07); }
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }

  // A marker swipe behind text: a slightly wobbly band that wipes in from the left with p.
  function highlight(ctx, x, y, w, h, p, color = 'rgba(255,214,74,0.85)', seed = 1) {
    if (p <= 0) return;
    const k = E.out(clamp(p));
    const pts = [[x, y - h / 2], [x + w * k, y - h / 2 - 3], [x + w * k + 6, y + h / 2], [x - 4, y + h / 2 + 2]];
    ctx.save(); ctx.fillStyle = color; Ink.trace(ctx, Ink.wobble(pts.concat([pts[0]]), 2, seed, 10)); ctx.fill(); ctx.restore();
  }

  // A number that rolls from `from` to `to` with progress p (ease out), formatted with thousands separators.
  function counter(ctx, from, to, p, x, y, o = {}) {
    const v = Math.round(from + (to - from) * E.out(clamp(p)));
    LOG.begin((o.prefix ?? '') + to.toLocaleString('en-US') + (o.suffix ?? ''), o.kind ?? 'title');
    draw(ctx, (o.prefix ?? '') + v.toLocaleString('en-US') + (o.suffix ?? ''), x, y, o.size ?? 110, o.font ?? 'Fredoka', o.weight ?? 700, o.color ?? '#ffffff', o, 1);
    LOG.end();
    return v;
  }

  window.Type = { words, highlight, counter };
})();
