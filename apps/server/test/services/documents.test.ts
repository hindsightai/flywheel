import { SYSTEM_ACTOR } from "@hindsightai/shared";
import { authorizeMutation } from "../../src/auth/run-authority";
import { createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

describe("appending to a document", () => {
  it("writes one revision with the text under the old body, and the summary names it", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "answers", title: "Answers", body: "# Answers" }, actor);
    await ctx.db.transaction((tx) => ctx.services.documents.appendWithin(tx, companyId, doc.id, "## Who we compete with\nHindsight.", "Answered: Who we compete with", actor));
    const after = await ctx.services.documents.get(companyId, doc.id);
    expect(after.currentRevision.revisionNumber).toBe(2);
    expect(after.currentRevision.body).toBe("# Answers\n\n## Who we compete with\nHindsight.");
    expect(after.currentRevision.summary).toBe("Answered: Who we compete with");
  });

  it("writes exactly the text when the body is empty, with no blank lines in front", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "answers", title: "Answers", body: "" }, actor);
    await ctx.db.transaction((tx) => ctx.services.documents.appendWithin(tx, companyId, doc.id, "## Who we compete with\nHindsight.", "Answered: Who we compete with", actor));
    const after = await ctx.services.documents.get(companyId, doc.id);
    expect(after.currentRevision.revisionNumber).toBe(2);
    expect(after.currentRevision.body).toBe("## Who we compete with\nHindsight.");
  });
});

describe("write authority across database connections", () => {
  async function fixture() {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Draft", assignee: { kind: "agent", id: agent.id } });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const writer = { kind: "agent" as const, id: agent.id, runId: run.id };
    const user = { kind: "user" as const, id: ctx.operator.id };
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id, key: "draft", title: "Draft", body: "Base" }, user);
    return { writer, user, task, doc };
  }

  // Observe a real PostgreSQL wait instead of assuming a delay reached the lock.
  const waitForContender = () => vi.waitFor(async () => {
    const waits = await ctx.sql`select pid from pg_stat_activity where datname = current_database()
      and wait_event_type = 'Lock' and cardinality(pg_blocking_pids(pid)) > 0`;
    expect(waits.length).toBeGreaterThan(0);
  }, { timeout: 3000 });

  it("cannot reuse an origin to edit an ungranted destination on the same transaction", async () => {
    const { writer, task } = await fixture();
    const other = await createTask(ctx, companyId, { title: "Private" });
    await expect(ctx.db.transaction(async tx => {
      await authorizeMutation(tx, writer, { companyId, taskIds: [task.id] });
      await authorizeMutation(tx, writer, { companyId, documentTaskId: other.id });
    })).rejects.toThrow(/grant/i);
  });

  it("refuses a pooled database executor that cannot retain the locks", async () => {
    const { writer } = await fixture();
    await expect(authorizeMutation(ctx.db, writer, { companyId })).rejects.toThrow(/transaction/i);
  });

  it("keeps a committed revision when cancellation queues behind its origin", async () => {
    const { writer, user, task, doc } = await fixture();
    let cancellation!: Promise<unknown>;
    await ctx.db.transaction(async tx => {
      await authorizeMutation(tx, writer, { companyId, documentTaskId: task.id });
      cancellation = ctx.services.tasks.patch(companyId, task.id, { status: "cancelled" }, user);
      await waitForContender();
      await ctx.services.documents.appendWithin(tx, companyId, doc.id, "Accepted", "First", writer);
    });
    await cancellation;
    const append = (actor: typeof writer | typeof user | typeof SYSTEM_ACTOR) =>
      ctx.db.transaction(tx => ctx.services.documents.appendWithin(tx, companyId, doc.id, actor.kind, "Later", actor));
    await expect(append(writer)).rejects.toThrow(/active/i);
    await append(user);
    await append(SYSTEM_ACTOR);
    expect((await ctx.services.documents.get(companyId, doc.id)).currentRevision)
      .toMatchObject({ revisionNumber: 4, body: "Base\n\nAccepted\n\nuser\n\nsystem" });
  });

  it("rejects an authenticated writer waiting behind cancellation, even after reopening", async () => {
    const { writer, user, task, doc } = await fixture();
    const append = () => ctx.db.transaction(tx => ctx.services.documents.appendWithin(tx, companyId, doc.id, "Rejected", "Late", writer));
    let rejected!: Promise<unknown>;
    await ctx.db.transaction(async tx => {
      await ctx.services.tasks.cancelWithin(tx, companyId, task.id, user);
      rejected = expect(append()).rejects.toThrow(/active/i);
      await waitForContender();
    });
    await rejected;
    await ctx.services.tasks.patch(companyId, task.id, { status: "todo" }, user);
    await expect(append()).rejects.toThrow(/active/i);
    expect((await ctx.services.documents.get(companyId, doc.id)).currentRevision).toMatchObject({ revisionNumber: 1, body: "Base" });
  });

  it("orders two child completions against cancellation of their parent", async () => {
    const { task, user } = await fixture();
    const children = await Promise.all(["A", "B"].map(title => createTask(ctx, companyId, { title, parentTaskId: task.id })));
    await Promise.all([
      ...children.map(child => ctx.services.tasks.patch(companyId, child.id, { status: "done" }, user)),
      ctx.services.tasks.patch(companyId, task.id, { status: "cancelled" }, user),
    ]);
    expect((await ctx.services.tasks.getPlain(companyId, task.id)).status).toBe("cancelled");
    for (const child of children) expect((await ctx.services.tasks.getPlain(companyId, child.id)).status).toBe("done");
  });
});
