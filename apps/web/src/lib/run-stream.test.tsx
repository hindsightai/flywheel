import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ids, runEvent } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { useRunStream } from "./run-stream";

const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;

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
});
