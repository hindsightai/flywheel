// Transitions for canvas scenes: the blueprint scan wipe, iris, whip pan (a covered switch behind a motion streak),
// and covered switches in general. Exposed as window.Trans. Each takes draw functions for the two sides, so the
// scene code stays a pure function of t and no layer is ever half transparent (no crossfades).
//
//   Trans.scan(ctx, p, W, H, drawWorld, drawBlueprint, { dir: 'down' })      p 0..1, line sweeps across the frame
//   Trans.iris(ctx, p, W, H, drawOuter, drawInner, { cx, cy })               circle opens from (cx, cy)
//   Trans.whip(ctx, p, W, H, drawA, drawB, { dir: 1 })                       A slides out, B slides in, streaks cover
//     ({ dir: 1, pan: true }: A and B travel side by side, so no middle frame shows the bare background)
//   Trans.switchAt(t, tSwitch) -> 'a' | 'b'                                  for covered switches behind an occluder
'use strict';
(function () {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const inOut = p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const buffers = new Map();
  function buffer(name, w, h) {
    let b = buffers.get(name);
    if (!b || b.width !== w || b.height !== h) { b = document.createElement('canvas'); b.width = w; b.height = h; buffers.set(name, b); }
    return b;
  }

  // The scan line position in px along the sweep axis for progress p, including a band that overshoots both edges.
  function scanPos(p, len, band) { return -band + (len + 2 * band) * inOut(clamp(p)); }

  // The signature move. Behind the scan line the frame shows the blueprint drawing; ahead of it, the world.
  // opts: dir 'down' | 'up' | 'right' | 'left'; band (px of the scanner glow); color; reverse (blueprint -> world).
  function scan(ctx, p, W, H, drawA, drawB, opts = {}) {
    const dir = opts.dir || 'down', band = opts.band ?? 70, color = opts.color || '#7ff3ff';
    const vertical = dir === 'down' || dir === 'up';
    const len = vertical ? H : W;
    const pos = scanPos(p, len, band);
    const s = (dir === 'down' || dir === 'right') ? pos : len - pos;
    drawA(ctx);
    if (p <= 0) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    if (dir === 'down') ctx.rect(0, 0, W, Math.max(0, s));
    else if (dir === 'up') ctx.rect(0, s, W, H - s);
    else if (dir === 'right') ctx.rect(0, 0, Math.max(0, s), H);
    else ctx.rect(s, 0, W - s, H);
    ctx.clip();
    drawB(ctx);
    ctx.restore();
    if (p >= 1) return;
    // The scanner beam: a bright core line with a soft falloff behind it and a few tick marks.
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const back = (dir === 'down' || dir === 'right') ? -1 : 1;
    const g = vertical ? ctx.createLinearGradient(0, s, 0, s + back * band) : ctx.createLinearGradient(s, 0, s + back * band, 0);
    g.addColorStop(0, hexA(color, 0.55)); g.addColorStop(1, hexA(color, 0));
    ctx.fillStyle = g;
    if (vertical) ctx.fillRect(0, Math.min(s, s + back * band), W, band); else ctx.fillRect(Math.min(s, s + back * band), 0, band, H);
    ctx.fillStyle = '#ffffff';
    if (vertical) ctx.fillRect(0, s - 3, W, 6); else ctx.fillRect(s - 3, 0, 6, H);
    ctx.fillStyle = hexA(color, 0.9);
    if (vertical) { ctx.fillRect(0, s - 7, W, 3); ctx.fillRect(0, s + 4, W, 3); } else { ctx.fillRect(s - 7, 0, 3, H); ctx.fillRect(s + 4, 0, 3, H); }
    // tick marks riding on the line
    ctx.fillStyle = '#ffffff';
    for (let k = 0; k < 12; k++) {
      const u = (k + 0.5) / 12 * (vertical ? W : H);
      if (vertical) ctx.fillRect(u - 1.5, s - 16, 3, 32); else ctx.fillRect(s - 16, u - 1.5, 32, 3);
    }
    ctx.restore();
  }

  // Circle wipe: drawOuter everywhere, drawInner inside a circle whose radius grows with p (shrinks if p falls).
  function iris(ctx, p, W, H, drawOuter, drawInner, opts = {}) {
    const cx = opts.cx ?? W / 2, cy = opts.cy ?? H / 2;
    const rMax = opts.r ?? Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy));
    const r = rMax * (opts.ease || inOut)(clamp(p));
    drawOuter(ctx);
    if (r <= 0.5) return r;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    drawInner(ctx);
    ctx.restore();
    if (opts.ring) {
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.lineWidth = opts.ringW ?? 14; ctx.strokeStyle = opts.ring;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    return r;
  }

  // Whip pan: A leaves and B arrives along x with a directional smear; they switch at p = 0.5, when the streak
  // covers the frame. dir 1 moves content to the left (camera pans right).
  function whip(ctx, p, W, H, drawA, drawB, opts = {}) {
    const dir = opts.dir ?? 1, taps = opts.taps ?? 7;
    const e = inOut(clamp(p));
    const first = e < 0.5;
    const off = first ? -dir * W * 0.9 * (e * 2) : dir * W * 0.9 * (1 - (e - 0.5) * 2);
    const speed = Math.sin(Math.PI * clamp(p)); // 0 at the ends, 1 in the middle
    const spread = speed * W * 0.22;
    if (opts.pan) {
      // pan mode: A and B sit side by side and travel together, so every frame is covered by one of the two
      // (the default mode's middle frames show only the bare background: a near-blank frame and a luma pop)
      const bufA = buffer('whipA', W, H), bufB = buffer('whipB', W, H);
      for (const [bb, draw] of [[bufA, drawA], [bufB, drawB]]) {
        const c = bb.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H); draw(c);
      }
      const x = -dir * W * e;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (let k = taps - 1; k >= 0; k--) {
        // the opaque tap sits unshifted, so A and B always meet edge to edge; only the faint taps carry the smear
        const u = taps === 1 || k === 0 ? 0 : k / (taps - 1) - 0.5;
        ctx.globalAlpha = k === 0 ? 1 : 0.5 / (k + 1);
        ctx.drawImage(bufA, x + u * spread, 0);
        ctx.drawImage(bufB, x + dir * W + u * spread, 0);
      }
      ctx.restore();
      return first ? 'a' : 'b';
    }
    const buf = buffer('whip', W, H), b = buf.getContext('2d');
    b.setTransform(1, 0, 0, 1, 0, 0); b.clearRect(0, 0, W, H);
    (first ? drawA : drawB)(b);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let k = 0; k < taps; k++) {
      const u = taps === 1 ? 0 : k / (taps - 1) - 0.5;
      ctx.globalAlpha = k === 0 ? 1 : 1 / (k + 1);
      ctx.drawImage(buf, off + u * spread, 0);
    }
    ctx.restore();
    return first ? 'a' : 'b';
  }

  // Directional blur of a finished frame region (for smears on a single fast object): draw fn into a buffer, then
  // stamp it along (dx, dy) with falling alpha.
  function smear(ctx, W, H, draw, dx, dy, taps = 6) {
    const buf = buffer('smear', W, H), b = buf.getContext('2d');
    b.setTransform(1, 0, 0, 1, 0, 0); b.clearRect(0, 0, W, H);
    draw(b);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let k = taps - 1; k >= 0; k--) {
      ctx.globalAlpha = k === 0 ? 1 : 0.45 * (1 - k / taps);
      ctx.drawImage(buf, -dx * k / taps, -dy * k / taps);
    }
    ctx.restore();
  }

  const switchAt = (t, tSwitch) => (t < tSwitch ? 'a' : 'b');

  // An impact flash that decays over a few frames (a single full-strength frame reads as flicker and strobes on
  // phones); a = peak alpha. Keep impacts at least a third of a second apart.
  function flash(ctx, t, t0, W, H, { a = 0.85, color = '#ffffff', frames = 3, fps = 30 } = {}) {
    const dt = t - t0;
    if (dt < 0 || dt >= frames / fps) return;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = a * Math.pow(1 - dt * fps / frames, 1.5);
    ctx.fillStyle = color; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  function hexA(c, a) { const n = parseInt(c.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

  window.Trans = { scan, scanPos, iris, whip, smear, switchAt, flash, buffer };
})();
