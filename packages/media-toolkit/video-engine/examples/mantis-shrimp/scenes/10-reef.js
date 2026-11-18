// The World layer's reef set: water, light rays, far reef, mid coral, sand with caustics, rocks, anemone, seagrass,
// drifting particles, a far fish school, foreground kelp. Static layers are drawn once into offscreen canvases at
// 1.5x and placed with the camera's parallax; living things are drawn every frame.
'use strict';
const Reef = (() => {
  const SC = 1.5;              // offscreen resolution multiplier
  const GROUND = 1150;         // sand surface (world y) at the action plane
  const layers = {};

  function offscreen(x0, y0, w, h, draw) {
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(w * SC); cv.height = Math.ceil(h * SC);
    const c = cv.getContext('2d');
    c.scale(SC, SC); c.translate(-x0, -y0);
    draw(c);
    return { cv, x0, y0, w, h };
  }
  function place(ctx, L) { ctx.drawImage(L.cv, L.x0, L.y0, L.w, L.h); }

  // A coral or rock silhouette: a lumpy blob.
  function lump(cx, cy, rx, ry, seed, n = 9) {
    const r = Ink.rng(seed), pts = [];
    for (let i = 0; i < n; i++) {
      const a = Math.PI + i / (n - 1) * Math.PI;
      const k = 0.78 + r() * 0.35;
      pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
    }
    pts.push([cx + rx, cy + ry * 0.2], [cx - rx, cy + ry * 0.2]);
    return Ink.smooth(pts, true, 6);
  }
  // Branching coral as tapered strokes from a base.
  function branches(c, x, y, h, color, line, seed, spread = 0.9) {
    const r = Ink.rng(seed);
    const grow = (x0, y0, ang, len, w, depth) => {
      const pts = [];
      let px = x0, py = y0, a = ang;
      for (let i = 0; i <= 6; i++) { pts.push([px, py]); a += (r() - 0.5) * 0.25; px += Math.cos(a) * len / 6; py += Math.sin(a) * len / 6; }
      Ink.stroke(c, pts, { w: w + 5, c: line, taper: false, j: 0.4, seed: seed + depth });
      Ink.stroke(c, pts, { w, c: color, taper: false, j: 0.4, seed: seed + depth });
      if (depth < 3) {
        const n = 2;
        for (let k = 0; k < n; k++) grow(px, py, a + (k ? 1 : -1) * (0.35 + r() * 0.3) * spread, len * 0.62, w * 0.72, depth + 1);
      }
      // rounded tip
      c.beginPath(); c.arc(px, py, w * 0.62, 0, Math.PI * 2); c.fillStyle = Ink.shade(color, 0.25); c.fill();
    };
    grow(x, y, -Math.PI / 2 + (r() - 0.5) * 0.3, h, h * 0.16, 0);
  }
  // A sea fan: a mesh of thin strokes.
  function fan(c, x, y, h, color, seed) {
    const r = Ink.rng(seed);
    for (let i = 0; i < 14; i++) {
      const a = -Math.PI / 2 + (i / 13 - 0.5) * 1.6;
      const pts = Ink.smooth([[x, y], [x + Math.cos(a) * h * 0.4, y + Math.sin(a) * h * 0.45], [x + Math.cos(a) * h * (0.85 + r() * 0.15), y + Math.sin(a) * h * (0.9 + r() * 0.1)]], false, 5);
      Ink.stroke(c, pts, { w: 7, c: color, j: 1, seed: seed + i });
    }
    for (let k = 1; k <= 4; k++) {
      const pts = [];
      for (let i = 0; i <= 12; i++) { const a = -Math.PI / 2 + (i / 12 - 0.5) * 1.6; pts.push([x + Math.cos(a) * h * k / 4.4, y + Math.sin(a) * h * k / 4.2]); }
      Ink.stroke(c, pts, { w: 4, c: color, j: 1.5, seed: seed + 30 + k, a: 0.8 });
    }
  }
  // Tube sponges: rounded tubes with dark openings.
  function tubes(c, x, y, h, color, seed) {
    const r = Ink.rng(seed);
    for (let i = 0; i < 3; i++) {
      const tx = x + (i - 1) * h * 0.32, th = h * (0.6 + r() * 0.45), w = h * 0.22;
      Ink.sticker(c, Ink.rrect(tx - w / 2, y - th, w, th + 10, w * 0.45), { fill: color, lineW: 4, line: Ink.shade(color, -0.5), seed: seed + i, texture: 0.25 });
      c.beginPath(); c.ellipse(tx, y - th + 10, w * 0.32, w * 0.16, 0, 0, Math.PI * 2); c.fillStyle = Ink.shade(color, -0.55); c.fill();
    }
  }

  function build() {
    // far reef: silhouettes in water colour
    layers.far = offscreen(-900, 500, 2900, 900, c => {
      const col = Ink.mix(PAL.waterFar, PAL.waterDeep, 0.25);
      for (let i = 0; i < 16; i++) {
        const x = -850 + i * 180 + (i % 3) * 30, h = 160 + ((i * 53) % 5) * 45;
        Ink.trace(c, lump(x, 1180, 140 + (i % 4) * 30, h, 70 + i)); c.fillStyle = col; c.fill();
      }
      c.fillStyle = col; c.fillRect(-900, 1150, 2900, 300);
      // a few far branches
      for (let i = 0; i < 9; i++) branches(c, -700 + i * 300, 1060 - (i % 2) * 40, 150 + (i % 3) * 40, Ink.mix(col, '#ffffff', 0.06), col, 300 + i, 0.8);
    });
    // mid coral ridge, hazed toward the water colour
    layers.mid = offscreen(-800, 640, 2700, 760, c => {
      const haze = k => Ink.mix(k, Ink.mix(PAL.waterMid, PAL.waterTop, 0.3), 0.6);
      const ridge = Ink.smooth([[-800, 1150], [-500, 1100], [-200, 1125], [100, 1085], [400, 1110], [700, 1080], [1000, 1105], [1300, 1090], [1600, 1110], [1900, 1100], [1900, 1400], [-800, 1400]], true, 8);
      Ink.sticker(c, ridge, { fill: Ink.mix(PAL.sandDark, PAL.waterMid, 0.5), line: false, shade: -0.08, light: 0.12, seed: 9, texture: 0.2 });
      const items = [
        ['fan', -480, 1110, 300, PAL.coralPurple], ['tubes', -160, 1115, 200, PAL.coralYellow],
        ['branch', 120, 1095, 230, PAL.coralOrange], ['lump', 330, 1110, 0, PAL.rock], ['fan', 560, 1090, 280, PAL.coralPink],
        ['tubes', 790, 1095, 190, PAL.coralTeal], ['branch', 1060, 1100, 240, PAL.coralPurple], ['fan', 1320, 1095, 320, PAL.coralOrange],
        ['tubes', 1650, 1105, 210, PAL.coralYellow],
      ];
      items.forEach(([kind, x, y, h, col], i) => {
        const k = haze(col);
        if (kind === 'branch') branches(c, x, y, h, k, Ink.shade(k, -0.35), 100 + i);
        else if (kind === 'fan') fan(c, x, y, h, k, 200 + i);
        else if (kind === 'tubes') tubes(c, x, y, h, k, 400 + i);
        else Ink.sticker(c, lump(x, y + 10, 150, 110, 500 + i), { fill: haze(PAL.rock), line: Ink.shade(haze(PAL.rock), -0.35), lineW: 5, seed: 500 + i });
      });
    });
    // sand at the action plane
    layers.sand = offscreen(-900, GROUND - 60, 3000, 1100, c => {
      const top = [];
      for (let x = -900; x <= 2100; x += 100) top.push([x, GROUND + Math.sin(x * 0.006) * 14 + Math.sin(x * 0.017 + 1) * 6]);
      const pts = Ink.smooth(top, false, 6).concat([[2100, GROUND + 1100], [-900, GROUND + 1100]]);
      Ink.trace(c, pts);
      const g = c.createLinearGradient(0, GROUND, 0, GROUND + 900);
      g.addColorStop(0, PAL.sand); g.addColorStop(1, Ink.mix(PAL.sand, PAL.waterMid, 0.35));
      c.fillStyle = g; c.fill();
      c.save(); Ink.trace(c, pts); c.clip();
      c.globalCompositeOperation = 'multiply'; c.globalAlpha = 0.35;
      c.fillStyle = c.createPattern(Ink.grainTile(), 'repeat'); c.fillRect(-900, GROUND - 60, 3000, 1100);
      c.restore();
      Ink.stroke(c, Ink.smooth(top, false, 6), { w: 6, c: PAL.sandLine, j: 0.8, seed: 3, a: 0.7 });
      // ripples
      const r = Ink.rng(11);
      for (let i = 0; i < 70; i++) {
        const x = -850 + r() * 2900, y = GROUND + 40 + Math.pow(r(), 1.4) * 700, w = 50 + r() * 90;
        Ink.stroke(c, [[x - w / 2, y], [x, y - 6], [x + w / 2, y]], { w: 4, c: PAL.sandDark, j: 0.6, seed: i, a: 0.7 });
      }
      // pebbles and tiny shells
      for (let i = 0; i < 60; i++) {
        const x = -850 + r() * 2900, y = GROUND + 25 + Math.pow(r(), 1.2) * 650, s = 6 + r() * 12;
        Ink.sticker(c, Ink.ell(x, y, s * 1.3, s * 0.8, 14), { fill: [PAL.rock, '#c9b8e8', '#ffffff', PAL.coralPink][i % 4], lineW: 2.5, wob: 0.4, seed: 600 + i, texture: 0, light: 0.3 });
      }
    });
    // rocks on the action plane (behind the actors)
    layers.rocks = offscreen(-700, 760, 2600, 520, c => {
      Ink.sticker(c, lump(-170, GROUND + 30, 260, 260, 801, 11), { fill: PAL.rock, line: PAL.rockLine, lineW: 7, seed: 801, shade: -0.25, light: 0.25 });
      Ink.sticker(c, lump(1180, GROUND + 30, 230, 200, 802, 11), { fill: Ink.mix(PAL.rock, '#ff9fbf', 0.2), line: PAL.rockLine, lineW: 7, seed: 802, shade: -0.25, light: 0.25 });
      branches(c, -260, GROUND - 190, 170, PAL.coralOrange, '#8a3b10', 901);
      tubes(c, 1250, GROUND - 120, 150, PAL.coralTeal, 902);
    });
    // caustic tile (tileable ridged noise)
    layers.caustic = causticTile(384);
    // foreground pieces, blurred (depth of field): a kelp cluster and a coral clump
    layers.fgKelp = (() => {
      const cv = document.createElement('canvas'); cv.width = 460; cv.height = 1000;
      const c = cv.getContext('2d'); c.filter = 'blur(9px)';
      for (let i = 0; i < 4; i++) {
        const x = 90 + i * 80, pts = [];
        for (let j = 0; j <= 10; j++) pts.push([x + Math.sin(j * 0.7 + i) * 34, 1000 - j * (92 - i * 14)]);
        Ink.stroke(c, Ink.smooth(pts, false, 5), { w: 66 - i * 9, c: Ink.mix(PAL.kelp, '#0d3b4f', 0.15 + i * 0.12), j: 2, seed: 70 + i });
      }
      return cv;
    })();
    layers.fgClump = (() => {
      const cv = document.createElement('canvas'); cv.width = 620; cv.height = 420;
      const c = cv.getContext('2d'); c.filter = 'blur(8px)';
      Ink.trace(c, lump(360, 430, 280, 260, 77, 11)); c.fillStyle = Ink.mix(PAL.rock, '#1b1640', 0.35); c.fill();
      Ink.trace(c, lump(190, 430, 170, 190, 78, 9)); c.fillStyle = Ink.mix(PAL.coralOrange, '#3a1030', 0.35); c.fill();
      for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(120 + i * 34, 300 - Math.sin(i) * 30, 16, 0, Math.PI * 2); c.fillStyle = Ink.mix(PAL.coralYellow, '#3a1030', 0.3); c.fill(); }
      return cv;
    })();
  }

  function causticTile(n) {
    const cv = document.createElement('canvas'); cv.width = cv.height = n;
    const c = cv.getContext('2d'), id = c.createImageData(n, n);
    const P = 6; // periods across the tile
    const h = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
    const per = (x, y, p) => {
      const w = v => ((v % p) + p) % p, xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const L = (a, b, t) => a + (b - a) * t;
      return L(L(h(w(xi), w(yi)), h(w(xi + 1), w(yi)), u), L(h(w(xi), w(yi + 1)), h(w(xi + 1), w(yi + 1)), u), v);
    };
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const u = x / n * P, v = y / n * P;
      const a = per(u, v, P) * 0.65 + per(u * 2, v * 2, P * 2) * 0.35;
      const ridge = Math.pow(1 - Math.abs(a * 2 - 1), 7);
      const i = (y * n + x) * 4;
      id.data[i] = 255; id.data[i + 1] = 255; id.data[i + 2] = 240; id.data[i + 3] = Math.min(255, ridge * 255 * 1.4);
    }
    c.putImageData(id, 0, 0);
    return cv;
  }

  // ---------- per-frame parts ----------
  function water(ctx, t, cam, W, H) {
    const c = cam.at(t);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const off = (c.y - 960) * 0.15;
    const g = ctx.createLinearGradient(0, -off - 200, 0, H - off + 300);
    g.addColorStop(0, PAL.waterTop); g.addColorStop(0.42, PAL.waterMid); g.addColorStop(1, PAL.waterDeep);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  function rays(ctx, t, cam, W, H, a = 1) {
    const c = cam.at(t);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'screen';
    const ox = -(c.x - 540) * 0.25;
    for (let i = 0; i < 6; i++) {
      const x = ox + i * 260 - 200 + Motion.wander(t, 0.05, i + 1) * 60;
      const w = 70 + (i % 3) * 50, len = H * 1.1;
      const s = 0.07 + 0.05 * (0.5 + 0.5 * Motion.wander(t, 0.11, i + 7));
      const g = ctx.createLinearGradient(0, 0, 0, len);
      g.addColorStop(0, `rgba(255,255,230,${s * 2.2 * a})`); g.addColorStop(1, 'rgba(255,255,230,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(x, -20); ctx.lineTo(x + w, -20); ctx.lineTo(x + w * 2.6 + 380, len); ctx.lineTo(x + 380, len); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  function fishSchool(ctx, t, cam) {
    cam.apply(ctx, t, 0.35);
    for (let i = 0; i < 14; i++) {
      const base = -500 + ((t * 38 + i * 37) % 2400);
      const x = base + (i % 4) * 26, y = 640 + (i % 5) * 28 + Math.sin(t * 2 + i) * 8;
      ctx.save(); ctx.translate(x, y); ctx.scale(0.9 + (i % 3) * 0.15, 0.9 + (i % 3) * 0.15);
      ctx.fillStyle = Ink.mix('#ffd34a', PAL.waterMid, 0.55);
      ctx.beginPath(); ctx.ellipse(0, 0, 18, 8, 0, 0, Math.PI * 2); ctx.fill();
      const wag = Math.sin(t * 12 + i) * 3;
      ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-27, -8 + wag); ctx.lineTo(-27, 8 + wag); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
  function caustics(ctx, t, cam) {
    cam.apply(ctx, t, 1);
    ctx.save();
    ctx.beginPath(); ctx.rect(-900, GROUND + 6, 3000, 1100); ctx.clip();
    ctx.globalCompositeOperation = 'screen';
    for (const [k, vx, vy, a, sc] of [[0, 14, 6, 0.2, 1.4], [1, -10, 9, 0.16, 1.1]]) {
      const pat = ctx.createPattern(layers.caustic, 'repeat');
      pat.setTransform(new DOMMatrix().translateSelf(t * vx + k * 120, GROUND + t * vy).scaleSelf(sc, sc * 0.55));
      ctx.globalAlpha = a; ctx.fillStyle = pat; ctx.fillRect(-900, GROUND, 3000, 1100);
    }
    ctx.restore();
  }
  function anemone(ctx, t, x, y, s = 1, color = PAL.coralPink) {
    for (let i = 0; i < 11; i++) {
      const a = -Math.PI / 2 + (i / 10 - 0.5) * 2.2;
      const sway = Motion.wander(t, 0.35, i + 3) * 0.25;
      const pts = [];
      for (let j = 0; j <= 6; j++) { const u = j / 6, q = a + sway * u * 1.5; pts.push([x + Math.cos(q) * 90 * s * u + Math.sin(u * 3 + t * 1.5 + i) * 4, y + Math.sin(q) * 100 * s * u]); }
      Ink.stroke(ctx, pts, { w: 16 * s, c: Ink.shade(color, -0.45), j: 0, taperLen: 30 });
      Ink.stroke(ctx, pts, { w: 11 * s, c: color, j: 0, taperLen: 30 });
      const e = pts[pts.length - 1];
      ctx.beginPath(); ctx.arc(e[0], e[1], 6 * s, 0, Math.PI * 2); ctx.fillStyle = Ink.shade(color, 0.45); ctx.fill();
    }
    Ink.sticker(ctx, Ink.ell(x, y + 6, 46 * s, 26 * s, 24), { fill: Ink.shade(color, -0.2), lineW: 5, seed: 41 });
  }
  function seagrass(ctx, t, x, y, n = 5, h = 120, seed = 1) {
    for (let i = 0; i < n; i++) {
      const bx = x + (i - n / 2) * 12, hh = h * (0.7 + ((i * 37 + seed) % 7) / 14);
      const sway = Motion.wander(t, 0.4, i + seed) * 26;
      const pts = Ink.smooth([[bx, y], [bx + sway * 0.3, y - hh * 0.4], [bx + sway, y - hh]], false, 6);
      Ink.stroke(ctx, pts, { w: 13, c: PAL.kelpLine, taperLen: 50, j: 0 });
      Ink.stroke(ctx, pts, { w: 8, c: Ink.mix(PAL.kelp, '#9be36b', (i % 3) * 0.25), taperLen: 50, j: 0 });
    }
  }
  // Rising bubbles from a source; deterministic stream.
  function bubbleStream(ctx, t, x, y, { rate = 1.4, rise = 160, seed = 1, size = 1, until = 1e9, from = -1e9, height = 900 } = {}) {
    const r = Ink.rng(seed);
    const period = 1 / rate;
    const first = Math.floor((t - height / rise) / period) - 1;
    for (let k = Math.max(first, Math.floor(from / period)); k * period <= Math.min(t, until); k++) {
      const born = k * period + ((Math.sin(k * 12.9 + seed) * 43758.5) % 1 + 1) % 1 * period * 0.6;
      const age = t - born;
      if (age < 0) continue;
      const rr = (5 + (((k * 7 + seed) % 5)) * 2.5) * size;
      const by = y - age * rise * (1 + rr / 40);
      if (y - by > height) continue;
      const bx = x + Math.sin(age * 4 + k) * 8;
      bubble(ctx, bx, by, rr * Math.min(1, age * 6));
    }
  }
  function bubble(ctx, x, y, r, a = 1) {
    if (r <= 0.5) return;
    ctx.save(); ctx.globalAlpha *= a;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(220,255,255,0.22)'; ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.18); ctx.strokeStyle = 'rgba(240,255,255,0.85)'; ctx.stroke();
    ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fill();
    ctx.restore();
  }
  // Marine snow at several depths, drifting slowly.
  function particles(ctx, t, cam, W, H, near = false) {
    const r = Ink.rng(near ? 77 : 33);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const c = cam.at(t);
    const n = near ? 14 : 60;
    for (let i = 0; i < n; i++) {
      const d = near ? 1.4 + r() * 0.4 : 0.3 + r() * 0.7;
      const x0 = r() * W, y0 = r() * H, vx = (r() - 0.5) * 10, vy = -4 - r() * 10;
      let x = x0 + vx * t - (c.x - 540) * d * c.zoom, y = y0 + vy * t - (c.y - 960) * d * c.zoom + Math.sin(t * 0.7 + i) * 6;
      x = ((x % W) + W) % W; y = ((y % H) + H) % H;
      const s = (near ? 5 : 1.5 + d * 2.2) * Math.pow(c.zoom, 0.5);
      ctx.globalAlpha = near ? 0.35 : 0.25 + d * 0.35;
      ctx.fillStyle = '#f4fff8';
      ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // Everything behind the actors.
  function back(ctx, t, cam, W, H) {
    water(ctx, t, cam, W, H);
    rays(ctx, t, cam, W, H);
    fishSchool(ctx, t, cam);
    cam.apply(ctx, t, 0.35); place(ctx, layers.far);
    particles(ctx, t, cam, W, H, false);
    cam.apply(ctx, t, 0.65); place(ctx, layers.mid);
    cam.apply(ctx, t, 1); place(ctx, layers.sand);
    caustics(ctx, t, cam);
    cam.apply(ctx, t, 1); place(ctx, layers.rocks);
    anemone(ctx, t, -60, GROUND + 10, 1.05, PAL.coralPink);
    seagrass(ctx, t, 1020, GROUND + 30, 6, 130, 3);
    seagrass(ctx, t, -380, GROUND + 40, 5, 150, 9);
    bubbleStream(ctx, t, -40, GROUND - 60, { rate: 0.9, seed: 5, size: 0.9 });
    bubbleStream(ctx, t, 1230, GROUND - 120, { rate: 0.7, seed: 8, size: 1.1 });
  }
  // Everything in front of the actors (blurred foreground pieces anchored to the frame corners, near particles).
  // A starfish on the near sand that watches the action (blinks, glances at the punches).
  function starfish(ctx, t, x, y, s, look) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(0.2 + Math.sin(t * 0.8) * 0.03); ctx.scale(s, s);
    const pts = [];
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 34 : 86; pts.push([Math.cos(a) * r, Math.sin(a) * r * 0.82]); }
    Ink.sticker(ctx, Ink.smooth(pts, true, 5), { fill: '#ff8a5b', line: '#8a2a10', lineW: 6, seed: 55, light: 0.3 });
    for (const [dx, dy] of [[0, -50], [44, -14], [-44, -14], [26, 36], [-26, 36]]) { ctx.beginPath(); ctx.arc(dx, dy, 4.5, 0, Math.PI * 2); ctx.fillStyle = '#ffd2a8'; ctx.fill(); }
    for (const side of [-1, 1]) Cast.eye(ctx, side * 15, -8, 12, { look, lid: Motion.blink(t, 13), skin: '#ff8a5b', line: '#8a2a10', lineW: 3.5, side });
    Cast.mouth(ctx, 0, 14, 16, 'smile', 0, { line: '#8a2a10', lineW: 3 });
    ctx.restore();
  }
  function front(ctx, t, cam, W, H) {
    const sway = Motion.wander(t, 0.25, 4) * 0.035;
    cam.apply(ctx, t, 1.18);
    const z1 = Math.pow(cam.keys[0][3], 1.18);
    const [fx, fy] = cam.anchor(250, 1600, 1.18);
    starfish(ctx, t, fx, fy, 1 / z1 * 1.25, [0.6, -0.8]);
    const [sx, sy] = cam.anchor(820, 1700, 1.18);
    ctx.save(); ctx.translate(sx, sy); ctx.scale(1 / z1, 1 / z1);
    Ink.sticker(ctx, Ink.smooth([[-60, 0], [-40, -50], [0, -64], [40, -50], [60, 0], [0, 14]], true, 5), { fill: '#fff1e0', line: '#9a6a4a', lineW: 5, seed: 57, light: 0.2 });
    for (let k = -2; k <= 2; k++) Ink.stroke(ctx, [[k * 8, 6], [k * 22, -52]], { w: 3, c: '#d9a37a', j: 0.3, seed: 60 + k });
    Ink.sticker(ctx, Ink.ell(130, 4, 30, 18, 20), { fill: '#c9b8e8', line: '#5a4a88', lineW: 4, seed: 58, light: 0.3 });
    ctx.restore();
    cam.apply(ctx, t, 1.5);
    const z0 = Math.pow(cam.keys[0][3], 1.5);
    const [kx, ky] = cam.anchor(70, H + 60, 1.5);
    ctx.save(); ctx.translate(kx, ky); ctx.rotate(sway); ctx.scale(1 / z0 * 1.2, 1 / z0 * 1.2); ctx.drawImage(layers.fgKelp, -230, -1000); ctx.restore();
    const [rx, ry] = cam.anchor(W - 60, H + 30, 1.5);
    ctx.save(); ctx.translate(rx, ry); ctx.scale(1 / z0 * 1.1, 1 / z0 * 1.1); ctx.drawImage(layers.fgClump, -310, -420); ctx.restore();
    particles(ctx, t, cam, W, H, true);
  }

  return { build, back, front, bubble, bubbleStream, anemone, seagrass, GROUND, layers, particles, rays };
})();
