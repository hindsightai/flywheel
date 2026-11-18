#!/usr/bin/env node
// Runs a probe script against the canvas kit in headless Chromium and prints its JSON result. Used by
// tests/test_kit.py. The page loads engine/layout.js and engine/kit/*.js in the same order as engine/render.js, then
// the probe script,
// then awaits window.probe(). A probe may call save(name, canvas) to keep a PNG; with --out DIR the PNGs are
// written there so a person can look at what the test checked.
//
//   node tests/kit_probe.js PROBE.js [--out DIR]
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const ENGINE = path.resolve(__dirname, '..', 'engine');
// Same list and order as engine/render.js, then the example mascot rig, which the probes also check.
const KIT = ['draw.js', 'motion.js', 'camera.js', 'transitions.js', 'cast.js', 'type.js', 'pixel.js', 'hose.js', 'solid.js', 'channel.js'];
const MASCOTS = [path.resolve(__dirname, '..', 'examples', 'mascots', 'rivet.js')];

async function main() {
  const args = process.argv.slice(2);
  const probe = path.resolve(args[0]);
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-probe-'));
  const scripts = [path.join(ENGINE, 'layout.js'), ...KIT.map(k => path.join(ENGINE, 'kit', k)), ...MASCOTS];
  const html = `<!doctype html><html><body style="margin:0">
<script>window.__saved = {}; function save(name, canvas) { window.__saved[name] = canvas.toDataURL('image/png'); }</script>
${scripts.map(f => `<script src="file://${f}"></script>`).join('\n')}
<script src="file://${probe}"></script>
</body></html>`;
  const page = path.join(dir, 'probe.html');
  fs.writeFileSync(page, html);
  const browser = await chromium.launch({ args: ['--disable-dev-shm-usage', '--allow-file-access-from-files'] });
  try {
    const tab = await browser.newPage();
    const errors = [];
    tab.on('pageerror', e => errors.push(String(e)));
    await tab.goto('file://' + page);
    if (errors.length) throw new Error(errors.join('\n'));
    const result = await tab.evaluate(async () => {
      if (typeof window.probe !== 'function') throw new Error('the probe script defines no probe()');
      return JSON.stringify(await window.probe());
    });
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      const saved = await tab.evaluate(() => window.__saved);
      for (const [name, url] of Object.entries(saved)) {
        fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
      }
    }
    process.stdout.write(result + '\n');
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(e => { console.error(e.stack || String(e)); process.exit(1); });
