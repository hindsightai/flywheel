// Real media: photos and footage of the real thing, placed in a drawn video (the person, MEDAA-419: a long form that is
// only animation is hard to watch for ten minutes). Exposed as photo(), footage() and window.Media.
//
//   const p = photo('art/drill.jpg', { source: 'Library of Congress', owner: 'free' });
//   const c = footage('footage/drill.mp4', { in: 12.0, out: 18.5, at: cue('drill'), source: 'US Army', owner: 'free' });
//   return t => { p.draw(ctx, x, y, w, h, { tag: 'br' }); c.draw(ctx, t, 0, 0, W, H, { fit: 'cover', tag: 'bl' }); };
//
// Call both while a scene builds. owner is the owner class: 'free' (public domain, government, a reusable licence)
// or 'claim-risk' (news, documentary or other channels' clips); source is who it is from. Both are required, and the
// build records them with every span the item is on screen (timeline.json real_media; `qc realmedia`).
//
// photo() returns the HTMLImageElement (drawable with ctx.drawImage as image() returns it) with .draw() added.
// footage() returns a clip: render.js pre-extracts its frames from `in` to `out` with ffmpeg at the video's fps
// (build/footage/), and before every frame the page loads the one frame the clip shows at that time, so each
// rendered frame shows the same source frame however the render is split. Clip time: the source frame at `in`
// shows at `at` (default the scene's start) and plays at `rate` (default 1); before `at` the first frame holds,
// after `out` the last (or it loops with loop: true). sound: true keeps the clip's natural sound (finish.py mixes it
// under the narration with the music, ducked the same way; gain in dB); muted by default. speech: true is for a clip
// whose sound is a person talking (a witness, an interview, a newsreader): finish.py levels it to the narration's
// loudness and mixes it beside the voice, not into the bed, and the music ducks under it. Never use a clip's music.
//
// What counts as on screen: every drawImage of a photo or a footage frame at globalAlpha 0.05 or more that covers
// at least MIN_SHARE of the frame (on a canvas outside the page, of that canvas). DOM scenes call Media.mark(item)
// on each frame the item shows. Media.tag(ctx, text, x, y, opts) draws a source tag; draw(..., { tag }) puts one in
// a corner of the drawn picture: 'tl', 'tr', 'bl', 'br' (text: the item's tag, else its source, else 'archive').
'use strict';
(function () {
  const OWNERS = ['free', 'claim-risk'];
  const MIN_ALPHA = 0.05;
  const MIN_SHARE = 0.02; // of the frame: a thumbnail smaller than this is not a real image on screen
  const KEEP = 4; // decoded footage frames kept per clip
  const items = []; // every photo and clip, by id
  const clips = [];
  let shown = new Set();
  let building = true;

  function meta(kind, rel, o, what) {
    if (!building) throw new Error(what + '() must be called while a scene builds, not from its frame function');
    if (!o || typeof o.source !== 'string' || !o.source.trim()) throw new Error(what + "('" + rel + "'): give its source ({ source: 'Library of Congress' })");
    if (!OWNERS.includes(o.owner)) throw new Error(what + "('" + rel + "'): owner must be 'free' or 'claim-risk', not " + JSON.stringify(o.owner));
    const scene = window.__buildingScene || null;
    const m = { id: items.length, kind, file: rel, source: o.source, owner: o.owner, tag: o.tag || null, scene };
    items.push(m);
    return m;
  }

  // dest rect (dx, dy, dw, dh) in output pixels, as a share of the frame
  function share(ctx, dx, dy, dw, dh) {
    const m = ctx.getTransform();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of [[dx, dy], [dx + dw, dy], [dx, dy + dh], [dx + dw, dy + dh]]) {
      const X = m.a * x + m.c * y + m.e, Y = m.b * x + m.d * y + m.f;
      x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y);
    }
    const cv = ctx.canvas;
    let fw = cv.width, fh = cv.height, ox = 0, oy = 0, sx = 1, sy = 1;
    if (cv.isConnected && cv.getBoundingClientRect) {
      const r = cv.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return 0;
      sx = cv.width ? r.width / cv.width : 1; sy = cv.height ? r.height / cv.height : 1;
      ox = r.left; oy = r.top; fw = W; fh = H;
    }
    const ax = Math.max(0, ox + x0 * sx), ay = Math.max(0, oy + y0 * sy);
    const bx = Math.min(fw, ox + x1 * sx), by = Math.min(fh, oy + y1 * sy);
    return bx > ax && by > ay ? ((bx - ax) * (by - ay)) / (fw * fh) : 0;
  }

  const drawImage = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (img, ...a) {
    const m = img && img.__media;
    if (m && this.globalAlpha >= MIN_ALPHA && !shown.has(m.id)) {
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      const r = a.length >= 8 ? a.slice(4, 8) : a.length >= 4 ? a.slice(0, 4) : [a[0], a[1], w, h];
      if (share(this, r[0], r[1], r[2], r[3]) >= MIN_SHARE) shown.add(m.id);
    }
    return drawImage.call(this, img, ...a);
  };

  // Draw a drawable into (x, y, w, h): fit 'cover' (default, cropped to fill) or 'contain' or 'fill'.
  function fitDraw(ctx, img, x, y, w, h, fit) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih || fit === 'fill') return ctx.drawImage(img, x, y, w, h);
    if (fit === 'contain') {
      const k = Math.min(w / iw, h / ih), dw = iw * k, dh = ih * k;
      return ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    }
    const k = Math.max(w / iw, h / ih), sw = w / k, sh = h / k;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
  }

  // A small source tag: light text on a dark pill, size in px (default 22 landscape, 26 portrait).
  function tag(ctx, text, x, y, o = {}) {
    const size = o.size || pick(22, 26), padX = size * 0.55, padY = size * 0.32;
    ctx.save();
    ctx.font = `600 ${size}px Inter, "Liberation Sans", sans-serif`;
    const tw = ctx.measureText(text).width, bw = tw + padX * 2, bh = size + padY * 2;
    const align = o.align || 'left', base = o.baseline || 'top';
    const bx = align === 'right' ? x - bw : align === 'center' ? x - bw / 2 : x;
    const by = base === 'bottom' ? y - bh : y;
    ctx.globalAlpha *= o.alpha === undefined ? 1 : o.alpha;
    ctx.fillStyle = o.background || 'rgba(12, 14, 18, 0.72)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, bh / 2); else ctx.rect(bx, by, bw, bh);
    ctx.fill();
    ctx.fillStyle = o.color || '#f4f1ea';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    if (window.Layout) window.Layout.begin(text, 'label');
    ctx.fillText(text, bx + padX, by + bh / 2 + size * 0.04);
    if (window.Layout) window.Layout.end();
    ctx.restore();
  }

  function cornerTag(ctx, m, x, y, w, h, corner, o) {
    if (!corner) return;
    const text = m.tag || m.source || 'archive';
    const inset = (o && o.inset) || pick(18, 22);
    const right = corner[1] === 'r', bottom = corner[0] === 'b';
    tag(ctx, text, right ? x + w - inset : x + inset, bottom ? y + h - inset : y + inset,
      { align: right ? 'right' : 'left', baseline: bottom ? 'bottom' : 'top', size: o && o.tagSize });
  }

  function photo(rel, o) {
    const m = meta('photo', rel, o, 'photo');
    const img = image(rel);
    img.__media = m;
    img.media = m;
    // draw(ctx, x, y, w, h, { fit, tag }) or draw(ctx, t, x, y, w, h, ...) as a clip takes it
    img.draw = function (ctx, ...a) {
      if (a.length >= 5 && typeof a[4] === 'number') a.shift();
      const [x, y, w, h, opts = {}] = a;
      fitDraw(ctx, img, x, y, w, h, opts.fit);
      cornerTag(ctx, m, x, y, w, h, opts.tag, opts);
    };
    return img;
  }

  function footage(rel, o) {
    const m = meta('footage', rel, o, 'footage');
    const fin = Number(o.in || 0), fout = Number(o.out);
    if (!(fout > fin)) throw new Error("footage('" + rel + "'): give out after in ({ in: 12.0, out: 18.5 }, seconds in the file)");
    const rate = o.rate === undefined ? 1 : Number(o.rate);
    if (!(rate > 0)) throw new Error("footage('" + rel + "'): rate must be over 0");
    if ((o.sound || o.speech) && rate !== 1) throw new Error("footage('" + rel + "'): natural sound needs rate 1");
    const span = window.__buildingSpan || { start: 0, end: TL.duration };
    const at = o.at === undefined ? span.start : Number(o.at);
    if (!Number.isFinite(at)) throw new Error("footage('" + rel + "'): at is not a number");
    Object.assign(m, { in: fin, out: fout, at, rate, loop: !!o.loop, sound: !!(o.sound || o.speech), speech: !!o.speech, gain: Number(o.gain || 0) });
    if (typeof window.__footageFrames !== 'function') throw new Error('footage() needs engine/render.js to extract its frames');
    const fps = TL.fps || 30;
    const clip = { media: m, info: null, cache: new Map(), current: null, span };
    // the source frame index (0 = the frame at `in`) shown at video time t
    clip.index = t => {
      const n = clip.info.count, k = Math.floor(((t - at) * rate) * fps + 1e-6);
      if (m.loop) return ((k % n) + n) % n;
      return Math.min(n - 1, Math.max(0, k));
    };
    // the source time in the file shown at video time t
    clip.time = t => fin + clip.index(t) / fps;
    clip.load = async t => {
      const k = clip.index(t);
      let img = clip.cache.get(k);
      if (!img) {
        img = new Image();
        img.src = clip.info.url + String(k + 1).padStart(6, '0') + '.jpg';
        await img.decode().catch(() => { throw new Error('footage frame failed to load: ' + rel + ' frame ' + k + ' (' + img.src + ')'); });
        img.__media = m;
        clip.cache.set(k, img);
        while (clip.cache.size > KEEP) clip.cache.delete(clip.cache.keys().next().value);
      }
      clip.current = img;
    };
    clip.frame = t => clip.cache.get(clip.index(t)) || clip.current;
    clip.draw = (ctx, t, x, y, w, h, opts = {}) => {
      const img = clip.frame(t);
      if (!img) return;
      fitDraw(ctx, img, x, y, w, h, opts.fit);
      cornerTag(ctx, m, x, y, w, h, opts.tag, opts);
    };
    IMAGES.push(window.__footageFrames({ file: rel, in: fin, out: fout }).then(info => {
      if (!info || !info.count) throw new Error('footage ' + rel + ': no frames between ' + fin + ' and ' + fout + ' s');
      clip.info = info;
      return clip.load(at);
    }));
    clips.push(clip);
    return clip;
  }

  // Before frame t: load the frame each clip whose scene is on screen shows at t.
  async function prepare(t) {
    const xf = (typeof STAGE === 'object' && STAGE.crossfade) || 0, pad = 1 / (TL.fps || 30);
    const due = clips.filter(c => c.info && t >= c.span.start - xf - pad && t <= c.span.end + xf + pad);
    await Promise.all(due.map(c => c.load(t)));
  }

  window.photo = photo;
  window.footage = footage;
  window.Media = {
    items, tag, prepare, MIN_SHARE,
    mark(item) { const m = item && (item.media || item.__media || item); if (m && m.id !== undefined) shown.add(m.id); },
    built() { building = false; },
    reset() { shown = new Set(); },
    take() { const ids = [...shown].sort((a, b) => a - b); shown = new Set(); return ids; },
  };
})();
