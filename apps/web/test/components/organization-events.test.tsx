import { act } from "@testing-library/react";
import { toast } from "sonner";
import type { OrganizationEvent } from "@hindsightai/shared";
import { queryKeys } from "@/lib/api/keys";
import { isStreamOpen, pollWhileClosed, SLOW_POLL_MS } from "@/lib/live/stream-state";
import { ids } from "@test/fixtures";
import { aTask, events, fakeEventSource } from "@test/organization-events";
import { renderWithProviders } from "@test/render";
import { OrganizationEvents, RECONNECT_FIRST_MS, useOrganizationEvent } from "../../src/components/organization-events";

const setPath = (path: string) => {
  globalThis.__hosTestPathname = path;
};

afterEach(() => {
  delete (globalThis as { EventSource?: unknown }).EventSource;
  jest.useRealTimers();
});

const open = () => renderWithProviders(<OrganizationEvents companyId={ids.company} slug="acme" />);

/** Mounts the provider with an open stream, and answers a function that sends one frame. */
function mounted() {
  const es = fakeEventSource();
  const rendered = open();
  const source = es.latest();
  act(() => source.onopen?.());
  const send = (event: OrganizationEvent | { type: string; [key: string]: unknown }) =>
    act(() => {
      es.latest().send(event);
    });
  return { ...rendered, es, source, send };
}

/** The action of the last toast call, so a test can follow its link. */
const lastAction = (fn: jest.Mock) => (fn.mock.calls.at(-1)?.[1] as { action?: { label: string; onClick: () => void } } | undefined)?.action;

describe("the organization stream", () => {
  it("opens one stream for the organization and closes it when the organization is left", () => {
    const es = fakeEventSource();
    const { unmount } = open();
    expect(es.sources).toHaveLength(1);
    expect(es.latest().url).toBe(`/api/v1/companies/${ids.company}/events/stream`);
    unmount();
    expect(es.latest().closed).toBe(true);
  });

  it("releases the connection in a background tab and refreshes the organization on return", () => {
    const { source, es, client } = mounted();
    const refresh = jest.spyOn(client, "invalidateQueries");
    const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(source.closed).toBe(true);
      expect(isStreamOpen()).toBe(false);
      visibility.mockReturnValue("visible");
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(es.sources).toHaveLength(2);
      act(() => es.latest().onopen?.());
      expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.company(ids.company) });
    } finally { visibility.mockRestore(); }
  });

  it("renders harmlessly where the browser has no EventSource", () => {
    delete (globalThis as { EventSource?: unknown }).EventSource;
    expect(() => open()).not.toThrow();
    expect(isStreamOpen()).toBe(false);
  });

  it("refreshes exactly the queries an event touches", () => {
    const { client, send } = mounted();
    const refresh = jest.spyOn(client, "invalidateQueries");
    send(events.commentPosted());
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.task(ids.company, ids.task1) });
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.taskByIdentifier(ids.company, "ACME-1") });
    expect(refresh).not.toHaveBeenCalledWith({ queryKey: queryKeys.waiting(ids.company) });
    refresh.mockClear();
    send(events.requestWaiting());
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.waiting(ids.company) });
    refresh.mockClear();
    send(events.runStarted());
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.liveRuns(ids.company) });
    refresh.mockClear();
    send(events.stageChanged());
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.workProductsRoot(ids.company) });
  });

  it("ignores a frame it cannot read, and a frame of another version", () => {
    const { client, send } = mounted();
    const refresh = jest.spyOn(client, "invalidateQueries");
    send({ type: "task.created", not: "an event" });
    send({ ...events.taskCreated(), v: 2 });
    expect(refresh).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("hands each event to a component that listens with useOrganizationEvent", () => {
    const seen: string[] = [];
    function Listener() {
      useOrganizationEvent((event) => seen.push(event.type));
      return null;
    }
    const es = fakeEventSource();
    renderWithProviders(
      <>
        <OrganizationEvents companyId={ids.company} slug="acme" />
        <Listener />
      </>,
    );
    act(() => es.latest().onopen?.());
    act(() => es.latest().send(events.taskCreated()));
    expect(seen).toEqual(["task.created"]);
  });
});

describe("the toasts", () => {
  it("names the agent and the task title when a run starts, with a link to the task", () => {
    const { send } = mounted();
    send(events.runStarted());
    expect(toast).toHaveBeenCalledWith("Wren Ito started Write the launch post", expect.anything());
    lastAction(toast as unknown as jest.Mock)?.onClick();
    const { useRouter } = jest.requireMock("@/i18n/navigation") as { useRouter: () => { push: jest.Mock } };
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/ACME-1");
  });

  it("never puts the task key in the words", () => {
    const { send } = mounted();
    send(events.runStarted());
    send(events.runEnded({ status: "failed" }));
    const words = [...(toast as unknown as jest.Mock).mock.calls, ...(toast.warning as jest.Mock).mock.calls].map((call) => String(call[0]));
    expect(words.length).toBe(2);
    for (const word of words) expect(word).not.toContain("ACME-1");
  });

  it("says a run finished only when it left something for the person", () => {
    const { send } = mounted();
    send(events.runEnded({ id: "plain" }));
    expect(toast.success).not.toHaveBeenCalled();
    send(events.runEnded({ id: "made", produced: { workProducts: 1 } }));
    expect(toast.success).toHaveBeenCalledWith("Wren Ito finished Write the launch post", expect.objectContaining({ description: "It made one work product." }));
  });

  it("says a request waits, and its button opens the decision", () => {
    const { send } = mounted();
    send(events.requestWaiting({ title: "## Which tone should the post use?" }));
    expect(toast.info).toHaveBeenCalledWith("Question waits for you: Which tone should the post use?", expect.anything());
    const action = lastAction(toast.info as jest.Mock);
    expect(action?.label).toBe("Answer");
    action?.onClick();
    const { useRouter } = jest.requireMock("@/i18n/navigation") as { useRouter: () => { push: jest.Mock } };
    expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/inbox?view=required&item=question:${ids.event1}`);
  });

  it("opens each new actionable approval attempt in its inbox thread", () => {
    const { client, send } = mounted();
    const key = ["company", ids.company, "mail-conversations"];
    const thread = { kind: "request", id: ids.task2, subject: "Review the new cut", teamSlug: "video", needsAction: true };
    const list = (attempt: string | null, needsAction = true) =>
      act(() => { client.setQueryData(key, { items: [{ ...thread, approvalAttemptId: attempt, needsAction }] }); });
    list("already-there");
    send(events.requestWaiting({ kind: "approve", category: "approval", reads: "deliverable" }));
    list(null, false);
    expect(toast.info).not.toHaveBeenCalled();
    list("next");
    list("next");
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith("Review the new cut", expect.objectContaining({ action: expect.objectContaining({ label: "Open Inbox" }) }));
    lastAction(toast.info as jest.Mock)?.onClick();
    const { useRouter } = jest.requireMock("@/i18n/navigation") as { useRouter: () => { push: jest.Mock } };
    expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/inbox?view=required&team=video&item=${ids.task2}`);
    list("replacement");
    expect(toast.info).toHaveBeenCalledTimes(2);
  });

  it("says nothing more about a finish that only left the request it already named", () => {
    const { send } = mounted();
    send(events.requestWaiting());
    send(events.runEnded({ produced: { waiting: 1 } }));
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("warns when a run stops, as before, with the title and no key", () => {
    const { send } = mounted();
    send(events.runEnded({ id: "f", status: "failed" }));
    expect(toast.warning).toHaveBeenCalledWith("Wren Ito stopped on Write the launch post", expect.anything());
    send(events.runEnded({ id: "c", status: "cancelled" }));
    expect(toast.warning).toHaveBeenCalledWith("Cancelled: Wren Ito on Write the launch post", expect.anything());
  });

  it("says nothing about the task on screen: the page updates instead", () => {
    setPath("/c/acme/tasks/ACME-1");
    const { client, send } = mounted();
    const refresh = jest.spyOn(client, "invalidateQueries");
    send(events.runEnded({ status: "failed" }));
    send(events.requestWaiting());
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.taskByIdentifier(ids.company, "ACME-1") });
  });

  it("still speaks about another task while one is on screen", () => {
    setPath("/c/acme/tasks/ACME-9");
    const { send } = mounted();
    send(events.runEnded({ status: "failed" }));
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it("speaks once per event, however many times the frame arrives", () => {
    const { send } = mounted();
    const event = events.runEnded({ status: "failed" });
    send(event);
    send(event);
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it("says nothing about an event from before the page opened", () => {
    const { send } = mounted();
    send(events.runEnded({ status: "failed", at: "2020-01-01T00:00:00.000Z" }));
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("says nothing about a start on a task the person is not part of", () => {
    const { send } = mounted();
    send(events.runStarted({ forYou: false }));
    expect(toast).not.toHaveBeenCalled();
  });

  it("shows three toasts in ten seconds and folds the rest into one, linked to Waiting on you", () => {
    const { send } = mounted();
    for (let i = 0; i < 5; i++) send(events.requestWaiting({ task: aTask({ id: ids.task2, identifier: `ACME-${10 + i}` }) }));
    expect(toast.info).toHaveBeenCalledTimes(3);
    const folds = (toast as unknown as jest.Mock).mock.calls;
    expect(folds.at(-1)?.[0]).toBe("2 more updates");
    expect(folds.at(-1)?.[1]).toMatchObject({ id: expect.any(String), action: { label: "Open Inbox" } });
    // One toast, updated in place: every fold uses the same id.
    expect(new Set(folds.map((call) => (call[1] as { id: string }).id)).size).toBe(1);
  });

  it("folds into a link to the activity page when no request is among them", () => {
    const { send } = mounted();
    for (let i = 0; i < 4; i++) send(events.runEnded({ status: "failed", task: aTask({ identifier: `ACME-${20 + i}` }) }));
    expect(toast.warning).toHaveBeenCalledTimes(3);
    expect((toast as unknown as jest.Mock).mock.calls.at(-1)).toEqual(["1 more update", expect.objectContaining({ action: expect.objectContaining({ label: "Open activity" }) })]);
  });
});

describe("a dropped stream", () => {
  it("reconnects with a doubling wait, polls as before while closed, and slows the poll once open", () => {
    jest.useFakeTimers();
    const es = fakeEventSource();
    open();
    act(() => es.latest().onopen?.());
    expect(isStreamOpen()).toBe(true);
    expect(pollWhileClosed(5000)).toBe(SLOW_POLL_MS);
    act(() => es.latest().onerror?.());
    expect(es.latest().closed).toBe(true);
    expect(isStreamOpen()).toBe(false);
    expect(pollWhileClosed(5000)).toBe(5000);
    act(() => jest.advanceTimersByTime(RECONNECT_FIRST_MS));
    expect(es.sources).toHaveLength(2);
    // The second failure waits twice as long.
    act(() => es.latest().onerror?.());
    act(() => jest.advanceTimersByTime(RECONNECT_FIRST_MS));
    expect(es.sources).toHaveLength(2);
    act(() => jest.advanceTimersByTime(RECONNECT_FIRST_MS));
    expect(es.sources).toHaveLength(3);
  });

  it("says nothing for two seconds after a reconnect, and the page reads everything again", () => {
    jest.useFakeTimers();
    const es = fakeEventSource();
    const { client } = open();
    act(() => es.latest().onopen?.());
    act(() => es.latest().onerror?.());
    act(() => jest.advanceTimersByTime(RECONNECT_FIRST_MS));
    const refresh = jest.spyOn(client, "invalidateQueries");
    act(() => es.latest().onopen?.());
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.company(ids.company) });
    act(() => es.latest().send(events.runEnded({ id: "burst", status: "failed" })));
    expect(toast.warning).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(2_001));
    act(() => es.latest().send(events.runEnded({ id: "later", status: "failed" })));
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });
});

it.each(["/c/acme/teams/video", "/c/acme/inbox"])("avoids a duplicate approval alert on %s", path => {
  setPath(path);
  const { client } = mounted();
  const key = queryKeys.conversations(ids.company);
  act(() => { client.setQueryData(key, { items: [] }); });
  act(() => { client.setQueryData(key, { items: [{ kind: "request", id: ids.task2, subject: "Review copy", teamSlug: "video", needsAction: true, approvalAttemptId: ids.event1 }] }); });
  expect(toast.info).not.toHaveBeenCalled();
});

it("opens a new decision directly from another Inbox filter", () => {
  setPath("/c/acme/inbox");
  window.history.replaceState(null, "", "?view=resolved");
  try {
    const { client } = mounted();
    const key = queryKeys.conversations(ids.company);
    act(() => { client.setQueryData(key, { items: [] }); });
    act(() => { client.setQueryData(key, { items: [{ kind: "request", id: ids.task2, subject: "Review copy", teamSlug: "video", needsAction: true, approvalAttemptId: ids.event1 }] }); });
    expect(lastAction(toast.info as jest.Mock)?.label).toBe("Review");
    lastAction(toast.info as jest.Mock)?.onClick();
    const { useRouter } = jest.requireMock("@/i18n/navigation") as { useRouter: () => { push: jest.Mock } };
    expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/inbox?view=required&team=video&item=${ids.task2}`);
  } finally {
    window.history.replaceState(null, "", "/");
  }
});

it("keeps background starts out of Inbox while still reporting a failed run", () => {
  setPath("/c/acme/inbox");
  const { send } = mounted();
  send(events.runStarted());
  expect(toast).not.toHaveBeenCalled();
  send(events.runEnded({ status: "failed" }));
  expect(toast.warning).toHaveBeenCalledTimes(1);
});

it.each([["video", ""], ["other", ""], ["video", "/work"], ["other", "/work"]])("only suppresses a run start on its own team page (%s %s)", (slug, suffix) => {
  setPath("/c/acme/teams/video" + suffix);
  const {client,send} = mounted();
  const event = events.runStarted();
  if (event.type !== "run.started") throw Error("Expected a run start");
  act(() => { client.setQueryData(queryKeys.teams(ids.company), {items:[{slug,agentIds:[event.agent.id]}]}); });
  send(event);
  expect(toast).toHaveBeenCalledTimes(slug === "video" ? 0 : 1);
});

it.each([
  [ids.task2, "", 0],
  [ids.task1, "", 1],
  [ids.task2, "?revision=older", 1],
] as const)("checks the actual review banner for thread %s on a work page %s", async (threadId, search, count) => {
  setPath(`/c/acme/work/${ids.task3}`);
  window.history.replaceState(null, "", "/" + search);
  try {
    const { client } = mounted();
    const key = queryKeys.conversations(ids.company);
    act(() => {
      client.setQueryData(key, { items: [] });
      client.setQueryData(queryKeys.workProduct(ids.company, ids.task3), { pendingDocumentReview: { threadId } });
    });
    await act(async () => {
      client.setQueryData(key, { items: [{ kind: "request", id: ids.task2, subject: "Review copy", teamSlug: "video", needsAction: true, approvalAttemptId: ids.event1 }] });
    });
    expect(toast.info).toHaveBeenCalledTimes(count);
  } finally {
    window.history.replaceState(null, "", "/");
  }
});
