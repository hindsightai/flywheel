// Mantis shrimp Short: the whole film on one canvas, driven by narration cues. See storyboard.md.
// Sets: the reef (World), the blueprint reef (after the scan), the mechanism drawing (Blueprint world, which also
// holds the cavitation close-up), and the aquarium room. Transitions: scan, reverse scan, two whip pans.
'use strict';

scene('film', (root) => {
  const ctx = Ink.canvasLayer(root, W, H);
  root.style.top = '0px';
  Reef.build();
  Tank.build();
  const G = Reef.GROUND;
  const c = cue;
  const END = TL.duration;
  const { E: Ez, clamp, lerp, wob, blink } = Motion;

  // ---------- times ----------
  const JABS = [0.5, c('hit1') + 0.05, (c('hit1') + c('crack')) / 2 + 0.05, c('crack')];
  const T = {
    rivetIn: c('l2a') - 0.2, flex: c('muscles'), deflate: c('slow'), cheats: c('cheats'),
    scan0: c('scan'), scanD: 0.75, spring: c('spring'), push: c('l3b.end') - 0.05, hand: c('l4a') - 0.15,
    latch: c('latch'), muscle: c('muscle'), squeeze: c('squeeze'), saddle: c('saddle'),
    release: c('release'), whip: c('whip'), speed: c('speed'),
    zoom: c('l6') - 0.1, water: c('water'), bubbles: c('bubbles'), vapor: c('bubbles') + 0.55,
    collapse: c('collapse'), hit2: c('hit2'), second: c('second'),
    rev0: c('l8') - 0.12, revD: 0.6, punch: c('punch') + 0.03, twice: c('twice'),
    club: c('l9a') - 0.05, answer: c('l9b'), layers: c('layers'), absorber: c('absorber'), tens: c('tens'),
    whip1: c('l10') - 0.2, whipD: 0.42, glass: c('glass'),
    whip2: c('l11') - 0.2, snail: c('snail'), stay: c('stay'),
  };
  T.rev1 = T.rev0 + T.revD;
  T.slow0 = T.release + 0.95; T.slow1 = T.speed - 0.15;
  T.taps = [T.whip1 + 0.75, T.whip1 + 1.05];
  window.FILM_T = T;

  // ---------- characters' rest positions ----------
  const SHRIMP = { x: 430, y: G - 110, s: 0.95 };
  const SNAIL = { x: 840, y: G + 14, s: 0.9, flip: -1 };
  const clubGuard = Shrimp.clubWorld({ ...SHRIMP, arm: 0 });
  const clubHit = Shrimp.clubWorld({ ...SHRIMP, arm: 1 });
  const armMid = Shrimp.local(SHRIMP, 112, 78);

  // ---------- cameras ----------
  const camReef = Camera.create({
    w: W, h: H,
    keys: [
      [0, 600, 950, 1.36], [0.05, 612, 960, 1.43, 2.8, Ez.inOut],
      [JABS[3] - 0.04, 660, 975, 1.62, 0.12, Ez.out], [JABS[3] + 0.45, 612, 960, 1.43, 0.5],
      [T.rivetIn - 0.1, 505, 880, 1.12, 0.9], [T.flex - 0.2, 420, 850, 1.32, 0.45], [T.deflate + 0.45, 505, 880, 1.12, 0.6],
      [T.cheats - 0.45, 545, 930, 1.28, 0.7],
      [T.push, armMid[0], armMid[1] - 10, 2.9, 0.6, Ez.in],
      [T.rev0 - 0.2, 600, 950, 1.36, 0.01], [T.rev0, 612, 958, 1.44, 1.8],
      [T.club - 0.1, clubGuard[0] + 10, clubGuard[1] - 40, 2.4, 0.55], [T.tens - 0.35, 545, 915, 1.2, 0.55],
      [T.whip2, 600, 950, 1.36, 0.01],
    ],
    shakes: [[JABS[0], 12], [JABS[1], 20], [JABS[2], 14], [JABS[3], 30, 5], [T.punch, 24], [T.twice, 16, 7]],
  });
  const camMech = Camera.create({
    w: W, h: H,
    keys: [
      [0, 450, 860, 0.85], [T.hand, 450, 910, 1.45, 0.8, Ez.inOut],
      [T.latch - 0.3, 570, 950, 1.9, 0.5], [T.muscle - 0.35, 330, 840, 1.85, 0.6],
      [T.squeeze - 0.25, 450, 910, 1.45, 0.7], [T.squeeze + 0.5, 445, 905, 1.52, 1.6],
      [T.release + 0.02, 640, 830, 0.98, 0.3, Ez.out],
      [T.zoom, 1160, 918, 4.6, 1.15, Ez.inOut], [T.zoom + 1.3, 1158, 918, 5.0, 1.0],
      [T.bubbles - 0.25, 1172, 905, 5.6, 0.6], [T.collapse - 0.15, 1185, 918, 5.0, 0.5], [T.hit2 - 0.1, 1192, 918, 5.5, 0.3],
      [T.second - 0.3, 1180, 912, 5.1, 1.5],
    ],
    shakes: [[T.latch, 8], [T.release + 0.06, 46, 5], [T.speed, 12], [T.hit2, 26]],
    ref: [450, 910],
  });
  const camTank = Camera.create({
    w: W, h: H, keys: [[0, 560, 900, 1.0], [T.whip1 + 0.4, 470, 930, 1.14, 1.8], [T.glass + 0.35, 430, 960, 1.24, 1.6]],
    shakes: [[T.taps[0], 4], [T.taps[1], 4], [T.glass, 44, 4]],
  });

  // ---------- shrimp ----------
  function strikePose(t, t0, wind = 0.22) { return Motion.strike(t, t0, { wind, anti: 0.35, hit: 0.05, back: 0.32 }); }
  function shrimpState(t) {
    const st = { ...SHRIMP, t, arm: 0, smear: 0, swim: 0, face: Cast.EXPR.determined, look: [0.85, 0.3], blink: blink(t, 1) };
    // beat 1: cocked at frame 0, jabs, smug after the crack
    if (t < JABS[0]) { st.arm = -0.35 + 0.03 * Math.sin(t * 40); }
    else if (t < 3.6) {
      let best = { pose: 0, phase: 'rest' };
      for (const j of JABS) { const s = strikePose(t, j); if (s.phase !== 'rest') best = s; }
      st.arm = best.pose; st.smear = best.phase === 'strike' ? 1 : 0;
      if (t > JABS[3] + 0.3) st.face = Cast.blend('determined', 'smug', clamp((t - JABS[3] - 0.3) / 0.2));
    }
    if (t >= 3.6 && t < T.rev0) {
      st.face = Cast.EXPR.smug;
      st.look = t > T.flex - 0.2 && t < T.deflate + 0.8 ? [-0.7, -0.7] : [0.8, 0.2];
      if (t > T.deflate + 0.1 && t < T.deflate + 0.9) st.face = Cast.blend('smug', 'happy', 0.7);
      if (t > T.cheats - 0.1 && t < T.cheats + 0.75) { st.look = [0.05, 0.25]; st.face = { ...Cast.EXPR.smug, brow: [0.5, -0.3] }; }
    }
    // beat 8: one more punch, two hits
    if (t >= T.rev0 && t < T.club) {
      const s = strikePose(t, T.punch, 0.28);
      st.arm = s.pose; st.smear = s.phase === 'strike' ? 1 : 0;
      st.face = t > T.twice ? Cast.EXPR.proud : Cast.EXPR.determined;
    }
    if (t >= T.club && t < T.tens) { st.face = Cast.EXPR.proud; st.look = [-0.3, -0.5]; }
    // beat 9: tens of thousands of hits (a fast punching cycle)
    if (t >= T.tens - 0.1 && t < T.whip1 + T.whipD) {
      const ph = ((t - T.tens) / 0.19) % 1;
      if (t > T.tens) { st.arm = ph < 0.25 ? lerp(-0.2, 1, Ez.in(ph / 0.25)) : lerp(1, -0.2, Ez.inOut((ph - 0.25) / 0.75)); st.smear = ph < 0.25 ? 1 : 0; }
      st.face = Cast.EXPR.determined; st.look = [0.9, 0.3];
    }
    // beat 11: swims back in and cocks the club again (the frame-0 pose)
    if (t >= T.whip2) {
      const k = Ez.out(clamp((t - (T.whip2 + 0.2)) / 1.35));
      st.x = lerp(-380, SHRIMP.x, k);
      st.swim = 1 - clamp((t - (T.whip2 + 1.3)) / 0.4);
      st.y = SHRIMP.y - 60 * (1 - k) + Math.sin(t * 6) * 6 * st.swim;
      st.rot = -0.08 * st.swim;
      st.arm = lerp(0, -0.35, Ez.inOut(clamp((t - (END - 0.65)) / 0.5)));
      if (t > END - 0.15) st.arm = -0.35 + 0.03 * Math.sin((t - END) * 40);
      st.face = Cast.EXPR.determined;
    }
    return st;
  }

  // ---------- snail ----------
  function snailState(t) {
    const st = { ...SNAIL, t, face: Cast.EXPR.nervous, look: [0.85, 0.15], blink: blink(t, 3) };
    if (t < 3.6) {
      st.hit = Math.max(...JABS.map(j => t >= j + 0.04 && t < j + 0.3 ? Math.sin(Math.PI * (t - j - 0.04) / 0.26) : 0));
      st.crack = Ez.out(clamp((t - JABS[3]) / 0.35));
      if (t > JABS[3]) st.face = Cast.EXPR.shocked;
    } else if (t < T.rev0) { st.crack = 1; st.face = Cast.EXPR.nervous; st.look = t > T.rivetIn + 0.6 ? [0.6, -0.5] : [0.85, 0.15]; }
    else if (t < T.club + 1) {
      st.crack = 1;
      st.hit = t >= T.punch && t < T.punch + 0.3 ? Math.sin(Math.PI * (t - T.punch) / 0.3) : 0;
      if (t > T.punch) st.face = Cast.EXPR.shocked;
      if (t >= T.twice) { st.burst = t - T.twice; st.face = { ...Cast.EXPR.nervous, blush: 1, mouth: 'wavy' }; st.sweat = 1; }
    } else if (t >= T.whip2) {
      st.crack = 0;
      const k = Ez.out(clamp((t - T.whip2 - 0.1) / 0.5));
      st.x = lerp(SNAIL.x + 160, SNAIL.x, k);
      st.look = t > T.snail - 0.05 && t < T.stay + 0.5 ? [0, 0.05] : [0.85, 0.15];
      st.sweat = t > T.snail && t < T.stay + 0.6 ? 1 : 0;
    } else return null;
    return st;
  }

  // ---------- Rivet in the reef ----------
  function rivetReef(t) {
    if (t < T.rivetIn || (t > T.push + 0.6 && t < T.rev0) || t >= T.whip2) return null;
    if (t >= T.rev0 && t > T.club + 0.2 && t < T.tens + 0.2) return null;
    const st = { x: 300, y: 790, s: 0.95, face: Cast.EXPR.curious, look: [0.6, 0.5], snorkel: true, armL: 0.35, armR: 0.35, blink: blink(t, 7) };
    const k = clamp((t - T.rivetIn) / 0.95);
    if (k < 1) {
      const e = Ez.out(k);
      st.x = lerp(-180, 300, e); st.y = lerp(460, 790, e);
      st.rot = lerp(0.5, 0, e); st.squash = -0.18 * (1 - e) * Math.sin(Math.PI * Math.min(1, k * 1.2));
      st.armL = st.armR = -0.6 + Math.sin(t * 18) * 0.5;
      st.face = Cast.EXPR.happy;
    } else {
      st.y += Math.sin(t * 2.2) * 8; st.rot = Math.sin(t * 1.7) * 0.04;
      st.squash = 0.06 * wob(t, T.rivetIn + 0.95, 16, 6);
    }
    if (t > T.flex - 0.1 && t < T.deflate + 1.4) {
      const f = Ez.back(clamp((t - T.flex) / 0.28));
      st.armR = lerp(0.35, -2.3, f); st.flex = f; st.face = Cast.EXPR.proud; st.look = [0.7, -0.4];
      st.squash = -0.05 * f + 0.08 * wob(t, T.flex, 18, 6);
      if (t > T.deflate) {
        const d = Ez.out(clamp((t - T.deflate) / 0.45));
        st.deflate = d; st.armR = lerp(-2.3, 0.6, d); st.face = Cast.blend('proud', 'sad', d); st.squash = 0.07 * d; st.y += 10 * d;
      }
    }
    if (t > T.cheats - 0.2 && t < T.scan0 - 0.4) { st.face = Cast.EXPR.unimpressed; st.look = [0.8, 0.5]; }
    if (t > T.scan0 - 0.45 && t < T.push + 0.7) {
      const r = Ez.back(clamp((t - (T.scan0 - 0.45)) / 0.3));
      st.handR = 'scanner'; st.armR = lerp(0.35, 1.05, r); st.face = Cast.EXPR.determined; st.look = [0.8, 0.6];
      st.scanBeam = clamp((t - (T.scan0 - 0.1)) / 0.2) * (1 - clamp((t - (T.scan0 + T.scanD + 0.2)) / 0.3));
    }
    // beat 8 and 9
    if (t >= T.rev0) {
      st.x = 300; st.y = 790 + Math.sin(t * 2.2) * 8; st.face = Cast.EXPR.curious; st.look = [0.8, 0.5]; st.squash = 0; st.rot = 0;
      if (t > T.twice - 0.1) { const f = Ez.back(clamp((t - T.twice + 0.1) / 0.25)); st.handR = 'two'; st.armR = lerp(0.35, 2.7, f); st.face = Cast.EXPR.happy; }
      if (t > T.tens + 0.2) { st.handR = null; st.armR = 0.4; st.face = Cast.EXPR.dizzy; st.spin = t * 8; st.rot = Math.sin(t * 5) * 0.12; }
    }
    return st;
  }

  // ---------- drawing the reef (World) ----------
  function bursts(c2, t) {
    JABS.forEach((j, i) => {
      if (i === 3) return;
      const a = t - j - 0.04;
      if (a < 0 || a > 0.45) return;
      const p = Ez.out(clamp(a / 0.12)) * (1 - clamp((a - 0.3) / 0.15));
      Cast.burst(c2, clubHit[0] + 30, clubHit[1] - 10, 60 + i * 12, p, { seed: 10 + i, spikes: 10, color: '#ffffff' });
    });
    if (t > JABS[3] && t < JABS[3] + 0.9) {
      const a = t - JABS[3], p = Ez.out(clamp(a / 0.15)) * (1 - clamp((a - 0.7) / 0.2));
      Cast.burst(c2, clubHit[0] + 70, clubHit[1] - 120, 150, p, { text: 'CRACK!', seed: 20, size: 58, rot: -0.12 });
    }
    // chips flying off the shell
    for (const j of [...JABS, T.punch]) {
      const a = t - j;
      if (a < 0 || a > 0.7) continue;
      for (let k = 0; k < 5; k++) {
        const vx = 120 + k * 60, vy = -260 - k * 50;
        const x = clubHit[0] + 60 + vx * a, y = clubHit[1] - 10 + vy * a + 900 * a * a;
        c2.save(); c2.translate(x, y); c2.rotate(a * 12 + k);
        c2.fillStyle = k % 2 ? PAL.shell : PAL.shellStripe; c2.fillRect(-6, -5, 12, 10); c2.restore();
      }
    }
    // beat 8: HIT 1 / HIT 2
    const h1 = t - T.punch, h2 = t - T.twice;
    if (h1 > 0 && h1 < 1.6) Cast.burst(c2, clubHit[0] - 150, clubHit[1] - 230, 115, Ez.out(clamp(h1 / 0.15)) * (1 - clamp((h1 - 1.4) / 0.2)), { text: 'HIT 1', seed: 31, size: 50, rot: -0.1, color: '#ffffff' });
    if (h2 > 0 && h2 < 1.2) Cast.burst(c2, clubHit[0] + 60, clubHit[1] - 420, 120, Ez.out(clamp(h2 / 0.15)) * (1 - clamp((h2 - 1.0) / 0.2)), { text: 'HIT 2', seed: 32, size: 50, rot: 0.1, color: '#bff3ff', textColor: '#1b5d9a' });
  }
  function counter(c2, t) {
    if (t < T.tens || t > T.whip1 + T.whipD) return;
    const a = t - T.tens;
    const n = Math.floor(Math.pow(a / 1.5, 1.6) * 30000);
    const p = Ez.back(clamp(a / 0.25));
    c2.save(); c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.translate(W / 2, 300); c2.scale(p, p);
    Ink.sticker(c2, Ink.rrect(-300, -110, 600, 200, 40), { fill: '#fff6e0', line: PAL.ink, lineW: 8, seed: 5, shade: -0.08, wob: 0 });
    Ink.letters(c2, n.toLocaleString('en-US'), 0, -18, { size: 112, color: PAL.ink, pop: false, j: 0.3 });
    Ink.letters(c2, 'hits and counting', 0, 58, { size: 40, color: '#d0703a', pop: false, weight: 600 });
    c2.restore();
  }
  function punchRock(c2, t) {
    if (t < T.tens - 0.4 || t > T.whip1 + T.whipD) return;
    const hit = ((t - T.tens) / 0.19) % 1;
    const sq = t > T.tens && hit > 0.22 && hit < 0.4 ? 0.06 : 0;
    Ink.sticker(c2, Ink.smooth([[clubHit[0] + 30, G + 20], [clubHit[0] + 40, G - 120], [clubHit[0] + 150, G - 170], [clubHit[0] + 260, G - 100], [clubHit[0] + 270, G + 20]], true, 6).map(([x, y]) => [x + sq * 40, y]),
      { fill: '#8f84c4', line: PAL.rockLine, lineW: 7, seed: 77 });
  }
  function magnifier(c2, t) {
    const m0 = T.answer - 0.3, m1 = T.tens - 0.4;
    if (t <= m0 || t >= m1 + 0.3) return;
    const open = Ez.back(clamp((t - m0) / 0.4)) * (1 - Ez.in(clamp((t - m1) / 0.3)));
    const cx = W / 2, cy = 700, R = 330 * open * (1 + 0.05 * wob(t, T.absorber, 22, 6));
    if (R <= 2) return;
    c2.save(); c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.save(); c2.translate(cx, cy); c2.rotate(0.7);
    Ink.sticker(c2, Ink.rrect(R - 10, -34, 300 * open, 68, 30), { fill: '#ff7a3d', line: '#5a2008', lineW: 7, seed: 3, wob: 0 });
    c2.restore();
    c2.beginPath(); c2.arc(cx, cy, R, 0, Math.PI * 2); c2.clip();
    c2.fillStyle = PAL.bp; c2.fillRect(0, 0, W, H);
    c2.globalCompositeOperation = 'multiply'; c2.globalAlpha = 0.4; c2.fillStyle = c2.createPattern(Ink.grainTile(), 'repeat'); c2.fillRect(0, 0, W, H);
    c2.globalCompositeOperation = 'source-over'; c2.globalAlpha = 1;
    BP.layers(c2, cx - 260, cy - 250, 520, 420, t, { p: clamp((t - T.layers + 0.2) / 0.4), hit: T.absorber, crackP: Ez.out(clamp((t - T.absorber - 0.15) / 0.7)) });
    const a = t - T.absorber;
    if (a > 0 && a < 0.2) { c2.fillStyle = `rgba(255,159,28,${0.55 * (1 - a / 0.2)})`; c2.fillRect(0, 0, W, H); }
    if (a > 0 && a < 0.5) { c2.lineWidth = 10; c2.strokeStyle = PAL.bpOrange; c2.globalAlpha = 1 - a / 0.5; c2.beginPath(); c2.arc(cx, cy - 250, 40 + a * 700, 0.1, Math.PI - 0.1); c2.stroke(); c2.globalAlpha = 1; }
    BP.setZoom(1);
    BP.label(c2, 'twisted layers', cx, cy + 232, undefined, undefined, clamp((t - T.layers) / 0.5), { size: 60, seed: 4 });
    c2.restore();
    c2.save(); c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.lineWidth = 26; c2.strokeStyle = '#ff7a3d'; c2.beginPath(); c2.arc(cx, cy, R, 0, Math.PI * 2); c2.stroke();
    c2.lineWidth = 7; c2.strokeStyle = '#5a2008'; c2.beginPath(); c2.arc(cx, cy, R + 13, 0, Math.PI * 2); c2.stroke();
    if (R > 14) { c2.beginPath(); c2.arc(cx, cy, R - 13, 0, Math.PI * 2); c2.stroke(); }
    if (R > 41) { c2.globalAlpha = 0.5; c2.lineWidth = 10; c2.strokeStyle = '#ffffff'; c2.beginPath(); c2.arc(cx, cy, R - 40, -2.6, -2.0); c2.stroke(); }
    c2.restore();
  }
  function drawReef(c2, t) {
    c2.setTransform(1, 0, 0, 1, 0, 0);
    Reef.back(c2, t, camReef, W, H);
    camReef.apply(c2, t, 1);
    const sh = shrimpState(t), sn = snailState(t);
    Ink.groundShadow(c2, sh.x - 60, G + 4, 330, 26, 0.25);
    punchRock(c2, t);
    if (sn) { Ink.groundShadow(c2, sn.x, G + 18, 130, 18, 0.25); Snail.draw(c2, sn); }
    Shrimp.draw(c2, sh);
    const rv = rivetReef(t);
    if (rv) {
      Reef.bubbleStream(c2, t, rv.x + 80, rv.y - 210, { rate: 2.2, seed: 21, size: 0.7, from: T.rivetIn + 0.5, height: 500 });
      Cast.rivet(c2, rv);
      if (rv.face === Cast.EXPR.dizzy) Cast.dizzy(c2, rv.x, rv.y - 190, 90, t, 3);
    }
    bursts(c2, t);
    Reef.front(c2, t, camReef, W, H);
    counter(c2, t);
    Ink.grain(c2, W, H, { a: 0.07 });
    magnifier(c2, t);
    for (const j of [...JABS.slice(1), T.punch]) Trans.flash(c2, t, j, W, H, { a: 0.3, frames: 3 });
  }

  // ---------- the blueprint reef (between the scan and the push into the arm) ----------
  function drawBPReef(c2, t) {
    BP.setZoom(camReef.at(t).zoom);
    BP.paper(c2, t, camReef, W, H);
    camReef.apply(c2, t, 1);
    const sh = shrimpState(t);
    Shrimp.draw(c2, { ...sh, mode: 'blueprint', prog: 1 });
    Ink.stroke(c2, [[-200, G], [1400, G]], { w: 3, c: PAL.bpFaint, j: 0.5, seed: 5 });
    const sn = snailState(t);
    if (sn) {
      Ink.stroke(c2, Ink.ell(sn.x - 9, sn.y - 63, 74, 67, 40), { w: 4, c: PAL.bpLine, closed: true, j: 0.6, seed: 9 });
      Ink.stroke(c2, Ink.ell(sn.x + 20, sn.y - 15, 110, 26, 30), { w: 3, c: PAL.bpFaint, closed: true, j: 0.6, seed: 10 });
    }
    const sp = clamp((t - T.spring) / 0.35);
    if (sp > 0) {
      const [ax, ay] = armMid;
      const k = Ez.back(sp);
      c2.save(); c2.translate(ax, ay); c2.scale(k, k);
      const pts = [];
      for (let i = 0; i <= 60; i++) { const u = i / 60; pts.push([Math.sin(u * Math.PI * 10) * 22, -50 + u * 100]); }
      Ink.stroke(c2, pts, { w: 7, c: PAL.bpOrange, j: 0, taper: false });
      c2.restore();
      BP.label(c2, 'spring', ax + 210, ay - 210, ax + 26, ay - 30, sp, { size: 76, color: PAL.bpOrange, seed: 6 });
    }
    const rv = rivetReef(t);
    if (rv) Cast.rivet(c2, rv);
    Ink.grain(c2, W, H, { a: 0.06 });
  }

  // ---------- the mechanism drawing (Blueprint world) ----------
  const BUBBLES = (() => {
    const r = Ink.rng(5), out = [];
    const C = BP.clubAt(BP.OPEN);
    for (let i = 0; i < 8; i++) out.push({ x: C[0] + BP.CR + 24 + r() * 70, y: C[1] - 80 + i * 22 + r() * 8, r: 10 + r() * 7, born: 0, die: 0, look: [r() - 0.5, r() - 0.5] });
    out.sort((a, b) => a.y - b.y);
    out.forEach((b, i) => { b.born = T.bubbles + i * 0.06; b.die = T.collapse + i * 0.085; });
    return out;
  })();
  function mechState(t) {
    const st = { t, draw: Ez.out(clamp((t - T.hand + 0.1) / 0.6)), latch: 0, squeeze: 0, energy: 0, strain: 0, ang: BP.FOLD, smear: 0, bar: 0 };
    st.latch = Ez.back(clamp((t - T.latch) / 0.12));
    st.strain = Ez.out(clamp((t - T.muscle) / 0.4));
    const steps = [T.squeeze, T.squeeze + 0.45, T.squeeze + 0.9];
    st.squeeze = steps.reduce((s, s0) => s + Ez.back(clamp((t - s0) / 0.22)) / 3, 0);
    st.energy = st.squeeze;
    st.bar = clamp((t - (T.squeeze - 0.4)) / 0.3);
    if (t >= T.release) {
      const r = t - T.release;
      st.latch = 1 - clamp(r / 0.06);
      st.releaseT = T.release + 0.03;
      st.squeeze = Math.max(0, 1 - r / 0.05);
      st.energy = Math.max(0, 1 - r / 0.15);
      st.strain = Math.max(0, 1 - r / 0.25);
      st.bar = 1 - clamp((r - 0.2) / 0.25);
      // real-time whip, a quick rewind, then a slow replay
      if (t < T.slow0 - 0.25) { const k = clamp((r - 0.03) / 0.07); st.ang = lerp(BP.FOLD, BP.OPEN, Ez.in(k)); st.smear = k > 0 && k < 1 ? 1 : (r < 0.2 ? Math.max(0, 1 - (r - 0.1) / 0.1) : 0); }
      else if (t < T.slow0) { st.ang = lerp(BP.OPEN, BP.FOLD, Ez.inOut(clamp((t - (T.slow0 - 0.25)) / 0.25))); }
      else { const k = clamp((t - T.slow0) / (T.slow1 - T.slow0)); st.ang = lerp(BP.FOLD, BP.OPEN, Ez.inOut(k)); st.smear = k > 0.05 && k < 1 ? 0.6 : 0; }
      if (t > T.slow1 + 0.05) { st.ang = BP.OPEN; st.smear = 0; }
    }
    return st;
  }
  function rivetMech(t) {
    if (t < T.latch + 0.3 || t > T.zoom + 0.8) return null;
    const k = Ez.back(clamp((t - T.latch - 0.3) / 0.5));
    const st = { x: lerp(1260, 990, k), y: 1150 + Math.sin(t * 3.1) * 10, s: 1.15, rot: -0.28, face: Cast.EXPR.nervous, look: [-0.9, -0.2], blink: blink(t, 9), armL: 0.3, armR: 0.3 };
    if (t > T.zoom) st.x = lerp(990, 1300, Ez.in(clamp((t - T.zoom) / 0.5)));
    const r = t - T.release;
    if (r > 0) {
      st.face = Cast.EXPR.shocked; st.rot = -0.28 + 0.2 * wob(t, T.release + 0.06, 20, 5);
      const back = T.speed + 1.0;
      if (t < back) { const u = clamp((r - 0.05) / 0.7); st.hatLift = 900 * Ez.out(u); st.hatRot = 4 * u; }
      else { const u = clamp((t - back) / 0.25); st.hatLift = 600 * (1 - Ez.in(u)); st.hatRot = 0; st.squash = 0.12 * wob(t, back + 0.25, 22, 7); if (t > back + 0.25) st.face = Cast.EXPR.dizzy; }
    }
    return st;
  }
  // Beat 7 gag: Rivet keeps score. A "HITS" sign shows 1 when the bubbles start to collapse and flips to 2 on
  // "second time"; Rivet flinches at the smack and grins at the 2.
  function rivetScore(t) {
    if (t < T.collapse - 0.5 || t > T.rev0 + 0.1) return null;
    const k = Ez.back(clamp((t - (T.collapse - 0.5)) / 0.4));
    const st = { x: lerp(-160, 200, k), y: 1150 + Math.sin(t * 2.7) * 8, s: 1.1, rot: 0.08, face: Cast.EXPR.curious, look: [0.8, -0.6],
      blink: blink(t, 9), armL: -2.6, armR: 2.6 };
    if (t > T.hit2 && t < T.hit2 + 0.5) { st.face = Cast.EXPR.shocked; st.squash = 0.1 * wob(t, T.hit2, 20, 6); }
    if (t > T.second) { st.face = Cast.EXPR.happy; st.look = [0.3, -0.8]; }
    return st;
  }
  function scoreSign(c2, t, rv) {
    const flip = clamp((t - T.second) / 0.18);           // the card turns over: 1 -> 2
    const sy = Math.abs(Math.cos(flip * Math.PI));
    const n = flip < 0.5 ? '1' : '2';
    c2.save(); c2.translate(rv.x, rv.y - 300 * rv.s); c2.rotate(rv.rot * 0.5);
    Ink.sticker(c2, Ink.rrect(-120, -90, 240, 180, 26), { fill: '#fff6e0', line: PAL.ink, lineW: 7, seed: 12, wob: 0, shade: -0.08 });
    Ink.letters(c2, 'HITS', 0, -48, { size: 40, color: '#d0703a', pop: false, weight: 600 });
    c2.save(); c2.translate(0, 26); c2.scale(1, Math.max(0.05, sy) * (1 + 0.25 * wob(t, T.second + 0.18, 18, 6)));
    Ink.letters(c2, n, 0, 0, { size: 104, color: n === '2' ? '#e8344e' : PAL.ink, pop: false });
    c2.restore(); c2.restore();
  }
  function drawMech(c2, t) {
    const z = camMech.at(t).zoom;
    BP.setZoom(z);
    BP.paper(c2, t, camMech, W, H);
    if (t < T.hand + 0.55) {
      const e = Ez.inOut(clamp((t - T.hand - 0.15) / 0.35));
      BP.setZoom(camReef.at(t).zoom);
      camReef.apply(c2, t, 1);
      Shrimp.draw(c2, { ...shrimpState(t), mode: 'blueprint', prog: 1 - e });
      BP.setZoom(z);
    }
    camMech.apply(c2, t, 1);
    BP.plate(c2, mechState(t));
    BP.label(c2, 'latch', 470, 1040, 676, 905, clamp((t - T.latch - 0.05) / 0.4) * (1 - clamp((t - T.muscle + 0.45) / 0.2) + clamp((t - T.squeeze + 0.1) / 0.3)), { size: 72, color: PAL.bpOrange, seed: 2 });
    BP.label(c2, 'muscle', 300, 640, 300, 740, clamp((t - T.muscle - 0.05) / 0.4), { size: 72, seed: 3 });
    BP.label(c2, 'saddle spring', 500, 600, 640, 735, clamp((t - T.saddle - 0.05) / 0.4), { size: 64, color: PAL.bpOrange, seed: 4 });
    // DETAIL callout on the latch while it clicks shut
    const dOpen = clamp((t - (T.latch - 0.15)) / 0.3) * (1 - clamp((t - (T.muscle - 0.5)) / 0.25));
    if (dOpen > 0) {
      const ms = mechState(t);
      BP.detail(c2, camMech, t, dOpen, 330, 470, 250, 690, 920, 3.2, 'DETAIL: LATCH', d => {
        d.save(); d.translate(690, 960); d.rotate((1 - ms.latch) * 0.75);
        Ink.stroke(d, [[0, 0], [0, -70], [-26, -86], [-30, -62]], { w: 4, c: PAL.bpOrange, j: 0.4, seed: 100 });
        d.restore();
        Ink.stroke(d, [[650, 870], [700, 870], [700, 892], [672, 892]], { w: 3, c: PAL.bpCyan, j: 0.4, seed: 101 });
        Ink.stroke(d, Ink.rrect(600, 860, 160, 120, 20), { w: 2, c: PAL.bpFaint, j: 0.4, seed: 102, closed: true });
        if (t > T.latch && t < T.latch + 0.5) Cast.burst(d, 735, 880, 26, Ez.out(clamp((t - T.latch) / 0.1)) * (1 - clamp((t - T.latch - 0.35) / 0.15)), { text: 'CLICK', size: 11, seed: 7, color: '#fff36b' });
      });
    }
    camMech.apply(c2, t, 1);
    const cl = { t, bubbles: t > T.bubbles - 0.1 ? BUBBLES : [], flow: clamp((t - (T.zoom + 0.7)) / 0.6), tear: Ez.out(clamp((t - (T.water + 0.35)) / 0.8)) };
    if (t > T.zoom) BP.closeup(c2, cl);
    if (t > T.vapor - 0.1) BP.label(c2, 'vapor bubbles', 1160, 820, 1150, 846, clamp((t - T.vapor) / 0.4) * (1 - clamp((t - T.collapse + 0.2) / 0.2)), { size: 20, seed: 8, lineW: 4, bend: 4 });
    if (t > T.water - 0.1) BP.label(c2, 'water', 1072, 990, undefined, undefined, clamp((t - T.water) / 0.4) * (1 - clamp((t - T.bubbles) / 0.3)), { size: 22, seed: 7 });
    const h = t - T.hit2;
    if (h > -0.3 && h < 1.4) {
      const sx = BP.SHELL[0] - BP.SHELL_R, sy = BP.SHELL[1];
      if (h < 0) { const r = (h + 0.3) / 0.3; c2.lineWidth = BP.lw(4); c2.strokeStyle = '#ffffff'; c2.beginPath(); c2.arc(1170, sy, 10 + r * 50, -0.9, 0.9); c2.stroke(); }
      else {
        Cast.burst(c2, sx - 34, sy - 64, 40, Ez.out(clamp(h / 0.12)) * (1 - clamp((h - 1.2) / 0.2)), { text: 'HIT 2', seed: 41, size: 19, color: '#bff3ff', textColor: '#1b5d9a', rot: 0.08 });
        Ink.stroke(c2, [[sx + 2, sy - 6], [sx + 14, sy + 4], [sx + 10, sy + 18], [sx + 24, sy + 30]], { w: BP.lw(5), c: PAL.bpOrange, p: Ez.out(clamp(h / 0.25)), j: 0.3 });
        Ink.stroke(c2, [[sx + 6, sy - 2], [sx + 22, sy - 12], [sx + 34, sy - 10]], { w: BP.lw(4), c: PAL.bpOrange, p: Ez.out(clamp((h - 0.05) / 0.25)), j: 0.3 });
      }
    }
    c2.setTransform(1, 0, 0, 1, 0, 0);
    if (t > T.slow0 - 0.05 && t < T.slow1 + 0.2) {
      Ink.letters(c2, 'SLOW MOTION', W / 2, 250, { size: 64, color: '#ffffff', stroke: 12, strokeColor: PAL.bpDeep, p: clamp((t - T.slow0 + 0.05) / 0.3), seed: 5 });
      c2.fillStyle = '#ff4d4d'; c2.globalAlpha = Math.sin(t * 8) > 0 ? 1 : 0.25; c2.beginPath(); c2.arc(W / 2 - 250, 250, 16, 0, Math.PI * 2); c2.fill(); c2.globalAlpha = 1;
    }
    // tape rewind before the slow replay
    const rw = t - (T.slow0 - 0.28);
    if (rw > 0 && rw < 0.3) {
      for (let k = 0; k < 9; k++) {
        const y = ((k * 233 + rw * 5200) % (H + 200)) - 100;
        c2.fillStyle = k % 2 ? 'rgba(255,255,255,0.22)' : 'rgba(127,243,255,0.18)'; c2.fillRect(0, y, W, 26 + (k % 3) * 18);
      }
      c2.fillStyle = 'rgba(8,20,40,0.35)'; c2.fillRect(0, 0, W, H);
      Ink.letters(c2, '\u25C0\u25C0 REWIND', W / 2, H * 0.36, { size: 72, color: '#ffffff', stroke: 12, strokeColor: PAL.bpDeep, pop: false });
    }
    const s = t - T.speed;
    if (s > -0.05 && t < T.zoom + 0.3) {
      const lines = 1 - clamp(s / 0.45);
      if (s > 0 && lines > 0) {
        c2.save(); c2.translate(W / 2, 330); c2.strokeStyle = '#ffffff'; c2.lineCap = 'round';
        for (let k = 0; k < 28; k++) { const a = k / 28 * Math.PI * 2, r0 = 360 + (k % 3) * 40 + s * 900; c2.globalAlpha = lines * 0.8; c2.lineWidth = 10; c2.beginPath(); c2.moveTo(Math.cos(a) * r0, Math.sin(a) * r0 * 0.7); c2.lineTo(Math.cos(a) * (r0 + 260), Math.sin(a) * (r0 + 260) * 0.7); c2.stroke(); }
        c2.restore();
      }
      const k = Ez.back(clamp((s + 0.05) / 0.18)) * (1 - Ez.in(clamp((t - T.zoom) / 0.3)));
      const big = 1 + 0.4 * (1 - clamp(s / 0.12));
      c2.save(); c2.translate(W / 2, 330); c2.rotate(-0.06); c2.scale(k * big, k * big);
      Ink.sticker(c2, Ink.rrect(-330, -120, 660, 240, 30), { fill: PAL.bpOrange, line: '#ffffff', lineW: 10, wob: 0.8, seed: 3, shade: -0.12, light: 0.2 });
      Ink.letters(c2, '23 m/s', 0, -26, { size: 130, color: '#ffffff', stroke: 14, strokeColor: '#7a3a00', pop: false, j: 0.5, seed: 3 });
      Ink.letters(c2, 'about 50 mph', 0, 72, { size: 56, color: '#ffffff', pop: false, font: 'Caveat Brush', weight: 400, seed: 4 });
      c2.restore();
    }
    const rv = rivetMech(t);
    if (rv) Cast.rivet(c2, rv);
    const rs = rivetScore(t);
    if (rs) { Cast.rivet(c2, rs); scoreSign(c2, t, rs); }
    Ink.grain(c2, W, H, { a: 0.06 });
    Trans.flash(c2, t, T.release + 0.08, W, H, { a: 0.4, frames: 3 });
    Trans.flash(c2, t, T.hit2, W, H, { a: 0.28, frames: 3 });
  }

  // ---------- the aquarium room ----------
  function drawTank(c2, t) {
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.fillStyle = PAL.wall; c2.fillRect(0, 0, W, H);
    camTank.apply(c2, t, 1);
    Tank.back(c2, t);
    const TT = Tank.T;
    c2.save(); Ink.trace(c2, Ink.rrect(TT.x, TT.y, TT.w, TT.h, 10)); c2.clip();
    const s = Motion.strike(t, T.glass, { wind: 0.45, anti: 0.4, hit: 0.05, back: 0.6 });
    const narrowed = t > T.taps[1] + 0.2;
    Shrimp.draw(c2, { x: 560, y: TT.y + TT.h - 175, s: 0.62, flip: -1, t, arm: t > T.glass + 0.2 ? Math.max(0.6, s.pose) : s.pose, smear: s.phase === 'strike' ? 1 : 0,
      face: narrowed ? Cast.EXPR.determined : Cast.EXPR.curious, look: narrowed ? [0.9, 0.1] : [0.9, -0.3], blink: blink(t, 4) });
    c2.restore();
    Tank.glass(c2, t);
    const hit = [TT.x + 150, TT.y + TT.h - 175];
    Tank.crack(c2, hit[0], hit[1], Ez.out(clamp((t - T.glass) / 0.3)), 0.55);
    if (t > T.glass + 0.3) {
      const a = t - T.glass - 0.3;
      c2.save(); c2.lineCap = 'round'; c2.strokeStyle = 'rgba(120,220,240,0.85)'; c2.lineWidth = 10;
      c2.beginPath(); c2.moveTo(hit[0] - 10, hit[1] + 20); c2.quadraticCurveTo(hit[0] - 50, hit[1] + 60, hit[0] - 60, Math.min(TT.y + TT.h + 260, hit[1] + 40 + a * 600)); c2.stroke(); c2.restore();
    }
    const tapK = T.taps.reduce((m, t0) => Math.max(m, t >= t0 - 0.12 && t < t0 + 0.12 ? Math.sin(Math.PI * (t - t0 + 0.12) / 0.24) : 0), 0);
    const rv = { x: 92, y: 1048, s: 1.0, face: Cast.EXPR.curious, look: [0.9, -0.2], blink: blink(t, 11), armL: 0.3, armR: lerp(1.0, 1.45, tapK), handR: 'point' };
    if (t > T.glass) { rv.face = Cast.EXPR.shocked; rv.armR = 0.2; rv.handR = null; rv.squash = -0.08 * wob(t, T.glass, 14, 4); rv.x -= 30 * Ez.out(clamp((t - T.glass) / 0.2)); }
    if (t > T.glass + 0.9) { rv.face = { ...Cast.EXPR.nervous, sweat: 1 }; rv.x += Math.sin(t * 38) * 3; }
    Cast.rivet(c2, rv);
    Ink.grain(c2, W, H, { a: 0.06 });
    c2.setTransform(1, 0, 0, 1, 0, 0);
    const sp = Ez.out(clamp((t - T.glass - 0.12) / 0.4));
    const [hx, hy] = camTank.toScreen(t, hit[0], hit[1]);
    if (sp > 0) Tank.crack(c2, hx, hy, sp, 1.25);
    Trans.flash(c2, t, T.glass, W, H, { a: 0.45, frames: 3 });
  }

  // ---------- sound cues ----------
  sfx('underwater', 0, { until: T.whip1 + 0.2, level: 'bed' });
  sfx('underwater', T.whip2, { until: END, level: 'bed' });
  sfx('room', T.whip1, { until: T.whip2 + 0.3, level: 'bed' });
  sfx('bubbles', 0.05, { level: 'soft' });
  JABS.forEach((j, i) => { sfx('swish', j - 0.02, { level: 'soft', pan: 0.1 }); sfx(i === 3 ? 'punch_big' : 'punch', j, { level: i ? 'normal' : 'soft', pan: 0.15 }); });
  sfx('shell_crack', JABS[3] + 0.02, { level: 'accent', pan: 0.3 });
  sfx('whoosh', T.rivetIn + 0.35, { level: 'normal', pan: -0.4 });
  sfx('bubbles', T.rivetIn + 0.5, { level: 'soft', pan: -0.4 });
  sfx('boing', T.flex + 0.05, { level: 'normal', pan: -0.4 });
  sfx('sad_slide', T.deflate + 0.02, { level: 'normal', pan: -0.4 });
  sfx('tick', T.cheats + 0.02, { level: 'soft' }); sfx('tick', T.cheats + 0.4, { level: 'soft' });
  sfx('scanner', T.scan0, { level: 'accent' });
  sfx('pop', T.spring + 0.05, { level: 'normal', pan: 0.1 });
  sfx('whoosh', T.push + 0.3, { level: 'normal' });
  sfx('scribble', T.hand + 0.1, { level: 'soft' });
  sfx('latch_click', T.latch + 0.06, { level: 'accent', pan: 0.2 });
  sfx('pop', T.latch + 0.2, { level: 'soft', pan: 0.3 });
  sfx('pop', T.muscle + 0.1, { level: 'soft', pan: -0.3 });
  sfx('peek', T.latch + 0.45, { level: 'soft', pan: 0.7 });
  [0, 0.45, 0.9].forEach(d => sfx('creak', T.squeeze + d, { level: 'normal', pan: 0.2 }));
  sfx('pop', T.saddle + 0.1, { level: 'soft', pan: 0.2 });
  sfx('metal_pop', T.release + 0.01, { level: 'normal', pan: 0.2 });
  sfx('whoosh_fast', T.release + 0.07, { level: 'accent' });
  sfx('punch_big', T.release + 0.1, { level: 'accent' });
  sfx('slide_whistle_up', T.release + 0.15, { level: 'soft', pan: 0.6 });
  sfx('rewind', T.slow0 - 0.25, { level: 'soft' });
  sfx('whoosh_slow', T.slow1 - 0.1, { level: 'normal' });
  sfx('stamp', T.speed, { level: 'accent' });
  sfx('bonk', T.speed + 1.25, { level: 'normal', pan: 0.6 });
  sfx('whoosh', T.zoom + 0.55, { level: 'normal' });
  sfx('pressure_drop', T.water + 0.4, { level: 'normal' });
  BUBBLES.forEach((b, i) => sfx('blip', b.born, { level: 'soft', pan: (i - 4) * 0.08 }));
  sfx('pop', T.vapor + 0.05, { level: 'soft' });
  BUBBLES.forEach((b, i) => sfx('collapse', b.die + 0.12, { level: 'soft', pan: (i - 4) * 0.08 }));
  sfx('punch', T.hit2, { level: 'normal', pan: 0.3 });
  sfx('swish', T.collapse - 0.35, { level: 'soft', pan: -0.6 });
  sfx('peek', T.hit2 + 0.05, { level: 'soft', pan: -0.6 });
  sfx('swish', T.second, { level: 'soft', pan: -0.5 });
  sfx('chime', T.second + 0.15, { level: 'soft', pan: -0.5 });
  sfx('scanner', T.rev0, { level: 'normal' });
  sfx('swish', T.punch - 0.03, { level: 'soft' });
  sfx('punch', T.punch, { level: 'normal', pan: 0.2 });
  sfx('punch', T.twice, { level: 'soft', pan: 0.4 });
  sfx('pieces', T.twice + 0.05, { level: 'normal', pan: 0.4 });
  sfx('pop', T.twice + 0.08, { level: 'soft', pan: -0.4 });
  sfx('whoosh', T.club + 0.2, { level: 'normal' });
  sfx('swish', T.answer - 0.25, { level: 'soft' });
  sfx('pop', T.layers + 0.1, { level: 'soft' });
  sfx('boing', T.absorber, { level: 'normal' });
  sfx('whoosh', T.tens - 0.2, { level: 'soft' });
  for (let k = 0; k < 7; k++) sfx('punch', T.tens + 0.05 + k * 0.19, { level: 'soft', pan: 0.25, gain: -3 });
  for (let k = 0; k < 12; k++) sfx('tick', T.tens + 0.1 + k * 0.11, { level: 'soft', gain: -4 });
  sfx('dizzy', T.tens + 0.35, { level: 'soft', pan: -0.4 });
  sfx('whoosh_fast', T.whip1 + T.whipD * 0.5, { level: 'normal' });
  T.taps.forEach(tp => sfx('glass_tap', tp, { level: 'normal', pan: -0.5 }));
  sfx('swish', T.glass - 0.04, { level: 'soft' });
  sfx('glass_crack', T.glass, { level: 'accent', pan: -0.3 });
  sfx('trickle', T.glass + 0.35, { level: 'soft', pan: -0.4 });
  sfx('whoosh_fast', T.whip2 + T.whipD * 0.5, { level: 'normal' });
  sfx('tick', T.snail, { level: 'soft', pan: 0.4 });
  sfx('bubbles', T.whip2 + 0.3, { level: 'soft', pan: -0.5 });
  sfx('swish', END - 0.6, { level: 'soft' });

  // ---------- the frame ----------
  return t => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const scan1 = T.scan0 + T.scanD;
    if (t < T.scan0) drawReef(ctx, t);
    else if (t < scan1) Trans.scan(ctx, (t - T.scan0) / T.scanD, W, H, c2 => drawReef(c2, t), c2 => drawBPReef(c2, t), { dir: 'down' });
    else if (t < T.hand) drawBPReef(ctx, t);
    else if (t < T.rev0) drawMech(ctx, t);
    else if (t < T.rev1) Trans.scan(ctx, (t - T.rev0) / T.revD, W, H, c2 => drawMech(c2, t), c2 => drawReef(c2, t), { dir: 'up' });
    else if (t < T.whip1) drawReef(ctx, t);
    else if (t < T.whip1 + T.whipD) Trans.whip(ctx, (t - T.whip1) / T.whipD, W, H, c2 => drawReef(c2, t), c2 => drawTank(c2, t), { dir: 1 });
    else if (t < T.whip2) drawTank(ctx, t);
    else if (t < T.whip2 + T.whipD) Trans.whip(ctx, (t - T.whip2) / T.whipD, W, H, c2 => drawTank(c2, t), c2 => drawReef(c2, t), { dir: -1 });
    else drawReef(ctx, t);
  };
});
