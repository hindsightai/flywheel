import type { BlockedReasonCode, TaskInteraction } from "@hindsight-os/shared";
import { asAgent, createCompany, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { GOVERNANCE_CODES } from "./governance-blockers";

/**
 * The sentence on a task is a read-modify-write: ask every governance provider what is still open, decide, write the
 * answer onto the task. Two of those on one task is not hypothetical — the operator answering a question and a
 * finishing run both end in a recompute — and for a while nothing held the task still while it happened.
 *
 * What that produced, caught once by `governance.spec.ts` under load and then reproduced deliberately: a recompute
 * asks the providers and is told a question is pending; the operator answers, and their transaction clears the
 * sentence and commits; the recompute then writes `question_pending` back. The interaction is answered and the task
 * still says an agent is waiting for an answer — permanently, because the only thing that clears such a sentence is
 * the answer the operator has already given. A stall sentence is a promise, and that one is a lie that never expires.
 *
 * **The window is between the provider read and the write, and nowhere else.** The write is an UPDATE, which takes
 * the row lock by itself, so two recomputes that both reach the write serialize there and end correctly. That is why
 * this is rare, and it is also the trap in testing it: a first attempt at these tests held a transaction open *after*
 * the write, proved nothing, and passed just as happily with the fix taken back out. The hold has to be where the
 * real delay is — in the providers, which make several database round trips each.
 *
 * So these tests register a provider that waits on a gate this file controls. It reports no cause of its own; it
 * exists to stretch the real window to a length a test can schedule against. Everything else is production code.
 */
let ctx: TestContext;

/** Set by a test to hold `recompute` inside the provider phase, which is where the real one spends its time. */
let holdProviders: Promise<void> | null = null;

beforeAll(async () => {
  // A database of its own, because these tests hold a transaction open for a few hundred milliseconds on purpose.
  // Suites share one database and `reset()` truncates every table, which waits for an exclusive lock — so a held row
  // lock here would stall whichever unrelated file happened to reset at that moment and look like its bug, not ours.
  // Manual runtime: the scheduler is a third writer of sentences and this is about the two that contend.
  // `freshDatabase`: this suite owns its database, so it is dropped and recreated rather than inherited. A
  // database kept across commits carries the migration watermark of whatever schema created it, and a later
  // run then re-applies a migration whose table already exists — which fails in `beforeAll` and reads like
  // a flaky race under load. It cost an hour once; it will not again.
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "govrace", freshDatabase: true });
  ctx.services.governance.register(async () => {
    if (holdProviders) await holdProviders;
    return null;
  });
}, 120_000);
afterAll(() => ctx.close());
beforeEach(() => {
  holdProviders = null;
  return ctx.reset();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

async function askedQuestion() {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
  const task = (await createTask(ctx, company.id, { title: "Pick a headline", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const asked = (await (
    await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "questions", title: "Which headline?", payload: { questions: [{ id: "q1", prompt: "Which headline?", options: [{ id: "a", label: "We are live" }] }] } },
      asAgent(agent.apiKey.token),
    )
  ).json()) as { id: string };
  const blocked = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()) as { blockedReason: { code: string } | null };
  expect(blocked.blockedReason?.code).toBe("question_pending");
  return { companyId: company.id, taskId: task.id, interactionId: asked.id };
}

const taskReason = async (companyId: string, taskId: string) =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()) as { blockedReason: { code: string } | null }).blockedReason;

/**
 * What must be gone once the question is answered: the governance sentence and its open row. The task may still carry
 * a runtime one — answering enqueues a wake, and a wake folded into another leaves `coalesced` — and that sentence is
 * true, is the runtime's own business, and is not what these tests are about. Asserting "no sentence at all" would be
 * asserting something the product never promised.
 */
async function governanceLeftovers(companyId: string, taskId: string) {
  const reason = await taskReason(companyId, taskId);
  const rows = ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/blockers`)).json()) as { items: { cause: string; resolvedAt: string | null }[] }).items;
  return {
    onTask: reason && GOVERNANCE_CODES.includes(reason.code as BlockedReasonCode) ? [reason.code] : [],
    openRows: rows.filter((b) => b.resolvedAt === null && GOVERNANCE_CODES.includes(b.cause as BlockedReasonCode)).map((b) => b.cause),
  };
}

describe("two governance writers on one task", () => {
  it("does not write a question's sentence back after the operator has answered it", async () => {
    const { companyId, taskId, interactionId } = await askedQuestion();
    const providers = gate();
    holdProviders = providers.promise;

    // A recompute begins and reaches the provider phase, where the real one spends its time. At this instant the
    // question genuinely is pending, so what it is about to learn is correct — for this instant.
    const inFlight = ctx.db.transaction((tx) => ctx.services.governance.recompute(tx, companyId, taskId));
    await sleep(150);

    // The operator answers while it is in there. With the task locked first this waits; without, it commits now and
    // the recompute's write lands on top of it.
    let answered = false;
    const answer = ctx
      .request("POST", `/api/v1/companies/${companyId}/interactions/${interactionId}/respond`, { answers: [{ questionId: "q1", optionId: "a" }] })
      .then((res) => {
        answered = true;
        return res;
      });
    await sleep(250);
    const answerLandedInsideTheWindow = answered;

    providers.open();
    await Promise.all([inFlight, answer]);

    const interaction = ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/interactions`)).json()) as { items: TaskInteraction[] }).items.find((i) => i.id === interactionId);
    expect(interaction?.status).toBe("answered");

    // The two assertions are deliberately separate. The first is the property: the answer could not slip through the
    // window at all. The second is what the operator sees. Keeping both means a future change that makes the end
    // state right by accident, rather than by taking turns, still fails here.
    expect(answerLandedInsideTheWindow).toBe(false);
    expect(await governanceLeftovers(companyId, taskId)).toEqual({ onTask: [], openRows: [] });
  });

  /**
   * **This one is an invariant guard, not a reproduction, and it is labelled that way on purpose.** It passes with
   * and without the change it was written beside, so it is not evidence that the change fixed anything. The change
   * stands on a fact rather than on a failure: `blockAgent` and `clearAgent` used to take `executor ?? db` and hand
   * that straight to `block`, so on the executor's path — which passes no executor at all — `lockTask` ran with no
   * transaction around it, and `FOR UPDATE` outside a transaction is released by the statement that took it. A lock
   * that is not a lock would have made the fix above true only on some call paths. Every other caller passes either
   * null or a real transaction, so with these two wrapped the bare handle can no longer reach `block`.
   *
   * What this does assert is the invariant those writes exist to keep: an open task may not be left carrying a
   * sentence its own agent no longer has. Repeated, because it is a race, and one pass would mean nothing.
   */
  it("keeps an agent and its tasks telling the same story when both writers run at once", async () => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await ctx.reset();
      const company = (await createCompany(ctx)) as { id: string };
      const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
      await createTask(ctx, company.id, { title: "One", assignee: { kind: "agent", id: agent.id } });
      await createTask(ctx, company.id, { title: "Two", assignee: { kind: "agent", id: agent.id } });

      await Promise.all([
        ctx.services.blockers.blockAgent(null, { companyId: company.id, agentId: agent.id, cause: "agent_paused", params: { agent: "Writer" }, mirrorToTasks: true }),
        ctx.services.blockers.clearAgent(null, { companyId: company.id, agentId: agent.id, resolvedBy: "operator" }),
      ]);

      const agentRow = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()) as { runtime: { blockedReason: { code: string } | null } };
      const tasks = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: { title: string; blockedReason: { code: string } | null }[] }).items;
      const onAgent = agentRow.runtime.blockedReason?.code ?? null;
      const stranded = tasks.filter((t) => t.blockedReason?.code === "agent_paused" && onAgent !== "agent_paused").map((t) => t.title);
      expect(stranded).toEqual([]);
    }
    /**
     * Twelve rounds, each a reset, a company, a hire, two tasks, two contending writes and two reads — forty-odd
     * round trips against a real database. That was never a five-second test; it simply never ran on a machine
     * busy with 1,200 others until the suite grew, and then it failed as a timeout that reads exactly like a
     * flaky race. The repetition is the point (one pass of a race means nothing), so the budget moves, not the
     * loop.
     */
  }, 60_000);

  it("ends with the answer standing whichever of the two commits first", async () => {
    for (const delayTheAnswer of [0, 120]) {
      await ctx.reset();
      holdProviders = null;
      const { companyId, taskId, interactionId } = await askedQuestion();
      const recompute = ctx.db.transaction((tx) => ctx.services.governance.recompute(tx, companyId, taskId));
      const answer = sleep(delayTheAnswer).then(() => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${interactionId}/respond`, { answers: [{ questionId: "q1", optionId: "a" }] }));
      await Promise.all([recompute, answer]);
      expect(await governanceLeftovers(companyId, taskId)).toEqual({ onTask: [], openRows: [] });
    }
  });
});
