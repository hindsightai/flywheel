import { readFileSync } from "node:fs";

const original = readFileSync(new URL("../../../web/e2e/fixtures/inbox-original.mp4", import.meta.url));

/** An ISO BMFF free-space box varies the file size without corrupting the movie. */
export function videoFixture(size?: number) {
  if (!size) return Buffer.from(original);
  const free = Buffer.alloc(size - original.length);
  free.writeUInt32BE(free.length);
  free.write("free", 4);
  return Buffer.concat([original, free]);
}

export function fileFixture(name: string) {
  if (name.endsWith(".png")) return readFileSync(new URL("../../../web/e2e/fixtures/cover.png", import.meta.url));
  if (name.endsWith(".pdf")) return readFileSync(new URL("./files/one-page.pdf", import.meta.url));
  if (name.endsWith(".mp3")) return readFileSync(new URL("./files/tone.mp3", import.meta.url));
  if (!name.endsWith(".mp4")) return Buffer.from(name);
  const label = Buffer.from(name);
  const bytes = videoFixture(original.length + 8 + label.length);
  label.copy(bytes, bytes.length - label.length);
  return bytes;
}
