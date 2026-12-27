import { z } from "zod";

const dimensions = { width: z.int().positive(), height: z.int().positive() };
const durationMs = z.int().nonnegative().nullable();
const audio = z.enum(["digital_silence", "signal", "unknown"]);
const peakDbfs = z.number().nullable();
export const ArtifactInspection = z.object({
  version: z.literal(1),
  contentType: z.string().min(1),
  facts: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("video"),
      ...dimensions,
      durationMs,
      audio: audio.or(z.literal("absent")),
      audioStreams: z.int().nonnegative(),
      peakDbfs,
    }),
    z.object({ kind: z.literal("audio"), durationMs, audio, audioStreams: z.int().positive(), peakDbfs }),
    z.object({ kind: z.literal("image"), ...dimensions }),
    z.object({ kind: z.literal("pdf"), pages: z.int().positive() }),
    z.object({ kind: z.literal("archive"), entries: z.int().nonnegative() }),
    z.object({ kind: z.literal("text"), syntax: z.enum(["plain", "csv", "markdown", "json", "html"]) }),
  ]),
});
export type ArtifactInspection = z.infer<typeof ArtifactInspection>;
