import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ids, liveRunItem, run } from "@test/fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { useCancelRun, useLiveRuns, useRetryRun, useRunLog, useTaskRuns } from "../../../src/lib/api/runs";

const base = api(`/companies/${ids.company}`);
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{children}</QueryClientProvider>;

describe("runs api", () => {
  it("lists the live runs with their agent and task", async () => {
    mockFetch([{ path: `${base}/runs/live`, body: { items: [liveRunItem()] } }]);
    const { result } = renderHook(() => useLiveRuns(ids.company), { wrapper });
    await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
    expect(result.current.data?.items[0]?.agent.name).toBe("Wren Ito");
  });

  it("lists a task's runs newest first", async () => {
    mockFetch([{ path: `${base}/tasks/${ids.task1}/runs`, body: { items: [run()], nextCursor: null } }]);
    const { result } = renderHook(() => useTaskRuns(ids.company, ids.task1), { wrapper });
    await waitFor(() => expect(result.current.data?.items.map((r) => r.id)).toEqual([ids.run1]));
  });

  it("reads a byte range of the log only when enabled", async () => {
    const calls = mockFetch([{ path: `${base}/runs/${ids.run1}/log?offset=100&limitBytes=65536`, body: { runId: ids.run1, offset: 100, content: "tail", nextOffset: null, totalBytes: 104 } }]);
    const off = renderHook(() => useRunLog(ids.company, ids.run1, 100, { enabled: false, refetchMs: false }), { wrapper });
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(calls).toHaveLength(0);
    const on = renderHook(() => useRunLog(ids.company, ids.run1, 100, { enabled: true, refetchMs: false }), { wrapper });
    await waitFor(() => expect(on.result.current.data?.content).toBe("tail"));
  });

  it("cancels and retries a run, and toasts a server error", async () => {
    const calls = mockFetch([
      { method: "POST", path: `${base}/runs/${ids.run1}/cancel`, status: 200, body: run({ status: "cancelled" }) },
      { method: "POST", path: `${base}/runs/${ids.run1}/retry-now`, status: 409, body: apiError("conflict", "Run is still running") },
    ]);
    const cancel = renderHook(() => useCancelRun(ids.company), { wrapper });
    await act(async () => {
      await cancel.result.current.mutateAsync(ids.run1);
    });
    expect(calls.some((c) => c.method === "POST" && c.url === `${base}/runs/${ids.run1}/cancel`)).toBe(true);
    const retry = renderHook(() => useRetryRun(ids.company), { wrapper });
    act(() => retry.result.current.mutate(ids.run1));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Run is still running", undefined));
  });
});
