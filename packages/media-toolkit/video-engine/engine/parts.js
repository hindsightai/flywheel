// Drawing pieces shared by the videos: orbs, a database icon, labelled notes, checklists, tables and stamps.
'use strict';

function stagger(t, start, i, step = 0.12, d = 0.55) { return ramp(t, start + i * step, d); }
function hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

// A glowing circle with a label, centred on (x, y).
function orb(parent, x, y, r = 70, text = '') {
  const n = el('div', { x: x - r, y: y - r, w: 2 * r, h: 2 * r, style: {
    borderRadius: '50%', background: 'radial-gradient(circle at 35% 30%, #7fb3ff, #2f6fe0 70%)',
    boxShadow: '0 0 0 8px rgba(91,156,255,0.12), 0 20px 60px -10px rgba(91,156,255,0.6)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: (r * 0.36) + 'px', fontWeight: 700,
    color: '#06101f' } }, parent);
  n.textContent = text;
  return n;
}
function greyOrb(n) {
  n.style.background = 'radial-gradient(circle at 35% 30%, #a8b2bf, #5d6878 70%)';
  n.style.boxShadow = 'none';
  return n;
}
function dbIcon(parent, x, y, w = 90, color = 'var(--teal)') {
  const h = w * 1.05;
  const s = el('div', { x, y, w, h }, parent);
  s.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 100 105"><g fill="none" stroke="currentColor" stroke-width="5">
    <ellipse cx="50" cy="16" rx="42" ry="12"/><path d="M8 16v70c0 7 19 12 42 12s42-5 42-12V16"/>
    <path d="M8 40c0 7 19 12 42 12s42-5 42-12M8 63c0 7 19 12 42 12s42-5 42-12"/></g></svg>`;
  s.style.color = color;
  return s;
}
// A small card with a coloured eyebrow label and one line of text.
function note(parent, { x, y, w, when, text, color = 'var(--amber)' }) {
  const c = el('div', { cls: 'card', x, y, w }, parent);
  c.style.borderColor = color;
  c.style.padding = '18px 24px';
  el('div', { cls: 'eyebrow', text: when, style: { color, fontSize: '16px', marginBottom: '6px' } }, c);
  el('div', { text, style: { fontSize: '27px', fontWeight: 600, lineHeight: 1.25 } }, c);
  return c;
}
function diamond(parent, x, y, size = 40, color = 'var(--violet)') {
  return el('div', { x, y, w: size, h: size, style: { background: color, borderRadius: (size / 6) + 'px', transform: 'rotate(45deg)' } }, parent);
}
function setDiamond(d, p) { d.style.opacity = clamp(p * 1.5); d.style.transform = `rotate(45deg) scale(${lerp(0.4, 1, ease.outBack(clamp(p)))})`; }

// A checklist: a list of yes-or-no items, each with a mark that can show pass, fail or nothing yet.
function checklist(parent, { x, y, w, title, questions, size = 25 }) {
  const c = card(parent, { x, y, w, eyebrow: title, accent: 'var(--violet)' });
  const rows = questions.map(q => {
    const r = el('div', { style: { display: 'flex', alignItems: 'center', gap: '16px', margin: '13px 0', fontSize: size + 'px' } }, c);
    const mark = el('span', { style: { width: '34px', height: '34px', borderRadius: '50%', flex: '0 0 34px', display: 'flex',
      alignItems: 'center', justifyContent: 'center', fontSize: '20px', fontWeight: 800, border: '2px solid var(--line-2)', color: '#0c1015' } }, r);
    const text = el('span', { text: q }, r);
    return { r, mark, text };
  });
  return { card: c, rows, mark(i, state) {
    const m = rows[i].mark;
    if (state === 'pass') { m.textContent = '✓'; m.style.background = 'var(--pass)'; m.style.borderColor = 'var(--pass)'; }
    else if (state === 'fail') { m.textContent = '✕'; m.style.background = 'var(--fail)'; m.style.borderColor = 'var(--fail)'; }
    else { m.textContent = ''; m.style.background = 'transparent'; m.style.borderColor = 'var(--line-2)'; }
  } };
}

// A small data table inside a card. rows: arrays of cell text. Returns the card and its row elements.
function tableCard(parent, { x, y, w, title, cols, rows, accent = 'var(--teal)', size = 20 }) {
  const c = card(parent, { x, y, w, eyebrow: title, accent });
  const tb = el('table', { cls: '', style: { borderCollapse: 'collapse', width: '100%', fontSize: size + 'px' } }, c);
  if (cols) {
    const tr = el('tr', {}, tb);
    cols.forEach(h => el('th', { text: h, style: { textAlign: 'left', color: 'var(--muted)', fontSize: (size - 4) + 'px', fontWeight: 600,
      letterSpacing: '0.06em', textTransform: 'uppercase', padding: '4px 10px 8px 0' } }, tr));
  }
  const trs = rows.map(r => {
    const tr = el('tr', {}, tb);
    r.forEach((cell, j) => el('td', { text: cell, style: { padding: '5px 10px 5px 0', borderTop: '1px solid var(--line)', whiteSpace: 'nowrap',
      color: j === 0 ? 'var(--text)' : 'var(--muted)' } }, tr));
    return tr;
  });
  return { card: c, trs };
}

// A stamp: a rotated outlined label that lands with a little overshoot.
function stamp(parent, { x, y, text, color = 'var(--amber)', size = 26, rot = -6 }) {
  const s = el('div', { x, y, text, style: { border: `3px solid ${color}`, color, borderRadius: '10px', padding: '8px 18px',
    fontSize: size + 'px', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', whiteSpace: 'nowrap',
    background: 'rgba(12,16,21,0.85)' } }, parent);
  s._rot = rot;
  return s;
}
function setStamp(s, p) { set(s, { o: clamp(p * 2), s: lerp(1.6, 1, ease.out(clamp(p))), r: s._rot }); }
