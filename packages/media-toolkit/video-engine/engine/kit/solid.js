// Depth kit for 3D-feeling looks drawn in 2-D: an isometric grid with three-tone faces (Iso), low-poly meshes
// projected through a pinhole camera and flat-shaded by one sun (Poly), and soft-shaded primitives with contact
// shadows and depth blur for a rendered or clay look (Solid). Exposed as window.Iso, window.Poly and window.Solid.
// Needs kit/draw.js (Ink) for colours. No WebGL: everything is canvas paths, so frames stay a pure function of t.
//
//   const iso = Iso.create({ u: 60, origin: [W / 2, H * 0.6] });   // world x -> (u, u/2), y -> (-u, u/2), z up
//   iso.grid(ctx, -6, -6, 6, 6, '#e8e2d6');
//   iso.box(ctx, 0, 0, 0, 2, 2, 3, '#e86a4a');                     // top lightest, +y face middle, +x face darkest
//
//   const cam = Poly.camera({ eye: [0, 3, 9], target: [0, 1, 0], fov: 0.9, w: W, h: H });
//   Poly.draw(ctx, cam, [Poly.icosphere(1.6, 1, { seed: 3, jitter: 0.12, color: '#7cc0a8' })], { sun: [-0.5, 0.8, 0.4] });
//
//   Solid.sphere(ctx, x, y, r, '#ff8a5c');  Solid.capsule(ctx, a, b, r, '#4b7bff');  Solid.contact(ctx, x, y, rx, ry);
//
// The isometric and low-poly approaches follow anidoodle's isometric and low-poly plates (Apache-2.0, Copyright
// 2026 Alex Greenshpun): a true 2:1 grid with three tones per material by the cube rule, and hand projection with
// painter sorting and flat shading by facet normal. Written for this engine; no code copied.
'use strict';
(function () {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const shade = (c, k) => Ink.shade(c, k);

  // ---------------- Iso ----------------
  // A 2:1 isometric (dimetric) projection. World units: x runs down-right, y runs down-left, z up.
  function isoCreate({ u = 60, origin = [0, 0] } = {}) {
    const ZK = 1.2247; // vertical scale that keeps a cube looking like a cube on a 2:1 grid
    const p = (x, y, z = 0) => [origin[0] + (x - y) * u, origin[1] + (x + y) * u / 2 - z * u * ZK];
    const poly = (ctx, pts, fill, line) => {
      ctx.beginPath(); pts.forEach((q, i) => { const s = p(...q); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); });
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
      // a hairline of the same colour closes anti-aliasing seams between faces; an explicit line draws an edge
      ctx.lineWidth = line ? 2 : 1; ctx.strokeStyle = line || fill; ctx.lineJoin = 'round'; ctx.stroke();
    };
    // Three tones from one base colour (or pass {top, left, right}). left = the +y face, right = the +x face.
    const tones = c => (typeof c === 'string' ? { top: shade(c, 0.22), left: c, right: shade(c, -0.24) } : c);
    function box(ctx, x, y, z, dx, dy, dz, color, o = {}) {
      const t = tones(color);
      poly(ctx, [[x, y + dy, z], [x + dx, y + dy, z], [x + dx, y + dy, z + dz], [x, y + dy, z + dz]], t.left, o.line);
      poly(ctx, [[x + dx, y, z], [x + dx, y + dy, z], [x + dx, y + dy, z + dz], [x + dx, y, z + dz]], t.right, o.line);
      poly(ctx, [[x, y, z + dz], [x + dx, y, z + dz], [x + dx, y + dy, z + dz], [x, y + dy, z + dz]], t.top, o.line);
    }
    // A flat tile on the ground (or at height z).
    function tile(ctx, x, y, dx, dy, color, z = 0, line) { poly(ctx, [[x, y, z], [x + dx, y, z], [x + dx, y + dy, z], [x, y + dy, z]], color, line); }
    // A cylinder standing on (x, y, z): three flat regions like the cube rule (lit left half, dark right half, top).
    function cylinder(ctx, x, y, z, r, h, color) {
      const t = tones(color), [cx, cy] = p(x, y, z), [, ty] = p(x, y, z + h), rx = r * u * Math.SQRT2, ry = rx / 2;
      for (const [a0, a1, c] of [[Math.PI / 2, Math.PI, t.left], [0, Math.PI / 2, t.right]]) {
        ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, a0, a1); ctx.lineTo(cx + Math.cos(a1) * rx, ty + Math.sin(a1) * ry);
        ctx.ellipse(cx, ty, rx, ry, 0, a1, a0, true); ctx.closePath(); ctx.fillStyle = c; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.beginPath(); ctx.ellipse(cx, ty, rx, ry, 0, 0, Math.PI * 2); ctx.fillStyle = t.top; ctx.fill();
    }
    // A ruled ground grid from (x0, y0) to (x1, y1).
    function grid(ctx, x0, y0, x1, y1, color, w = 1.5) {
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath();
      for (let x = x0; x <= x1; x++) { const a = p(x, y0), b = p(x, y1); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      for (let y = y0; y <= y1; y++) { const a = p(x0, y), b = p(x1, y); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke(); ctx.restore();
    }
    // Painter's order for things on the grid: draw items with a smaller x + y + z first.
    const order = items => items.slice().sort((a, b) => (a.x + a.y + (a.z || 0)) - (b.x + b.y + (b.z || 0)));
    return { u, origin, p, poly, box, tile, cylinder, grid, tones, order };
  }

  // ---------------- Poly ----------------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // A pinhole camera. eye and target in world units (y up), fov the vertical field of view in radians.
  function camera({ eye, target = [0, 0, 0], up = [0, 1, 0], fov = 0.9, w, h }) {
    const f = norm(sub(target, eye)), r = norm(cross(f, up)), u = cross(r, f);
    const k = (h / 2) / Math.tan(fov / 2);
    // Returns [screen x, screen y, depth]; depth <= 0 is behind the camera.
    const project = p => { const d = sub(p, eye), z = dot(d, f); return [w / 2 + dot(d, r) * k / z, h / 2 - dot(d, u) * k / z, z]; };
    return { eye, target, project, forward: f };
  }

  // A mesh is { v: [[x, y, z]...], f: [[i, j, k]...], color, colors?: per-face colours }. Faces wind
  // counter-clockwise seen from outside.
  function mesh(v, f, color, colors) { return { v, f, color, colors }; }
  // A rock or planet: an icosahedron, subdivided n times, each vertex pushed out by seeded noise (jitter).
  function icosphere(r = 1, n = 1, { seed = 1, jitter = 0.1, color = '#9ac0a0', center = [0, 0, 0] } = {}) {
    const t = (1 + Math.sqrt(5)) / 2;
    let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
    let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let s = 0; s < n; s++) {
      const mid = new Map(), nf = [];
      const m = (a, b) => { const key = a < b ? a + ':' + b : b + ':' + a; if (!mid.has(key)) { v.push(norm([(v[a][0] + v[b][0]) / 2, (v[a][1] + v[b][1]) / 2, (v[a][2] + v[b][2]) / 2])); mid.set(key, v.length - 1); } return mid.get(key); };
      for (const [a, b, c] of f) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); nf.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
      f = nf;
    }
    const R = Ink.rng(seed);
    v = v.map(p => { const k = r * (1 + (R() * 2 - 1) * jitter); return [center[0] + p[0] * k, center[1] + p[1] * k, center[2] + p[2] * k]; });
    return mesh(v, f, color);
  }
  // A height-field terrain: n x n quads over size x size world units centred on the origin, two triangles each,
  // heightFn(x, z) -> y, colorFn(x, y, z) -> colour of each triangle (by its centre).
  function terrain(n, size, heightFn, colorFn) {
    const v = [], f = [], colors = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = (i / n - 0.5) * size, z = (j / n - 0.5) * size; v.push([x, heightFn(x, z), z]); }
    const id = (i, j) => j * (n + 1) + i;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
      for (const tri of (i + j) % 2 ? [[a, d, b], [b, d, c]] : [[a, d, c], [a, c, b]]) {
        f.push(tri);
        const cen = [0, 1, 2].map(k => (v[tri[0]][k] + v[tri[1]][k] + v[tri[2]][k]) / 3);
        colors.push(colorFn(cen[0], cen[1], cen[2]));
      }
    }
    return mesh(v, f, null, colors);
  }
  // A prism or extruded polygon: base outline [[x, z]...] (counter-clockwise from above) from y0 to y1.
  function prism(outline, y0, y1, color) {
    const n = outline.length, v = [], f = [];
    for (const [x, z] of outline) v.push([x, y0, z]);
    for (const [x, z] of outline) v.push([x, y1, z]);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; f.push([i, j, n + j], [i, n + j, n + i]); }
    for (let i = 1; i < n - 1; i++) { f.push([n, n + i + 1, n + i]); f.push([0, i, i + 1]); }
    return mesh(v, f, color);
  }
  // Rotate and move a mesh: rot [rx, ry, rz] radians applied x then y then z, then translate.
  function place(m, { rot = [0, 0, 0], at = [0, 0, 0], scale = 1 } = {}) {
    const [a, b, c] = rot, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
    const v = m.v.map(([x, y, z]) => {
      x *= scale; y *= scale; z *= scale;
      [y, z] = [y * ca - z * sa, y * sa + z * ca];
      [x, z] = [x * cb + z * sb, -x * sb + z * cb];
      [x, y] = [x * cc - y * sc, x * sc + y * cc];
      return [x + at[0], y + at[1], z + at[2]];
    });
    return { ...m, v };
  }
  // Draw meshes with one sun: back faces culled, every facet flat-shaded by its normal (Lambert plus ambient, warm
  // light and cool shadow), all facets of all meshes painter-sorted far to near. o: sun (direction toward the sun),
  // ambient (0.35), warm, cool (tints mixed into lit and shadow sides), fog [colour, near, far] to fade with depth,
  // edge (a hairline colour for the facet edges; default the facet's own colour, which hides seams).
  function draw(ctx, cam, meshes, o = {}) {
    const sun = norm(o.sun || [-0.5, 0.8, 0.4]), amb = o.ambient ?? 0.35;
    const warm = o.warm || '#fff1d6', cool = o.cool || '#3a4a7a';
    const list = [];
    for (const m of meshes) {
      const P = m.v.map(cam.project);
      m.f.forEach((tri, i) => {
        const [a, b, c] = tri.map(k => m.v[k]);
        const n = norm(cross(sub(b, a), sub(c, a)));
        const cen = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
        if (dot(n, sub(cam.eye, cen)) <= 0) return;                 // faces away from the camera
        const s = tri.map(k => P[k]);
        if (s.some(q => q[2] <= 0.01)) return;
        const lit = clamp(dot(n, sun));
        const base = (m.colors && m.colors[i]) || m.color || '#999999';
        let col = Ink.mix(Ink.mix(base, cool, 0.35 * (1 - lit)), warm, 0.18 * lit);
        col = Ink.shade(col, (amb + (1 - amb) * lit) - 0.75);
        const z = (s[0][2] + s[1][2] + s[2][2]) / 3;
        if (o.fog) { const [fc, n0, n1] = o.fog; col = Ink.mix(col, fc, clamp((z - n0) / (n1 - n0))); }
        list.push({ s, z, col });
      });
    }
    list.sort((p, q) => q.z - p.z);
    ctx.save(); ctx.lineJoin = 'round';
    for (const { s, col } of list) {
      ctx.beginPath(); ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]); ctx.lineTo(s[2][0], s[2][1]); ctx.closePath();
      ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = o.edge || col; ctx.stroke();
    }
    ctx.restore();
  }

  // ---------------- Solid ----------------
  // Soft shading for round forms under one key light from `light` (screen direction toward the light, default
  // up-left): a lit core, a terminator into a shadow side, reflected bounce light at the far rim, and a small
  // specular highlight. Reads as a 3-D render or modelling clay; pair with Solid.contact under every object.
  function sphere(ctx, x, y, r, color, { light = [-0.55, -0.7], spec = 0.55, bounce = '#ffd9b0', rim = 0.25 } = {}) {
    const [lx, ly] = light;
    ctx.save();
    const g = ctx.createRadialGradient(x + lx * r * 0.45, y + ly * r * 0.45, r * 0.05, x - lx * r * 0.15, y - ly * r * 0.15, r * 1.08);
    g.addColorStop(0, Ink.shade(color, 0.32)); g.addColorStop(0.45, color); g.addColorStop(0.82, Ink.shade(color, -0.38)); g.addColorStop(1, Ink.shade(color, -0.5));
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
    ctx.clip();
    if (rim > 0) { // reflected light from the ground on the far side
      const b = ctx.createRadialGradient(x - lx * r * 1.25, y - ly * r * 1.25, r * 0.55, x - lx * r * 1.25, y - ly * r * 1.25, r * 1.05);
      b.addColorStop(0, Ink.alpha(bounce, rim)); b.addColorStop(1, Ink.alpha(bounce, 0));
      ctx.fillStyle = b; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    if (spec > 0) {
      const sx = x + lx * r * 0.5, sy = y + ly * r * 0.5, s = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 0.32);
      s.addColorStop(0, `rgba(255,255,255,${spec})`); s.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = s; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();
  }
  // A rounded limb or tube from a to b with radius r (or [ra, rb]), shaded across its width like a cylinder.
  function capsule(ctx, a, b, r, color, { light = [-0.55, -0.7], spec = 0.35 } = {}) {
    const [ra, rb] = Array.isArray(r) ? r : [r, r];
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d;
    const side = Math.sign(nx * light[0] + ny * light[1]) || 1;      // which edge faces the light
    const rm = Math.max(ra, rb);
    ctx.save();
    const g = ctx.createLinearGradient((a[0] + b[0]) / 2 + nx * rm * side, (a[1] + b[1]) / 2 + ny * rm * side, (a[0] + b[0]) / 2 - nx * rm * side, (a[1] + b[1]) / 2 - ny * rm * side);
    g.addColorStop(0, Ink.shade(color, -0.1)); g.addColorStop(0.22, Ink.shade(color, 0.3)); g.addColorStop(0.55, color); g.addColorStop(0.88, Ink.shade(color, -0.4)); g.addColorStop(1, Ink.shade(color, -0.3));
    ctx.beginPath();
    const aa = Math.atan2(dy, dx);
    ctx.arc(a[0], a[1], ra, aa + Math.PI / 2, aa - Math.PI / 2);
    ctx.arc(b[0], b[1], rb, aa - Math.PI / 2, aa + Math.PI / 2);
    ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    if (spec > 0) {
      ctx.clip();
      ctx.strokeStyle = `rgba(255,255,255,${spec})`; ctx.lineCap = 'round'; ctx.lineWidth = rm * 0.22;
      ctx.beginPath(); ctx.moveTo(a[0] + nx * ra * 0.5 * side + dx * 0.12, a[1] + ny * ra * 0.5 * side + dy * 0.12); ctx.lineTo(b[0] + nx * rb * 0.5 * side - dx * 0.12, b[1] + ny * rb * 0.5 * side - dy * 0.12);
      ctx.filter = `blur(${Math.max(1, rm * 0.08)}px)`; ctx.stroke(); ctx.filter = 'none';
    }
    ctx.restore();
  }
  // A shaded rounded box seen from the front with a top face (a slab, a table, a building block): front face with a
  // vertical light falloff, a lighter top face of depth `top` px.
  function slab(ctx, x, y, w, h, top, color, { r = 18 } = {}) {
    ctx.save();
    const tp = Ink.rrect(x + top * 0.6, y - top, w - top * 0.6, top + r, Math.min(r, top));
    Ink.trace(ctx, tp); ctx.fillStyle = Ink.shade(color, 0.25); ctx.fill();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, Ink.shade(color, 0.08)); g.addColorStop(1, Ink.shade(color, -0.3));
    Ink.trace(ctx, Ink.rrect(x, y, w, h, r)); ctx.fillStyle = g; ctx.fill();
    ctx.restore();
  }
  // Ambient-occlusion contact shadow: dark and tight where the object touches, soft and wide around it.
  function contact(ctx, x, y, rx, ry, a = 0.45, color = '#1b1530') {
    ctx.save();
    ctx.translate(x, y); ctx.scale(1, ry / rx);
    for (const [k, aa] of [[1, a * 0.45], [0.55, a * 0.7]]) {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx * k);
      g.addColorStop(0, Ink.alpha(color, aa)); g.addColorStop(1, Ink.alpha(color, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rx * k, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  // Depth of field: draw(ctx) runs blurred by px pixels (far background or a near foreground object).
  function blurred(ctx, px, draw) { ctx.save(); ctx.filter = `blur(${px}px)`; draw(ctx); ctx.restore(); }
  // A soft key-light falloff over the whole frame (lighter toward the light, darker at the far corner), multiplied.
  function vignette(ctx, w, h, { light = [0.3, 0.2], a = 0.35 } = {}) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    const g = ctx.createRadialGradient(w * light[0], h * light[1], 0, w * light[0], h * light[1], Math.hypot(w, h) * 0.9);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(20,15,35,${a})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.restore();
  }

  window.Iso = { create: isoCreate };
  window.Poly = { camera, mesh, icosphere, terrain, prism, place, draw };
  window.Solid = { sphere, capsule, slab, contact, blurred, vignette };
})();
