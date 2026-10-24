import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { tasks } from "@hindsight-os/db";
import { createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const enable = () => ctx.request("PATCH", "/api/v1/instance/settings/experimental", { enableAgentChat: true });

describe("a conversation with one agent", () => {
  /** A surface that is turned off should not exist, not refuse: 404, not 403. */
  it("does not exist until the instance turns it on", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string; slug: string };
    expect((await ctx.request("GET", `${base()}/chats`)).status).toBe(404);
    expect((await ctx.request("POST", `${base()}/chats/${agent.slug}`)).status).toBe(404);
    await enable();
    expect((await ctx.request("GET", `${base()}/chats`)).status).toBe(200);
  });

  it("is a task, so it has a thread, a status and an assignee from the start", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string; slug: string };
    const chat = await (await ctx.request("POST", `${base()}/chats/${agent.slug}`)).json();
    expect(chat).toMatchObject({ title: "Chat with Nora", status: "in_review", assignee: { kind: "agent", id: agent.id } });
    // The thread the conversation needs is the task's own, already there.
    expect((await ctx.request("GET", `${base()}/tasks/${chat.id}/thread`)).status).toBe(200);
    expect((await ctx.request("POST", `${base()}/tasks/${chat.id}/comments`, { body: "Hello" })).status).toBe(201);
  });

  /** A GET that created one would mean a link preview, a prefetch or a double render opened a conversation. */
  it("is never started by a read", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    expect((await ctx.request("GET", `${base()}/chats/${agent.slug}`)).status).toBe(404);
    expect(await ctx.db.select().from(tasks)).toEqual([]);
  });

  /**
   * Two clicks arriving together would both pass a read-then-create, and the person's history would be
   * split across two threads with no way to tell which is which. The unique index is what stops it.
   */
  it("opens exactly one, however many times it is asked", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    const [a, b, c] = await Promise.all([
      ctx.request("POST", `${base()}/chats/${agent.slug}`),
      ctx.request("POST", `${base()}/chats/${agent.slug}`),
      ctx.request("POST", `${base()}/chats/${agent.slug}`),
    ]);
    for (const res of [a, b, c]) expect(res.status).toBe(200);
    const ids = new Set(await Promise.all([a.json(), b.json(), c.json()].map(async (body) => (await body).id)));
    expect(ids.size).toBe(1);
    const conversations = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    expect(conversations.filter((task) => task.conversationAgentId !== null)).toHaveLength(1);
  });

  it("finds an agent by slug or by id, and refuses one that is neither", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string; slug: string };
    const bySlug = await (await ctx.request("POST", `${base()}/chats/${agent.slug}`)).json();
    const byId = await (await ctx.request("POST", `${base()}/chats/${agent.id}`)).json();
    expect(byId.id).toBe(bySlug.id);
    expect((await ctx.request("POST", `${base()}/chats/nobody`)).status).toBe(404);
  });

  it("lists only this person's conversations", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    await ctx.request("POST", `${base()}/chats/${agent.slug}`);
    const listed = await (await ctx.request("GET", `${base()}/chats`)).json();
    expect(listed.items).toHaveLength(1);
    // Not paged, on purpose: a person has a handful of conversations.
    expect(listed).not.toHaveProperty("nextCursor");
  });

  it("starts with the move on the agent", async () => {
    await enable();
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { slug: string };
    const chat = await (await ctx.request("POST", `${base()}/chats/${agent.slug}`)).json();
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, chat.id));
    expect(row?.conversationState).toBe("waiting");
  });
});

describe("the board-room conversation", () => {
  /** No code of its own, which is the point: it is a conversation with whoever runs the company. */
  it("is the same thing, with the CEO", async () => {
    await enable();
    const ceo = (await hireAgent(ctx, companyId, { role: "ceo", name: "Ada" })) as { id: string; slug: string };
    await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" });
    const board = await (await ctx.request("POST", `${base()}/board-chat`)).json();
    expect(board).toMatchObject({ title: "Chat with Ada", assignee: { kind: "agent", id: ceo.id } });
    // And it is the same conversation as asking for the CEO by name, not a second one.
    const direct = await (await ctx.request("POST", `${base()}/chats/${ceo.slug}`)).json();
    expect(direct.id).toBe(board.id);
  });

  /** P10a: a company that started with a Chief of Staff talks to her, even when it later hires a CEO. */
  it("prefers the Chief of Staff when the company has one", async () => {
    await enable();
    await hireAgent(ctx, companyId, { role: "ceo", name: "Ada" });
    const chief = (await hireAgent(ctx, companyId, { role: "chief_of_staff", name: "Chief" })) as { id: string };
    const board = await (await ctx.request("POST", `${base()}/board-chat`)).json();
    expect(board).toMatchObject({ title: "Chat with Chief", assignee: { kind: "agent", id: chief.id } });
  });

  it("says there is nobody to talk to rather than inventing one", async () => {
    await enable();
    await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" });
    expect((await ctx.request("POST", `${base()}/board-chat`)).status).toBe(404);
  });
});
