import { act } from "@testing-library/react";
import { toast } from "sonner";
import { ids } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { queryKeys } from "@/lib/api/keys";
import { LiveToasts } from "./live-toasts";

const mockPathname = jest.fn(() => "/c/acme/documents");
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname() }));

/** jsdom has no EventSource; this one hands the test its listeners so frames can be pushed. */
function fakeEventSource() {
  const listeners: Record<string, (e: { data: string }) => void> = {};
  const closed = { count: 0 };
  class FakeEventSource {
    constructor(public url: string) {}
    addEventListener(name: string, cb: (e: { data: string }) => void) {
      listeners[name] = cb;
    }
    removeEventListener() {}
    close() {
      closed.count += 1;
    }
  }
  (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
  return { listeners, closed };
}

afterEach(() => {
  delete (globalThis as { EventSource?: unknown }).EventSource;
  mockPathname.mockReturnValue("/c/acme/documents");
});

const frame = (data: Record<string, unknown>, runId: string = ids.run1) =>
  JSON.stringify({ id: ids.activity, runId, seq: 1, kind: "status", data, createdAt: "2026-10-21T12:00:00.000Z" });

const push = (listeners: Record<string, (e: { data: string }) => void>, data: Record<string, unknown>, runId: string = ids.run1) =>
  act(() => {
    listeners.status?.({ data: frame(data, runId) });
  });

const open = () => renderWithProviders(<LiveToasts companyId={ids.company} slug="acme" />);

/**
 * A feed of everything is the same as no feed: it gets ignored, and then a real one is missed. Each rule below
 * removes noise rather than adding reassurance, which is why each one is worth a test.
 */
describe("the toasts an operator gets from another page", () => {
  it("says which agent stopped on which task, with a way to open it", () => {
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "failed", agentName: "Wren Ito", taskIdentifier: "ACME-1", taskTitle: "Write the script" });
    expect(toast.warning).toHaveBeenCalledWith("Wren Ito stopped on ACME-1", expect.objectContaining({ description: "Write the script" }));
  });

  it("names a cancellation as a cancellation, because it is not a failure", () => {
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "cancelled", agentName: "Wren Ito", taskIdentifier: "ACME-1" });
    expect(toast.warning).toHaveBeenCalledWith("Wren Ito was cancelled on ACME-1", expect.anything());
  });

  /**
   * Success is the expected case, the standing signal already showed it was working, and there is nothing for
   * the operator to do about it. A toast per success is the fastest way to teach somebody to ignore toasts.
   */
  it("says nothing at all about a run that succeeded", () => {
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "completed", agentName: "Wren Ito", taskIdentifier: "ACME-1" });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  /** A run that has only started is already in the standing signal; a toast would be the second notice. */
  it("says nothing about a run that is still going", () => {
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "running", agentName: "Wren Ito" });
    push(listeners, { status: "queued", agentName: "Wren Ito" });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  /** They are looking at it: the thread has updated and the action strip has appeared. */
  it("stays quiet about the task already on screen", () => {
    mockPathname.mockReturnValue("/c/acme/tasks/ACME-1");
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "failed", agentName: "Wren Ito", taskIdentifier: "ACME-1" });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("still speaks about a different task while one is on screen", () => {
    mockPathname.mockReturnValue("/c/acme/tasks/ACME-1");
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "failed", agentName: "Wren Ito", taskIdentifier: "ACME-9" });
    expect(toast.warning).toHaveBeenCalledWith("Wren Ito stopped on ACME-9", expect.anything());
  });

  /** A reconnect can redeliver a frame, and the same run arriving twice reads as two failures. */
  it("speaks once per run, however many times the frame arrives", () => {
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "failed", agentName: "Wren Ito", taskIdentifier: "ACME-1" });
    push(listeners, { status: "failed", agentName: "Wren Ito", taskIdentifier: "ACME-1" });
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  /** A run with no task and no agent still happened, and saying so plainly beats saying nothing. */
  it("falls back to a plain sentence when the frame names nobody", () => {
    const { listeners } = fakeEventSource();
    open();
    push(listeners, { status: "failed" });
    expect(toast.warning).toHaveBeenCalledWith("A run stopped without finishing", expect.anything());
  });

  /** A frame we cannot read is a frame we say nothing about: a stream is not a place to surface a parse error. */
  it("ignores a frame it cannot read rather than complaining about it", () => {
    const { listeners } = fakeEventSource();
    open();
    act(() => {
      listeners.status?.({ data: '{"not":"an event"}' });
    });
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("closes the stream when the company is left", () => {
    const { closed } = fakeEventSource();
    const { unmount } = open();
    unmount();
    expect(closed.count).toBe(1);
  });

  /**
   * A runtime with no `EventSource` gets no toasts and nothing else changes.
   *
   * This exists because the absence of the guard took down every page that mounts the sidebar: `new EventSource`
   * in a runtime without one throws inside an effect, and React turns that into an uncaught error. A missing
   * notification channel is not a reason for a page not to render.
   */
  it("renders harmlessly where the browser has no EventSource", () => {
    delete (globalThis as { EventSource?: unknown }).EventSource;
    expect(() => open()).not.toThrow();
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

/**
 * WORKPR-5: a comment woke an agent 0.2 seconds after the comment's own refresh. The task page did not hear the run
 * start or end, so the agent's reply showed only after the person loaded the page again.
 */
describe("the task a run works on", () => {
  it("refreshes on every status frame, the run starting included", () => {
    const { listeners } = fakeEventSource();
    const { client } = open();
    const refresh = jest.spyOn(client, "invalidateQueries");
    push(listeners, { status: "running", taskId: ids.task1 });
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.task(ids.company, ids.task1) });
    push(listeners, { status: "completed", taskId: ids.task1, taskIdentifier: "ACME-1" });
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.taskByIdentifier(ids.company, "ACME-1") });
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
