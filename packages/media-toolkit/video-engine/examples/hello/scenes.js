// Scenes for the rainbow example. Every scene draws itself as a function of time and waits for spoken words by cue
// name, so the picture follows the narration (or the estimated timing in a --no-voice build) at any frame size.
// W, H, PORTRAIT and pick(landscape, portrait) come from the stage; layouts below use fractions of W and H.
'use strict';
window.SERIES = 'Video engine example';
// the drifting grid, soft crossfades and the chapter tag
stageOptions({ background: 'grid', crossfade: 0.4, chapter: true });

const BANDS = ['#ff5a5f', '#ff9f43', '#ffd93d', '#5fd68a', '#4dabf7', '#6c7bff', '#b992f5']; // red to violet
const SUN = '#ffd24d';

// Piecewise-linear value from [time, value] pairs; holds the first and last value outside the range.
function piece(t, pts) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (t - pts[i - 1][0]) / Math.max(1e-6, pts[i][0] - pts[i - 1][0]));
  }
  return pts[pts.length - 1][1];
}
const arcPath = (cx, cy, r) => `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
const polyline = pts => 'M ' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L ');
const len = ps => ps.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - ps[i][0], p[1] - ps[i][1]), 0);

// ---------- one ray through a spherical drop (entry, one reflection, exit) ----------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
function refract(d, N, n1, n2) { // d: unit direction, N: unit normal on the incoming side
  const eta = n1 / n2, c = -dot(N, d), k = 1 - eta * eta * (1 - c * c);
  const f = eta * c - Math.sqrt(k);
  return [eta * d[0] + f * N[0], eta * d[1] + f * N[1]];
}
// Returns the points [start, entry, back, exit, end] of a ray that hits the drop at impact height b (0..1 of R).
function dropRay(cx, cy, R, b, n, startX, tail) {
  const C = [cx, cy], cosI = Math.sqrt(1 - b * b);
  const P1 = [cx - R * cosI, cy - R * b];
  const out = (P) => [(P[0] - cx) / R, (P[1] - cy) / R];
  const t1 = refract([1, 0], out(P1), 1, n);
  const s1 = -2 * dot([P1[0] - cx, P1[1] - cy], t1);
  const P2 = [P1[0] + s1 * t1[0], P1[1] + s1 * t1[1]];
  const N2 = out(P2), k = dot(t1, N2);
  const r = [t1[0] - 2 * k * N2[0], t1[1] - 2 * k * N2[1]];
  const s2 = -2 * dot([P2[0] - cx, P2[1] - cy], r);
  const P3 = [P2[0] + s2 * r[0], P2[1] + s2 * r[1]];
  const N3 = out(P3).map(v => -v);
  const d3 = refract(r, N3, n, 1);
  return [[startX, P1[1]], P1, P2, P3, [P3[0] + tail * d3[0], P3[1] + tail * d3[1]]];
}

// ---------- title ----------
scene('title', (root) => {
  const sv = svgLayer(root);
  const x0 = pick(160, 64), w = W - 2 * x0;
  const eb = label(root, { x: x0, y: pick(250, 330), text: 'Atmospheric optics', cls: 'eyebrow', color: 'var(--amber)' });
  const h = label(root, { x: x0, y: pick(300, 380), w, cls: 'h1', text: 'How a rainbow forms' });
  const cx = W / 2, base = pick(840, 1180), R = pick(300, 400);
  const arcs = BANDS.map((c, i) => path(sv, arcPath(cx, base, R - i * 22), { color: c, width: 20, cap: 'butt' }));
  return t => {
    rise(eb, ramp(t, 0.2)); rise(h, ramp(t, 0.45, 0.8));
    arcs.forEach((a, i) => drawOn(a, ramp(t, 0.9 + i * 0.14, 1.0, ease.inOut)));
  };
});

// ---------- sunlight is a mix ----------
scene('light', (root, span) => {
  const sv = svgLayer(root);
  const cy = pick(430, 760), dx = pick(W * 0.5, W * 0.5), r = pick(70, 80);
  const startX = pick(150, 90), endX = pick(W - 170, W - 90), spread = pick(240, 330);
  const drop = svgEl(sv, 'circle', { cx: dx, cy, r, fill: 'rgba(120,180,255,0.14)', stroke: '#6fa8dc', 'stroke-width': 3 });
  const beam = path(sv, polyline([[startX, cy], [dx - r, cy]]), { color: '#ffffff', width: 8 });
  const fans = BANDS.map((c, i) => {
    const y = cy + (i - 3) * (spread / 6);
    return path(sv, polyline([[dx + r, cy], [endX, y]]), { color: c, width: 8 });
  });
  const sun = svgEl(sv, 'circle', { cx: startX - 50, cy, r: 34, fill: SUN });
  const l1 = label(root, { x: startX - 60, y: cy + 70, w: 280, text: 'White sunlight', cls: 'small' });
  const l2 = label(root, { x: endX - 230, y: cy + spread / 2 + 40, w: 300, text: 'Every colour', cls: 'small', align: 'right' });
  const split = cue('a_split');
  return t => {
    const s = t - span.start;
    drop.style.opacity = ramp(s, 0.1, 0.5);
    sun.style.opacity = ramp(s, 0.0, 0.4);
    sun.setAttribute('r', 34 + 5 * Math.pow(1 - beatPhase(t), 3)); // the sun pulses on the music's beat
    drawOn(beam, ramp(s, 0.2, 0.9, ease.inOut));
    fans.forEach((f, i) => drawOn(f, ramp(t, split + i * 0.05, 0.9, ease.inOut)));
    rise(l1, ramp(s, 0.7, 0.5));
    rise(l2, ramp(t, split + 0.6, 0.5));
  };
});

// ---------- inside one drop ----------
scene('drop', (root, span) => {
  const sv = svgLayer(root);
  const R = pick(260, 330), cx = pick(W * 0.56, W * 0.6), cy = pick(420, 800);
  const b = 0.861; // impact height that sends the most light back toward the viewer
  const bodyStart = span.start;
  const drop = svgEl(sv, 'circle', { cx, cy, r: R, fill: 'rgba(120,180,255,0.10)', stroke: '#6fa8dc', 'stroke-width': 4 });
  const startX = pick(70, 40), tail = pick(290, 320);
  const white = dropRay(cx, cy, R, b, 1.345, startX, tail);
  const whitePath = path(sv, polyline(white), { color: '#ffffff', width: 7 });
  const colored = BANDS.map((c, i) => {
    const n = 1.31 + (i / 6) * 0.09; // spread exaggerated so the fan is visible
    return path(sv, polyline(dropRay(cx, cy, R, b, n, startX, tail).slice(1)), { color: c, width: 5 });
  });
  const travel = traveller(sv, whitePath, { color: '#ffffff', r: 9 });
  const seg = []; let acc = 0;
  for (let i = 1; i < white.length; i++) { acc += Math.hypot(white[i][0] - white[i - 1][0], white[i][1] - white[i - 1][1]); seg.push(acc); }
  const total = seg[seg.length - 1];
  const tEnter = cue('b_enter'), tBack = cue('b_back'), tExit = cue('b_exit'), tSplit = cue('b_split');
  const stops = [[bodyStart + 0.2, 0], [tEnter, seg[0]], [tBack, seg[1]], [tExit, seg[2]], [tExit + 1.3, total]].map(([a, v]) => [a, v / total]);
  const mk = (text, p, dx, dy, w = 260, align) => label(root, { x: p[0] + dx, y: p[1] + dy, w, text, cls: 'small', color: 'var(--text)', align });
  const n1 = mk('1  Bends in', white[1], pick(-300, -20), pick(-90, -80), 260, pick('right', 'left'));
  const n2 = mk('2  Reflects', white[2], pick(30, -230), pick(-20, 20), 260);
  const n3 = mk('3  Bends out', white[3], 50, 10, 260);
  const foot = label(root, { x: pick(160, 64), y: pick(930, 1470), w: pick(900, 900), text: 'Colour spread is exaggerated', cls: 'tiny' });
  return t => {
    const s = t - span.start;
    drop.style.opacity = ramp(s, 0.0, 0.5);
    const prog = piece(t, stops);
    const fade = 1 - ramp(t, tSplit, 0.7);
    drawOn(whitePath, prog, fade);
    if (t < tSplit) travel(prog); else travel(0);
    colored.forEach((c, i) => drawOn(c, ramp(t, tSplit + i * 0.04, 1.4, ease.inOut)));
    rise(n1, ramp(t, tEnter, 0.4)); rise(n2, ramp(t, tBack, 0.4)); rise(n3, ramp(t, tExit, 0.4));
    fadeOnly(foot, ramp(t, tSplit, 0.6));
  };
});

// ---------- the bow across the sky ----------
scene('sky', (root, span) => {
  const sv = svgLayer(root);
  const cx = W / 2, base = pick(800, 1180), R = pick(520, 480), step = pick(26, 26);
  const arcs = BANDS.map((c, i) => path(sv, arcPath(cx, base, R - i * step), { color: c, width: step - 3, cap: 'butt' }));
  svgEl(sv, 'line', { x1: 0, y1: base, x2: W, y2: base, stroke: '#2a3441', 'stroke-width': 3 });
  const drops = Array.from({ length: 70 }, (_, i) => {
    const x = hash(i * 3 + 1) * W, y = base - 40 - hash(i * 3 + 2) * (R + 80);
    return svgEl(sv, 'circle', { cx: x, cy: y, r: 3 + hash(i * 3 + 3) * 3, fill: '#8fc7ff' });
  });
  const you = label(root, { x: cx - 100, y: base + 28, w: 200, text: 'You', cls: 'small', align: 'center' });
  svgEl(sv, 'circle', { cx, cy: base + 14, r: 8, fill: '#eef2f6' });
  const inner = R - 6 * step - 40;
  const red = chip(root, { x: cx - 120, y: base - inner * 0.62, text: 'Red  42°', color: BANDS[0] });
  const vio = chip(root, { x: cx - 120, y: base - inner * 0.62 + 64, text: 'Violet  40°', color: BANDS[6] });
  const note = label(root, { x: cx - 260, y: base - inner * 0.62 + 130, w: 520, text: 'from the direction opposite the sun', cls: 'tiny', align: 'center' });
  const tRed = cue('c_red'), tVio = cue('c_violet'), tBands = cue('c_bands');
  return t => {
    const s = t - span.start;
    drops.forEach((d, i) => { d.style.opacity = (ramp(s, 0.1, 1.0) * (0.25 + 0.2 * Math.sin(t * 2 + i))).toFixed(3); });
    rise(you, ramp(s, 0.2));
    drawOn(arcs[0], ramp(t, tRed, 1.2, ease.inOut));
    drawOn(arcs[6], ramp(t, tVio, 1.0, ease.inOut));
    for (let i = 1; i < 6; i++) drawOn(arcs[i], ramp(t, tBands + (i - 1) * 0.12, 1.0, ease.inOut));
    pop(red, ramp(t, tRed + 0.3, 0.4)); pop(vio, ramp(t, tVio + 0.3, 0.4));
    fadeOnly(note, ramp(t, tRed + 0.6, 0.5));
  };
});

// ---------- where to stand ----------
scene('close', (root, span) => {
  const sv = svgLayer(root);
  const cw = pick(380, 540), ch = pick(170, 190);
  const pos = pick([[W * 0.2, 470], [W * 0.5, 470], [W * 0.8, 470]], [[W / 2, 470], [W / 2, 830], [W / 2, 1190]]);
  const mkCard = (i, eyebrow, title, accent) => card(root, { x: pos[i][0] - cw / 2, y: pos[i][1] - ch / 2, w: cw, h: ch, eyebrow, title, accent });
  const sun = mkCard(0, 'Behind you', 'The sun', 'var(--amber)');
  const you = mkCard(1, 'Standing here', 'You', 'var(--blue)');
  const rain = mkCard(2, 'In front of you', 'Rain', 'var(--teal)');
  const gap = pick([cw / 2 + 24, cw / 2 + 24], [ch / 2 + 20, ch / 2 + 20]);
  const edge = (a, b) => PORTRAIT ? [a[0], a[1] + gap[1], b[0], b[1] - gap[1]] : [a[0] + gap[0], a[1], b[0] - gap[0], b[1]];
  const a1 = arrow(sv, edge(pos[0], pos[1]), { color: SUN, width: 5, head: 18 });
  const a2 = arrow(sv, edge(pos[1], pos[2]), { color: SUN, width: 5, head: 18 });
  const bow = pick([pos[2][0], pos[2][1] - ch / 2 - 30], [pos[2][0], pos[2][1] - ch / 2 - 30]);
  const arcs = BANDS.map((c, i) => path(sv, arcPath(bow[0], bow[1], pick(110, 150) - i * 9), { color: c, width: 8, cap: 'butt' }));
  const tSun = cue('d_sun'), tRain = cue('d_rain');
  return t => {
    rise(sun, ramp(t, span.start + 0.2, 0.5));
    rise(you, ramp(t, tSun + 0.4, 0.5));
    a1.draw(ramp(t, tSun + 0.5, 0.8));
    rise(rain, ramp(t, tRain - 0.1, 0.5));
    a2.draw(ramp(t, tRain + 0.2, 0.8));
    arcs.forEach((a, i) => drawOn(a, ramp(t, tRain + 0.4 + i * 0.07, 0.8, ease.inOut)));
  };
});
