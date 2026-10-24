import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, chiefState, ids, orgProposalApproval } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { queryKeys } from "./keys";
import { useAgreeOkr, useApproveProposal, useChiefState, useDeclineProposal, useSendToChief } from "./chief";

const base = api(`/companies/${ids.company}`);
const comment = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f10", companyId: ids.company, taskId: ids.task1, author: null, body: "Make it a video channel", createdAt: "2026-10-18T12:00:00.000Z", updatedAt: "2026-10-18T12:00:00.000Z", editedAt: null, sourceTrust: null };

function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

describe("chief api", () => {
  /** The interval is a function of the last data, so it is read back from the query the hook registered rather than from a timer. */
  const pollEvery = (client: QueryClient) => {
    const query = client.getQueryCache().find({ queryKey: queryKeys.chief(ids.company) });
    // The observer's option lives on the query's merged options, which the cache types as the narrower `QueryOptions`.
    const interval = (query?.options as { refetchInterval?: number | false | ((q: never) => number | false | undefined) } | undefined)?.refetchInterval;
    return typeof interval === "function" ? interval(query as never) : interval;
  };

  it("reads the Chief's state and polls every 5 seconds while a run is live, every 20 otherwise", async () => {
    mockFetch([{ path: `${base}/chief`, body: chiefState({ liveRunId: ids.run1 }) }]);
    const live = harness();
    const { result } = renderHook(() => useChiefState(ids.company), { wrapper: live.wrapper });
    await waitFor(() => expect(result.current.data?.stage).toBe("okr"));
    expect(result.current.data?.draftGoal?.keyResults).toHaveLength(2);
    expect(pollEvery(live.client)).toBe(5000);

    mockFetch([{ path: `${base}/chief`, body: chiefState() }]);
    const idle = harness();
    const { result: settled } = renderHook(() => useChiefState(ids.company), { wrapper: idle.wrapper });
    await waitFor(() => expect(settled.current.data?.liveRunId).toBeNull());
    expect(pollEvery(idle.client)).toBe(20000);
  });

  it("polls every 2 seconds while brisk, whether or not a run is live", async () => {
    mockFetch([{ path: `${base}/chief`, body: chiefState() }]);
    const { client, wrapper } = harness();
    const { result } = renderHook(() => useChiefState(ids.company, { brisk: true }), { wrapper });
    await waitFor(() => expect(result.current.data?.liveRunId).toBeNull());
    expect(pollEvery(client)).toBe(2000);
  });

  it("sends a message as a comment on the conversation task and refreshes the Chief and the thread", async () => {
    const calls = mockFetch([
      { path: `${base}/chief`, body: chiefState() },
      { method: "POST", path: `${base}/chief/messages`, body: comment },
    ]);
    const { client, wrapper } = harness();
    const invalidate = jest.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSendToChief(ids.company), { wrapper });
    await act(async () => {
      await result.current.mutateAsync("Make it a video channel");
    });
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ body: "Make it a video channel" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.chief(ids.company) });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.thread(ids.company, ids.task1) });
  });

  it("agrees the OKR and refreshes the Chief and the goals", async () => {
    const calls = mockFetch([{ method: "POST", path: `${base}/chief/agree`, status: 200, body: { stage: "team_pending" } }]);
    const { client, wrapper } = harness();
    const invalidate = jest.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useAgreeOkr(ids.company), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync()).resolves.toEqual({ stage: "team_pending" });
    });
    expect(calls[0]?.method).toBe("POST");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.chief(ids.company) });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.goals(ids.company) });
  });

  it("approves and declines the proposal at the approval's own door, with the note, and refreshes the company", async () => {
    const proposal = orgProposalApproval();
    const calls = mockFetch([
      { method: "POST", path: `${base}/approvals/${proposal.id}/approve`, status: 200, body: { ...proposal, status: "approved" } },
      { method: "POST", path: `${base}/approvals/${proposal.id}/reject`, status: 200, body: { ...proposal, status: "rejected" } },
    ]);
    const { client, wrapper } = harness();
    const invalidate = jest.spyOn(client, "invalidateQueries");
    const approve = renderHook(() => useApproveProposal(ids.company), { wrapper });
    await act(async () => {
      await approve.result.current.mutateAsync({ approvalId: proposal.id });
    });
    const decline = renderHook(() => useDeclineProposal(ids.company), { wrapper });
    await act(async () => {
      await decline.result.current.mutateAsync({ approvalId: proposal.id, decisionNote: "Not yet; two is enough to start." });
    });
    expect(calls.map((call) => [call.url.split("/").pop(), call.body])).toEqual([
      ["approve", { decisionNote: "" }],
      ["reject", { decisionNote: "Not yet; two is enough to start." }],
    ]);
    // One company invalidation covers the Chief, the approvals, the inbox, the agents, and the org chart the hires land on.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.company(ids.company) });
  });
});
