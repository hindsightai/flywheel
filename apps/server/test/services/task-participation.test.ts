import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { newId, taskComments, tasks, users } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { isParticipant, mentionedUserIds } from "../../src/services/task-participation";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

/** The full id in both unique columns: UUID v7 ids minted in one millisecond share their first eight characters. */
async function stranger(): Promise<string> {
  const id = newId();
  await ctx.db.insert(users).values({ id, slug: `s-${id}`, displayName: "Stranger", email: `${id}@example.com`, avatarSeed: id });
  return id;
}

describe("mentions", () => {
  it("reads the id out of a mention and ignores every other link", () => {
    expect(mentionedUserIds("hi [Wren Ito](user://019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01)")).toEqual(["019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01"]);
    expect(mentionedUserIds("[a](https://example.com) [b](agent://019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01)")).toEqual([]);
    expect(mentionedUserIds("none here")).toEqual([]);
  });

  it("reads every mention in one body, and matches whatever case the id was written in", () => {
    const body = "[A](user://019A0F6E-3C8B-7D2A-9F3E-5B1C2D3E4F01) and [B](user://019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f02)";
    expect(mentionedUserIds(body)).toEqual(["019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01", "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f02"]);
  });
});

describe("who is part of a task", () => {
  it("counts the person who created it", async () => {
    const task = (await createTask(ctx, companyId, { title: "Mine" })) as { id: string };
    expect(await isParticipant(ctx.db, companyId, task.id, ctx.operator.id)).toBe(true);
    expect(await isParticipant(ctx.db, companyId, task.id, await stranger())).toBe(false);
  });

  it("counts its human assignee", async () => {
    const other = await stranger();
    const task = (await createTask(ctx, companyId, { title: "Theirs" })) as { id: string };
    await ctx.db.update(tasks).set({ createdByKind: null, createdById: null, assigneeKind: "user", assigneeId: other }).where(eq(tasks.id, task.id));
    expect(await isParticipant(ctx.db, companyId, task.id, other)).toBe(true);
  });

  /** The sense that matters most, and the one ownership alone would miss. */
  it("counts somebody who has commented, even though they neither made it nor own it", async () => {
    const other = await stranger();
    const task = (await createTask(ctx, companyId, { title: "Discussed" })) as { id: string };
    expect(await isParticipant(ctx.db, companyId, task.id, other)).toBe(false);
    await ctx.db.insert(taskComments).values({ id: newId(), companyId, taskId: task.id, authorKind: "user", authorId: other, body: "I looked at this" });
    expect(await isParticipant(ctx.db, companyId, task.id, other)).toBe(true);
  });

  it("counts somebody mentioned, in the description or in a comment", async () => {
    const inDescription = await stranger();
    const inComment = await stranger();
    const task = (await createTask(ctx, companyId, { title: "Mentions", description: `cc [Them](user://${inDescription})` })) as { id: string };
    await ctx.db.insert(taskComments).values({ id: newId(), companyId, taskId: task.id, authorKind: null, authorId: null, body: `asking [Them](user://${inComment})` });
    expect(await isParticipant(ctx.db, companyId, task.id, inDescription)).toBe(true);
    expect(await isParticipant(ctx.db, companyId, task.id, inComment)).toBe(true);
  });

  /**
   * An agent is never a participant, and the ids do not collide across kinds: a task assigned to an agent
   * whose id happened to equal a user's must not make that user a participant.
   */
  it("does not count an agent, even one that did all the work", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nobody" })) as { id: string };
    const task = (await createTask(ctx, companyId, { title: "Agent work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.db.insert(taskComments).values({ id: newId(), companyId, taskId: task.id, authorKind: "agent", authorId: agent.id, body: "done" });
    expect(await isParticipant(ctx.db, companyId, task.id, agent.id)).toBe(false);
  });

  it("says no for a task in another company, and for one that does not exist", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const task = (await createTask(ctx, companyId, { title: "Mine" })) as { id: string };
    expect(await isParticipant(ctx.db, other, task.id, ctx.operator.id)).toBe(false);
    expect(await isParticipant(ctx.db, companyId, newId(), ctx.operator.id)).toBe(false);
  });
});
