import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let agent: { id: string; slug: string };
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agent = (await hireAgent(ctx, companyId, { name: "Chief", title: "Chief of Staff", harness: { kind: "fake", config: {} } })) as { id: string; slug: string };
  await ctx.request("PATCH", "/api/v1/instance/settings/experimental", { enableAgentChat: true });
});
afterAll(() => ctx.close());

const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const openChat = async () => (await (await ctx.request("POST", `/api/v1/companies/${companyId}/chats/${agent.slug}`)).json()) as { id: string };
const latestRun = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items[0];
const agentComments = async (taskId: string) => {
  const thread = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/thread`)).json()) as { items: { type: string; comment?: { body: string; author: { kind: string; id: string } | null } }[] };
  return thread.items.filter((i) => i.type === "comment" && i.comment?.author?.id === agent.id).map((i) => i.comment!.body);
};

/** D9, the executor's belt: on a conversation task, a run that said something but posted nothing has its words posted for it. */
describe("the conversation reply fallback", () => {
  it("lands the run's summary as the agent's comment when the run posted none, and counts it as the run's effect", async () => {
    const chat = await openChat();
    ctx.fakeAdapter.behave({ noComment: true });
    await run();
    expect(await agentComments(chat.id)).toEqual(["Done."]);
    // A chat task sits at `in_review` (the work is with a person), so its outcome is always `needs_followup`; the effect is what shows the comment is the run's.
    expect(await latestRun(chat.id)).toMatchObject({ status: "completed", effects: { comments: 1 } });
  });

  it("posts nothing when the run already commented", async () => {
    const chat = await openChat();
    await run();
    expect(await agentComments(chat.id)).toHaveLength(1);
    expect((await agentComments(chat.id))[0]).not.toBe("Done.");
  });

  it("posts nothing on an ordinary task, so a fake run's 'Done.' is never a line of dialogue", async () => {
    const t = (await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" })) as { id: string };
    ctx.fakeAdapter.behave({ noComment: true });
    await run();
    expect(await agentComments(t.id)).toEqual([]);
    expect((await latestRun(t.id)).outcome).toBe("no_progress");
  });

  it("posts nothing for a failed run", async () => {
    const chat = await openChat();
    ctx.fakeAdapter.behave({ failWith: "provider_quota", failMessage: "rate limited" });
    await run();
    expect(await agentComments(chat.id)).toEqual([]);
    expect((await latestRun(chat.id)).status).toBe("scheduled_retry");
  });
});
