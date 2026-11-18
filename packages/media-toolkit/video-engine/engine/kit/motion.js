// Motion kit: eases with numbers, closed-form springs, keyframe tracks that spring between values, settle,
// wobble impulses, squash and stretch, deterministic wander, and helpers for anticipation and smears.
// Exposed as window.Motion. Everything is a pure function of time, so any frame renders directly.
//
// spring(), track() and the presets are ported from claude-motion-director templates/project/src/motion.js
// (MIT, Copyright (c) 2026 Abdullatif). wob() and the back and elastic eases follow headroom-animation
// shared/engine.js (MIT, Copyright (c) 2026 Garm Tech BV). settle() and wander() follow the descriptions in
// riso-windowseat docs/motion.md (MIT, Copyright (c) 2026 sevenevesai). Modified: time passed explicitly, no GSAP.
// See video-engine/THIRD_PARTY_NOTICES.md.
'use strict';
(function () {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, p) => a + (b - a) * p;

  const E = {
    linear: t => t,
    in: t => t * t * t,
    out: t => 1 - Math.pow(1 - t, 3),
    inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    inQuad: t => t * t,
    outQuad: t => 1 - (1 - t) * (1 - t),
    outQuint: t => 1 - Math.pow(1 - t, 5),
    sine: t => 0.5 - 0.5 * Math.cos(Math.PI * t),
    back: t => { const c = 1.9, c3 = c + 1; return 1 + c3 * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    backSoft: t => { const c = 1.2, c3 = c + 1; return 1 + c3 * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    elastic: t => (t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1),
  };
  // 0 before t0, 1 after t0 + d, eased in between.
  const ev = (t, t0, d, e = E.out) => e(clamp((t - t0) / d));
  // 1 inside [a, b] with eased edges of fin and fout seconds.
  const hold = (t, a, b, fin = 0.25, fout = 0.25, e = E.out) => Math.min(ev(t, a, fin, e), 1 - ev(t, b - fout, fout, E.inOut));

  // ---- springs (motion-director) ----
  const PRESETS = {
    snappy: { k: 320, d: 30 },   // small UI things, about 3 percent overshoot
    default: { k: 170, d: 26 },  // props and the camera, about 1 percent
    heavy: { k: 120, d: 24 },    // big objects, no overshoot
    playful: { k: 200, d: 14 },  // characters and labels, visible overshoot
    bouncy: { k: 260, d: 11 },
  };
  const preset = p => (typeof p === 'object' ? p : PRESETS[p] || PRESETS.default);
  // Damped spring from 0 to 1, time in seconds since release.
  function spring(t, name = 'default') {
    const { k, d } = preset(name);
    if (t <= 0) return 0;
    const w0 = Math.sqrt(k), z = d / (2 * w0);
    if (z < 1) {
      const wd = w0 * Math.sqrt(1 - z * z);
      return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t));
    }
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  }
  // A value with many targets: keys [[time, value], ...]; each change springs from the previous one.
  function track(t, keys, name = 'default') {
    let v = keys[0][1];
    for (let i = 1; i < keys.length; i++) v += (keys[i][1] - keys[i - 1][1]) * spring(t - keys[i][0], name);
    return v;
  }
  // Same, eased over a fixed duration instead of a spring: keys [[time, value, duration?, ease?], ...].
  function tween(t, keys, d = 0.6, e = E.inOut) {
    let v = keys[0][1];
    for (let i = 1; i < keys.length; i++) v += (keys[i][1] - keys[i - 1][1]) * ev(t, keys[i][0], keys[i][2] ?? d, keys[i][3] ?? e);
    return v;
  }
  // Zoom keys in log space, so 1x to 2x feels as fast as 2x to 4x.
  function zoomTrack(t, keys, d = 0.8, e = E.inOut) {
    return Math.exp(tween(t, keys.map(k => [k[0], Math.log(k[1]), k[2], k[3]]), d, e));
  }

  // ---- settle and wobble ----
  // Mass arriving at 1 and ringing down: a damped cosine that lands exactly on 1 at u = 1 (riso settle).
  function settle(u, bounces = 2, damp = 4) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    return 1 - Math.cos(u * Math.PI * (bounces + 0.5)) * Math.exp(-damp * u) * (1 - u);
  }
  // A damped sine impulse after t0: 0 at the start, rings, decays to 0 (headroom wob).
  const wob = (t, t0, f = 14, damp = 5) => (t < t0 ? 0 : Math.exp(-(t - t0) * damp) * Math.sin((t - t0) * f));
  // Sum of several impulses: times [[t0, amplitude], ...].
  const wobs = (t, hits, f = 14, damp = 5) => hits.reduce((s, [t0, amp]) => s + amp * wob(t, t0, f, damp), 0);
  // Smooth deterministic variation, period about 1/hz, in [-1, 1]. key separates independent wanderers.
  function wander(t, hz = 0.5, key = 1, harmonics = 3) {
    let v = 0, amp = 1, norm = 0;
    for (let h = 0; h < harmonics; h++) {
      const f = hz * Math.pow(2.13, h), ph = key * (1.7 + h * 2.9);
      v += amp * Math.sin(2 * Math.PI * f * t + ph);
      norm += amp; amp *= 0.5;
    }
    return v / norm;
  }

  // ---- squash and stretch ----
  // Area-preserving scale pair: s > 0 squashes (shorter, wider), s < 0 stretches (taller, thinner).
  function squash(s) { const sy = Math.max(0.2, 1 - s); return { sx: 1 / sy, sy }; }
  // Landing squash at t0 that rings back to rest: returns {sx, sy}.
  function land(t, t0, amount = 0.18, f = 18, damp = 6) { return squash(amount * (t < t0 ? 0 : Math.exp(-(t - t0) * damp) * Math.cos((t - t0) * f))); }

  // ---- action helpers ----
  // A strike with anticipation: returns {pose, phase} where pose runs 0 (rest) -> -anti (wind up) -> 1 (struck)
  // -> back to 0. tWind seconds of wind-up before t0, the strike itself takes tHit, recovery tBack.
  function strike(t, t0, { wind = 0.28, anti = 0.35, hit = 0.05, back = 0.45 } = {}) {
    if (t < t0 - wind) return { pose: 0, phase: 'rest' };
    if (t < t0) return { pose: -anti * E.outQuad((t - (t0 - wind)) / wind), phase: 'wind' };
    if (t < t0 + hit) return { pose: lerp(-anti, 1, E.in((t - t0) / hit)), phase: 'strike' };
    if (t < t0 + hit + back) return { pose: 1 - E.inOut((t - t0 - hit) / back), phase: 'recover' };
    return { pose: 0, phase: 'rest' };
  }
  // Frames that should show a smear: within dt seconds after a fast event.
  const smear = (t, t0, dt = 1 / 15) => t >= t0 && t < t0 + dt;
  // Seeded blink schedule: returns lid closure 0..1. Blinks every 2.5 to 5 s, each about 0.16 s.
  function blink(t, seed = 1, extra = []) {
    const r = i => { const x = Math.sin((i + 1) * 91.17 + seed * 13.7) * 43758.5453; return x - Math.floor(x); };
    let at = r(0) * 2, i = 0, close = 0;
    while (at < t + 0.2 && i < 400) {
      const d = 0.16;
      if (t >= at && t < at + d) close = Math.max(close, Math.sin(Math.PI * (t - at) / d));
      at += 2.5 + r(i + 1) * 2.5; i++;
    }
    for (const e of extra) if (t >= e && t < e + 0.16) close = Math.max(close, Math.sin(Math.PI * (t - e) / 0.16));
    return close;
  }

  window.Motion = { E, ev, hold, PRESETS, spring, track, tween, zoomTrack, settle, wob, wobs, wander, squash, land, strike, smear, blink, clamp, lerp };
})();
