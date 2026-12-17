// Pixel-art kit: draw on a small grid of cells, lock every cell to a declared palette, and blow it up by a whole
// number with smoothing off. Exposed as window.Pixel. Needs nothing else from the kit.
//
//   const px = Pixel.surface(180, 320, Pixel.PALETTES.dusk);   // 180x320 cells: 6x on a 1080x1920 frame
//   px.clear(0);                                               // palette index or colour
//   const c = px.ctx;  c.fillStyle = px.color(5); c.fillRect(10, 20, 30, 8);   // cell coordinates
//   Pixel.sprite(c, ['.aa.', 'abba', '.aa.'], 40, 60, { a: px.color(3), b: px.color(9) });
//   Pixel.dither(c, 0, 0, 180, 40, px.color(1), px.color(2), 0.5);
//   Pixel.text(c, 'SCORE 12', 4, 4, px.color(15));
//   px.present(ctx, 0, 0, 6);                                  // palette lock, then integer-scaled blit
//
// Traced art from the `pixel-art` tool (HD pixel art drawn by Codex and traced onto an exact grid) arrives as
// <project>/scenes/00-art-<name>.js, which calls Pixel.define(); scenes draw it with
//   Pixel.place(ctx, 'drink', 0, 0)            // at its own cell size (art.cell px a cell), whole pixels only
//   Pixel.place(ctx, 'giraffe', x, y, { scale: 2, flip: true })   // a whole-number multiple of that, mirrored
//   const art = Pixel.art('drink');            // { cols, rows, cell, palette, canvas } (canvas: 1 px a cell)
// Push in on detail with a new shot drawn at its own detail level, not by scaling a shot up: a 2x push turns HD
// cells into medium ones.
//
// Anything may be drawn on px.ctx (arcs, paths, images): present() maps every cell to the nearest palette colour
// and drops cells under half coverage, so anti-aliased edges become clean staircases and no off-palette colour
// reaches the frame. Animate on held cels: positions in whole cells and time stepped with Pixel.step(t, fps).
//
// Technique follows anidoodle's pixel-art plate (Apache-2.0, Copyright 2026 Alex Greenshpun): a declared palette,
// one cell as the mark, ordered dither for half tints, integer blow-up with no smoothing. Written for this engine;
// no code copied. See video-engine/THIRD_PARTY_NOTICES.md.
'use strict';
(function () {
  const hex = c => { const s = c.replace('#', ''); const v = s.length === 3 ? s.split('').map(ch => ch + ch).join('') : s; return [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16)); };

  // Sixteen-colour palettes written for this kit. Index 0 is the darkest, the rest run in ramps.
  const PALETTES = {
    // night city, warm windows: blues, a teal ramp, warm lights, skin, white
    dusk: ['#0e0b1e', '#1d1b3a', '#2d3266', '#3f5a9a', '#5fa0c8', '#9be3e6', '#1f4a43', '#2f7a5a', '#6cbf6a',
      '#f2e3b3', '#ffc85a', '#f58a3a', '#c74545', '#7a2f4f', '#e8a58c', '#fbfaf2'],
    // daylight meadow: sky, greens, earth, a red accent
    meadow: ['#1a1c2c', '#3b2f4a', '#5d4a3a', '#8b6a44', '#c99a5b', '#f2d39b', '#2a5c3f', '#3f8f4a', '#7cc95a',
      '#c6ef7e', '#2b6fa8', '#5aa9e6', '#a8e1ff', '#e23d3d', '#ffb0a0', '#ffffff'],
    // four greens, the handheld console look
    pocket: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  };

  // Ordered dither thresholds (4x4 Bayer), 0..1.
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);

  const cache = new Map();
  // A cell surface cols x rows with a palette. Reused across frames (same size and palette), cleared by clear().
  function surface(cols, rows, palette = PALETTES.dusk) {
    const key = cols + 'x' + rows + ':' + palette.join('');
    if (cache.has(key)) return cache.get(key);
    const cv = document.createElement('canvas'); cv.width = cols; cv.height = rows;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const out = document.createElement('canvas'); out.width = cols; out.height = rows;
    const rgb = palette.map(hex);
    const color = i => (typeof i === 'number' ? palette[i] : i);
    const near = new Map();
    function nearest(r, g, b) {
      const k = (r << 16) | (g << 8) | b;
      let j = near.get(k);
      if (j !== undefined) return j;
      let best = Infinity; j = 0;
      for (let i = 0; i < rgb.length; i++) {
        // weighted RGB distance: green counts most, as the eye does
        const dr = r - rgb[i][0], dg = g - rgb[i][1], db = b - rgb[i][2];
        const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
        if (d < best) { best = d; j = i; }
      }
      near.set(k, j);
      return j;
    }
    const s = {
      cols, rows, palette, ctx, canvas: cv, color,
      clear(c = 0) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = color(c); ctx.fillRect(0, 0, cols, rows); },
      // Map every cell to the palette (cells under half coverage become empty) and keep the result in s.locked.
      lock() {
        const id = ctx.getImageData(0, 0, cols, rows), d = id.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 128) { d[i + 3] = 0; continue; }
          const p = rgb[nearest(d[i], d[i + 1], d[i + 2])];
          d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2]; d[i + 3] = 255;
        }
        out.getContext('2d').putImageData(id, 0, 0);
        return out;
      },
      // Lock, then draw onto ctx at (x, y) with each cell scale x scale screen pixels (scale rounded to a whole
      // number, position to whole pixels, smoothing off).
      present(dst, x = 0, y = 0, scale = 6) {
        const k = Math.max(1, Math.round(scale));
        const img = s.lock();
        dst.save();
        dst.setTransform(1, 0, 0, 1, 0, 0);
        dst.imageSmoothingEnabled = false;
        dst.drawImage(img, Math.round(x), Math.round(y), cols * k, rows * k);
        dst.restore();
      },
    };
    cache.set(key, s);
    return s;
  }

  // Fill a rectangle of cells with a 4x4 ordered dither between colours a (k = 0) and b (k = 1). Cells, not alpha:
  // a half tint is a checker of two palette colours.
  function dither(ctx, x, y, w, h, a, b, k) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    ctx.fillStyle = a; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = b;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const kk = typeof k === 'function' ? k(x + i, y + j) : k;
      if (kk > BAYER[((y + j) & 3) * 4 + ((x + i) & 3)]) ctx.fillRect(x + i, y + j, 1, 1);
    }
  }
  // Vertical dithered gradient through a list of colours (a sky): bands blend through the Bayer pattern.
  function bands(ctx, x, y, w, h, colors) {
    const n = colors.length - 1;
    for (let j = 0; j < h; j++) {
      const u = (j / Math.max(1, h - 1)) * n, i = Math.min(n - 1, Math.floor(u)), f = u - i;
      for (let q = 0; q < w; q++) {
        ctx.fillStyle = f > BAYER[((y + j) & 3) * 4 + ((x + q) & 3)] ? colors[i + 1] : colors[i];
        ctx.fillRect(x + q, y + j, 1, 1);
      }
    }
  }
  // An ASCII sprite: rows of characters, each mapped to a colour by map; '.' and ' ' are empty. flip mirrors it.
  function sprite(ctx, rows, x, y, map, { flip = false } = {}) {
    x = Math.round(x); y = Math.round(y);
    const w = Math.max(...rows.map(r => r.length));
    for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
      const ch = rows[j][i];
      if (ch === '.' || ch === ' ' || !(ch in map)) continue;
      ctx.fillStyle = map[ch];
      ctx.fillRect(flip ? x + w - 1 - i : x + i, y + j, 1, 1);
    }
  }
  // A 3x5 pixel font for capitals, digits and a little punctuation; one cell gap between letters. Returns width.
  const GLYPHS = {
    A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
    F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
    K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
    P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
    U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
    Z: '111001010100111', 0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
    4: '101101111001001', 5: '111100110001110', 6: '011100111101111', 7: '111001010010010', 8: '111101111101111',
    9: '111101111001110', '!': '010010010000010', '?': '110001010000010', '.': '000000000000010', ',': '000000000010100',
    ':': '000010000010000', '-': '000000111000000', '+': '000010111010000', '%': '101001010100101', '/': '001001010100100',
    "'": '010010000000000', ' ': '000000000000000',
  };
  function text(ctx, str, x, y, color, { scale = 1, align = 'left' } = {}) {
    const s = String(str).toUpperCase(), wid = s.length * 4 * scale - scale;
    let cx = Math.round(align === 'center' ? x - wid / 2 : align === 'right' ? x - wid : x);
    y = Math.round(y);
    ctx.fillStyle = color;
    for (const ch of s) {
      const g = GLYPHS[ch] || GLYPHS['?'];
      for (let k = 0; k < 15; k++) if (g[k] === '1') ctx.fillRect(cx + (k % 3) * scale, y + Math.floor(k / 3) * scale, scale, scale);
      cx += 4 * scale;
    }
    return wid;
  }
  // Time held on cels: t stepped to fps drawings a second (pixel art reads best at 8 to 12).
  const step = (t, fps = 10) => Math.floor(t * fps + 1e-6) / fps;
  // Whole cells.
  const snap = v => Math.round(v);
  // An outline circle and a filled disc in cells, without anti-aliasing (midpoint rule).
  function disc(ctx, cx, cy, r, color) {
    ctx.fillStyle = color;
    for (let y = -r; y <= r; y++) { const w = Math.round(Math.sqrt(Math.max(0, r * r - y * y))); ctx.fillRect(Math.round(cx) - w, Math.round(cy) + y, w * 2 + 1, 1); }
  }

  // Traced art: cells as palette indices (255 transparent), decoded synchronously so a scene can use it at once and
  // the canvas never needs an image load.
  const ART = new Map();
  function define(name, a) {
    const bytes = atob(a.data);
    if (bytes.length !== a.cols * a.rows) throw new Error(`Pixel.define ${name}: ${bytes.length} cells, expected ${a.cols}x${a.rows}`);
    const cv = document.createElement('canvas'); cv.width = a.cols; cv.height = a.rows;
    const ctx = cv.getContext('2d');
    const id = ctx.createImageData(a.cols, a.rows), d = id.data, rgb = a.palette.map(hex);
    for (let i = 0; i < bytes.length; i++) {
      const k = bytes.charCodeAt(i);
      if (k === 255) continue;
      const c = rgb[k];
      if (!c) throw new Error(`Pixel.define ${name}: palette index ${k} out of range`);
      d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    ART.set(name, { name, cols: a.cols, rows: a.rows, cell: a.cell, palette: a.palette.slice(), canvas: cv });
  }
  function art(name) {
    const a = ART.get(name);
    if (!a) throw new Error(`no pixel art named ${name}: run \`pixel-art ... --engine <project> --name ${name}\` (defined: ${[...ART.keys()].join(', ') || 'none'})`);
    return a;
  }
  // Draw traced art with each cell art.cell * scale pixels (scale a whole number), at whole pixels, smoothing off.
  function place(ctx, name, x = 0, y = 0, { scale = 1, flip = false, alpha = 1 } = {}) {
    const a = art(name), k = a.cell * Math.max(1, Math.round(scale)), w = a.cols * k, h = a.rows * k;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = alpha;
    const px0 = Math.round(x), py0 = Math.round(y);
    if (flip) { ctx.translate(px0 + w, py0); ctx.scale(-1, 1); ctx.drawImage(a.canvas, 0, 0, w, h); } else ctx.drawImage(a.canvas, px0, py0, w, h);
    ctx.restore();
    return { x: px0, y: py0, w, h };
  }

  window.Pixel = { PALETTES, BAYER, surface, dither, bands, sprite, text, step, snap, disc, define, art, place };
})();
