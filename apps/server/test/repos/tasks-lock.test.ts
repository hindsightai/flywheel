import { newId } from "@hindsight-os/db";
import { createCompany, createTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { insertActivity } from "../../src/repos/task-activity";
import { lockTask } from "../../src/repos/tasks";

/**
 * Two transactions on one task. Each inserts an activity row of the task, which takes the key-share lock on the task
 * row. Then each locks the task. An approval request and a run that starts do this at the same time. With a lock of
 * `FOR UPDATE`, each waited on the other, and Postgres ended one as a deadlock. The governance e2e flow failed on it.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
}, 120_000);
afterAll(() => ctx.close());

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

it("two transactions that each insert a row of a task and then lock the task take turns", async () => {
  const companyId = ((await createCompany(ctx)) as { id: string }).id;
  const taskId = ((await createTask(ctx, companyId, { title: "Launch the site" })) as { id: string }).id;
  const inserted = [gate(), gate()];
  const both = Promise.all(inserted.map((g) => g.promise));
  const writer = (i: 0 | 1) =>
    ctx.db.transaction(async (tx) => {
      await insertActivity(tx, { id: newId(), companyId, taskId, actorKind: null, actorId: null, kind: "status_changed", data: { writer: i } });
      inserted[i]!.open();
      // Both inserts hold their key-share lock before either transaction locks the task.
      await both;
      const task = await lockTask(tx, companyId, taskId);
      return task?.id ?? null;
    });
  const results = await Promise.allSettled([writer(0), writer(1)]);
  expect(results.map((result) => (result.status === "fulfilled" ? result.value : String((result.reason as { cause?: unknown }).cause ?? result.reason)))).toEqual([taskId, taskId]);
});
