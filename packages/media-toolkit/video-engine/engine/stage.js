// Scene runtime and drawing helpers. Every frame is a pure function of time: renderAt(t) sets every style it needs,
// so frames render in any order and in parallel. Narration timing arrives as window.TIMELINE (see voice.py) and the
// frame size as window.VIDEO (see render.js).
'use strict';

const W = window.VIDEO.width, H = window.VIDEO.height;
const PORTRAIT = window.VIDEO.portrait; // engine/aspects.json
// pick(landscapeValue, portraitValue): choose a layout value by orientation.
const pick = (landscape, portrait) => (PORTRAIT ? portrait : landscape);
const TL = window.TIMELINE;

// Stage options, set once from scenes.js before the page builds. The defaults are what every project used: a plain
// stage the scenes draw on, hard handoffs between visual scenes, and no chapter tag.
//   background: 'none' (a plain stage; draw your own background) or 'grid' (the older drifting grid and glow orbs)
//   crossfade:  seconds of fade on each side of a visual scene (0.4 was the older default)
//   chapter:    show the chapter tag (true) or not
const STAGE = { background: 'none', crossfade: 0, chapter: false };
let STAGE_SET = false;
function stageOptions(o) { Object.assign(STAGE, o); STAGE_SET = true; }

// Sound effects declared next to the animation they belong to: sfx(name, time, opts). Call it while a scene
// builds (in the scene() body, not in the per-frame function). render.js writes the list to build/<aspect>/sfx.json
// and finish.py mixes it. name is a palette name (engine/sfx/palette.json) or a library group. opts: level
// ('bed' | 'soft' | 'normal' | 'accent'), gain (dB on top of the level), pan (-1..1), pitch (cents), until (loop a
// bed to this time), offset (seconds).
const SFX_EVENTS = [];
let SFX_OPEN = true;
function sfx(name, time, opts = {}) {
  if (!SFX_OPEN) throw new Error('sfx() must be called while a scene builds, not from its frame function');
  if (!Number.isFinite(time)) throw new Error('sfx(' + name + '): time is not a number');
  SFX_EVENTS.push({ name, time: Math.round(time * 1000) / 1000, ...opts });
}

// Raster images a scene draws (a photo placed in the look): image('art/photo.jpg') loads a file from the project
// folder (render.js sets PROJECT_URL) and returns the HTMLImageElement; call it while a scene builds. The first frame
// waits until every image has decoded, and a file that fails to load stops the render with a page error. asset() is
// the same loader under the name some project copies used.
const IMAGES = [];
function image(rel) {
  const im = new Image();
  im.src = new URL(rel, window.PROJECT_URL || document.baseURI).href;
  IMAGES.push(im.decode().catch(() => { throw new Error('image failed to load: ' + rel + ' (' + im.src + ')'); }));
  return im;
}
const asset = image;

// ---------- math and easing ----------
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, p) => a + (b - a) * p;
const ease = {
  linear: p => p,
  out: p => 1 - Math.pow(1 - p, 3),
  inOut: p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  outBack: p => { const c = 1.35; return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2); },
  outQuint: p => 1 - Math.pow(1 - p, 5),
};
// 0 before t0, 1 after t0 + d, eased in between.
function ramp(t, t0, d = 0.6, e = ease.out) { return e(clamp((t - t0) / d)); }
// 1 between a and b with soft edges; 0 outside.
function window_(t, a, b, fin = 0.4, fout = 0.4) { return Math.min(ramp(t, a, fin), 1 - ramp(t, b - fout, fout)); }
// A short pulse that rises and falls around t0.
function pulse(t, t0, d = 0.9) { const p = (t - t0) / d; return p < 0 || p > 1 ? 0 : Math.sin(Math.PI * p); }

// ---------- timeline lookups ----------
function cue(name) {
  if (!(name in TL.cues)) throw new Error('missing cue: ' + name);
  return TL.cues[name];
}
function hasCue(name) { return name in TL.cues; }
function lineOf(id) { return TL.lines.find(l => l.id === id); }
// The spoken words of a line, each {w, start, end} in seconds. wordCue('line', 3) is when its fourth word starts.
function wordsOf(id) { return TL.words.filter(w => w.line === id); }
function wordCue(id, n) { const ws = wordsOf(id); if (!ws[n]) throw new Error('no word ' + n + ' in line ' + id); return ws[n].start; }

// Music beats (from music.py), or null before the music is built. beatPhase(t) is 0 on a beat and rises to 1 just
// before the next one; barIndex(t) counts bars from 0. Both read the beat and bar times in beats.json, since a
// written score changes tempo from section to section (and a style in 3/4 has three beats to the bar).
const BEATS = window.BEATS;
// The index of the last time in the sorted list at or before t (-1 before the first).
function lastAtOrBefore(times, t) {
  let lo = -1, hi = times.length;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t + 1e-9) lo = mid; else hi = mid; }
  return lo;
}
function beatPhase(t) {
  if (!BEATS) return 0;
  const b = BEATS.beats;
  if (!b || b.length < 2) return (t / (60 / BEATS.bpm)) % 1;
  const i = lastAtOrBefore(b, t);
  if (i < 0) return 0;
  const len = i + 1 < b.length ? b[i + 1] - b[i] : b[i] - b[i - 1];
  return ((t - b[i]) / len) % 1;
}
function barIndex(t) {
  if (!BEATS) return 0;
  if (!BEATS.bars || !BEATS.bars.length) return Math.floor(t / (240 / BEATS.bpm));
  return Math.max(0, lastAtOrBefore(BEATS.bars, t));
}

// ---------- elements ----------
function el(tag, opts = {}, parent) {
  const e = document.createElement(tag);
  if (opts.cls) e.className = opts.cls;
  if (opts.text !== undefined) e.textContent = opts.text;
  if (opts.html !== undefined) e.innerHTML = opts.html;
  const st = e.style;
  if (opts.x !== undefined) { st.position = 'absolute'; st.left = opts.x + 'px'; }
  if (opts.y !== undefined) { st.position = 'absolute'; st.top = opts.y + 'px'; }
  if (opts.w !== undefined) st.width = opts.w + 'px';
  if (opts.h !== undefined) st.height = opts.h + 'px';
  if (opts.style) Object.assign(st, opts.style);
  (parent || document.body).appendChild(e);
  return e;
}
// Set opacity and a transform in one call. x/y are offsets in px, s is scale.
function set(e, { o, x = 0, y = 0, s = 1, r = 0, blur } = {}) {
  if (o !== undefined) {
    e.style.opacity = o.toFixed(4);
    e.style.visibility = o <= 0.001 ? 'hidden' : 'visible';
  }
  e.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(4)}) rotate(${r}deg)`;
  if (blur !== undefined) e.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
}
// The standard entrance: fade in while rising a little.
function rise(e, p, dy = 22) { set(e, { o: p, y: (1 - p) * dy }); }
function pop(e, p) { set(e, { o: clamp(p * 1.6), s: lerp(0.86, 1, ease.outBack(p)) }); }
function fadeOnly(e, p) { set(e, { o: p }); }

function typeText(e, text, p) {
  const n = Math.round(text.length * clamp(p));
  e.textContent = text.slice(0, n);
}
function countText(e, from, to, p, dec = 0, suffix = '') {
  e.textContent = lerp(from, to, clamp(p)).toFixed(dec) + suffix;
}

// ---------- SVG ----------
const SVGNS = 'http://www.w3.org/2000/svg';
function svgLayer(parent) {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('class', 'layer');
  s.setAttribute('viewBox', `0 0 ${W} ${H}`);
  parent.appendChild(s);
  return s;
}
function svgEl(svg, tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  svg.appendChild(e);
  return e;
}
function path(svg, d, { color = '#94a1b2', width = 3, dash, cap = 'round', fill = 'none' } = {}) {
  const p = svgEl(svg, 'path', { d, stroke: color, 'stroke-width': width, fill, 'stroke-linecap': cap, 'stroke-linejoin': 'round' });
  if (dash) p.setAttribute('stroke-dasharray', dash);
  p._len = null;
  return p;
}
// Reveal a path from its start. Works for solid strokes; dashed strokes fade instead.
function drawOn(p, prog, o = 1) {
  if (p.getAttribute('stroke-dasharray') && !p._solidDraw) { p.style.opacity = prog * o; return; }
  if (p._len === null) p._len = p.getTotalLength();
  p.style.strokeDasharray = `${p._len} ${p._len}`;
  p.style.strokeDashoffset = (p._len * (1 - clamp(prog))).toFixed(2);
  p.style.opacity = prog > 0.001 ? o : 0;
}
// An arrow: a curve plus a head that follows the drawn tip.
function arrow(svg, pts, { color = '#94a1b2', width = 3, head = 13, curve = 0 } = {}) {
  const [x1, y1, x2, y2] = pts;
  let d;
  if (curve) {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const nx = -(y2 - y1), ny = x2 - x1, len = Math.hypot(nx, ny) || 1;
    d = `M${x1},${y1} Q${mx + nx / len * curve},${my + ny / len * curve} ${x2},${y2}`;
  } else d = `M${x1},${y1} L${x2},${y2}`;
  const line = path(svg, d, { color, width });
  const tip = svgEl(svg, 'path', { d: `M0,0 L${-head},${-head * 0.55} L${-head},${head * 0.55} Z`, fill: color });
  return { line, tip, draw(p, o = 1) {
    drawOn(line, p, o);
    if (line._len === null) line._len = line.getTotalLength();
    const L = line._len * clamp(p);
    const a = line.getPointAtLength(Math.max(0, L - 1)), b = line.getPointAtLength(L);
    const ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    tip.setAttribute('transform', `translate(${b.x},${b.y}) rotate(${ang})`);
    tip.style.opacity = p > 0.02 ? o : 0;
  } };
}
// A small dot that travels along a path; returns a function of progress.
function traveller(svg, p, { color = '#f5b84a', r = 9 } = {}) {
  const dot = svgEl(svg, 'circle', { r, fill: color });
  const glow = svgEl(svg, 'circle', { r: r * 2.4, fill: color, opacity: 0.18 });
  return prog => {
    if (p._len === null) p._len = p.getTotalLength();
    const pt = p.getPointAtLength(p._len * clamp(prog));
    for (const c of [dot, glow]) { c.setAttribute('cx', pt.x); c.setAttribute('cy', pt.y); }
    const vis = prog > 0 && prog < 1 ? 1 : 0;
    dot.style.opacity = vis; glow.style.opacity = vis * 0.18;
  };
}

// ---------- components ----------
function card(parent, { x, y, w, h, eyebrow, title, sub, color = 'var(--line)', accent, html } = {}) {
  const c = el('div', { cls: 'card', x, y, w, h }, parent);
  if (accent) { c.style.borderColor = accent; c.style.boxShadow = `0 0 0 1px ${accent}22, 0 18px 50px -20px ${accent}55`; }
  else c.style.borderColor = color;
  if (eyebrow) el('div', { cls: 'eyebrow', text: eyebrow, style: { color: accent || 'var(--muted)' } }, c);
  if (title) c._title = el('div', { cls: 'title', text: title }, c);
  if (sub) c._sub = el('div', { cls: 'sub', text: sub }, c);
  if (html) el('div', { html }, c);
  return c;
}
function chip(parent, { x, y, text, color = 'var(--muted)', mono = false, size } = {}) {
  const c = el('div', { cls: 'chip', x, y }, parent);
  el('span', { cls: 'dot', style: { background: color } }, c);
  const label = el('span', { text, style: mono ? { fontFamily: 'var(--mono)', fontWeight: 500 } : {} }, c);
  if (size) c.style.fontSize = size + 'px';
  c.style.borderColor = color.startsWith('var') ? `color-mix(in srgb, ${color} 55%, transparent)` : color + '88';
  c._label = label;
  return c;
}
function label(parent, { x, y, w, text, cls = 'small', color, align, html } = {}) {
  const e = el('div', { cls, x, y, w, text, html }, parent);
  if (color) e.style.color = color;
  if (align) e.style.textAlign = align;
  return e;
}
function codeBlock(parent, { x, y, w, h, lines, size, highlight = highlightSql }) {
  const c = el('div', { cls: 'code', x, y, w, h }, parent);
  if (size) c.style.fontSize = size + 'px';
  c.innerHTML = lines.map(highlight).join('\n');
  return c;
}
// Minimal SQL colouring. Pass another function to codeBlock({highlight}) for other languages; it must return HTML.
function highlightSql(s) {
  const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return esc
    .replace(/('[^']*')/g, '<span class="s">$1</span>')
    .replace(/\b(SELECT|FROM|JOIN|WHERE|AND|ON|CASE|WHEN|THEN|ELSE|END|EXISTS|AS|COUNT)\b/g, '<span class="k">$1</span>');
}
function badge(parent, { x, y, ok }) {
  const b = el('div', { cls: 'badge', x, y, text: ok ? '✓' : '✕' }, parent);
  b.style.background = ok ? 'var(--pass)' : 'var(--fail)';
  return b;
}
// A horizontal bar with a value label; set(p) grows it to value (0..1).
function hbar(parent, { x, y, w, h = 34, color, value, text }) {
  const track = el('div', { cls: 'bar-track', x, y, w, h }, parent);
  const fill = el('div', { cls: 'bar-fill', style: { background: color, width: '0px' } }, track);
  const val = el('div', { cls: 'abs mono', x: x + w + 18, y: y + h / 2 - 16, text: text || '', style: { fontSize: '26px', fontWeight: 600 } }, parent);
  return { track, fill, val, grow(p) { fill.style.width = (w * value * clamp(p)).toFixed(1) + 'px'; val.style.opacity = clamp(p * 2); } };
}

// ---------- scene registry and frame loop ----------
const registry = [];
function scene(name, build) { registry.push({ name, build }); }
// Overlays live outside any one scene and update on every frame (a progress rail, for example).
const overlays = [];
function overlay(build) { overlays.push({ build }); }

let spans = {};
let chapterEl, chapterNum, chapterText, chapterList = [];

function computeSpans() {
  spans = {};
  for (const s of TL.scenes) {
    const v = s.visual || s.id;
    if (!spans[v]) spans[v] = { start: s.start, end: s.end };
    else spans[v].end = Math.max(spans[v].end, s.end);
  }
  let n = 0, last = null;
  chapterList = [];
  for (const s of TL.scenes) {
    if (s.chapter && s.chapter !== last) { n += 1; chapterList.push({ n, name: s.chapter, start: s.start }); last = s.chapter; }
    else if (!s.chapter && last !== null && s.visual !== undefined) { /* untitled scenes keep the last chapter */ }
  }
}

function buildAll() {
  const st = document.getElementById('stage');
  document.body.classList.toggle('portrait', PORTRAIT);
  const bg = el('div', { cls: '', style: {} }, st); bg.id = 'bg';
  if (STAGE.background === 'grid') {
    el('div', { cls: 'grid' }, bg);
    const g1 = el('div', { cls: 'glow', style: { background: 'radial-gradient(circle, rgba(46,196,182,0.10), transparent 62%)' } }, bg);
    const g2 = el('div', { cls: 'glow', style: { background: 'radial-gradient(circle, rgba(91,156,255,0.09), transparent 62%)' } }, bg);
    window.__bg = { g1, g2, grid: bg.firstChild };
  } else window.__bg = null;
  for (const r of registry) {
    if (!spans[r.name]) throw new Error('visual scene has no narration: ' + r.name);
    r.root = el('div', { cls: 'scene' }, st);
    r.span = spans[r.name];
    window.__buildingScene = r.name; window.__buildingSpan = r.span; // for photo() and footage() (media.js)
    r.update = r.build(r.root, r.span) || (() => {});
  }
  window.__buildingScene = null; window.__buildingSpan = null;
  for (const v of Object.keys(spans)) if (!registry.find(r => r.name === v)) throw new Error('no visual for scene: ' + v);
  for (const o of overlays) {
    o.root = el('div', { style: { position: 'absolute', inset: '0' } }, st);
    o.update = o.build(o.root) || (() => {});
  }
  chapterEl = el('div', {}, st); chapterEl.id = 'chapter';
  chapterNum = el('div', { cls: 'num' }, chapterEl);
  chapterText = el('div', {}, chapterEl);
  if (window.SERIES) { const s = el('div', { text: window.SERIES }, st); s.id = 'series'; window.__series = s; }
}

function renderAt(t) {
  if (window.__bg) {
    const { g1, g2, grid } = window.__bg;
    set(g1, { x: W * 0.57 + 160 * Math.sin(t * 0.05), y: -H * 0.46 + 120 * Math.cos(t * 0.043) });
    set(g2, { x: -W * 0.26 + 140 * Math.cos(t * 0.037), y: H * 0.28 + 160 * Math.sin(t * 0.031) });
    set(grid, { x: (t * 3) % 80, y: (t * 1.5) % 80 });
  }
  const xf = STAGE.crossfade;
  for (const r of registry) {
    const a = r.span.start - xf, b = r.span.end + xf;
    if (t < a || t > b) { r.root.style.display = 'none'; continue; }
    r.root.style.display = 'block';
    const o = xf > 0 ? Math.min(clamp((t - a) / (2 * xf)), clamp((b - t) / (2 * xf))) : 1;
    r.root.style.opacity = o.toFixed(4);
    r.update(t);
  }
  for (const o of overlays) o.update(t);
  // Chapter tag: shown from each chapter's start; hidden on untitled scenes (title cards).
  const cur = TL.scenes.find(s => t >= s.start && t < s.end) || TL.scenes[TL.scenes.length - 1];
  const ch = [...chapterList].reverse().find(c => c.start <= t + 1e-6);
  const show = cur && cur.chapter && ch;
  if (show) { chapterNum.textContent = ch.n; chapterText.textContent = ch.name; }
  const since = ch ? t - ch.start : 0;
  chapterEl.style.opacity = show && STAGE.chapter ? clamp(since / 0.5).toFixed(3) : 0;
  if (window.__series) window.__series.style.opacity = show ? 1 : 0;
}

// Captions layer (render.js --captions draws one caption at a time on a transparent page).
// text is a string (a sentence-chunk pill) or {words: [...], active: n} for short captions with one word highlighted.
function showCaption(text) {
  let c = document.getElementById('captions');
  if (!c) { c = el('div', {}, document.getElementById('stage')); c.id = 'captions'; }
  c.innerHTML = '';
  c.classList.toggle('words', !!(text && typeof text === 'object'));
  if (text && typeof text === 'object') {
    const box = el('div', { cls: 'shortcap' }, c);
    text.words.forEach((w, i) => {
      if (i) box.appendChild(document.createTextNode(' '));
      el('span', { cls: i === text.active ? 'on' : '', text: w }, box);
    });
  } else if (text) el('div', { cls: 'cap', text }, c);
}

// A project that loads its own images or media (not through image()) sets window.ASSETS_READY: a Promise, or a
// function or boolean that turns true once everything has loaded. The first frame waits for it; if it has not come
// true in ASSETS_TIMEOUT_MS (default 45 s, under render.js's 60 s page wait) the render stops with a page error and
// no frame is drawn early.
function waitAssets() {
  const a = window.ASSETS_READY;
  if (a === undefined) return null;
  const limit = window.ASSETS_TIMEOUT_MS || 45000;
  const fail = () => { throw new Error('assets not ready after ' + limit + ' ms (window.ASSETS_READY); first frame not drawn'); };
  if (a && typeof a.then === 'function') {
    return Promise.race([a, new Promise(r => setTimeout(r, limit, 'timeout'))]).then(v => { if (v === 'timeout') fail(); });
  }
  const t0 = Date.now();
  return new Promise(res => {
    const poll = () => {
      const v = typeof window.ASSETS_READY === 'function' ? window.ASSETS_READY() : window.ASSETS_READY;
      if (v === true) res();
      else if (Date.now() - t0 > limit) res('timeout');
      else setTimeout(poll, 50);
    };
    poll();
  }).then(v => { if (v === 'timeout') fail(); });
}

window.addEventListener('DOMContentLoaded', () => {
  computeSpans();
  if (window.CAPTIONS_ONLY) {
    document.body.classList.toggle('portrait', PORTRAIT);
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.fonts.load('700 60px Fredoka').catch(() => null).then(() => { window.__ready = true; });
    return;
  }
  buildAll();
  SFX_OPEN = false;
  if (window.Media) window.Media.built();
  window.SFX_EVENTS = SFX_EVENTS;
  window.STAGE_SET = STAGE_SET;
  window.renderAt = renderAt;
  // The kit fonts (stage.css @font-face) load on first use; canvas text needs them loaded before the first frame.
  Promise.all(['700 60px Fredoka', '400 60px "Caveat Brush"'].map(f => document.fonts.load(f).catch(() => null)))
    .then(() => document.fonts.ready)
    .then(() => Promise.all(IMAGES))
    .then(() => waitAssets())
    .then(() => { renderAt(0); window.__ready = true; })
    .catch(e => setTimeout(() => { throw e; }));
});
