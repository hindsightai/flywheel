// Camera kit: a world larger than the frame, viewed through a keyframed camera with log-space zoom, parallax by
// depth, and shake built from decaying impulses. Exposed as window.Camera.
//
//   const cam = Camera.create({ w: W, h: H, keys: [[0, 540, 960, 1], [cue('b2'), 400, 900, 0.85, 0.7]],
//                               shakes: [[cue('hit1'), 22], [cue('crack'), 30, 7]] });
//   cam.apply(ctx, t, 0.5);   // set the context transform for a layer at depth 0.5 (far), 1 (action), 1.4 (near)
//   const [sx, sy] = cam.toScreen(t, x, y);
//
// A key is [time, x, y, zoom, duration = 0.8, ease = inOut]: the move toward (x, y, zoom) STARTS at time and lasts
// duration, so put keys a little before the word that should land the move. x, y are the world point at the frame
// centre. Zoom is interpolated in log space. Depth d scales how far a layer travels relative to the reference view
// (the first key, or ref): screen = centre + (p - (ref + (cam - ref) * d)) * zoom^d, so every layer lines up at the
// reference view, and far layers (d < 1) move and zoom less than the action plane while near ones (d > 1) move more.
//
// Shake follows the approach in headroom-animation's camera and anidoodle's camera.ts (impulses with a quick attack
// and decay, multiplied by noise, plus a little rotation); written for this engine.
'use strict';
(function () {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const inOut = p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  function n1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); const h = k => { const s = Math.sin(k * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }; return (h(i) + (h(i + 1) - h(i)) * u) * 2 - 1; }

  function create({ w, h, keys, shakes = [], ref }) {
    const ks = keys.slice().sort((a, b) => a[0] - b[0]);
    const R = ref || [ks[0][1], ks[0][2]];
    function base(t) {
      let x = ks[0][1], y = ks[0][2], lz = Math.log(ks[0][3]);
      for (let i = 1; i < ks.length; i++) {
        const [t0, kx, ky, kz, d = 0.8, e = inOut] = ks[i];
        const p = e(clamp((t - t0) / d));
        if (p <= 0) break;
        const px = ks[i - 1];
        // each segment starts from the previous key's target, so keys chain without jumps
        x += (kx - px[1]) * p; y += (ky - px[2]) * p; lz += (Math.log(kz) - Math.log(px[3])) * p;
      }
      return { x, y, zoom: Math.exp(lz) };
    }
    // Shake offset in screen px and a small rotation, from impulses [t0, amplitude px, decay per s = 6].
    function shake(t) {
      let sx = 0, sy = 0, r = 0;
      for (const [t0, amp, decay = 6] of shakes) {
        const dt = t - t0;
        if (dt < 0 || dt > 2) continue;
        const env = amp * Math.min(1, dt / 0.02) * Math.exp(-dt * decay);
        sx += env * n1(dt * 38 + t0 * 3.1);
        sy += env * n1(dt * 41 + t0 * 7.7 + 50);
        r += env * 0.0009 * n1(dt * 23 + t0);
      }
      return { sx, sy, r };
    }
    function at(t) { const b = base(t), s = shake(t); return { ...b, ...s }; }
    function matrix(t, depth = 1) {
      const c = at(t);
      const z = Math.pow(c.zoom, depth);
      const cs = Math.cos(c.r), sn = Math.sin(c.r);
      // screen = R * ((p - cam * depth) * z) + centre + shake
      const a = z * cs, b = z * sn, cc = -z * sn, d = z * cs;
      const ox = -(R[0] + (c.x - R[0]) * depth), oy = -(R[1] + (c.y - R[1]) * depth);
      const e = a * ox + cc * oy + w / 2 + c.sx * Math.min(1, depth), f = b * ox + d * oy + h / 2 + c.sy * Math.min(1, depth);
      return [a, b, cc, d, e, f];
    }
    function apply(ctx, t, depth = 1) { const m = matrix(t, depth); ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]); return m; }
    function toScreen(t, x, y, depth = 1) { const m = matrix(t, depth); return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
    // The world rectangle visible at depth 1, for culling and for placing things at the frame edge.
    function view(t) { const c = at(t); return { x0: c.x - w / 2 / c.zoom, y0: c.y - h / 2 / c.zoom, x1: c.x + w / 2 / c.zoom, y1: c.y + h / 2 / c.zoom, zoom: c.zoom }; }
    // Speed of the camera in screen px per second (for whoosh cues and motion streaks).
    function speed(t, dt = 1 / 60) { const a = base(t - dt), b = base(t + dt); return Math.hypot((b.x - a.x) * b.zoom, (b.y - a.y) * b.zoom) / (2 * dt) + Math.abs(Math.log(b.zoom / a.zoom)) * w / (2 * dt); }
    // Times when a move starts, for sound cues: [[time, duration], ...]
    function moves() { return ks.slice(1).map(k => [k[0], k[4] ?? 0.8]); }
    // World position of a layer at depth d that sits at screen (sx, sy) in the reference view (the first key).
    function anchor(sx, sy, depth = 1) { const z = Math.pow(ks[0][3], depth); return [R[0] + (sx - w / 2) / z, R[1] + (sy - h / 2) / z]; }
    return { at, apply, matrix, toScreen, view, speed, moves, anchor, keys: ks, shakes };
  }

  window.Camera = { create };
})();
