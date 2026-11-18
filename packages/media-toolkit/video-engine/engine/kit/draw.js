// Drawing kit for canvas scenes: seeded noise, smooth outlines, tapered ink strokes, watercolour washes, flat
// "sticker" fills with shade and rim light, grain, paper, blueprint paper with a drafting grid, riso halftone
// printing, hand lettering and labels with leader lines. Exposed as window.Ink. The looks combine: flat vector
// characters (sticker), ink and paper (paper + stroke + wash), print (paper + riso per ink), blueprint
// (blueprint + stroke + label). Sizes come from the caller, so any aspect ratio works.
//
// Opt-in: nothing here runs unless a scene calls it. Every function takes the canvas context first and draws with
// the context's current transform, so a camera (kit/camera.js) can sit underneath. Nothing reads the clock or
// Math.random: pass seeds, so every frame is a pure function of t.
//
// Ported in part from headroom-animation shared/engine.js (MIT, Copyright (c) 2026 Garm Tech BV): value noise,
// Catmull-Rom smoothing, resampling, the tapered ink ribbon and the watercolour wash. Modified: context passed
// explicitly, line boil removed (seeds are fixed per stroke), sticker fills, textures sized per call.
// See video-engine/THIRD_PARTY_NOTICES.md.
'use strict';
(function () {
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  // The layout check's text grouping (engine/layout.js); a no-op where the page does not load it.
  const LOG = window.Layout || { begin() {}, end() {} };

  // ---------- seeded noise ----------
  function h1(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); }
  // 1-D value noise in [-1, 1].
  function noise1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(h1(i), h1(i + 1), u) * 2 - 1; }
  function h2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
  // 2-D value noise in [0, 1].
  function noise2(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    return lerp(lerp(h2(xi, yi), h2(xi + 1, yi), u), lerp(h2(xi, yi + 1), h2(xi + 1, yi + 1), u), v);
  }
  // A seeded generator in [0, 1) (mulberry32).
  function rng(seed) {
    let a = (seed * 2654435761) >>> 0 || 1;
    return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // ---------- geometry ----------
  function ell(cx, cy, rx, ry, n = 48, a0 = 0, a1 = Math.PI * 2) {
    const p = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; p.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return p;
  }
  function rrect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2); const p = [];
    const seg = (cx, cy, a0) => { for (let i = 0; i <= 6; i++) { const a = a0 + i / 6 * Math.PI / 2; p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } };
    seg(x + w - r, y + r, -Math.PI / 2); seg(x + w - r, y + h - r, 0); seg(x + r, y + h - r, Math.PI / 2); seg(x + r, y + r, Math.PI);
    p.push([p[0][0], p[0][1]]); return p;
  }
  // Catmull-Rom through control points. closed joins the last point back to the first.
  function smooth(pts, closed = false, seg = 8) {
    const n = pts.length, out = [], P = i => closed ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)];
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      for (let s = 0; s < seg; s++) {
        const t = s / seg, t2 = t * t, t3 = t2 * t;
        out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
      }
    }
    out.push(closed ? [pts[0][0], pts[0][1]] : [pts[n - 1][0], pts[n - 1][1]]);
    return out;
  }
  function qbez(a, c, b, n = 18) { const p = []; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; p.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } return p; }
  // Move, scale and rotate a point list (rotation in radians about the origin, then translate).
  function xform(pts, tx, ty, s = 1, rot = 0, sy) {
    const c = Math.cos(rot), si = Math.sin(rot), ky = sy === undefined ? s : sy;
    return pts.map(([x, y]) => [tx + (x * s * c - y * ky * si), ty + (x * s * si + y * ky * c)]);
  }
  function resample(pts, step) {
    const L = [0];
    for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const tot = L[L.length - 1], n = Math.max(2, Math.ceil(tot / step)), out = [], S = [];
    let j = 1;
    for (let k = 0; k <= n; k++) {
      const s = tot * k / n;
      while (j < pts.length - 1 && L[j] < s) j++;
      const seg = L[j] - L[j - 1] || 1, t = clamp((s - L[j - 1]) / seg);
      out.push([lerp(pts[j - 1][0], pts[j][0], t), lerp(pts[j - 1][1], pts[j][1], t)]); S.push(s);
    }
    return { P: out, S, L: tot };
  }
  function trace(ctx, pts, close = true) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (close) ctx.closePath();
  }
  // Outline wobble: displace a closed outline along its normal by low-frequency noise (2 px reads as drawn).
  function wobble(pts, amp = 2, seed = 1, step = 8) {
    const { P, S } = resample(pts, step);
    return P.map((p, i) => {
      const a0 = P[Math.max(0, i - 1)], a1 = P[Math.min(P.length - 1, i + 1)];
      let nx = -(a1[1] - a0[1]), ny = a1[0] - a0[0]; const nl = Math.hypot(nx, ny) || 1;
      const off = amp * (noise1(S[i] * 0.02 + seed * 7.1) * 0.8 + noise1(S[i] * 0.07 + seed * 3.3) * 0.2);
      return [p[0] + nx / nl * off, p[1] + ny / nl * off];
    });
  }

  // ---------- colour ----------
  // Colour as [r, g, b] from '#rrggbb' or 'rgb(r,g,b)' (what mix() and shade() return).
  function hex(c) {
    if (c[0] !== '#') { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2]]; }
    const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255];
  }
  function rgb(a) { return `rgb(${a.map(v => Math.round(clamp(v, 0, 255))).join(',')})`; }
  function mix(c1, c2, t) { const a = hex(c1), b = hex(c2); return rgb(a.map((v, i) => lerp(v, b[i], t))); }
  // Positive amt lightens toward white, negative darkens; dark shades keep some saturation.
  function shade(c, amt) {
    const a = hex(c);
    if (amt >= 0) return rgb(a.map(v => lerp(v, 255, amt)));
    const k = -amt;
    const sat = a.map(v => v * (1 - k)), mean = sat.reduce((s, v) => s + v, 0) / 3;
    return rgb(sat.map(v => v + (v - mean) * 0.25 * k));
  }
  function alpha(c, a) { const v = hex(c); return `rgba(${v[0]},${v[1]},${v[2]},${a})`; }

  // ---------- ink stroke: tapered, pressure-varied ribbon ----------
  // o: w (width), c (colour), j (wobble px), seed, p (0..1 drawn length), a (alpha), taper (false for blunt ends),
  //    taperLen, closed, step.
  function stroke(ctx, pts, o = {}) {
    const w = o.w ?? 4, j = o.j ?? 1.2, seed = o.seed ?? 0, p = o.p ?? 1, a = o.a ?? 1;
    if (p <= 0 || a <= 0 || pts.length < 2) return;
    let src = pts;
    if (o.closed) {
      // close an open outline first (a plain polygon), then run on a little past the start so the join tapers over
      const a0 = pts[0], z = pts[pts.length - 1], ring = Math.hypot(a0[0] - z[0], a0[1] - z[1]) > 0.5 ? pts.concat([a0]) : pts;
      const k = Math.max(2, Math.floor(ring.length * 0.1)); src = ring.concat(ring.slice(1, k));
    }
    const { P, S, L } = resample(src, o.step ?? 5);
    if (L < 0.5) return;
    const bs = seed * 9.13;
    const end = p * L, tl = Math.min(L * 0.3, o.taperLen ?? 26);
    const left = [], right = [];
    let last = P.length - 1;
    for (let i = 0; i < P.length; i++) { if (S[i] > end) { last = i; break; } }
    for (let i = 0; i <= last; i++) {
      let [x, y] = P[i];
      let s = S[i];
      if (S[i] > end && i > 0) { const t = (end - S[i - 1]) / (S[i] - S[i - 1]); x = lerp(P[i - 1][0], x, t); y = lerp(P[i - 1][1], y, t); s = end; }
      const a0 = P[Math.max(0, i - 1)], a1 = P[Math.min(P.length - 1, i + 1)];
      let nx = -(a1[1] - a0[1]), ny = a1[0] - a0[0]; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      const off = j * (noise1(s * 0.018 + bs) * 0.9 + noise1(s * 0.07 + bs * 1.7) * 0.35);
      x += nx * off; y += ny * off;
      let tp = 1;
      if (o.taper !== false) tp = Math.pow(clamp(Math.min(s / tl, (Math.min(end, L) - s) / tl) + 0.18), 0.55);
      const ww = w * tp * (0.84 + 0.28 * noise1(s * 0.025 + bs * 0.6)) * 0.5;
      left.push([x + nx * ww, y + ny * ww]); right.push([x - nx * ww, y - ny * ww]);
    }
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.fillStyle = o.c ?? '#2E2A24';
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath(); ctx.fill();
    if (o.taper === false && w > 3) {
      for (const q of [0, left.length - 1]) { ctx.beginPath(); ctx.arc((left[q][0] + right[q][0]) / 2, (left[q][1] + right[q][1]) / 2, Math.hypot(left[q][0] - right[q][0], left[q][1] - right[q][1]) / 2, 0, 7); ctx.fill(); }
    }
    ctx.restore();
  }

  // ---------- textures (built once per size, cached) ----------
  const TEX = new Map();
  function grainTile(size = 256) {
    const key = 'grain' + size;
    if (TEX.has(key)) return TEX.get(key);
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    const g = cv.getContext('2d'), id = g.createImageData(size, size);
    const per = (x, y, f, p) => { // tileable value noise
      const w = v => ((v % p) + p) % p, xi = Math.floor(x * f), yi = Math.floor(y * f), xf = x * f - xi, yf = y * f - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      return lerp(lerp(h2(w(xi), w(yi)), h2(w(xi + 1), w(yi)), u), lerp(h2(w(xi), w(yi + 1)), h2(w(xi + 1), w(yi + 1)), u), v);
    };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const n = per(x, y, 1 / 32, size / 32) * 0.5 + per(x, y, 1 / 16, size / 16) * 0.28 + per(x, y, 1 / 8, size / 8) * 0.14 + h2(x, y) * 0.08;
      const v = 255 - Math.pow(n, 1.6) * 70;
      const i = (y * size + x) * 4; id.data[i] = v; id.data[i + 1] = v * 0.99; id.data[i + 2] = v * 0.97; id.data[i + 3] = 255;
    }
    g.putImageData(id, 0, 0);
    TEX.set(key, cv);
    return cv;
  }
  // Fine film grain (a neutral noise tile, mean grey) for overlay on finished frames.
  function noiseTile(size = 256, seed = 3) {
    const key = 'noise' + size + ':' + seed;
    if (TEX.has(key)) return TEX.get(key);
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    const g = cv.getContext('2d'), id = g.createImageData(size, size), r = rng(seed);
    for (let i = 0; i < size * size; i++) { const v = 128 + (r() - 0.5) * 90; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
    g.putImageData(id, 0, 0);
    TEX.set(key, cv);
    return cv;
  }
  // Overlay grain over the whole canvas. shift moves the tile (use a slow, stepped value so grain does not boil).
  function grain(ctx, w, h, { a = 0.06, shift = 0, mode = 'overlay', seed = 3 } = {}) {
    const tile = noiseTile(256, seed);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = a;
    ctx.globalCompositeOperation = mode;
    const pat = ctx.createPattern(tile, 'repeat');
    pat.setTransform(new DOMMatrix().translateSelf((shift * 37) % 256, (shift * 91) % 256));
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // ---------- watercolour wash ----------
  // Fill with a slightly offset, jittered outline, grain multiplied in and a darker pooled edge.
  function wash(ctx, pts, color, o = {}) {
    const a = o.a ?? 1; if (a <= 0) return;
    const seed = o.seed ?? 1, off = o.off ?? 2.5;
    const jp = wobble(pts, o.j ?? 2.2, seed, 9).map(([x, y]) => [x + off * 0.6, y + off * 0.4]);
    ctx.save();
    ctx.globalAlpha *= a;
    trace(ctx, jp);
    ctx.fillStyle = color; ctx.fill();
    if (o.grain !== false) {
      ctx.clip();
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const [x, y] of jp) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = a * (o.grainA ?? 0.5);
      const pat = ctx.createPattern(grainTile(), 'repeat');
      pat.setTransform(new DOMMatrix().translateSelf((seed * 97) % 256, (seed * 53) % 256));
      ctx.fillStyle = pat;
      ctx.fillRect(x0 - 2, y0 - 2, x1 - x0 + 4, y1 - y0 + 4);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = a * (o.edgeA ?? 0.22);
      ctx.strokeStyle = o.edge ?? shade(color, -0.35); ctx.lineWidth = o.edgeW ?? 3.5;
      trace(ctx, jp); ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- sticker fill: flat colour, soft core shade, rim light, tapered outline ----------
  // The World layer's look. pts is a closed outline. o:
  //   fill            base colour (hex)
  //   shade (-0.22)   darkness of the shadow side; shadeDir [dx, dy] where the shadow falls (default down-right)
  //   light (0.28)    brightness of the lit edge; 0 for none
  //   line            outline colour (default a dark shade of fill); lineW (default 5); no outline with line: false
  //   wob (1.2)       outline wobble in px; seed
  //   texture (0.35)  grain multiplied inside the shape; 0 for none
  function sticker(ctx, pts, o = {}) {
    const fill = o.fill || '#cccccc', seed = o.seed ?? 1, a = o.a ?? 1;
    if (a <= 0) return;
    const P = o.wob === 0 ? pts : wobble(pts, o.wob ?? 1.2, seed, 7);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const w = x1 - x0, h = y1 - y0, size = Math.max(w, h);
    const [dx, dy] = o.shadeDir || [0.55, 0.85];
    ctx.save();
    ctx.globalAlpha *= a;
    trace(ctx, P);
    ctx.fillStyle = fill; ctx.fill();
    ctx.save();
    ctx.clip();
    // shadow side: the same outline shifted toward the light, punched out of a dark fill
    const sh = o.shade ?? -0.22;
    if (sh) {
      const k = (o.shadeSize ?? 0.16) * size;
      ctx.beginPath();
      ctx.rect(x0 - size, y0 - size, w + size * 2, h + size * 2);
      const inner = P.map(([x, y]) => [x - dx * k, y - dy * k]);
      ctx.moveTo(inner[0][0], inner[0][1]);
      for (let i = inner.length - 1; i >= 0; i--) ctx.lineTo(inner[i][0], inner[i][1]);
      ctx.closePath();
      ctx.fillStyle = sh < 0 ? shade(fill, sh) : shade(fill, sh);
      ctx.fill('evenodd');
    }
    // rim light on the opposite edge, a thin crescent
    const li = o.light ?? 0.28;
    if (li) {
      const k = (o.lightSize ?? 0.06) * size;
      ctx.beginPath();
      ctx.rect(x0 - size, y0 - size, w + size * 2, h + size * 2);
      const inner = P.map(([x, y]) => [x - dx * k * -1, y - dy * k * -1]);
      ctx.moveTo(inner[0][0], inner[0][1]);
      for (let i = inner.length - 1; i >= 0; i--) ctx.lineTo(inner[i][0], inner[i][1]);
      ctx.closePath();
      ctx.fillStyle = alpha(shade(fill, li), o.lightA ?? 0.9);
      ctx.fill('evenodd');
    }
    if ((o.texture ?? 0.3) > 0) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = a * (o.texture ?? 0.3);
      const pat = ctx.createPattern(grainTile(), 'repeat');
      pat.setTransform(new DOMMatrix().translateSelf((seed * 97) % 256, (seed * 53) % 256));
      ctx.fillStyle = pat;
      ctx.fillRect(x0 - 2, y0 - 2, w + 4, h + 4);
    }
    ctx.restore();
    if (o.line !== false) stroke(ctx, P, { closed: true, w: o.lineW ?? 5, c: o.line || shade(fill, -0.55), j: 0.6, seed: seed + 11, taperLen: o.taperLen ?? 40, p: o.p ?? 1 });
    ctx.restore();
  }
  // Soft round shadow on the ground under a character or prop.
  function groundShadow(ctx, x, y, rx, ry, a = 0.25, color = '#0a2a3a') {
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, alpha(color, a)); g.addColorStop(1, alpha(color, 0));
    ctx.fillStyle = g;
    ctx.translate(x, y); ctx.scale(1, ry / rx); ctx.translate(-x, -y);
    ctx.beginPath(); ctx.arc(x, y, rx, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // ---------- lettering ----------
  // Hand-set text: each letter jitters a little (fixed by seed) and pops in with progress p.
  // o: size, font ('Fredoka'), weight (700), color, stroke (outline width), strokeColor, align, rot, p, a, sp (tracking),
  // kind (for the layout check: 'other' by default, 'label' or 'title')
  function letters(ctx, str, x, y, o = {}) {
    const size = o.size ?? 64, font = o.font ?? 'Fredoka', wt = o.weight ?? 700;
    const p = o.p ?? 1, a = o.a ?? 1; if (p <= 0 || a <= 0) return 0;
    LOG.begin(str, o.kind ?? 'other');
    ctx.save();
    ctx.font = `${wt} ${size}px ${font}`;
    ctx.textBaseline = 'middle';
    const chars = [...str], widths = chars.map(ch => ctx.measureText(ch).width);
    const sp = o.sp ?? 0;
    const total = widths.reduce((s, v) => s + v, 0) + sp * (chars.length - 1);
    const al = o.align ?? 'center';
    let cx = al === 'center' ? -total / 2 : al === 'right' ? -total : 0;
    ctx.translate(x, y); if (o.rot) ctx.rotate(o.rot);
    const shown = p * chars.length * 1.0001, seed = o.seed ?? 3, jit = o.j ?? 1;
    for (let i = 0; i < chars.length; i++) {
      const vis = clamp(shown - i * (o.stagger ?? 1)); if (vis <= 0) break;
      const ch = chars[i], bs = i * 3.1 + seed;
      const back = t => { const c = 1.9, c3 = c + 1; return 1 + c3 * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
      const pop = o.pop === false ? 1 : back(vis);
      ctx.save();
      ctx.translate(cx + widths[i] / 2, noise1(bs) * size * 0.03 * jit);
      ctx.rotate(noise1(bs + 9) * 0.05 * jit);
      ctx.scale(pop, pop);
      ctx.globalAlpha = a * clamp(vis * 2);
      if (o.stroke) { ctx.lineJoin = 'round'; ctx.lineWidth = o.stroke; ctx.strokeStyle = o.strokeColor ?? '#1b1b1b'; ctx.strokeText(ch, -widths[i] / 2, 0); }
      ctx.fillStyle = o.color ?? '#ffffff';
      ctx.fillText(ch, -widths[i] / 2, 0);
      ctx.restore();
      cx += widths[i] + sp;
    }
    ctx.restore();
    LOG.end();
    return total;
  }
  function measure(ctx, str, size, font = 'Fredoka', wt = 700) { ctx.save(); ctx.font = `${wt} ${size}px ${font}`; const w = ctx.measureText(str).width; ctx.restore(); return w; }

  // ---------- paper, blueprint and print looks ----------
  // Cream drawing paper: fibres, flecks, a soft three-scale wash and a vignette, built once per size and colour.
  // Port of headroom-animation's makeTextures() paper.
  function paperTexture(w, h, color = '#F7F1E3', seed = 42) {
    const key = `paper${w}x${h}${color}${seed}`;
    if (TEX.has(key)) return TEX.get(key);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const p = cv.getContext('2d'); p.fillStyle = color; p.fillRect(0, 0, w, h);
    const pd = p.getImageData(0, 0, w, h), d = pd.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const n = (h2(x * 0.37, y * 0.71) - 0.5) * 12 + (noise2(x / 220, y / 220) - 0.5) * 9 + (noise2(x / 45, y / 45) - 0.5) * 4;
      d[i] = clamp(d[i] + n, 0, 255); d[i + 1] = clamp(d[i + 1] + n, 0, 255); d[i + 2] = clamp(d[i + 2] + n * 1.1, 0, 255);
    }
    p.putImageData(pd, 0, 0);
    const r = rng(seed);
    p.lineCap = 'round';
    for (let k = 0; k < Math.round(w * h / 2300); k++) {
      const x = r() * w, y = r() * h, a = r() * 6.28, l = 6 + r() * 22;
      p.strokeStyle = r() < 0.5 ? 'rgba(120,95,60,0.07)' : 'rgba(255,255,255,0.35)'; p.lineWidth = 0.6 + r();
      p.beginPath(); p.moveTo(x, y); p.quadraticCurveTo(x + Math.cos(a + 1) * l * 0.5, y + Math.sin(a + 1) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); p.stroke();
    }
    const vg = p.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    vg.addColorStop(0, 'rgba(90,60,30,0)'); vg.addColorStop(1, 'rgba(90,60,30,0.2)');
    p.fillStyle = vg; p.fillRect(0, 0, w, h);
    TEX.set(key, cv);
    return cv;
  }
  function paper(ctx, w, h, o = {}) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(paperTexture(w, h, o.color, o.seed), 0, 0);
    ctx.restore();
  }

  // Blueprint paper: a deep blue ground with grain and a drafting grid anchored to the drawing, so the grid moves
  // with the camera. view: {x0, y0, x1, y1, zoom} of the visible drawing (Camera's view(t)); apply the camera
  // transform before calling, or pass view null for a screen-anchored grid.
  function blueprint(ctx, w, h, view, o = {}) {
    const ground = o.ground || '#123d6e', deep = o.deep || '#0c2c52', grid = o.grid || '160,210,255';
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    const g = ctx.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.1, w / 2, h * 0.5, Math.max(w, h) * 0.75);
    g.addColorStop(0, ground); g.addColorStop(1, deep);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.5;
    ctx.fillStyle = ctx.createPattern(grainTile(), 'repeat'); ctx.fillRect(0, 0, w, h);
    ctx.restore();
    const v = view || { x0: 0, y0: 0, x1: w, y1: h, zoom: 1 };
    if (!view) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); }
    const step = o.step || (v.zoom > 2.5 ? 20 : 80);
    for (const [k, alpha, lw] of [[1, 0.13, 1.4], [4, 0.2, 2.4]]) {
      ctx.lineWidth = lw / v.zoom; ctx.strokeStyle = `rgba(${grid},${alpha})`;
      ctx.beginPath();
      const st = step * k;
      for (let x = Math.floor(v.x0 / st) * st; x < v.x1; x += st) { ctx.moveTo(x, v.y0); ctx.lineTo(x, v.y1); }
      for (let y = Math.floor(v.y0 / st) * st; y < v.y1; y += st) { ctx.moveTo(v.x0, y); ctx.lineTo(v.x1, y); }
      ctx.stroke();
    }
    if (!view) ctx.restore();
  }

  // A hand-lettered label with a tapered leader line from the anchor (ax, ay) to the text; p 0..1 draws it on.
  // o: size, color, font ('Caveat Brush'), lineW, bend, seed, rot. Line widths are divided by o.zoom^0.72.
  function label(ctx, text, x, y, ax, ay, p, o = {}) {
    if (p <= 0) return;
    const size = o.size ?? 64, z = Math.pow(o.zoom ?? 1, 0.72), color = o.color || '#e9f6ff';
    if (ax !== undefined) {
      const pts = smooth([[ax, ay], [(ax + x) / 2, (ay + y) / 2 + (o.bend ?? 18)], [x, y + size * 0.45 * Math.sign(ay - y || 1)]], false, 6);
      stroke(ctx, pts, { w: (o.lineW ?? 4) / z, c: color, p: clamp(p * 1.6), j: 0.5, seed: o.seed ?? 3 });
      if (p > 0.1) { ctx.beginPath(); ctx.arc(ax, ay, 8 / z, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); }
    }
    LOG.begin(text, 'label');
    letters(ctx, text, x, y, { size, font: o.font || 'Caveat Brush', weight: o.weight ?? 400, color, p: clamp(p * 1.3 - 0.2), seed: o.seed ?? 3, rot: o.rot ?? -0.03 });
    LOG.end();
  }

  // Risograph-style print: draw(ctx) paints the coverage of one ink (any colour, alpha counts); it is screened into
  // halftone dots of that ink at the given pitch and angle, offset a little for misregistration, and multiplied
  // onto what is already on the canvas (draw paper first). Call once per ink. Follows the approach of
  // riso-windowseat's print kit (MIT); written for this engine. pitch 6 to 8 px survives a phone re-encode.
  function riso(ctx, w, h, draw, { ink = '#ff48b0', pitch = 7, angle = 0.26, offset = [1.5, -1], alpha = 0.92 } = {}) {
    const key = 'riso' + w + 'x' + h;
    let buf = TEX.get(key);
    if (!buf) { buf = document.createElement('canvas'); buf.width = w; buf.height = h; TEX.set(key, buf); }
    const b = buf.getContext('2d', { willReadFrequently: true });
    b.setTransform(1, 0, 0, 1, 0, 0); b.clearRect(0, 0, w, h);
    draw(b);
    const data = b.getImageData(0, 0, w, h).data;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = alpha; ctx.fillStyle = ink;
    const c = Math.cos(angle), s = Math.sin(angle), R = Math.hypot(w, h);
    ctx.beginPath();
    for (let v = -R; v < R; v += pitch) for (let u = -R; u < R; u += pitch) {
      const x = w / 2 + u * c - v * s, y = h / 2 + u * s + v * c;
      if (x < -pitch || y < -pitch || x > w + pitch || y > h + pitch) continue;
      const xi = Math.min(w - 1, Math.max(0, x | 0)), yi = Math.min(h - 1, Math.max(0, y | 0));
      const cov = data[(yi * w + xi) * 4 + 3] / 255;
      if (cov < 0.03) continue;
      const r = pitch * 0.62 * Math.sqrt(cov);
      ctx.moveTo(x + offset[0] + r, y + offset[1]); ctx.arc(x + offset[0], y + offset[1], r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
  }

  // ---------- marks for more looks (hatching, marker, pencil, paper pieces, brush, glow, morph) ----------
  function bbox(pts) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }
  // Signed area: positive when the outline runs clockwise on screen (y down).
  function area(pts) { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
  // A closed outline pushed out (d > 0) or in (d < 0) along its normals, resampled every step px. Good for smooth
  // shapes; sharp concave corners may loop.
  function offset(pts, d, step = 4) {
    const { P } = resample(pts.concat([pts[0]]), step), n = P.length - 1, dir = area(pts) > 0 ? 1 : -1;
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = P[(i - 1 + n) % n], b = P[(i + 1) % n];
      let nx = b[1] - a[1], ny = -(b[0] - a[0]); const l = Math.hypot(nx, ny) || 1;
      out.push([P[i][0] - nx / l * d * dir, P[i][1] - ny / l * d * dir]);
    }
    return out;
  }
  // Parallel lines clipped to a closed outline: hatching (ballpoint, engraving, comic shade), or white gouges for a
  // linocut (color: the paper colour, taper: true). o: angle (radians), gap (px), w, color, cross (1 to 3
  // directions, each turned 60 degrees), j (wobble), taper (tapered ink strokes instead of even lines), a, seed,
  // keep(x, y) -> bool to drop lines where the tone is light (sampled at each line's middle).
  function hatch(ctx, pts, o = {}) {
    const b = bbox(pts), gap = o.gap ?? 10, w = o.w ?? 2, R = rng(o.seed ?? 5), dirs = o.cross ?? 1;
    const reach = Math.hypot(b.w, b.h) / 2 + gap;
    ctx.save(); trace(ctx, pts); ctx.clip();
    ctx.globalAlpha *= o.a ?? 1; ctx.strokeStyle = o.color ?? '#1d1a2e'; ctx.lineWidth = w; ctx.lineCap = 'round';
    for (let d = 0; d < dirs; d++) {
      const ang = (o.angle ?? -0.8) + d * Math.PI / 3, c = Math.cos(ang), s = Math.sin(ang);
      if (!o.taper) ctx.beginPath();
      for (let v = -reach; v <= reach; v += gap) {
        const vv = v + (R() - 0.5) * gap * 0.25, mx = b.cx - s * vv, my = b.cy + c * vv;
        if (o.keep && !o.keep(mx, my)) continue;
        const a0 = [mx - c * reach, my - s * reach], a1 = [mx + c * reach, my + s * reach];
        if (o.taper) stroke(ctx, [a0, a1], { w, c: o.color ?? '#1d1a2e', j: o.j ?? 1.2, seed: (o.seed ?? 5) + v, taperLen: reach * 0.5 });
        else { ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); }
      }
      if (!o.taper) ctx.stroke();
    }
    ctx.restore();
  }
  // A felt-marker or crayon fill: back-and-forth zigzag strokes across the shape that overshoot its edge a little,
  // multiplied so overlaps darken like real marker. o: w (nib), gap, angle, overshoot (px past the edge; 0 clips
  // exactly), a, seed, mode ('multiply').
  function scribble(ctx, pts, color, o = {}) {
    const b = bbox(pts), w = o.w ?? 14, gap = o.gap ?? w * 0.8, ang = o.angle ?? -0.45, R = rng(o.seed ?? 9);
    const c = Math.cos(ang), s = Math.sin(ang), reach = Math.hypot(b.w, b.h) / 2 + w;
    ctx.save();
    trace(ctx, (o.overshoot ?? 4) > 0 ? wobble(offset(pts, o.overshoot ?? 4), 2.5, o.seed ?? 9, 10) : pts); ctx.clip();
    ctx.globalCompositeOperation = o.mode ?? 'multiply'; ctx.globalAlpha *= o.a ?? 0.9;
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    let first = true, sideFlip = 1;
    for (let v = -reach; v <= reach; v += gap) {
      const ex = reach * (0.92 + R() * 0.12) * sideFlip, mx = b.cx - s * v, my = b.cy + c * v;
      const x = mx + c * ex, y = my + s * ex;
      if (first) { ctx.moveTo(mx - c * ex, my - s * ex); first = false; }
      ctx.lineTo(x, y);
      sideFlip = -sideFlip;
    }
    ctx.stroke();
    ctx.restore();
  }
  // A graphite line: two or three light, slightly different passes of a thin stroke, as a pencil goes over a line.
  // o: w (2.4), color, passes (2), j (wobble), a (0.7), p (drawn length), seed.
  function pencil(ctx, pts, o = {}) {
    const n = o.passes ?? 2;
    for (let i = 0; i < n; i++) stroke(ctx, pts, { w: (o.w ?? 2.4) * (1 - i * 0.2), c: o.color ?? '#4a4540', j: (o.j ?? 1.6) + i * 0.8, a: (o.a ?? 0.7) * (1 - i * 0.25), p: o.p ?? 1, seed: (o.seed ?? 1) + i * 17, taperLen: 18, closed: o.closed });
  }
  // A torn edge: the outline resampled and pushed in and out by fine noise (paper fibres). amp in px.
  function torn(pts, { amp = 4, seed = 1, step = 3 } = {}) {
    const { P, S } = resample(pts.concat([pts[0]]), step), n = P.length - 1, out = [];
    for (let i = 0; i < n; i++) {
      const a = P[(i - 1 + n) % n], b = P[(i + 1) % n]; let nx = b[1] - a[1], ny = -(b[0] - a[0]); const l = Math.hypot(nx, ny) || 1;
      const k = amp * (noise1(S[i] * 0.09 + seed * 7.3) * 0.7 + noise1(S[i] * 0.45 + seed) * 0.3);
      out.push([P[i][0] + nx / l * k, P[i][1] + ny / l * k]);
    }
    return out;
  }
  // A piece of paper: a torn white fibrous border (edge px wide) around a coloured piece, lifted off the page by a
  // soft shadow that grows with lift (px). o: fill, edge (border width; 0 for a clean scissor cut), edgeColor,
  // lift, light [dx, dy] (shadow direction), texture (grain), seed, a.
  function piece(ctx, pts, o = {}) {
    const seed = o.seed ?? 1, lift = o.lift ?? 8, edge = o.edge ?? 6, [lx, ly] = o.light || [0.45, 0.8];
    const outer = edge > 0 ? torn(offset(pts, edge), { amp: Math.max(2, edge * 0.7), seed }) : pts;
    const inner = edge > 0 ? torn(pts, { amp: 1.6, seed: seed + 5 }) : pts;
    ctx.save(); ctx.globalAlpha *= o.a ?? 1;
    ctx.save();
    ctx.shadowColor = `rgba(45,30,15,${Math.min(0.5, 0.22 + lift * 0.02)})`; ctx.shadowBlur = lift * 1.6;
    ctx.shadowOffsetX = lx * lift; ctx.shadowOffsetY = ly * lift;
    trace(ctx, outer); ctx.fillStyle = edge > 0 ? (o.edgeColor ?? '#fbf7ee') : o.fill; ctx.fill();
    ctx.restore();
    trace(ctx, inner); ctx.fillStyle = o.fill ?? '#e86a4a'; ctx.fill();
    if ((o.texture ?? 0.35) > 0) {
      ctx.save(); trace(ctx, outer); ctx.clip();
      const b = bbox(outer);
      ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha *= o.texture ?? 0.35;
      const pat = ctx.createPattern(grainTile(), 'repeat'); pat.setTransform(new DOMMatrix().translateSelf((seed * 97) % 256, (seed * 53) % 256));
      ctx.fillStyle = pat; ctx.fillRect(b.x0, b.y0, b.w, b.h);
      ctx.restore();
    }
    ctx.restore();
  }
  // A strip of tape centred on (x, y): translucent, with zigzag torn ends. o: color, a.
  function tape(ctx, x, y, w, h, angle = 0, o = {}) {
    const R = rng(o.seed ?? 3), pts = [];
    const n = Math.max(4, Math.round(h / 6));
    for (let i = 0; i <= n; i++) pts.push([-w / 2 + (i % 2 ? 4 : -2) * (0.5 + R()), -h / 2 + h * i / n]);
    for (let i = n; i >= 0; i--) pts.push([w / 2 + (i % 2 ? -4 : 2) * (0.5 + R()), -h / 2 + h * i / n]);
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    trace(ctx, pts); ctx.fillStyle = o.color ?? 'rgba(236,224,180,0.78)'; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(-w / 2, -h / 2 + h * 0.12, w, h * 0.12);
    ctx.restore();
  }
  // Light from a named source (a lamp, a star, a lit window): a soft radial bloom added to what is under it.
  // Use only on things that emit light; the look's palette decides. o: a (strength), core (white-hot core 0..1).
  function glow(ctx, x, y, r, color, o = {}) {
    const a = o.a ?? 0.6;
    ctx.save(); ctx.globalCompositeOperation = o.mode ?? 'screen';
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, alpha(color, a)); g.addColorStop(0.25, alpha(color, a * 0.45)); g.addColorStop(1, alpha(color, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    if (o.core) { const c = ctx.createRadialGradient(x, y, 0, x, y, r * 0.12); c.addColorStop(0, `rgba(255,255,255,${o.core})`); c.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = c; ctx.fillRect(x - r, y - r, r * 2, r * 2); }
    ctx.restore();
  }
  // A dry brush stroke: many bristle lines across the width that run out of ink toward the end, with the press
  // swelling the middle. Sumi-e and gouache dry brush. o: w, color, dry (0 wet .. 1 very dry), p (drawn length),
  // bristles, seed, a, profile(u) -> width factor along the stroke (default: a press that swells in the middle and
  // lifts at both ends; a leaf is u => Math.sin(Math.PI * Math.pow(u, 0.6)), a stalk segment u => 0.9).
  function brush(ctx, pts, o = {}) {
    const w = o.w ?? 30, p = o.p ?? 1, dry = o.dry ?? 0.5, seed = o.seed ?? 1, nb = o.bristles ?? Math.max(6, Math.round(w / 2.2));
    const profile = o.profile || (u => Math.pow(Math.sin(Math.PI * clamp(u * 0.85 + 0.08)), 0.6));
    const { P, S, L } = resample(pts, 3); if (L < 1) return;
    const end = L * p;
    ctx.save(); ctx.globalAlpha *= o.a ?? 1; ctx.strokeStyle = o.color ?? '#1b1714'; ctx.lineCap = 'round';
    ctx.lineWidth = (w / nb) * 1.7;
    for (let k = 0; k < nb; k++) {
      const off = (k / (nb - 1) - 0.5), bs = seed * 31 + k * 7.7;
      ctx.beginPath(); let on = false;
      for (let i = 0; i < P.length && S[i] <= end; i++) {
        const u = S[i] / L, press = profile(u);
        const a0 = P[Math.max(0, i - 1)], a1 = P[Math.min(P.length - 1, i + 1)];
        let nx = -(a1[1] - a0[1]), ny = a1[0] - a0[0]; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
        const x = P[i][0] + nx * off * w * press, y = P[i][1] + ny * off * w * press;
        const ink = noise1(S[i] * 0.04 + bs) * 0.5 + 0.5 > dry * Math.pow(u, 1.3) * 1.6 + Math.abs(off) * dry * 0.6;
        if (ink) { if (on) ctx.lineTo(x, y); else ctx.moveTo(x, y); on = true; } else on = false;
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  // A contour whose weight follows the light: thin on the lit side, heavy on the side away from it (marker comic,
  // storybook). o: w (heaviest width), min (lightest as a share of w), light [dx, dy] toward the light, color, seed.
  function contour(ctx, pts, o = {}) {
    const w = o.w ?? 8, mn = o.min ?? 0.3, [lx, ly] = o.light || [-0.6, -0.8], ll = Math.hypot(lx, ly) || 1;
    const { P } = resample(pts.concat([pts[0]]), 3), n = P.length - 1, dir = area(pts) > 0 ? 1 : -1;
    const left = [], right = [];
    for (let i = 0; i <= n; i++) {
      const a = P[(i - 1 + n) % n], b = P[(i + 1) % n];
      let nx = b[1] - a[1], ny = -(b[0] - a[0]); const l = Math.hypot(nx, ny) || 1; nx = -nx / l * dir; ny = -ny / l * dir; // outward
      const away = clamp(-(nx * lx + ny * ly) / ll * 0.5 + 0.5);
      const ww = w * (mn + (1 - mn) * Math.pow(away, 1.4)) * (0.9 + 0.2 * noise1(i * 0.11 + (o.seed ?? 2))) / 2;
      const q = P[i % n];
      left.push([q[0] + nx * ww, q[1] + ny * ww]); right.push([q[0] - nx * ww, q[1] - ny * ww]);
    }
    ctx.save(); ctx.fillStyle = o.color ?? '#1d1a2e'; ctx.beginPath();
    for (const ring of [left, right]) { ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
    ctx.fill('evenodd');
    ctx.restore();
  }
  // Morph between two closed outlines: both resampled to n points by arc length, b's start turned to the point
  // nearest a's start, then blended. k 0 gives a, 1 gives b. Use for shape handoffs (a dot becomes a card).
  function morph(a, b, k, n = 120) {
    const res = pts => { const { P, L } = resample(pts.concat([pts[0]]), 1); const out = []; for (let i = 0; i < n; i++) out.push(P[Math.min(P.length - 1, Math.round(i / n * (P.length - 1)))]); return { out, L }; };
    const A = res(a).out; let B = res(b).out;
    if ((area(a) > 0) !== (area(b) > 0)) B = B.slice().reverse();
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.hypot(B[i][0] - A[0][0], B[i][1] - A[0][1]); if (d < bd) { bd = d; best = i; } }
    B = B.slice(best).concat(B.slice(0, best));
    return A.map((p, i) => [lerp(p[0], B[i][0], k), lerp(p[1], B[i][1], k)]);
  }
  // A regular polygon or star outline (sides, inner ratio for a star), for geometric looks and morph targets.
  function ngon(cx, cy, r, sides, rot = -Math.PI / 2, inner = 1) {
    const pts = [], m = inner === 1 ? sides : sides * 2;
    for (let i = 0; i < m; i++) { const a = rot + i / m * Math.PI * 2, rr = inner !== 1 && i % 2 ? r * inner : r; pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
    return pts;
  }

  // A full-frame canvas inside a scene root, sized to the video. Returns its 2-D context.
  function canvasLayer(root, w, h) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    // A scene root sits 44 px down the stage (stage.css .scene); lift a full-frame canvas back to the stage top,
    // or the frame shows a band of background at the top and loses its bottom 44 px.
    const lift = root.classList && root.classList.contains('scene') ? (parseFloat(getComputedStyle(root).top) || 0) : 0;
    Object.assign(cv.style, { position: 'absolute', left: '0', top: -lift + 'px', width: w + 'px', height: h + 'px' });
    root.appendChild(cv);
    return cv.getContext('2d');
  }

  window.Ink = {
    clamp, lerp, noise1, noise2, rng, ell, rrect, smooth, qbez, xform, resample, trace, wobble,
    hex, mix, shade, alpha, stroke, wash, sticker, groundShadow, grain, grainTile, noiseTile, letters, measure, canvasLayer,
    paper, paperTexture, blueprint, label, riso,
    bbox, area, offset, hatch, scribble, pencil, torn, piece, tape, glow, brush, contour, morph, ngon,
  };
})();
