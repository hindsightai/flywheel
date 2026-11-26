// The full browser view's reader (D8) against a fake relay: what ends the frame request, and how one stream is
// shared by every tab on a session.
import { describe, expect, it } from "vitest";
import type { RelayFetch } from "../../src/services/browser-launcher";
import { createDesktopStreams, watchDesktop, type DesktopRelay } from "../../src/services/browser-desktop";
import type { ScreencastFrame } from "../../src/services/browser-local";

const TOKEN = "relay-token";
/** A baseline JPEG by hand, the size given in its frame header: what the full image's relay streams, minus the picture. */
function jpeg(width: number, height: number): Buffer {
  const u16 = (n: number) => [n >> 8, n & 0xff];
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...u16(8), 0xff, 0xd9, 0xff, 0xd8, 0x00, 0x00, 0xff, 0xc0, ...u16(17), 0x08, ...u16(height), ...u16(width), 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xda, ...u16(12), 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00, 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a, 0xff, 0xd9]);
}
const part = (frame: Buffer) => Buffer.concat([Buffer.from(`--hindsight-frame\r\ncontent-type: image/jpeg\r\ncontent-length: ${frame.length}\r\n\r\n`), frame, Buffer.from("\r\n")]);
const FRAMES = [jpeg(1600, 1000), jpeg(800, 500)];
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The relay's frames route as a fake: every request's abort signal is kept, and the body is a stream the test
 * feeds, which closes when the request is aborted the way a socket does.
 */
function fakeRelay(frames: Buffer[] = FRAMES, { status = 200, text = "" } = {}) {
  const signals: AbortSignal[] = [];
  let opened = 0;
  const fetchImpl: RelayFetch = async (_url, init = {}) => {
    opened += 1;
    if (init.signal) signals.push(init.signal);
    if (status !== 200) return new Response(text, { status });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // A frame timed to land after the watcher left is dropped, as a socket drops it, not enqueued on a closed stream.
        let closed = false;
        for (const [index, frame] of frames.entries()) {
          setTimeout(() => {
            if (!closed) controller.enqueue(part(frame));
          }, 5 + index * 10);
        }
        init.signal?.addEventListener("abort", () => {
          if (closed) return;
          closed = true;
          controller.close();
        });
      },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "multipart/x-mixed-replace; boundary=hindsight-frame" } });
  };
  const relay: DesktopRelay = { relayUrl: "http://browser.internal:9000", sessionId: "s-1", token: TOKEN, fetchImpl };
  return { relay, signals, opened: () => opened };
}

describe("watchDesktop", () => {
  it("hands over each frame with the size its header says, and ends the request when unsubscribed", async () => {
    const fake = fakeRelay();
    const frames: ScreencastFrame[] = [];
    let ended = 0;
    const stop = await watchDesktop(fake.relay, (frame) => void frames.push(frame), () => void (ended += 1));
    await tick(60);
    expect(frames).toEqual([
      { data: FRAMES[0]!.toString("base64"), width: 1600, height: 1000 },
      { data: FRAMES[1]!.toString("base64"), width: 800, height: 500 },
    ]);
    expect(fake.signals[0]!.aborted).toBe(false);
    expect(ended).toBe(0);
    stop();
    await tick();
    expect(fake.signals[0]!.aborted).toBe(true);
    expect(ended).toBe(1);
  });

  it("aborts the request when a frame's handler throws mid-stream, so the relay's ffmpeg does not run on for nobody", async () => {
    const fake = fakeRelay();
    let ended = 0;
    let seen = 0;
    await watchDesktop(
      fake.relay,
      () => {
        seen += 1;
        throw new Error("the tab is gone");
      },
      () => void (ended += 1),
    );
    await tick(60);
    expect(seen).toBe(1);
    expect(fake.signals[0]!.aborted).toBe(true);
    expect(ended).toBe(1);
  });

  it("aborts, and says it ended, when the relay closes the stream itself", async () => {
    const fake = fakeRelay([]);
    // A stream with no frames that closes at once, as a relay whose ffmpeg died answers.
    fake.relay.fetchImpl = async (_url, init = {}) => {
      if (init.signal) fake.signals.push(init.signal);
      return new Response(new ReadableStream({ start: (controller) => controller.close() }), { status: 200, headers: { "content-type": "multipart/x-mixed-replace; boundary=hindsight-frame" } });
    };
    let ended = 0;
    await watchDesktop(fake.relay, () => undefined, () => void (ended += 1));
    await tick();
    expect(ended).toBe(1);
    expect(fake.signals[0]!.aborted).toBe(true);
  });

  it("is an error naming the relay's answer when it refuses, with the token taken out, and no stream for an empty token", async () => {
    const refusing = fakeRelay([], { status: 409, text: `the page view only (not for Bearer ${TOKEN})` });
    const err = await watchDesktop(refusing.relay, () => undefined).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("409");
    expect((err as Error).message).toContain("[relay token]");
    expect((err as Error).message).not.toContain(TOKEN);
    // A relay reached with no token at all: the answer is shown as it is, not cut between every character.
    const bare = fakeRelay([], { status: 401, text: "the relay token is missing or wrong" });
    bare.relay.token = "";
    const unauthorized = await watchDesktop(bare.relay, () => undefined).catch((e: Error) => e);
    expect((unauthorized as Error).message).toContain("401 to the full browser view: the relay token is missing or wrong");
    expect((unauthorized as Error).message).not.toContain("[relay token]");
  });
});

describe("createDesktopStreams", () => {
  it("opens one stream for a session however many watch it, keeps it while any stays, and ends it when the last leaves", async () => {
    const fake = fakeRelay();
    const streams = createDesktopStreams();
    const first: ScreencastFrame[] = [];
    const second: ScreencastFrame[] = [];
    const [stopFirst, stopSecond] = await Promise.all([streams.watch(fake.relay, (frame) => void first.push(frame)), streams.watch(fake.relay, (frame) => void second.push(frame))]);
    await tick(60);
    expect(fake.opened()).toBe(1);
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    // A third watcher arriving later joins the same stream.
    const third: ScreencastFrame[] = [];
    const stopThird = await streams.watch(fake.relay, (frame) => void third.push(frame));
    expect(fake.opened()).toBe(1);
    stopSecond();
    stopSecond();
    await tick();
    expect(fake.signals[0]!.aborted).toBe(false);
    stopFirst();
    await tick();
    expect(fake.signals[0]!.aborted).toBe(false);
    stopThird();
    await tick();
    expect(fake.signals[0]!.aborted).toBe(true);
    // After the last left, the next watcher is a new stream.
    const stopFourth = await streams.watch(fake.relay, () => undefined);
    expect(fake.opened()).toBe(2);
    stopFourth();
  });

  it("keeps sessions apart, and lets go of a stream the relay ended so the next watcher opens a new one", async () => {
    const fake = fakeRelay([]);
    const closers: Array<() => void> = [];
    fake.relay.fetchImpl = async (_url, init = {}) => {
      if (init.signal) fake.signals.push(init.signal);
      return new Response(new ReadableStream({ start: (controller) => void closers.push(() => controller.close()) }), { status: 200, headers: { "content-type": "multipart/x-mixed-replace; boundary=hindsight-frame" } });
    };
    const streams = createDesktopStreams();
    const stopA = await streams.watch(fake.relay, () => undefined);
    const stopB = await streams.watch({ ...fake.relay, sessionId: "s-2" }, () => undefined);
    expect(fake.signals).toHaveLength(2);
    // The relay ends the first session's stream: its watcher is not told, but the next watcher gets a fresh one.
    closers[0]!();
    await tick();
    const stopA2 = await streams.watch(fake.relay, () => undefined);
    expect(fake.signals).toHaveLength(3);
    stopA();
    stopA2();
    stopB();
    await tick();
    expect(fake.signals.map((s) => s.aborted)).toEqual([true, true, true]);
  });

  it("answers a refusal to everyone who waited on it, and forgets it, so the next watcher asks again", async () => {
    const refusing = fakeRelay([], { status: 409, text: "the page view only" });
    const streams = createDesktopStreams();
    const results = await Promise.allSettled([streams.watch(refusing.relay, () => undefined), streams.watch(refusing.relay, () => undefined)]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(refusing.opened()).toBe(1);
    await streams.watch(refusing.relay, () => undefined).catch(() => undefined);
    expect(refusing.opened()).toBe(2);
  });
});
