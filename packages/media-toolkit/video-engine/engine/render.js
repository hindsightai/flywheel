// Render a project's scenes to frames with headless Chromium and encode them with ffmpeg.
//
//   node engine/render.js <project-dir>                    picture -> build/<aspect>/picture.mp4 (parallel chunks)
//                                                          and the canvas text boxes of every frame -> build/layout.json
//   node engine/render.js <project-dir> --stills 12.5,40   PNG stills -> build/<aspect>/stills/<t>.png
//   node engine/render.js <project-dir> --captions         caption overlay -> build/<aspect>/captions.mov (with alpha)
//                                                          and the caption boxes -> build/layout.json
//   options: --aspect 16:9|9:16|1:1 (default 16:9, sizes in engine/aspects.json)
//            --workers N (default: CPU count, at most 12; inside a coordinator slot at most HEAVY_THREADS),
//            --from S --to S (render part of the picture; on the server it queues for a cpu-heavy slot like a build)
//            --from S --to S --part: keep the part (build/<aspect>/parts/, with its text boxes) for --join-parts
//   node engine/render.js <project-dir> --draft          the picture at half scale for a review round, labelled DRAFT
//                                                        -> build/<aspect>/picture-draft.mp4 (finish.py --draft)
//   node engine/render.js <project-dir> --join-parts     the kept parts -> build/<aspect>/picture.mp4 and their text
//                                                        boxes -> build/layout.json; stops on a gap or an overlap
//            --capture playwright (grab frames with page.screenshot instead of the faster DevTools call)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
if (!args[0] || args[0].startsWith('--')) {
  console.error('usage: node engine/render.js <project-dir> [--stills t1,t2 | --captions | --record-media] [--aspect 16:9|9:16|1:1] [--workers N]');
  process.exit(2);
}
const projectDir = path.resolve(args[0]);
const opt = name => { const i = args.indexOf('--' + name); return i < 0 ? undefined : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const engine = __dirname;
const aspects = JSON.parse(fs.readFileSync(path.join(engine, 'aspects.json'), 'utf8'));
const aspectName = opt('aspect') || '16:9';
const aspect = aspects[aspectName];
if (!aspect) { console.error(`unknown aspect ${aspectName}; choose one of ${Object.keys(aspects).join(', ')}`); process.exit(2); }
const root = path.join(projectDir, 'build');
const build = path.join(root, aspect.tag); // renders for this aspect ratio
// A draft is the whole picture captured at half scale, for review rounds: the page is laid out at full size, so text
// and shapes sit where the full render puts them, and only the captured pixels are halved. Capture and encoding are
// most of a frame's cost, so a draft picture renders about 2.3 times faster (300 frames of a Short: 39 s against
// 90 s on the server, 2026-10-14). Every draft frame carries a DRAFT label, and finish.py names the file -draft.mp4.
const DRAFT = Boolean(opt('draft'));
if (DRAFT && ['from', 'to', 'part', 'join-parts', 'stills', 'captions'].some(o => opt(o))) {
  console.error('--draft renders the whole picture only (no --from, --to, --part, --join-parts, --stills or --captions)');
  process.exit(2);
}
const DRAFT_SCALE = 0.5;
const DRAFT_LABEL = "document.addEventListener('DOMContentLoaded', () => { const d = document.createElement('div'); "
  + "d.textContent = 'DRAFT'; d.style.cssText = 'position:fixed;left:32px;top:32px;z-index:2147483647;padding:8px 22px;"
  + "border-radius:10px;background:rgba(200,20,20,0.8);color:#fff;font:700 56px Inter,sans-serif;letter-spacing:4px;"
  + "pointer-events:none'; document.body.appendChild(d); });";
fs.mkdirSync(build, { recursive: true });
const timeline = JSON.parse(fs.readFileSync(path.join(root, 'timeline.json'), 'utf8'));
const captionList = timeline.captions[aspect.tag];
const FPS = timeline.fps || 30;
const VIDEO = { width: aspect.width, height: aspect.height, aspect: aspectName, portrait: aspect.portrait };
// The video's channel (timeline.json's channel, which voice.py writes from script.py) with its name and @handle from
// engine/channels.json, for kit/channel.js's channelName() and channelHandle(). null in a timeline from before it.
const channelRegistry = JSON.parse(fs.readFileSync(path.join(engine, 'channels.json'), 'utf8'));
const channelEntry = timeline.channel ? channelRegistry[timeline.channel] : null;
if (timeline.channel && !channelEntry) {
  throw new Error(`timeline.json channel ${JSON.stringify(timeline.channel)} is not in engine/channels.json`);
}
const CHANNEL = channelEntry ? { slug: timeline.channel, name: channelEntry.name, handle: channelEntry.handle } : null;
const beatsFile = path.join(root, 'beats.json'); // written by music.py
const BEATS = fs.existsSync(beatsFile) ? JSON.parse(fs.readFileSync(beatsFile, 'utf8')) : null;

// The drawing, motion, camera, transition, character and look kits (engine/kit/*.js) load on every page; each defines
// namespaced globals (Ink, Motion, Camera, Trans, Cast, Type, Pixel, Hose, Iso, Poly, Solid; rivet.js adds
// Cast.rivet; channel.js adds channelName() and channelHandle()) and does nothing until a scene calls it. A project
// may split its scenes into <project>/scenes/*.js, loaded in name order before scenes.js.
const KIT = ['draw.js', 'motion.js', 'camera.js', 'transitions.js', 'cast.js', 'rivet.js', 'type.js', 'pixel.js', 'hose.js', 'solid.js', 'channel.js'];

function writePage() {
  const rel = p => path.relative(build, p).split(path.sep).join('/');
  const extra = path.join(projectDir, 'scenes');
  const parts = fs.existsSync(extra) ? fs.readdirSync(extra).filter(f => f.endsWith('.js')).sort().map(f => path.join(extra, f)) : [];
  const html = `<!doctype html><html><head><meta charset="utf-8">
<style>:root { --W: ${aspect.width}px; --H: ${aspect.height}px; }</style>
<link rel="stylesheet" href="${rel(path.join(engine, 'stage.css'))}">
<script src="${rel(path.join(engine, 'stage.js'))}"></script>
<script src="${rel(path.join(engine, 'layout.js'))}"></script>
<script src="${rel(path.join(engine, 'parts.js'))}"></script>
<script src="${rel(path.join(engine, 'media.js'))}"></script>
${KIT.map(k => `<script src="${rel(path.join(engine, 'kit', k))}"></script>`).join('\n')}
${parts.map(f => `<script src="${rel(f)}"></script>`).join('\n')}
<script src="${rel(path.join(projectDir, 'scenes.js'))}"></script>
</head><body><div id="stage"></div></body></html>`;
  const file = path.join(build, 'page.html');
  fs.writeFileSync(file, html);
  return 'file://' + file;
}

// Real footage (footage() in media.js): the frames from `in` to `out` of a clip in the project, extracted once with
// ffmpeg at the video's fps as JPEGs under build/footage/<key>/ (shared by the aspects whose longest side is the
// same, and by every chunk), so each rendered frame shows an exact source frame. The page asks through
// window.__footageFrames while its scenes build. The folder is a frame dump: delete build/footage/ after the build.
const crypto = require('crypto');
const extracting = new Map();
function probeDuration(file) {
  const r = require('child_process').spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return Number(String(r.stdout).trim());
}
function footageFrames(spec) {
  const file = path.resolve(projectDir, spec.file);
  if (!fs.existsSync(file)) return Promise.reject(new Error(`footage ${spec.file}: no such file (${file})`));
  const st = fs.statSync(file);
  const side = Math.max(aspect.width, aspect.height);
  const key = crypto.createHash('sha1').update(JSON.stringify([file, st.size, st.mtimeMs, spec.in, spec.out, FPS, side])).digest('hex').slice(0, 16);
  const dir = path.join(root, 'footage', key);
  const done = path.join(dir, 'done.json');
  if (fs.existsSync(done)) return Promise.resolve(JSON.parse(fs.readFileSync(done, 'utf8')));
  if (!extracting.has(key)) extracting.set(key, (async () => {
    const length = probeDuration(file);
    if (Number.isFinite(length) && spec.in >= length) throw new Error(`footage ${spec.file}: in ${spec.in} s is after its end (${length.toFixed(2)} s)`);
    const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
    fs.mkdirSync(tmp, { recursive: true });
    // -ss before -i seeks exactly when re-encoding; the fps filter then gives frame k at in + k / FPS
    const scale = `scale='if(gte(iw,ih),min(iw,${side}),-2)':'if(gte(iw,ih),-2,min(ih,${side}))'`;
    const ff = ffmpeg(['-v', 'error', '-y', '-ss', String(spec.in), '-t', String(spec.out - spec.in), '-i', file, '-an',
      '-vf', `fps=${FPS},${scale},format=yuvj420p`, '-q:v', '3', path.join(tmp, '%06d.jpg')]);
    ff.stdin.end();
    await ff.done;
    const count = fs.readdirSync(tmp).filter(f => f.endsWith('.jpg')).length;
    const info = { url: 'file://' + dir + '/', count, file: spec.file, in: spec.in, out: spec.out, fps: FPS };
    fs.writeFileSync(path.join(tmp, 'done.json'), JSON.stringify(info));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
    console.log(`footage: ${spec.file} ${spec.in}-${spec.out} s, ${count} frames -> ${dir}`);
    return info;
  })());
  return extracting.get(key);
}

async function openPage(browser, url, extra = '') {
  const page = await browser.newPage({ viewport: { width: aspect.width, height: aspect.height }, deviceScaleFactor: 1 });
  await page.exposeFunction('__footageFrames', footageFrames);
  await page.addInitScript(`window.PROJECT_URL = ${JSON.stringify('file://' + projectDir + '/')}; window.TIMELINE = ${JSON.stringify(timeline)}; window.VIDEO = ${JSON.stringify(VIDEO)}; window.CHANNEL = ${JSON.stringify(CHANNEL)}; window.BEATS = ${JSON.stringify(BEATS)};${extra}${DRAFT ? DRAFT_LABEL : ''}`);
  // an error while the page builds (a scene that throws, an image that fails to load) stops the render at once
  // instead of after the 60 s wait for the first frame
  let loadError;
  const failed = new Promise((_, reject) => { loadError = reject; });
  failed.catch(() => {});
  page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; loadError(e); });
  await page.goto(url);
  await Promise.race([page.waitForFunction('window.__ready === true', null, { timeout: 60000 }), failed]);
  if (!extra) await writeSfx(page);
  return page;
}

// Sound effect cues declared by scenes with sfx(), for finish.py. Written once per render.
let sfxWritten = false;
async function writeSfx(page) {
  if (sfxWritten) return;
  sfxWritten = true;
  if (!(await page.evaluate(() => window.STAGE_SET))) {
    console.error('note: the scenes do not call stageOptions(): plain stage, no crossfade, no chapter tag (before 2026-10-14 '
      + "the default was stageOptions({ background: 'grid', crossfade: 0.4, chapter: true }))");
  }
  const events = await page.evaluate(() => window.SFX_EVENTS || []);
  fs.writeFileSync(path.join(build, 'sfx.json'), JSON.stringify(events, null, 1));
  if (events.length) console.log(`sfx: ${events.length} cues -> ${path.join(build, 'sfx.json')}`);
}

function ffmpeg(argv) {
  const p = spawn('ffmpeg', argv, { stdio: ['pipe', 'ignore', 'inherit'] });
  const done = new Promise((res, rej) => p.on('close', c => (c === 0 ? res() : rej(new Error('ffmpeg exited ' + c)))));
  return { stdin: p.stdin, done };
}

async function writeFrame(stdin, buf) {
  if (!stdin.write(buf)) await new Promise(r => stdin.once('drain', r));
}

// A function that returns the page's current frame as a PNG. Chromium's own capture call with optimizeForSpeed skips
// most of the PNG compression, which Playwright's page.screenshot always does; the pixels are identical (a 15 s range
// came out byte for byte the same) and a render takes 20% less wall time and 16% less CPU time. --capture playwright
// uses page.screenshot, which is also the fallback if the DevTools session cannot start.
async function frameGrabber(page) {
  if (opt('capture') !== 'playwright') {
    try {
      const cdp = await page.context().newCDPSession(page);
      const clip = DRAFT ? { clip: { x: 0, y: 0, width: aspect.width, height: aspect.height, scale: DRAFT_SCALE } } : {};
      return async () => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, ...clip })).data, 'base64');
    } catch (e) {
      console.error('DevTools capture unavailable, using page.screenshot:', e.message);
    }
  }
  return () => page.screenshot({ type: 'png' });
}

// Each chunk runs in its own browser process: pages inside one browser share its compositor and screenshot path,
// which caps throughput no matter how many workers run. Returns the text boxes of each frame that has text
// (engine/layout.js) when logLayout is set.
async function renderChunk(launch, url, from, to, out, logLayout) {
  const browser = await launch();
  const page = await openPage(browser, url);
  // One encoder thread per chunk: the chunks already run side by side, and x264's default (1.5 threads per visible
  // CPU, 24 on the server) oversubscribes the runner's 6-core CPU limit, so the threads stall on throttling. On a 15 s
  // range with 4 workers this cut the wall time by 19% and the CPU time by 22%; the picture differs from the default
  // only at noise level (SSIM 0.99996). The picture is an intermediate that finish.py encodes again, so it is
  // encoded with a faster preset at a lower CRF. Against a lossless source (2026-10-14, a grainy Short and a long-form
  // explainer), faster at CRF 13 scored VMAF 97.19 and 98.56 where medium at CRF 14 scored 96.74 and 98.59, took 37%
  // and 45% less CPU, and its encoder peaked at 428 MB instead of 583 MB per worker; the files were 1.27 and 1.14
  // times larger. superfast was cheaper still, but its long-form file was 3.3 times larger.
  const enc = ffmpeg(['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
    // a draft frame from the page.screenshot fallback arrives at full size: the encoder halves it
    ...(DRAFT ? ['-vf', `scale=${aspect.width * DRAFT_SCALE}:${aspect.height * DRAFT_SCALE}`] : []),
    '-threads', '1', '-c:v', 'libx264', '-preset', 'faster', '-tune', 'animation', '-crf', '13', '-pix_fmt', 'yuv420p', out]);
  const frames = [];
  const media = []; // [frame, ids of the real photos and clips on screen] (media.js)
  // A browser killed under the memory cap does not always fail the pending call with "Target crashed": the call can
  // wait forever while the chunk's encoder idles (MEDAA-427). Every call races the page crashing, the browser going
  // away, and a stall of FRAME_STALL_S, so the chunk fails and is rendered again. Each call gets its own watcher,
  // dropped when the call settles: racing every frame against one promise that never settles kept each frame's PNG
  // (about 4 MB) alive until the chunk ended, so node grew by that much per frame and a whole Short ran the runner
  // out of memory.
  let deadError = null;
  const watchers = new Set();
  const die = e => { deadError = deadError || e; for (const fail of watchers) fail(deadError); };
  page.on('crash', () => die(new Error('page crashed')));
  browser.on('disconnected', () => die(new Error('browser disconnected')));
  const guard = (p, what) => {
    if (deadError) return Promise.reject(deadError);
    let timer, fail;
    const watch = new Promise((_, reject) => {
      fail = reject;
      timer = setTimeout(() => reject(new Error(`${what} stalled for ${FRAME_STALL_S} s`)), FRAME_STALL_S * 1000);
    });
    watchers.add(fail);
    return Promise.race([p, watch]).finally(() => { clearTimeout(timer); watchers.delete(fail); });
  };
  let at = null;
  try {
    const grab = await frameGrabber(page);
    if (logLayout) await page.evaluate(() => window.Layout.enable());
    for (let f = from; f < to; f++) {
      at = f;
      const got = await guard(page.evaluate(async ([t, log]) => {
        await window.Media.prepare(t);
        if (log) window.Layout.reset();
        window.Media.reset();
        window.renderAt(t);
        return { items: log ? window.Layout.take() : null, media: window.Media.take() };
      }, [f / FPS, logLayout]), `frame ${f}`);
      const items = got.items;
      if (items && items.length) frames.push({ frame: f, t: Math.round(f / FPS * 1000) / 1000, items });
      if (logLayout && got.media.length) media.push([f, got.media]);
      await writeFrame(enc.stdin, await guard(grab(), `frame ${f} capture`));
    }
  } catch (e) { // a crashed page: stop this chunk's encoder and browser so a retry starts clean
    if (e && typeof e.message === 'string' && at !== null) e.message += ` (at frame ${at})`;
    enc.stdin.destroy();
    await enc.done.catch(() => {});
    await browser.close().catch(() => {});
    throw e;
  }
  enc.stdin.end();
  await enc.done;
  if (logLayout) mediaItems = mediaItems || await page.evaluate(() => window.Media.items);
  await browser.close();
  return { frames, media };
}

// The real photos and clips (media.js) and the spans each was on screen, into timeline.json's real_media for this
// aspect (replacing its earlier list), for `qc realmedia` and finish.py's natural sound. A span ends where the item
// is off screen for more than MEDIA_GAP frames. real_media_aspects lists the aspects recorded, so a timeline from
// before the record (or a render that did not log) is told apart from a video with none.
let mediaItems = null;
const MEDIA_GAP = 2;
function writeRealMedia(items, onScreen) {
  const byId = new Map();
  for (const [f, ids] of onScreen.sort((a, b) => a[0] - b[0])) for (const id of ids) {
    if (!byId.has(id)) byId.set(id, []);
    const runs = byId.get(id), last = runs[runs.length - 1];
    if (last && f - last[1] <= MEDIA_GAP + 1) last[1] = f + 1; else runs.push([f, f + 1]);
  }
  const r3 = v => Math.round(v * 1000) / 1000;
  const sceneAt = t => timeline.scenes.find(s => t >= s.start - 1e-6 && t < s.end) || timeline.scenes[timeline.scenes.length - 1];
  const spansOut = [];
  for (const [id, runs] of byId) {
    const m = (items || [])[id];
    if (!m) continue;
    for (const [a, b] of runs) {
      const start = a / FPS, end = b / FPS, sc = sceneAt(start) || {};
      const e = { aspect: aspectName, id, kind: m.kind, file: m.file, source: m.source, owner: m.owner, scene: sc.id || null,
        chapter: sc.chapter || null, start: r3(start), end: r3(end) };
      if (m.kind === 'footage') {
        const src = t => { const k = Math.floor((t - m.at) * m.rate * FPS + 1e-6); return m.in + (m.loop ? k : Math.max(0, k)) / FPS; };
        Object.assign(e, { in: m.in, out: m.out, src_start: r3(Math.min(m.out, src(start))), src_end: r3(Math.min(m.out, src(end))), sound: m.sound });
        if (m.sound) Object.assign(e, { gain: m.gain, loop: m.loop, speech: !!m.speech });
      }
      spansOut.push(e);
    }
  }
  const file = path.join(root, 'timeline.json');
  const tl = JSON.parse(fs.readFileSync(file, 'utf8'));
  tl.real_media = (tl.real_media || []).filter(e => e.aspect !== aspectName).concat(spansOut).sort((a, b) => a.start - b.start || a.id - b.id);
  tl.real_media_aspects = [...new Set([...(tl.real_media_aspects || []), aspectName])];
  fs.writeFileSync(file, JSON.stringify(tl, null, 1));
  const n = new Set(spansOut.map(e => e.id)).size;
  console.log(`real media: ${n} photos and clips on screen in ${spansOut.length} spans -> ${file} (real_media)`);
}

// build/layout.json for qc layout (format in qc/README.md): per aspect, the frame size, fps, the caption band
// and each frame's text items. The picture pass writes build/<aspect>/layout-text.json and the caption pass
// build/<aspect>/layout-captions.json; after either, this merges what both have written into this aspect's entry.
function writeLayout() {
  const read = f => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
  const text = read(path.join(build, 'layout-text.json'));
  const caps = read(path.join(build, 'layout-captions.json'));
  const frames = new Map();
  for (const fr of (text ? text.frames : [])) frames.set(fr.frame, { frame: fr.frame, t: fr.t, items: [...fr.items] });
  let band = null;
  for (const c of (caps ? caps.captions : [])) {
    const [, y, , h] = c.box;
    band = band ? [0, Math.min(band[1], y), aspect.width, Math.max(band[1] + band[3], y + h) - Math.min(band[1], y)] : [0, y, aspect.width, h];
    for (let f = Math.ceil(c.start * FPS - 1e-6); f < c.end * FPS - 1e-6; f++) {
      if (!frames.has(f)) frames.set(f, { frame: f, t: Math.round(f / FPS * 1000) / 1000, items: [] });
      frames.get(f).items.push({ text: c.text, kind: 'caption', box: c.box });
    }
  }
  const file = path.join(root, 'layout.json');
  let all = read(file);
  if (!all || all.version !== 1 || typeof all.aspects !== 'object') all = { version: 1, aspects: {} };
  all.aspects[aspectName] = {
    width: aspect.width, height: aspect.height, fps: FPS,
    caption_band: band && band.map(v => Math.round(v * 10) / 10),
    frames: [...frames.values()].sort((a, b) => a.frame - b.frame),
  };
  fs.writeFileSync(file, JSON.stringify(all));
  return file;
}

// A chunk whose browser crashes ("Target crashed": Chromium under the runner's memory cap, MEDAA-389) is rendered
// again in a new browser, up to CHUNK_TRIES times; its output file is rewritten each time.
const CHUNK_TRIES = 3;
// one frame (render and capture) taking longer than this counts as a dead browser (RENDER_FRAME_STALL_S for tests)
const FRAME_STALL_S = Number(process.env.RENDER_FRAME_STALL_S) || 120;
async function retried(run, what) {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (e) {
      if (i >= CHUNK_TRIES) throw e;
      console.error(`chunk ${what} failed (try ${i} of ${CHUNK_TRIES}): ${String(e.message || e).split('\n')[0]}; rendering it again`);
    }
  }
}

async function picture(launch, url) {
  // inside a coordinator slot, at most the threads the slot is sized for (HEAVY_THREADS), whatever --workers says
  const slotThreads = Number(process.env.HEAVY_THREADS) || Infinity;
  const workers = Math.min(slotThreads, Number(opt('workers') || Math.min(12, os.availableParallelism())));
  // --from and --to go to the nearest frame, so two parts split at the same time between frames (a chapter time,
  // --to 56.05 then --from 56.05) meet at one frame: flooring one and ceiling the other gave both the frame between,
  // and --join-parts stopped on the overlap (MEDAA-428).
  const from = Math.round(Number(opt('from') || 0) * FPS);
  const to = opt('to') ? Math.round(Number(opt('to')) * FPS) : Math.ceil(timeline.duration * FPS);
  const chunkDir = path.join(build, 'chunks');
  fs.rmSync(chunkDir, { recursive: true, force: true });
  fs.mkdirSync(chunkDir, { recursive: true });
  const per = Math.ceil((to - from) / workers);
  const jobs = [];
  const started = Date.now();
  const whole = !opt('from') && !opt('to'); // text boxes only for a full render, so the file covers every frame
  const part = !whole && opt('part'); // or for a kept part, which --join-parts merges
  for (let w = 0; w < workers; w++) {
    const a = from + w * per, b = Math.min(to, a + per);
    if (a >= b) break;
    jobs.push(retried(() => renderChunk(launch, url, a, b, path.join(chunkDir, `c${String(w).padStart(3, '0')}.mp4`), whole || part),
      `frames ${a} to ${b}`));
  }
  const results = await Promise.all(jobs);
  const textFrames = results.flatMap(r => r.frames);
  const mediaFrames = results.flatMap(r => r.media);
  const list = fs.readdirSync(chunkDir).filter(f => f.endsWith('.mp4')).sort().map(f => `file '${path.join(chunkDir, f)}'`).join('\n');
  fs.writeFileSync(path.join(chunkDir, 'list.txt'), list);
  const partName = `p${String(from).padStart(6, '0')}-${String(to).padStart(6, '0')}`;
  if (part) fs.mkdirSync(path.join(build, 'parts'), { recursive: true });
  const out = part ? path.join(build, 'parts', partName + '.mp4')
    : path.join(build, opt('from') || opt('to') ? 'picture-part.mp4' : DRAFT ? 'picture-draft.mp4' : 'picture.mp4');
  const cat = ffmpeg(['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(chunkDir, 'list.txt'), '-c', 'copy', out]);
  cat.stdin.end();
  await cat.done;
  fs.rmSync(chunkDir, { recursive: true, force: true });
  const secs = (Date.now() - started) / 1000;
  console.log(`picture${DRAFT ? ' (draft, half scale)' : ''}: ${to - from} frames on ${jobs.length} worker${jobs.length === 1 ? '' : 's'} in ${secs.toFixed(0)} s (${((to - from) / secs).toFixed(1)} fps) -> ${out}`);
  if (whole) {
    fs.writeFileSync(path.join(build, 'layout-text.json'), JSON.stringify({ frames: textFrames.sort((a, b) => a.frame - b.frame) }));
    console.log(`layout: canvas text in ${textFrames.length} frames -> ${writeLayout()}`);
    writeRealMedia(mediaItems, mediaFrames);
  }
  if (part) fs.writeFileSync(path.join(build, 'parts', partName + '.json'), JSON.stringify({ from, to, frames: textFrames.sort((a, b) => a.frame - b.frame),
    media: mediaFrames, media_items: mediaItems || [] }));
}

// Parts rendered one at a time (--part, for example a chapter each, checked before the next) joined into the
// picture, with their text boxes merged into build/layout.json as a full render writes them.
// --record-media: the real-media record (timeline.json real_media) without a picture. It runs every frame through the
// page as a render does (Media.prepare, renderAt) and keeps what media.js saw drawn, but captures and encodes nothing,
// in one browser outside the cpu-heavy queue. For a project whose picture is already rendered and whose scenes change
// only how real images are loaded (photo() instead of image(), which draws the same pixels), so the record does not
// cost a full render (MEDAA-389: a long form rendered before its scenes registered their real photos).
async function recordMedia(launch, url) {
  const browser = await launch();
  const started = Date.now();
  try {
    const page = await openPage(browser, url);
    const total = Math.ceil(timeline.duration * FPS), onScreen = [];
    for (let f = 0; f < total; f++) {
      const ids = await page.evaluate(async t => {
        await window.Media.prepare(t);
        window.Media.reset();
        window.renderAt(t);
        return window.Media.take();
      }, f / FPS);
      if (ids.length) onScreen.push([f, ids]);
    }
    const items = await page.evaluate(() => window.Media.items);
    writeRealMedia(items, onScreen);
    console.log(`record-media: ${total} frames in ${Math.round((Date.now() - started) / 1000)} s, nothing captured`);
  } finally {
    await browser.close();
  }
}

async function joinParts() {
  const dir = path.join(build, 'parts');
  const parts = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => /^p\d{6}-\d{6}\.json$/.test(f)).sort()
    .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  const total = Math.ceil(timeline.duration * FPS);
  let at = 0;
  for (const p of parts) {
    if (p.from !== at) throw new Error(`parts: frames ${at} to ${p.from} ${p.from > at ? 'are missing' : 'overlap'}`);
    at = p.to;
  }
  if (at !== total) throw new Error(`parts end at frame ${at}, the timeline at ${total}`);
  const name = p => `p${String(p.from).padStart(6, '0')}-${String(p.to).padStart(6, '0')}`;
  fs.writeFileSync(path.join(dir, 'list.txt'), parts.map(p => `file '${path.join(dir, name(p) + '.mp4')}'`).join('\n'));
  const out = path.join(build, 'picture.mp4');
  const cat = ffmpeg(['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-c', 'copy', out]);
  cat.stdin.end();
  await cat.done;
  const frames = parts.flatMap(p => p.frames);
  fs.writeFileSync(path.join(build, 'layout-text.json'), JSON.stringify({ frames }));
  console.log(`picture: ${parts.length} parts, ${total} frames -> ${out}`);
  console.log(`layout: canvas text in ${frames.length} frames -> ${writeLayout()}`);
  // the photos and clips are the same in every part while the scenes are unchanged; the last part's list is the newest
  const known = parts.map(p => p.media_items).filter(m => m && m.length);
  if (parts.some(p => !p.media)) console.error('note: a part rendered before the real-media record has none; render it again for qc realmedia');
  writeRealMedia(known.length ? known[known.length - 1] : [], parts.flatMap(p => p.media || []));
}

async function stills(browser, url, times) {
  const dir = path.join(build, 'stills');
  fs.mkdirSync(dir, { recursive: true });
  const page = await openPage(browser, url);
  for (const t of times) {
    await page.evaluate(async x => { await window.Media.prepare(x); window.renderAt(x); }, t);
    const out = path.join(dir, `${t.toFixed(1).padStart(6, '0')}.png`);
    await page.screenshot({ path: out });
    console.log(out);
  }
  await page.close();
}

// Captions: one transparent PNG per caption, then a concat list of stills with durations, encoded with alpha.
async function captions(browser, url) {
  const dir = path.join(build, 'captions');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const page = await openPage(browser, url, 'window.CAPTIONS_ONLY = true;');
  await page.evaluate(() => { document.getElementById('stage').style.background = 'transparent'; });
  const boxes = new Map(); // caption image -> its box on the frame, for build/layout.json
  const shot = async (text, file) => {
    const box = await page.evaluate(x => {
      if (window.showCaption) showCaption(x);
      const e = document.querySelector('#captions .shortcap, #captions .cap');
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return r.width > 0 ? [r.left, r.top, r.width, r.height].map(v => Math.round(v * 10) / 10) : null;
    }, text);
    if (box) boxes.set(file, box);
    await page.screenshot({ path: file, omitBackground: true });
  };
  const blank = path.join(dir, 'blank.png');
  await shot('', blank);
  const entries = [];
  let t = 0;
  if (timeline.short_captions) {
    // One image per (chunk, spoken word): the chunk stays up and the highlight moves word by word.
    let n = 0;
    for (const c of timeline.short_captions) {
      if (c.start > t + 0.001) entries.push([blank, c.start - t]);
      t = Math.max(t, c.start);
      c.words.forEach((w, k) => {
        const end = k + 1 < c.words.length ? c.words[k + 1].start : c.end;
        if (end > t + 0.001) {
          entries.push([path.join(dir, `${String(n++).padStart(4, '0')}.png`), end - t, { words: c.words.map(x => x.w), active: k }]);
          t = end;
        }
      });
    }
  } else captionList.forEach((c, i) => {
    // voice.py closes the short gaps between captions (caption_spans), for both caption layouts
    if (c.start > t + 0.001) entries.push([blank, c.start - t]);
    // display: the text with no-break spaces inside phrases and numbers (phrases.glue), so the pill wraps between phrases
    entries.push([path.join(dir, `${String(i).padStart(4, '0')}.png`), c.end - Math.max(c.start, t), c.display || c.text]);
    t = c.end;
  });
  if (timeline.duration > t) entries.push([blank, timeline.duration - t]);
  for (const [file, , text] of entries) if (text !== undefined && !fs.existsSync(file)) await shot(text, file);
  await page.close();
  const list = entries.map(([f, d]) => `file '${f}'\nduration ${Math.max(d, 1 / FPS).toFixed(3)}`).join('\n') + `\nfile '${blank}'\n`;
  // Caption boxes at the times the concat list shows them.
  const shown = [];
  let at = 0;
  for (const [file, d, text] of entries) {
    const len = Number(Math.max(d, 1 / FPS).toFixed(3));
    if (text && boxes.has(file)) shown.push({ start: at, end: at + len, text: typeof text === 'object' ? text.words.join(' ') : text.replace(/\u00a0/g, ' '), box: boxes.get(file) });
    at += len;
  }
  fs.writeFileSync(path.join(build, 'layout-captions.json'), JSON.stringify({ captions: shown }));
  fs.writeFileSync(path.join(dir, 'list.txt'), list);
  const out = path.join(build, 'captions.mov');
  const enc = ffmpeg(['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'),
    '-vf', `fps=${FPS},format=argb`, '-c:v', 'qtrle', out]);
  enc.stdin.end();
  await enc.done;
  console.log(`captions: ${timeline.short_captions ? timeline.short_captions.length + ' short' : captionList.length} -> ${out}`);
  console.log(`layout: ${shown.length} caption boxes -> ${writeLayout()}`);
}

// On the server a picture render takes a cpu-heavy slot from the job coordinator, like build.sh's render phase: a lane
// or a part started by hand (render.js run directly) re-runs itself under `heavy run`, which queues it, runs it at the
// lowest CPU and I/O priority and caps its workers at the slot's HEAVY_THREADS. Renders outside the queue had pushed
// the host load past the coordinator's gate and the runner past its memory cap. Off the server (no `heavy` on PATH)
// and inside a slot it runs at once. Stills and captions are light and never wait.
function heavyCommand() {
  if (process.env.HEAVY_SLOT || process.env.RENDER_IN_HEAVY || opt('stills') || opt('captions') || opt('join-parts')
    || opt('record-media')) return null;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const file = path.join(dir || '.', 'heavy');
    try { fs.accessSync(file, fs.constants.X_OK); return file; } catch { /* not here */ }
  }
  return null;
}

function rerunUnderHeavy(heavy) {
  const range = opt('from') || opt('to') ? ` ${opt('from') || 0}-${opt('to') || 'end'} s` : '';
  // Drafts and kept parts are small renders: priority 1 (higher runs first, default 0) lets them pass the waiting finals.
  const priority = DRAFT || opt('part') ? ['--priority', '1'] : [];
  const child = spawn(heavy, ['run', '--optional', '--slot', 'cpu-heavy', ...priority, '--label', `render.js ${path.basename(projectDir)} ${aspectName}${range}`,
    '--', process.execPath, __filename, ...args], { stdio: 'inherit', env: { ...process.env, RENDER_IN_HEAVY: '1' } });
  // heavy stops the render and frees the slot on SIGTERM, so a `timeout` around render.js still ends both
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => child.kill(sig));
  child.on('exit', (code, signal) => process.exit(code === null ? 128 + (os.constants.signals[signal] || 1) : code));
}

// Chromium passes every frame through shared memory. Playwright adds --disable-dev-shm-usage by default, which puts
// that memory in deleted files under /tmp: on the server /tmp is the container's layer on the NVMe, each renderer
// dirtied about 25 MB/s there, and once runner-media neared its memory limit the kernel wrote those pages out
// (40 to 54 MB/s for hours on 2026-10-14, while Plex waited on the same disk). Where /dev/shm is big enough (the
// runners have 1 GB) Chromium keeps it in RAM; Docker's default 64 MB /dev/shm, or none, keeps the /tmp files.
const SHM_MIN_BYTES = 512 * 1024 * 1024;
function chromiumLaunchOptions() {
  let shmBytes = 0;
  try {
    const st = fs.statfsSync('/dev/shm');
    shmBytes = st.bavail * st.bsize;
  } catch { /* no /dev/shm */ }
  return shmBytes >= SHM_MIN_BYTES
    ? { ignoreDefaultArgs: ['--disable-dev-shm-usage'] }
    : { args: ['--disable-dev-shm-usage'] };
}

const heavy = heavyCommand();
if (heavy) rerunUnderHeavy(heavy);
else (async () => {
  const url = writePage();
  const launch = () => chromium.launch(chromiumLaunchOptions());
  if (opt('join-parts')) return joinParts();
  if (opt('record-media')) return recordMedia(launch, url);
  if (!opt('stills') && !opt('captions')) return picture(launch, url);
  const browser = await launch();
  try {
    if (opt('stills')) await stills(browser, url, String(opt('stills')).split(',').map(Number));
    else await captions(browser, url);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
