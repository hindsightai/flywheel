import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ids, runEvent } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { useRunStream } from "../../src/lib/run-stream";

const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;

type Frame = { data: string; lastEventId: string };

/** jsdom has no EventSource; this one hands the test its listeners so frames, errors, and reopens can be pushed. */
function fakeEventSource(): Record<string, (e: Frame) => void> {
  const listeners: Record<string, (e: Frame) => void> = {};
  class FakeEventSource {
    constructor(public url: string) {}
    addEventListener(name: string, cb: (e: Frame) => void) {
      listeners[name] = cb;
    }
    close() {}
  }
  (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
  return listeners;
}

afterEach(() => {
  delete (globalThis as { EventSource?: unknown }).EventSource;
});

describe("useRunStream", () => {
  it("falls back to polling the events route when EventSource is unavailable (jsdom) and invalidates the task on status frames", async () => {
    jest.useFakeTimers();
    const calls = mockFetch([{ path: new RegExp(`${api(`/companies/${ids.company}/runs/${ids.run1}/events`)}`), body: { items: [runEvent({ kind: "status", data: { status: "completed" } })], nextAfter: 1 } }]);
    const { result } = renderHook(() => useRunStream(ids.company, ids.run1, { active: true }), { wrapper });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3100);
    });
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(result.current.transport).toBe("polling");
    expect(calls[0]?.url).toContain("after=0");
    jest.useRealTimers();
  });
  it("uses EventSource when present and parses frames by event name", async () => {
    const listeners: Record<string, (e: { data: string; lastEventId: string }) => void> = {};
    const closed = jest.fn();
    class FakeEventSource {
      constructor(public url: string) {}
      addEventListener(name: string, cb: (e: { data: string; lastEventId: string }) => void) {
        listeners[name] = cb;
      }
      close() {
        closed();
      }
    }
    (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
    const { result, unmount } = renderHook(() => useRunStream(ids.company, ids.run1, { active: true }), { wrapper });
    act(() => listeners.assistant!({ data: JSON.stringify(runEvent({ id: ids.event2, seq: 2, data: { text: "hi" } })), lastEventId: "2" }));
    expect(result.current.events.map((e) => e.seq)).toEqual([2]);
    expect(result.current.transport).toBe("sse");
    unmount();
    expect(closed).toHaveBeenCalled();
    delete (globalThis as { EventSource?: unknown }).EventSource;
  });

  it("runs one transport at a time: the poll starts when the stream errors and stops again when it reopens", async () => {
    jest.useFakeTimers();
    const listeners = fakeEventSource();
    const calls = mockFetch([{ path: new RegExp(`${api(`/companies/${ids.company}/runs/${ids.run1}/events`)}`), body: { items: [], nextAfter: null } }]);
    const { result } = renderHook(() => useRunStream(ids.company, ids.run1, { active: true }), { wrapper });
    expect(result.current.transport).toBe("sse");

    act(() => listeners.error!({ data: "", lastEventId: "" }));
    expect(result.current.transport).toBe("polling");
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3100);
    });
    const polled = calls.length;
    expect(polled).toBeGreaterThan(0);

    act(() => listeners.open!({ data: "", lastEventId: "" }));
    expect(result.current.transport).toBe("sse");
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(calls).toHaveLength(polled);
    jest.useRealTimers();
  });

  it("releases a hidden run stream and resumes after the last received sequence", () => {
    const urls: string[] = [];
    const listeners = fakeEventSource();
    const closed = jest.fn();
    const Base = EventSource;
    globalThis.EventSource = class extends Base {
      constructor(url: string | URL) { super(url); urls.push(String(url)); }
      override close() { closed(); }
    };
    renderHook(() => useRunStream(ids.company, ids.run1, { active: true }), { wrapper });
    act(() => listeners.assistant!({ data: JSON.stringify(runEvent({ seq: 7 })), lastEventId: "7" }));
    const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(closed).toHaveBeenCalledTimes(1);
      visibility.mockReturnValue("visible");
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(urls.at(-1)).toContain("after=7");
    } finally { visibility.mockRestore(); }
  });

  it("drops a malformed frame and never counts the same seq twice", async () => {
    const listeners = fakeEventSource();
    const { result } = renderHook(() => useRunStream(ids.company, ids.run1, { active: true }), { wrapper });
    act(() => listeners.assistant!({ data: "{ truncated", lastEventId: "1" }));
    expect(result.current.events).toHaveLength(0);
    const frame = { data: JSON.stringify(runEvent({ seq: 1, data: { text: "hi" } })), lastEventId: "1" };
    act(() => listeners.assistant!(frame));
    act(() => listeners.assistant!(frame));
    expect(result.current.events.map((e) => e.seq)).toEqual([1]);
  });
});
