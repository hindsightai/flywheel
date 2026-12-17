import { expect, type APIRequestContext } from "@playwright/test";

// A call to the agent API needs the id of a run that is `running`. The server answers 403 `run_not_active` to the
// id of a run that ended. A fake run sleeps for `sleepMs` and then ends. On a slow runner, the tests of one spec
// can take longer than one run. So a spec asks this helper for the run id before each agent call. The helper
// starts a new run when the run it has ends soon.

interface LiveItem {
  run: { id: string; status: string; startedAt: string | null };
  agent: { id: string };
}

async function liveItems(request: APIRequestContext, apiUrl: string, companyId: string): Promise<LiveItem[]> {
  const res = await request.get(`${apiUrl}/api/v1/companies/${companyId}/runs/live`);
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return ((await res.json()) as { items: LiveItem[] }).items;
}

export interface LiveRunOptions {
  request: APIRequestContext;
  apiUrl: string;
  companyId: string;
  agentId: string;
  /** The sleep of the agent's fake run. */
  sleepMs: number;
  /** Wakes the agent, for example with a new task. The helper calls it when the agent has no run with time left. */
  wake: () => Promise<unknown>;
}

/**
 * The id of a running run of the agent with at least 15 seconds left, or a quarter of the sleep when the sleep is
 * short. The caller sends the id in its next request, so that time is enough.
 * When the agent's run has less time left, the helper waits for it to end. When the agent has no running or queued
 * run, the helper wakes it. Then it waits for the new run.
 */
export async function liveRunOf(options: LiveRunOptions): Promise<string> {
  const { request, apiUrl, companyId, agentId, sleepMs, wake } = options;
  const minLeftMs = Math.min(15_000, sleepMs / 4);
  const running = async () => (await liveItems(request, apiUrl, companyId)).find((item) => item.agent.id === agentId && item.run.status === "running")?.run ?? null;
  const leftMs = (run: LiveItem["run"]) => (run.startedAt ? sleepMs - (Date.now() - Date.parse(run.startedAt)) : sleepMs);
  const usable = async () => {
    const run = await running();
    return run && leftMs(run) >= minLeftMs ? run.id : null;
  };

  const now = await running();
  if (now && leftMs(now) >= minLeftMs) return now.id;
  if (now) {
    // The run ends soon. A call in the middle of the test must not find it ended, so the helper waits for its end.
    await expect.poll(async () => (await running())?.id === now.id, { timeout: leftMs(now) + 30_000 }).toBe(false);
  }
  // A wake that waited, such as the answer to a request, can start a new run as the old one ends.
  const next = await usable();
  if (next) return next;
  // A queued run of the agent starts soon, so a second wake is not needed.
  const queued = (await liveItems(request, apiUrl, companyId)).some((item) => item.agent.id === agentId && item.run.status === "queued");
  if (!queued) await wake();
  await expect.poll(usable, { timeout: 60_000 }).not.toBeNull();
  const id = await usable();
  if (!id) throw new Error("the run went away between the poll and the read");
  return id;
}

/**
 * Pauses the agents and cancels every live run of the organization, then waits until none is live. A paused agent
 * starts no new run. The organization cannot be deleted while any run is live.
 */
export async function endEveryRun(request: APIRequestContext, apiUrl: string, companyId: string, agentIds: string[]): Promise<void> {
  for (const agentId of agentIds) await request.post(`${apiUrl}/api/v1/companies/${companyId}/agents/${agentId}/pause`);
  await expect
    .poll(
      async () => {
        const items = await liveItems(request, apiUrl, companyId);
        // A cancel ends a run a moment later. A cancel of a run that ended answers 404 or 409.
        for (const item of items) expect.soft([200, 409, 404]).toContain((await request.post(`${apiUrl}/api/v1/companies/${companyId}/runs/${item.run.id}/cancel`)).status());
        return items.length;
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toBe(0);
}
