// Rivet, the mascot of the example channel Example Explainers, as a rig on top of the character kit (engine/kit/cast.js).
// Adds Cast.rivet(ctx, state). It is an example only: the engine never loads it. A project that uses it links this file
// into its scenes/ folder (examples/mantis-shrimp/scenes/05-rivet.js). A channel draws its own mascot the same way;
// nothing in the kit depends on Rivet.
'use strict';
(function () {
  const { clamp } = Motion;
  const { EXPR, eye, brow, mouth, sweat } = Cast;
  // A small round worker: cream body, big eyes, yellow hard hat with a rivet on top, stubby arms, orange boots.
  // Drawn around (x, y) = the body centre, about 200 px tall at s = 1. State:
  //   x, y, s, rot (radians), flip (-1 faces left), squash (+ squashes, - stretches)
  //   face: expression object (Cast.EXPR.* or exprAt()), look [x, y], blink 0..1, talk 0..1 (opens the mouth)
  //   armL, armR: rotation in radians. 0 hangs down, positive swings the arm out to its own side (armR forward, the
  //   way Rivet faces), PI/2 is level, PI straight up; negative swings it across the body.
  //   aimR [x, y]: a point in the same coordinates as x, y; the right arm points at it (overrides armR) and a scanner
  //   beam reaches it. Cast.rivetAim(st, x, y) gives the armR for a point, to blend a raise; Cast.rivetHand(st) gives
  //   the hand's position and the forearm's direction, to attach props.
  //   handR: 'scanner' | 'magnifier' | 'fist' | 'point' | 'two' | 'sign' ; scanBeam 0..1 (the cone along the forearm,
  //   away from the body) ; hatLift px (hat pops off), hatRot ;
  //   snorkel (underwater), shades 0..1 (sunglasses down), flex 0..1 (a bicep bump on the right arm), deflate 0..1
  const R = { body: '#fff3df', bodyLine: '#6b4a3a', hat: '#ffc531', hatLine: '#8a5a0c', boot: '#ff7a3d', cheek: '#ff9a8f', belt: '#4b7bff' };
  const SHOULDER_X = 80, SHOULDER_Y = 12, ARM = 62, LENS = 52;
  // The body's frame: position, lean, scale and flip, then squash about the feet. Drawing and the hand and aim
  // helpers all use this one transform, so a prop or a beam can never disagree with the drawn arm.
  function bodyMatrix(st) {
    const s = st.s ?? 1, flip = st.flip ?? 1;
    const sy = 1 - (st.squash ?? 0), sx = 1 / Math.max(0.3, sy);
    return new DOMMatrix().translate(st.x, st.y).rotate((st.rot ?? 0) * 180 / Math.PI).scale(s * flip, s)
      .translate(0, 96).scale(sx, sy).translate(0, -96);
  }
  // A point in the body's frame (before flip and squash), from stage coordinates.
  function toBody(st, x, y) { const p = bodyMatrix(st).inverse().transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; }
  // The armR that points the right forearm at (x, y).
  function rivetAim(st, x, y) { const [bx, by] = toBody(st, x, y); return Math.atan2(bx - SHOULDER_X, by - SHOULDER_Y); }
  function armRAngle(st) { return st.aimR ? rivetAim(st, st.aimR[0], st.aimR[1]) : (st.armR ?? 0.25); }
  // The right hand on stage: x, y, and angle (radians, stage frame) of the forearm pointing away from the shoulder.
  function rivetHand(st) {
    const a = armRAngle(st), m = bodyMatrix(st);
    const sh = m.transformPoint(new DOMPoint(SHOULDER_X, SHOULDER_Y));
    const h = m.transformPoint(new DOMPoint(SHOULDER_X + ARM * Math.sin(a), SHOULDER_Y + ARM * Math.cos(a)));
    return { x: h.x, y: h.y, angle: Math.atan2(h.y - sh.y, h.x - sh.x) };
  }
  function rivet(ctx, st) {
    const face = st.face || EXPR.neutral;
    ctx.save();
    const M = bodyMatrix(st);
    ctx.transform(M.a, M.b, M.c, M.d, M.e, M.f);
    const bodyPts = Ink.smooth([[0, -98], [64, -84], [92, -20], [86, 50], [50, 92], [0, 100], [-50, 92], [-86, 50], [-92, -20], [-64, -84]], true, 6);

    const arm = (side, ang, hand) => {
      ctx.save();
      ctx.translate(side * SHOULDER_X, SHOULDER_Y);
      ctx.rotate(side * -(ang ?? 0));
      const flex = side > 0 ? clamp(st.flex ?? 0) * (1 - clamp(st.deflate ?? 0)) : 0;
      const len = ARM;
      const pts = Ink.smooth([[0, -6], [side * 10, 18], [side * 6, len * 0.75], [0, len]], false, 6);
      Ink.stroke(ctx, pts, { w: 34, c: R.bodyLine, taper: false, j: 0 });
      Ink.stroke(ctx, pts, { w: 25, c: R.body, taper: false, j: 0 });
      if (flex > 0.01) { // bicep bump
        ctx.beginPath(); ctx.ellipse(side * 14, 22, 15 * flex + 2, 18 * flex + 2, 0, 0, Math.PI * 2);
        ctx.fillStyle = R.body; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = R.bodyLine; ctx.stroke();
      }
      ctx.translate(0, len);
      if (hand) hand();
      else fist();
      ctx.restore();
    };
    // Hand props live in the hand's frame, where +y runs along the forearm away from the shoulder. Anything that
    // points (scanner, magnifier, fingers) points along +y, so it always faces where the arm aims.
    const fist = () => { ctx.beginPath(); ctx.arc(0, 4, 15, 0, Math.PI * 2); ctx.fillStyle = R.body; ctx.fill(); ctx.lineWidth = 4.5; ctx.strokeStyle = R.bodyLine; ctx.stroke(); };
    const handR = () => {
      const kind = st.handR;
      if (kind === 'scanner') {
        ctx.save(); ctx.rotate(Math.PI / 2);     // device x axis = along the forearm
        Ink.sticker(ctx, Ink.rrect(-14, -15, LENS + 2, 30, 10), { fill: '#ff7a3d', lineW: 4.5, line: '#6b2a10', light: 0.3, wob: 0 });
        ctx.beginPath(); ctx.arc(LENS, 0, 12, 0, Math.PI * 2); ctx.fillStyle = '#7ff3ff'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#1b5d7a'; ctx.stroke();
        const b = clamp(st.scanBeam ?? 0);
        if (b > 0) {
          // aimed: the cone runs past the target; otherwise a fixed reach
          let reach = 420, lit = 0;
          if (st.aimR) {
            const [bx, by] = toBody(st, st.aimR[0], st.aimR[1]);
            const toTarget = Math.hypot(bx - SHOULDER_X, by - SHOULDER_Y) - ARM - LENS;
            reach = Math.max(160, toTarget + 110);
            lit = clamp(toTarget / reach);       // the target stays lit; the cone fades past it
          }
          const L = reach * b, spread = 0.29 * L;
          const g = ctx.createLinearGradient(LENS + 2, 0, LENS + 2 + L, 0);
          g.addColorStop(0, 'rgba(127,243,255,0.75)');
          if (lit > 0) g.addColorStop(lit, 'rgba(127,243,255,0.5)');
          g.addColorStop(1, 'rgba(127,243,255,0)');
          ctx.beginPath(); ctx.moveTo(LENS + 4, -8); ctx.lineTo(LENS + 2 + L, -spread); ctx.lineTo(LENS + 2 + L, spread); ctx.lineTo(LENS + 4, 8); ctx.closePath();
          ctx.fillStyle = g; ctx.fill();
        }
        ctx.restore();
        fist();
        return;
      }
      if (kind === 'magnifier') {
        ctx.save(); ctx.rotate(Math.PI / 2);
        Ink.stroke(ctx, [[-10, 0], [34, 0]], { w: 16, c: '#6b2a10', taper: false, j: 0 });
        Ink.stroke(ctx, [[-10, 0], [34, 0]], { w: 10, c: '#ff7a3d', taper: false, j: 0 });
        ctx.beginPath(); ctx.arc(58, 0, 24, 0, Math.PI * 2); ctx.fillStyle = 'rgba(190,245,255,0.45)'; ctx.fill();
        ctx.lineWidth = 9; ctx.strokeStyle = '#6b2a10'; ctx.stroke(); ctx.lineWidth = 5; ctx.strokeStyle = '#ffb21d'; ctx.stroke();
        ctx.restore();
        fist();
        return;
      }
      fist();
      if (kind === 'point') {
        Ink.stroke(ctx, [[0, 0], [0, 36]], { w: 13, c: R.bodyLine, taper: false, j: 0 }); Ink.stroke(ctx, [[0, 0], [0, 36]], { w: 7, c: R.body, taper: false, j: 0 });
      } else if (kind === 'two') {
        for (const dx of [-7, 7]) { Ink.stroke(ctx, [[dx, 0], [dx * 1.6, 34]], { w: 13, c: R.bodyLine, taper: false, j: 0 }); Ink.stroke(ctx, [[dx, 0], [dx * 1.6, 34]], { w: 7, c: R.body, taper: false, j: 0 }); }
      }
    };

    // back arm, boots
    arm(-1, st.armL ?? 0.25, null);
    for (const side of [-1, 1]) {
      ctx.save(); ctx.translate(side * 34, 98);
      Ink.sticker(ctx, Ink.ell(side * 6, 0, 30, 17, 28), { fill: R.boot, line: '#7a2a10', lineW: 4.5, wob: 0.5, seed: 3 + side, light: 0.3 });
      ctx.restore();
    }
    // body
    Ink.sticker(ctx, bodyPts, { fill: R.body, line: R.bodyLine, lineW: 6, shade: -0.1, shadeSize: 0.12, light: 0.2, seed: 21, texture: 0.25 });
    // tool belt
    ctx.save(); Ink.trace(ctx, bodyPts); ctx.clip();
    ctx.fillStyle = R.belt; ctx.fillRect(-100, 46, 200, 18);
    ctx.fillStyle = '#ffd34a'; ctx.fillRect(-12, 44, 24, 22);
    ctx.restore();
    ctx.lineWidth = 4; ctx.strokeStyle = R.bodyLine; ctx.strokeRect(-12, 44, 24, 22);

    // face
    const ex = 34, ey = -18, er = 30;
    const blinkK = clamp(st.blink ?? 0);
    const lid = Math.max(face.lid ?? 0, blinkK), look = st.look || [0, 0];
    for (const side of [-1, 1]) {
      eye(ctx, side * ex, ey, er, { look, lid, tilt: face.tilt, lower: face.lower, pupil: face.pupil, side, skin: R.body, line: R.bodyLine, lineW: 5, spiral: face.spiral, spin: st.spin });
      brow(ctx, side * ex, ey, er, face.brow?.[0] ?? 0, face.brow?.[1] ?? 0, side, { color: R.bodyLine });
    }
    if ((face.blush ?? 0) > 0 || st.cheeks !== false) {
      ctx.save(); ctx.globalAlpha *= 0.55 + 0.45 * (face.blush ?? 0);
      for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * 60, 22, 14, 8, 0, 0, Math.PI * 2); ctx.fillStyle = R.cheek; ctx.fill(); }
      ctx.restore();
    }
    mouth(ctx, 0, 30, 34, face.mouth, Math.max(face.open ?? 0, st.talk ?? 0), { line: R.bodyLine });
    if ((face.sweat ?? 0) > 0) sweat(ctx, 78, -40, 0.9, face.sweat);

    // sunglasses
    const sh = clamp(st.shades ?? 0);
    if (sh > 0) {
      ctx.save(); ctx.translate(0, -70 * (1 - sh));
      ctx.globalAlpha *= clamp(sh * 3);
      for (const side of [-1, 1]) { Ink.trace(ctx, Ink.rrect(side * ex - 34, ey - 22, 68, 42, 14)); ctx.fillStyle = '#16131f'; ctx.fill(); }
      ctx.fillRect(-10, ey - 12, 20, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fillRect(-ex - 20, ey - 14, 16, 6); ctx.fillRect(ex - 20, ey - 14, 16, 6);
      ctx.restore();
    }

    // hard hat
    ctx.save();
    ctx.translate(0, -78 - (st.hatLift ?? 0));
    ctx.rotate(st.hatRot ?? 0);
    const dome = Ink.smooth([[-74, 4], [-66, -40], [-30, -66], [30, -66], [66, -40], [74, 4]], false, 6).concat([[-74, 4]]);
    Ink.sticker(ctx, dome, { fill: R.hat, line: R.hatLine, lineW: 5.5, shade: -0.15, light: 0.35, seed: 31 });
    Ink.sticker(ctx, Ink.rrect(-96, -4, 192, 22, 11), { fill: '#ffb21d', line: R.hatLine, lineW: 5, light: 0.25, wob: 0.4, seed: 32 });
    Ink.stroke(ctx, [[0, -66], [0, -6]], { w: 14, c: '#ffd769', taper: false, j: 0 });
    ctx.beginPath(); ctx.ellipse(0, -70, 13, 9, 0, 0, Math.PI * 2); ctx.fillStyle = '#c96a2a'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = R.hatLine; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(-4, -73, 4, 2.5, 0, 0, Math.PI * 2); ctx.fillStyle = '#ffd2a8'; ctx.fill();
    if (st.snorkel) {
      const tube = [[78, 8], [92, -30], [96, -90], [86, -118]];
      Ink.stroke(ctx, Ink.smooth(tube, false, 6), { w: 20, c: '#155a6b', taper: false, j: 0 });
      Ink.stroke(ctx, Ink.smooth(tube, false, 6), { w: 13, c: '#34d1b6', taper: false, j: 0 });
      ctx.fillStyle = '#ff7a3d'; ctx.beginPath(); ctx.ellipse(86, -120, 14, 8, -0.3, 0, Math.PI * 2); ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#7a2a10'; ctx.stroke();
    }
    ctx.restore();
    // front arm with the held prop
    arm(1, armRAngle(st), handR);
    ctx.restore();
  }

  Cast.rivet = rivet;
  Cast.rivetHand = rivetHand;
  Cast.rivetAim = rivetAim;
  Cast.RIVET_COLORS = R;
})();
