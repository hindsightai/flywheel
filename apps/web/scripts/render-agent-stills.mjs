/* global Image, document -- the crop runs inside the page, in page.evaluate. */
/**
 * Photographs the 3D agent character into one PNG per palette color, for the flat agent images.
 *
 * Start the web app first (`pnpm dev`), then run: node apps/web/scripts/render-agent-stills.mjs [baseUrl]
 * It opens /dev/agent-character/stills, waits for the shared canvas to draw, takes each box with a transparent
 * background, crops it to the character and writes apps/web/public/agents/<color>.png.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:3200";
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "agents");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
await page.goto(`${base}/dev/agent-character/stills`, { waitUntil: "networkidle" });
// The page and the shell paint backgrounds of their own; a photograph of the character must have none.
await page.addStyleTag({ content: "html, body, main, body * { background: transparent !important; } nextjs-portal { display: none !important; }" });
await page.waitForSelector("canvas");
await page.waitForTimeout(2500);

const names = await page.$$eval("[data-still]", (boxes) => boxes.map((box) => box.getAttribute("data-still")));
for (const name of names) {
  const png = await page.locator(`[data-still="${name}"]`).screenshot({ omitBackground: true });
  // Crop to the pixels that are not transparent, in the browser's own canvas.
  const cropped = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let [x0, y0, x1, y1] = [c.width, c.height, -1, -1];
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 8) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    // A square around the character, one pixel of air on its longer side, the character centred in it.
    const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
    const size = Math.max(w, h) + 2;
    const sq = document.createElement("canvas");
    sq.width = sq.height = size;
    sq.getContext("2d").drawImage(c, Math.round((size - w) / 2) - x0, Math.round((size - h) / 2) - y0);
    return sq.toDataURL("image/png").split(",")[1];
  }, png.toString("base64"));
  writeFileSync(join(out, `${name}.png`), Buffer.from(cropped, "base64"));
  console.log(`wrote public/agents/${name}.png`);
}
await browser.close();
