// Renders Rivet holding the scanner at several arm angles, both flips, and aimed at targets, and measures where the
// beam lands. The beam is the difference between a frame with scanBeam 1 and the same frame with scanBeam 0.
// Expected directions come from the rig's documented arm convention (0 hangs down, positive swings the arm out to its
// own side, PI points straight up), not from the rig's own code.
'use strict';
const SIZE = 1100, CX = 550, CY = 560, S = 1, SHOULDER = [80, 12], ARM = 62;

function frame(st) {
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, SIZE, SIZE);
  Cast.rivet(ctx, st);
  return c;
}

// Pixels that the beam changed, with their centroid and the pixel nearest a point.
function beamMask(on, off, near) {
  const a = on.getContext('2d').getImageData(0, 0, SIZE, SIZE).data, b = off.getContext('2d').getImageData(0, 0, SIZE, SIZE).data;
  let n = 0, sx = 0, sy = 0, best = Infinity;
  const mask = new Uint8Array(SIZE * SIZE);
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 24) continue;
    const x = p % SIZE, y = (p / SIZE) | 0;
    mask[p] = 1; n++; sx += x; sy += y;
    best = Math.min(best, Math.hypot(x - near[0], y - near[1]));
  }
  return { n, cx: sx / Math.max(1, n), cy: sy / Math.max(1, n), nearest: best, mask };
}

function picture(name, on, extra) {
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  const ctx = c.getContext('2d'); ctx.drawImage(on, 0, 0);
  if (extra) extra(ctx);
  save(name, c);
}

window.probe = async () => {
  const cases = [];
  // Explicit arm angles: the beam leaves the hand along the forearm, away from the shoulder.
  for (const flip of [1, -1]) {
    for (const armR of [0.3, 1.05, 1.6, 1.9, 2.4, -0.9]) {
      const base = { x: CX, y: CY, s: S, flip, armL: 0.3, armR, handR: 'scanner', face: Cast.EXPR.determined };
      const on = frame({ ...base, scanBeam: 1 }), off = frame({ ...base, scanBeam: 0 });
      const shoulder = [CX + flip * SHOULDER[0] * S, CY + SHOULDER[1] * S];
      const fore = [flip * Math.sin(armR), Math.cos(armR)];
      const m = beamMask(on, off, shoulder);
      const v = [m.cx - shoulder[0], m.cy - shoulder[1]], len = Math.hypot(v[0], v[1]) || 1;
      cases.push({ kind: 'arm', flip, armR, pixels: m.n, cos: (v[0] * fore[0] + v[1] * fore[1]) / len, nearest: m.nearest, reach: len });
      picture(`arm_flip${flip}_${armR}`, on, ctx => {
        ctx.strokeStyle = '#e8344e'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(...shoulder);
        ctx.lineTo(shoulder[0] + fore[0] * 500, shoulder[1] + fore[1] * 500); ctx.stroke();
      });
    }
  }
  // Aimed at a target: the beam reaches the target from the hand, whatever the flip, scale, lean or squash.
  if (typeof Cast.rivetHand !== 'function') return cases;   // no aiming API: the aim test reports it
  const targets = [[980, 820], [940, 260], [900, 560], [160, 820], [120, 300], [560, 1040]];
  for (const flip of [1, -1]) {
    for (const [i, tg] of targets.entries()) {
      const base = { x: CX, y: CY, s: 0.9, rot: 0.12 * flip, squash: 0.06, flip, armL: 0.3, handR: 'scanner', aimR: tg, face: Cast.EXPR.determined };
      const on = frame({ ...base, scanBeam: 1 }), off = frame({ ...base, scanBeam: 0 });
      const m = beamMask(on, off, tg);
      const hand = Cast.rivetHand({ ...base, scanBeam: 1 });
      const v = [m.cx - hand.x, m.cy - hand.y], w = [tg[0] - hand.x, tg[1] - hand.y];
      const cos = (v[0] * w[0] + v[1] * w[1]) / ((Math.hypot(...v) || 1) * (Math.hypot(...w) || 1));
      const covered = m.mask[Math.round(tg[1]) * SIZE + Math.round(tg[0])] === 1;
      cases.push({ kind: 'aim', flip, target: tg, pixels: m.n, cos, covered, nearest: m.nearest });
      picture(`aim_flip${flip}_${i}`, on, ctx => {
        ctx.strokeStyle = '#e8344e'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(tg[0], tg[1], 14, 0, Math.PI * 2); ctx.stroke();
      });
    }
  }
  return cases;
};
