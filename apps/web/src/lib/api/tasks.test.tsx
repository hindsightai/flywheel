import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ids, task } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { buildTaskListSearch, flattenTasks, useTasks } from "./tasks";

const tasksPath = api(`/companies/${ids.company}/tasks`);

describe("buildTaskListSearch", () => {
  it("is empty with no filters", () => {
    expect(buildTaskListSearch({})).toBe("");
  });

  it("repeats status, encodes the assignee as kind:id, and drops a blank q", () => {
    expect(buildTaskListSearch({ status: ["todo", "in_progress"], assignee: { kind: "agent", id: ids.writer }, q: "   " })).toBe(
      `?status=todo&status=in_progress&assignee=agent%3A${ids.writer}`,
    );
  });

  it("adds project, goal, parent, a trimmed q, and the cursor last", () => {
    expect(buildTaskListSearch({ projectId: ids.project, goalId: ids.goal, parentTaskId: ids.task1, q: " script " }, "abc")).toBe(
      `?projectId=${ids.project}&goalId=${ids.goal}&parentTaskId=${ids.task1}&q=script&cursor=abc`,
    );
  });

  /**
   * P6b W10. Only when it is on: `hideRoutineRuns=false` in every URL would be noise in every log line and
   * network panel, and it is the default anyway.
   */
  it("asks to hide routine runs only when the control is on", () => {
    expect(buildTaskListSearch({ hideRoutineRuns: true })).toBe("?hideRoutineRuns=true");
    expect(buildTaskListSearch({ hideRoutineRuns: undefined })).toBe("");
  });
});

describe("useTasks", () => {
  it("pages through the cursor and flattens the pages", async () => {
    const calls = mockFetch([
      { path: `${tasksPath}?status=todo`, body: { items: [task()], nextCursor: "page2" } },
      { path: `${tasksPath}?status=todo&cursor=page2`, body: { items: [task({ id: ids.task2, identifier: "ACME-2" })], nextCursor: null } },
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useTasks(ids.company, { status: ["todo"] }), { wrapper });

    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
    expect(flattenTasks(result.current.data).map((t) => t.identifier)).toEqual(["ACME-1", "ACME-2"]);
    expect(calls.map((c) => c.url)).toEqual([`${tasksPath}?status=todo`, `${tasksPath}?status=todo&cursor=page2`]);
  });
});
