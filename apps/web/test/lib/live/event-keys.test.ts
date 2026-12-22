import { queryKeys } from "@/lib/api/keys";
import { ids } from "@test/fixtures";
import { aTask, events } from "@test/organization-events";
import { queryKeysForEvent } from "../../../src/lib/live/event-keys";

const c = ids.company;
const has = (keys: unknown[], key: readonly unknown[]) => expect(keys).toContainEqual(key);
const lacks = (keys: unknown[], key: readonly unknown[]) => expect(keys).not.toContainEqual(key);

describe("the queries each event refreshes", () => {
  it("a run start refreshes the live runs, the run, the agents and the task with its runs", () => {
    const keys = queryKeysForEvent(events.runStarted());
    has(keys, queryKeys.liveRuns(c));
    has(keys, ["company", c, "runs", "list"]);
    has(keys, queryKeys.run(c, ids.run1));
    has(keys, queryKeys.agents(c));
    // The task detail is the prefix of its thread, its runs and its requests.
    has(keys, queryKeys.task(c, ids.task1));
    has(keys, queryKeys.taskByIdentifier(c, "ACME-1"));
    has(keys, queryKeys.overview(c));
    lacks(keys, queryKeys.waiting(c));
  });

  it("a run end refreshes what the run left: the queue, the documents and the work products", () => {
    const keys = queryKeysForEvent(events.runEnded({ produced: { waiting: 1, documents: 1, workProducts: 1 } }));
    has(keys, queryKeys.waiting(c));
    has(keys, queryKeys.sidebarBadges(c));
    has(keys, queryKeys.artifactsRoot(c));
    has(keys, queryKeys.workProductsRoot(c));
    has(keys, queryKeys.functionTasks(c));
  });

  it("a run end that left nothing leaves the queue alone", () => {
    const keys = queryKeysForEvent(events.runEnded());
    lacks(keys, queryKeys.waiting(c));
    lacks(keys, queryKeys.workProductsRoot(c));
  });

  it("a run with no task refreshes the runs and no task", () => {
    const keys = queryKeysForEvent(events.runStarted({ task: null }));
    has(keys, queryKeys.liveRuns(c));
    expect(keys.some((key) => (key as unknown[])[2] === "tasks")).toBe(false);
  });

  it("a new task refreshes the task lists, the function and the activity", () => {
    const keys = queryKeysForEvent(events.taskCreated({ task: aTask({ businessFunctionId: ids.functionId }) }));
    has(keys, ["company", c, "tasks", "list"]);
    has(keys, queryKeys.functionTasks(c));
    has(keys, queryKeys.businessFunction(c, ids.functionId));
    has(keys, queryKeys.activity(c));
  });

  it("a status change refreshes the task, the lists, the queue and the work products", () => {
    const keys = queryKeysForEvent(events.statusChanged());
    has(keys, queryKeys.task(c, ids.task1));
    has(keys, queryKeys.taskByIdentifier(c, "ACME-1"));
    has(keys, ["company", c, "tasks", "list"]);
    has(keys, queryKeys.waiting(c));
    has(keys, queryKeys.workProductsRoot(c));
  });

  it("a comment refreshes the task and its thread, the inbox and the activity", () => {
    const keys = queryKeysForEvent(events.commentPosted());
    has(keys, queryKeys.task(c, ids.task1));
    has(keys, queryKeys.inbox(c));
    has(keys, queryKeys.activity(c));
    lacks(keys, queryKeys.waiting(c));
  });

  it("any other task change refreshes the task and the lists", () => {
    const keys = queryKeysForEvent(events.taskUpdated());
    has(keys, queryKeys.task(c, ids.task1));
    has(keys, ["company", c, "tasks", "list"]);
  });

  it("a request that waits, or one that is settled, refreshes the queue and its counts", () => {
    for (const event of [events.requestWaiting(), events.requestSettled()]) {
      const keys = queryKeysForEvent(event);
      has(keys, queryKeys.waiting(c));
      has(keys, queryKeys.attention(c));
      has(keys, queryKeys.inbox(c));
      has(keys, queryKeys.sidebarBadges(c));
      has(keys, queryKeys.task(c, ids.task1));
    }
  });

  it("a stage change refreshes the work products, the function and the task that caused it", () => {
    const keys = queryKeysForEvent(events.stageChanged());
    has(keys, queryKeys.workProductsRoot(c));
    has(keys, queryKeys.businessFunction(c, ids.functionId));
    has(keys, queryKeys.task(c, ids.task1));
  });

  it.each(["closed", "sent_out"] as const)("a %s event refreshes history, the board and rail counts even without a task", (change) => {
    const moved = events.stageChanged({ taskId: null });
    if (moved.type !== "work_product.stage_changed") throw new Error("Expected a work-product event");
    const keys = queryKeysForEvent({ ...moved, change, stage: null });
    const reads = [
      queryKeys.workProductHistory(c, ids.functionId, ids.document2, "all"),
      queryKeys.workProducts(c, { teamId: ids.functionId, open: true, limit: 500 }),
      queryKeys.workProducts(c, { open: true, limit: 500 }),
      queryKeys.workProducts(c, { sentOut: true, limit: 500 }),
      queryKeys.workProduct(c, moved.workProduct.id),
    ];
    for (const read of reads) {
      expect(keys.some(prefix => prefix.every((part, index) => part === read[index]))).toBe(true);
    }
  });

  /**
   * A move writes the count readings of its function in the same commit. So the stage change refreshes the
   * numbers too: the progress, the measures and the KPI tiles sit under the function's key.
   */
  it("a stage change refreshes the numbers of the function", () => {
    const keys = queryKeysForEvent(events.stageChanged());
    const refreshes = (key: readonly unknown[]) => keys.some((one) => (one as readonly unknown[]).every((part, index) => key[index] === part));
    for (const key of [queryKeys.progress(c, ids.functionId), queryKeys.measures(c, ids.functionId), queryKeys.kpis(c, ids.functionId)]) expect(refreshes(key)).toBe(true);
    // Another function's numbers stay as they are.
    expect(refreshes(queryKeys.progress(c, ids.task1))).toBe(false);
  });
});

it("refreshes the selected dashboard when a decision arrives", () => {
  const event = events.requestWaiting({ task: aTask({ businessFunctionId: ids.functionId }) });
  has(queryKeysForEvent(event), ["company", ids.company, "dashboard-lifecycle", ids.functionId]);
});

it("refreshes both roster queries on hire without refreshing teams on every run", () => {
  const keys = queryKeysForEvent({ ...events.runStarted(), type: "agent.hired" });
  has(keys, queryKeys.teams(c));
  has(keys, queryKeys.agents(c));
  lacks(queryKeysForEvent(events.runEnded()), queryKeys.teams(c));
});

it("refreshes the open work product when a draft is saved without a stage change", () => {
  const keys = queryKeysForEvent({ ...events.runStarted(), type: "work_product.revised", workProductId: ids.task3 });
  has(keys, queryKeys.workProduct(c, ids.task3));
});
