import { ArtifactInspection } from "@hindsightai/shared";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { extname } from "node:path";
import { invalid, unavailable, withInspection, type Probe } from "./inspection-process";

export const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  svg: "image/svg+xml",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  json: "application/json",
  zip: "application/zip",
};

export function matchesRequiredMedia(required: string | null | undefined, contentType?: string) {
  return !required || (!!contentType && (required === "file" || contentType.startsWith(required + "/")));
}

type Facts = ArtifactInspection["facts"];
const media: Record<string, string> = {
  "video/mp4": "mov",
  "video/quicktime": "mov",
  "audio/mp4": "mov",
  "video/webm": "matroska",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "image/png": "png_pipe",
  "image/jpeg": "jpeg_pipe",
  "image/gif": "gif",
  "image/webp": "webp_pipe",
};
const syntax = {
  "text/plain": "plain",
  "text/markdown": "markdown",
  "text/csv": "csv",
  "application/json": "json",
  "application/octet-stream": "html",
} as const;
const badMedia = () => invalid("The file does not contain readable media of the declared type. Export it again.");

type Stream = { index: number; codec_type: string; width?: number; height?: number; disposition?: { attached_pic?: number } };
async function inspectMedia(probe: Probe, type: string, format: string): Promise<Facts> {
  const safe = ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", format, "-threads", "1"];
  const raw = await probe("ffprobe", [
    ...safe,
    "-show_entries",
    "format=format_name,duration:format_tags=major_brand:stream=index,codec_type,width,height:stream_disposition=attached_pic",
    "-of",
    "json",
  ]);
  const info: { streams: Stream[]; format: { format_name: string; duration?: string; tags?: { major_brand?: string } } } =
    JSON.parse(raw);
  if (!info.format?.format_name.split(",").includes(format)) throw badMedia();
  if (format === "mov" && (info.format.tags?.major_brand === "qt  ") !== (type === "video/quicktime")) throw badMedia();
  const video = info.streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const tracks = info.streams.filter((s) => s.codec_type === "audio");
  const durationMs = info.format.duration === undefined ? null : Math.round(Number(info.format.duration) * 1000);
  const audioOnly = type.startsWith("audio/");
  if (audioOnly ? video || !tracks.length : !video) throw badMedia();
  const width = video?.width ?? 0,
    height = video?.height ?? 0;
  if (video) {
    if (!width || !height) throw badMedia();
    if (width * height > 40_000_000) throw unavailable("Image exceeds the inspection pixel budget.");
    const progress = await decode(probe, safe, video.index, false);
    if (!/^frame=[1-9]/m.test(progress)) throw badMedia();
    if (type.startsWith("image/")) return { kind: "image", width, height };
  }
  let peak = 0;
  for (const stream of tracks) {
    let count = 0;
    let carry = Buffer.alloc(0);
    await decode(probe, safe, stream.index, true, (chunk) => {
      const bytes = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let offset = 0;
      for (; offset + 4 <= bytes.length; offset += 4) peak = Math.max(peak, Math.abs(bytes.readFloatLE(offset)));
      carry = Buffer.from(bytes.subarray(offset));
      count += offset;
    });
    if (!count || carry.length || !Number.isFinite(peak)) throw badMedia();
  }
  const audio = peak ? "signal" : "digital_silence";
  const common = { durationMs, audioStreams: tracks.length, peakDbfs: peak ? 20 * Math.log10(peak) : null };
  return audioOnly
    ? { kind: "audio", ...common, audio }
    : { kind: "video", width, height, ...common, audio: tracks.length ? audio : "absent" };
}

function decode(probe: Probe, safe: string[], index: number, pcm: boolean, consume?: (bytes: Buffer) => void) {
  return probe(
    "ffmpeg",
    [
      ...safe,
      "-nostdin",
      "-xerror",
      "-err_detect",
      "explode",
      "-i",
      "@input",
      "-map",
      "0:" + index,
      "-threads",
      "1",
      ...(pcm ? ["-f", "f32le", "pipe:1"] : ["-progress", "pipe:1", "-f", "null", "-"]),
    ],
    consume,
  );
}

// Standard library only. Do not extract archive members or return user content.
const archiveCheck = `import sys, zipfile, struct
with zipfile.ZipFile(sys.argv[1]) as z:
 if len(z.filelist)>10000: sys.exit(75)
 for item in z.filelist:
  if not 0 <= item.header_offset < z.start_dir: sys.exit(1)
  z.fp.seek(item.header_offset)
  header=z.fp.read(30)
  if header[:4]!=b'PK\\x03\\x04' or z.fp.tell()+sum(struct.unpack('<HH',header[26:]))+item.compress_size>z.start_dir: sys.exit(1)
 print(len(z.filelist))`;
async function checkText(path: string, signal?: AbortSignal) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for await (const bytes of createReadStream(path, { signal })) {
      if (decoder.decode(bytes, { stream: true }).includes("\0")) throw invalid("Text files cannot contain NUL characters.");
    }
    decoder.decode();
  } catch (error) {
    if (signal?.aborted) throw unavailable("Request cancelled.");
    if (error instanceof TypeError) throw invalid("Save the file as UTF-8 text.");
    throw error;
  }
}

async function inspect(probe: Probe, type: string): Promise<Facts> {
  if (media[type]) return inspectMedia(probe, type, media[type]);
  if (type === "application/pdf") {
    const info = await probe("pdfinfo", ["-f", "1", "-l", "2147483647"]);
    const pages = Number([...info.matchAll(/^Pages:[ \t]+(\d+)$/gm)].at(-1)?.[1]);
    if (!pages) throw invalid("The PDF has no readable pages.");
    return { kind: "pdf", pages };
  }
  if (type === "application/zip")
    return { kind: "archive", entries: Number(await probe("python3", ["-I", "-S", "-c", archiveCheck])) };
  if (type !== "application/json") throw invalid("Unsupported file format.");
  await probe("python3", [
    "-I",
    "-S",
    "-c",
    "import json,sys;json.load(open(sys.argv[1],encoding='utf-8-sig'),parse_constant=lambda _:sys.exit(1))",
  ]);
  return { kind: "text", syntax: "json" };
}

export async function inspectDeliverable(input: {
  path: string;
  filename: string | null;
  candidateType: string;
  signal?: AbortSignal | undefined;
}) {
  const { path, filename, candidateType: contentType } = input;
  const extension = extname(filename ?? "")
    .slice(1)
    .toLowerCase();
  const expected = CONTENT_TYPE_BY_EXTENSION[extension];
  if (expected && expected !== contentType) throw invalid("The filename and declared file type disagree.");
  if (contentType === "video/webm") {
    const file = await open(path, "r");
    try {
      const header = Buffer.alloc(4096);
      await file.read(header);
      if (!header.includes(Buffer.from([0x42, 0x82, 0x84, 119, 101, 98, 109]))) throw badMedia();
    } finally {
      await file.close();
    }
  }
  const format = syntax[contentType as keyof typeof syntax];
  if (format && format !== "json") {
    await checkText(path, input.signal);
    return ArtifactInspection.parse({ version: 1, contentType, facts: { kind: "text", syntax: format } });
  }
  const budget = contentType.startsWith("video/") || contentType.startsWith("audio/") ? "full-decode" : "standard";
  const facts = await withInspection(path, input.signal, (probe) => inspect(probe, contentType), budget);
  return ArtifactInspection.parse({ version: 1, contentType, facts });
}
