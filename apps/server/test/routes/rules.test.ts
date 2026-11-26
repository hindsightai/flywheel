import { and, eq } from "drizzle-orm";
import { newId, ruleHits, rules, teams, toolPermissions } from "@hindsight-os/db";
import { EFFECT_MESSAGE, RULE_CANNOT_ALLOW_A_TOOL, type LearnedRuleList, type RuleQuote } from "@hindsight-os/shared";
import * as rulesRepo from "../../src/repos/rules";
import { REPLACED_BY_NOTE } from "../../src/services/person-rules";
import { PERMISSION_AS_HOLD, TOOL_SET_TO_ALLOW } from "../../src/services/rules";
import { aConnection, asAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Rules: one sentence from the person that every agent obeys until the person changes it.
 *
 * Only a person creates, changes, drops or accepts a rule. An agent can only propose one.
 * A change writes a new row, so the history of a rule is its rows.
 */
let ctx: TestContext;
let companyId: string;
let functionId: string;
let teamId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Example channel", slug: "example-channel" })).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/rules`;

type RuleBody = { id: string; text: string; reason: string | null; status: string; source: string; businessFunctionId: string | null; replacesRuleId: string | null; retiredAt: string | null; act: string | null; effect: string; tool: unknown; cleanInARow: number };

async function created(body: Record<string, unknown>): Promise<RuleBody> {
  const res = await ctx.request("POST", base(), body);
  expect(res.status, await res.clone().text()).toBe(201);
  return res.json();
}

const listed = async (query = ""): Promise<RuleBody[]> => {
  const res = await ctx.request("GET", `${base()}${query}`);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()).items;
};

const history = async (id: string): Promise<RuleBody[]> => {
  const res = await ctx.request("GET", `${base()}/${id}/history`);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()).items;
};

async function anAgentKey(): Promise<string> {
  const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Ada Vance" })) as { apiKey: { token: string } };
  return agent.apiKey.token;
}

describe("a person writes a rule", () => {
  it("lists it as active, from the person", async () => {
    const rule = await created({ businessFunctionId: functionId, text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" });
    expect(rule).toMatchObject({ status: "active", source: "person", businessFunctionId: functionId, act: "send_out_deliverable", replacesRuleId: null, retiredAt: null });
    expect((await listed()).map((row) => row.id)).toEqual([rule.id]);
  });

  it("lists the rules for every team beside the rules of one function", async () => {
    const everyTeam = await created({ text: "Ask me first before you spend more than $50 in a day.", act: "spend" });
    const one = await created({ businessFunctionId: functionId, text: "Never name a competing memory product in a post." });
    expect(everyTeam.businessFunctionId).toBeNull();
    expect((await listed(`?businessFunctionId=${functionId}`)).map((row) => row.id).sort()).toEqual([everyTeam.id, one.id].sort());
    expect((await listed(`?businessFunctionId=${UNKNOWN_ID}`)).map((row) => row.id)).toEqual([everyTeam.id]);
  });

  it("refuses a function that is not this organization's", async () => {
    const res = await ctx.request("POST", base(), { businessFunctionId: UNKNOWN_ID, text: "Never post on a Sunday." });
    expect(res.status).toBe(404);
  });
});

describe("a person changes a rule", () => {
  it("lists only the new sentence, and the history shows both, oldest first", async () => {
    const first = await created({ businessFunctionId: functionId, text: "Hold every video for my approval." });
    const res = await ctx.request("PATCH", `${base()}/${first.id}`, { text: "Hold every video for my approval before it goes out." });
    expect(res.status, await res.clone().text()).toBe(200);
    const second = (await res.json()) as RuleBody;
    expect(second).toMatchObject({ text: "Hold every video for my approval before it goes out.", status: "active", source: "person", replacesRuleId: first.id });

    expect((await listed()).map((row) => row.text)).toEqual(["Hold every video for my approval before it goes out."]);

    for (const id of [first.id, second.id]) {
      const rows = await history(id);
      expect(rows.map((row) => row.text)).toEqual(["Hold every video for my approval.", "Hold every video for my approval before it goes out."]);
      expect(rows[0]?.retiredAt).not.toBeNull();
      expect(rows[1]?.retiredAt).toBeNull();
    }
  });

  it("refuses a change that changes nothing", async () => {
    const rule = await created({ text: "Never post on a Sunday.", act: "spend", setting: { recipientsOver: 10 } });
    for (const change of [{}, { text: "Never post on a Sunday.", act: "spend", setting: { recipientsOver: 10 } }, { reason: "No reason to change it." }]) {
      const res = await ctx.request("PATCH", `${base()}/${rule.id}`, change);
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toBe("Change at least one part of the rule.");
    }
    expect(await history(rule.id)).toHaveLength(1);
  });

  it("refuses a change that changes nothing on a proposal, and the proposal stays proposed", async () => {
    const token = await anAgentKey();
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", text: "Post twice a day.", reason: "The channel grows faster with two posts." }, asAgent(token))).json()) as RuleBody;
    for (const change of [{}, { text: "Post twice a day." }]) {
      const res = await ctx.request("PATCH", `${base()}/${proposal.id}`, change);
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toBe("Change at least one part of the rule.");
    }
    expect((await listed()).map((row) => [row.id, row.status])).toEqual([[proposal.id, "proposed"]]);
  });

  it("lets one of two changes at the same time through, and refuses the other", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const responses = await Promise.all([
      ctx.request("PATCH", `${base()}/${rule.id}`, { text: "Never post on a Saturday." }),
      ctx.request("PATCH", `${base()}/${rule.id}`, { text: "Never post on a Monday." }),
    ]);
    expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await history(rule.id)).toHaveLength(2);
  });

  it("refuses a change to a rule that a later row replaced", async () => {
    const first = await created({ text: "Never post on a Sunday." });
    await ctx.request("PATCH", `${base()}/${first.id}`, { text: "Never post on a Saturday or a Sunday." });
    const again = await ctx.request("PATCH", `${base()}/${first.id}`, { text: "Never post on a Monday." });
    expect(again.status).toBe(409);
  });
});

describe("a person drops a rule", () => {
  it("no longer lists it, and the history keeps it as dropped", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const res = await ctx.request("POST", `${base()}/${rule.id}/drop`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "dropped", replacesRuleId: rule.id });

    expect(await listed()).toEqual([]);
    expect((await history(rule.id)).map((row) => row.status)).toEqual(["active", "dropped"]);
  });
});

describe("an agent proposes a rule", () => {
  it("lists it as proposed, and a person accepts it", async () => {
    const token = await anAgentKey();
    const res = await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", businessFunctionId: functionId, text: "When two functions want the same slot, my own function keeps it.", reason: "DevRel missed two slots while its requests waited." }, asAgent(token));
    expect(res.status, await res.clone().text()).toBe(201);
    const proposal = (await res.json()) as RuleBody;
    expect(proposal).toMatchObject({ status: "proposed", source: "proposed", businessFunctionId: functionId });
    expect((await listed()).map((row) => [row.id, row.status])).toEqual([[proposal.id, "proposed"]]);

    const accepted = await ctx.request("POST", `${base()}/${proposal.id}/accept`);
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    const rule = (await accepted.json()) as RuleBody;
    expect(rule).toMatchObject({ status: "active", source: "proposed", replacesRuleId: proposal.id });
    expect((await listed()).map((row) => [row.id, row.status])).toEqual([[rule.id, "active"]]);
  });

  it("lets a person drop a proposal", async () => {
    const token = await anAgentKey();
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", text: "Post twice a day.", reason: "The channel grows faster with two posts." }, asAgent(token))).json()) as RuleBody;
    const res = await ctx.request("POST", `${base()}/${proposal.id}/drop`);
    expect(res.status).toBe(200);
    expect(await listed()).toEqual([]);
  });

  it("refuses to accept a rule that is not a proposal", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    expect((await ctx.request("POST", `${base()}/${rule.id}/accept`)).status).toBe(409);
  });

  it("refuses a proposal with no reason", async () => {
    const token = await anAgentKey();
    for (const reason of [undefined, "", "   "]) {
      const res = await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", text: "Post twice a day.", ...(reason === undefined ? {} : { reason }) }, asAgent(token));
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toBe("Say why you propose this rule.");
    }
    expect(await listed()).toEqual([]);
  });

  /** M12: an agent that reads outside text could be steered into filling Waiting with proposals. */
  it("refuses a sixth open proposal from one agent, and takes one again after the person answers", async () => {
    const token = await anAgentKey();
    const propose = (n: number, key = token) => ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", text: `Rule ${n}.`, reason: `Reason ${n}.` }, asAgent(key));
    const first: RuleBody[] = [];
    for (let n = 1; n <= 5; n++) {
      const res = await propose(n);
      expect(res.status, await res.clone().text()).toBe(201);
      first.push(await res.json());
    }
    const sixth = await propose(6);
    expect(sixth.status).toBe(409);
    expect((await sixth.json()).error.message).toBe("You have 5 rules waiting for the person. Wait for an answer before you propose more.");
    expect(await listed()).toHaveLength(5);
    // The limit is per agent. Another agent still proposes.
    const other = (await hireAgent(ctx, companyId, { role: "general", name: "Bo Reyes" })) as { apiKey: { token: string } };
    expect((await propose(7, other.apiKey.token)).status).toBe(201);
    // The person answers one. The first agent may propose again.
    expect((await ctx.request("POST", `${base()}/${first[0]!.id}/drop`)).status).toBe(200);
    expect((await propose(8)).status).toBe(201);
  });

  it("refuses a proposal from a person", async () => {
    expect((await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", text: "Post twice a day." })).status).toBe(401);
  });
});

describe("the reason for each row", () => {
  it("is in the history, row by row", async () => {
    const token = await anAgentKey();
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", text: "Post twice a day.", reason: "The channel grows faster with two posts." }, asAgent(token))).json()) as RuleBody;
    expect(proposal.reason).toBe("The channel grows faster with two posts.");
    const accepted = (await (await ctx.request("POST", `${base()}/${proposal.id}/accept`)).json()) as RuleBody;
    const changed = await ctx.request("PATCH", `${base()}/${accepted.id}`, { text: "Post three times a day.", reason: "Two posts a day did not fill the slots." });
    expect(changed.status, await changed.clone().text()).toBe(200);
    const dropped = await ctx.request("POST", `${base()}/${((await changed.json()) as RuleBody).id}/drop`, { reason: "The team cannot keep up." });
    expect(dropped.status, await dropped.clone().text()).toBe(200);

    expect((await history(proposal.id)).map((row) => [row.status, row.reason])).toEqual([
      ["proposed", "The channel grows faster with two posts."],
      ["active", null],
      ["active", "Two posts a day did not fill the slots."],
      ["dropped", "The team cannot keep up."],
    ]);
  });

  it("is optional when a person writes a rule", async () => {
    expect((await created({ text: "Never post on a Sunday." })).reason).toBeNull();
    expect((await created({ text: "Never post on a Saturday.", reason: "Nobody reads on a Saturday." })).reason).toBe("Nobody reads on a Saturday.");
  });
});

describe("an agent cannot change a rule", () => {
  it("gets 403 on create, change and drop", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const token = await anAgentKey();
    expect((await ctx.request("POST", base(), { text: "Post on Sundays." }, asAgent(token))).status).toBe(403);
    expect((await ctx.request("PATCH", `${base()}/${rule.id}`, { text: "Post on Sundays." }, asAgent(token))).status).toBe(403);
    expect((await ctx.request("POST", `${base()}/${rule.id}/drop`, undefined, asAgent(token))).status).toBe(403);
    expect((await ctx.request("POST", `${base()}/${rule.id}/accept`, undefined, asAgent(token))).status).toBe(403);
    expect((await history(rule.id)).map((row) => row.text)).toEqual(["Never post on a Sunday."]);
  });

  it("gets 403 on restore", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const dropped = await ctx.request("POST", `${base()}/${rule.id}/drop`);
    expect(dropped.status).toBe(200);
    const token = await anAgentKey();
    expect((await ctx.request("POST", `${base()}/${rule.id}/restore`, undefined, asAgent(token))).status).toBe(403);
    expect((await history(rule.id)).map((row) => row.status)).toEqual(["active", "dropped"]);
  });
});

describe("another organization's rule", () => {
  it("is not found", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const elsewhere = `/api/v1/companies/${other}/rules/${rule.id}`;
    expect((await ctx.request("GET", `${elsewhere}/history`)).status).toBe(404);
    expect((await ctx.request("PATCH", elsewhere, { text: "Post on Sundays." })).status).toBe(404);
    expect((await ctx.request("POST", `${elsewhere}/drop`)).status).toBe(404);
    expect((await ctx.request("POST", `${elsewhere}/accept`)).status).toBe(404);
    expect((await (await ctx.request("GET", `/api/v1/companies/${other}/rules`)).json()).items).toEqual([]);
  });
});

describe("the effect and the tool of a rule", () => {
  const runCode = { applicationKey: "composio", connectionId: UNKNOWN_ID, toolName: "run_code" };
  const propose = (token: string, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/rules", body, asAgent(token));
  /** Task A5: an allow rule with a tool from before the permissions. Only the store can write one now. */
  const anOldAllowRule = (over: Partial<rulesRepo.NewRuleRow> = {}) =>
    rulesRepo.insertRule(ctx.db, { id: newId(), companyId, businessFunctionId: null, text: "The team may run code in Composio that is read-only.", reason: null, act: null, effect: "allow", tool: runCode, setting: null, source: "person", status: "active", createdByKind: "user", createdById: ctx.operator.id, ...over });
  const rowsOf = () => ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, companyId));

  /** Task A5: accepting an allow proposal sets the tool to Allow, so it needs the hand of the Tools page. */
  it("refuses a person with approvals:decide and no tools:configure the accept of an allow proposal, and writes no row", async () => {
    await aConnection(ctx, { companyId, applicationKey: "composio" });
    const proposed = await anOldAllowRule({ source: "proposed", status: "proposed" });
    const role = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("operator");
    try {
      const res = await ctx.request("POST", `${base()}/${proposed.id}/accept`, {});
      expect(res.status).toBe(403);
      expect((await res.json()).error.details).toMatchObject({ capability: "tools:configure", role: "operator" });
      expect(await rowsOf()).toEqual([]);
      // A proposal that sets no tool still needs only approvals:decide.
      const hold = await rulesRepo.insertRule(ctx.db, { id: newId(), companyId, businessFunctionId: null, text: "Ask me before a merge.", reason: null, act: "merge_pull_request", effect: "hold", tool: null, setting: null, source: "proposed", status: "proposed", createdByKind: "user", createdById: ctx.operator.id });
      expect((await ctx.request("POST", `${base()}/${hold.id}/accept`, {})).status).toBe(200);
    } finally {
      role.mockRestore();
    }
  });

  /** Task A5: a tool's permission says whether a call of it asks. A rule never allows a tool. */
  it("refuses an allow rule with a tool, and says to set the tool to Allow on the Tools page", async () => {
    const res = await ctx.request("POST", base(), { text: "The team may run code in Composio that is read-only.", effect: "allow", tool: runCode });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(RULE_CANNOT_ALLOW_A_TOOL);
    expect(await listed()).toEqual([]);
  });

  it("refuses a change of a hold to an allow with a tool, with the same pointer", async () => {
    const rule = await created({ text: "The team may run code in Composio that is read-only." });
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { effect: "allow", tool: runCode });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(RULE_CANNOT_ALLOW_A_TOOL);
    expect(await history(rule.id)).toHaveLength(1);
  });

  it("refuses an agent's proposal with no effect", async () => {
    const res = await propose(await anAgentKey(), { text: "Post twice a day.", reason: "The channel grows faster with two posts." });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("Request validation failed");
    expect(body.error.details.fields.map((field: { message: string }) => field.message)).toContain("Say what the rule does: effect hold or effect allow.");
    expect(await listed()).toEqual([]);
  });

  it("refuses an agent's permission saved as a hold", async () => {
    const res = await propose(await anAgentKey(), { text: "The team may run code in Composio without asking first.", effect: "hold", act: "delete_outside", reason: "The writer runs code every day." });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(PERMISSION_AS_HOLD);
    expect(await listed()).toEqual([]);
  });

  it("takes an agent's limit saved as a hold", async () => {
    const res = await propose(await anAgentKey(), { text: "Never merge into main without asking me.", effect: "hold", act: "outside_tool_write", reason: "The person said so in the chat." });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await res.json()).toMatchObject({ effect: "hold", act: "outside_tool_write", status: "proposed" });
  });

  it("refuses a change that leaves an allow rule with no tool", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { effect: "allow" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(EFFECT_MESSAGE);
    expect(await history(rule.id)).toHaveLength(1);
  });

  it("refuses a change of an old allow rule to a hold that keeps its tool", async () => {
    const rule = await anOldAllowRule();
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { effect: "hold" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(EFFECT_MESSAGE);
    expect(await history(rule.id)).toHaveLength(1);
  });

  it("refuses a change that gives an old allow rule an act", async () => {
    const rule = await anOldAllowRule();
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { act: "delete_outside" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(EFFECT_MESSAGE);
    expect(await history(rule.id)).toHaveLength(1);
  });

  it("refuses a change of the text of an old allow rule, because the rule would still allow a tool", async () => {
    const rule = await anOldAllowRule();
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { text: "The team may run code in Composio." });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(RULE_CANNOT_ALLOW_A_TOOL);
  });

  it("starts the trust count again when an old allow rule becomes a hold", async () => {
    const rule = await anOldAllowRule({ cleanInARow: 3 });
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { effect: "hold", tool: null, act: "send_out_deliverable" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as RuleBody).cleanInARow).toBe(0);
  });

  it("keeps the trust count when only the text changes", async () => {
    const rule = await created({ text: "Hold every video for my approval.", act: "send_out_deliverable" });
    await ctx.db.update(rules).set({ cleanInARow: 3 }).where(eq(rules.id, rule.id));
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { text: "Hold every video for my approval before it goes out." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as RuleBody).cleanInARow).toBe(3);
  });

  /** Task A5: an agent may still propose that the team use a tool without asking. The person's yes sets the tool to Allow. */
  it("an accepted allow proposal sets the tool to Allow for the rule's team, and the rule is dropped", async () => {
    const { connection } = await aConnection(ctx, { companyId, applicationKey: "composio", connectionName: "Composio" });
    const tool = { applicationKey: "composio", connectionId: connection.id, toolName: "GMAIL_SEND_EMAIL" };
    const res = await propose(await anAgentKey(), { businessFunctionId: functionId, text: "The team may send mail without asking.", effect: "allow", tool, reason: "The person said so in the chat." });
    expect(res.status, await res.clone().text()).toBe(201);
    const proposal = (await res.json()) as RuleBody;
    const accepted = await ctx.request("POST", `${base()}/${proposal.id}/accept`);
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    expect(await accepted.json()).toMatchObject({ status: "dropped", effect: "allow", tool, reason: TOOL_SET_TO_ALLOW });
    expect(await rowsOf()).toMatchObject([{ businessFunctionId: functionId, connectionId: connection.id, toolName: "GMAIL_SEND_EMAIL", permission: "allow", setByKind: "person", setById: ctx.operator.id }]);
    expect(await listed()).toEqual([]);
  });

  it("an accepted allow proposal for every tool of an application sets the every-tool row of each of its connections, for every team", async () => {
    const { connection } = await aConnection(ctx, { companyId, applicationKey: "notion", connectionName: "Notion (team)" });
    const res = await propose(await anAgentKey(), { text: "The team may use Notion without asking.", effect: "allow", tool: { applicationKey: "notion", connectionId: null, toolName: null }, reason: "The person said so in the chat." });
    expect(res.status, await res.clone().text()).toBe(201);
    const accepted = await ctx.request("POST", `${base()}/${((await res.json()) as RuleBody).id}/accept`);
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    expect(await rowsOf()).toMatchObject([{ businessFunctionId: null, connectionId: connection.id, toolName: "*", permission: "allow" }]);
  });

  it("refuses to accept an allow proposal whose application has no connection, and keeps the proposal", async () => {
    const res = await propose(await anAgentKey(), { text: "The team may run code in Composio that is read-only.", effect: "allow", tool: { ...runCode, connectionId: null }, reason: "The person said so in the chat." });
    expect(res.status, await res.clone().text()).toBe(201);
    const proposal = (await res.json()) as RuleBody;
    const accepted = await ctx.request("POST", `${base()}/${proposal.id}/accept`);
    expect(accepted.status).toBe(409);
    expect((await history(proposal.id)).at(-1)).toMatchObject({ status: "proposed" });
    expect(await rowsOf()).toEqual([]);
  });
});

describe("a rule that holds a preview", () => {
  const NO_TIME_LIMIT = "A preview waits for a person. It has no time limit.";

  it("refuses a time limit on a new rule", async () => {
    const res = await ctx.request("POST", base(), { businessFunctionId: functionId, text: "Ask me to approve each preview.", act: "approve_preview", setting: { publishAfterHours: 24 } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.fields.map((field: { message: string }) => field.message)).toEqual([NO_TIME_LIMIT]);
    expect(await listed()).toEqual([]);
  });

  it("refuses a change that gives it a time limit", async () => {
    const rule = await created({ businessFunctionId: functionId, text: "Ask me to approve each preview.", act: "approve_preview" });
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { setting: { publishAfterHours: 24 } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(NO_TIME_LIMIT);
    expect(await history(rule.id)).toHaveLength(1);
  });

  it("refuses a change of the act on a rule with a time limit", async () => {
    const rule = await created({ businessFunctionId: functionId, text: "Hold every page for my approval.", act: "send_out_deliverable", setting: { publishAfterHours: 24 } });
    const res = await ctx.request("PATCH", `${base()}/${rule.id}`, { act: "approve_preview" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(NO_TIME_LIMIT);
  });
});

/** Plan Part C, Task C4: the person sees, edits, removes and restores the rules the team learned from the person. */
describe("a person rule", () => {
  const person = () => ({ kind: "user" as const, id: ctx.operator.id });
  const quote = (text: string, at = "2026-11-20T10:00:00.000Z"): RuleQuote => ({ sourceId: `comment:${text.length}`, taskId: null, quote: text, at });
  const bankOfTeam = async () => {
    const [row] = await ctx.db.select().from(teams).where(eq(teams.id, teamId));
    return ctx.hindsight.banks.get(row!.hindsightBankId!)!;
  };
  /** A person rule of the function, as a note makes it, with its directive in the bank and its first version retained. */
  async function aPersonRule(text = "Never praise a competitor.", over: { supersedesRuleKey?: string | null } = {}): Promise<string> {
    const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [quote(text)], supersedesRuleKey: over.supersedesRuleKey ?? null }, person());
    await ctx.services.memory.retainRule(companyId, { key: made.id, version: 1, text, checkQuestion: null, stageKey: null, businessFunctionId: functionId, personId: ctx.operator.id, status: "active" });
    await ctx.services.personRules.syncDirective(companyId, made.id);
    return made.id;
  }
  const currentOf = async (key: string) => (await history(key)).at(-1)!;
  const documentIds = async () => (await bankOfTeam()).retained.map((item) => item.documentId);
  const learned = async (): Promise<LearnedRuleList> => {
    const res = await ctx.request("GET", `${base()}/learned?teamId=${teamId}`);
    expect(res.status, await res.clone().text()).toBe(200);
    return res.json();
  };

  it("takes an edit of the text, the stage, the role and the check, retains the new version and writes the directive", async () => {
    const key = await aPersonRule();
    const res = await ctx.request("PATCH", `${base()}/${key}`, { text: "Never praise a rival.", stageKey: "draft", roleKey: "writer", checkQuestion: "Does the work praise a rival?" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ text: "Never praise a rival.", stageKey: "draft", roleKey: "writer", checkQuestion: "Does the work praise a rival?", status: "active", source: "person", replacesRuleId: key });
    expect(await documentIds()).toContain(`rule:${key}:v2`);
    expect((await bankOfTeam()).directives.get(`rule:${key}`)).toMatchObject({ content: "Never praise a rival. Check: Does the work praise a rival? (Stage: draft.)" });
  });

  it("takes an edit that changes only the check", async () => {
    const key = await aPersonRule();
    const res = await ctx.request("PATCH", `${base()}/${key}`, { checkQuestion: "Does the work praise a competitor?" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ text: "Never praise a competitor.", checkQuestion: "Does the work praise a competitor?" });
  });

  it("on Remove gets a dropped row, loses its directive and loses every retained version", async () => {
    const key = await aPersonRule();
    const edited = (await (await ctx.request("PATCH", `${base()}/${key}`, { text: "Never praise a rival." })).json()) as RuleBody;
    expect(await documentIds()).toEqual(expect.arrayContaining([`rule:${key}:v1`, `rule:${key}:v2`]));
    const res = await ctx.request("POST", `${base()}/${edited.id}/drop`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "dropped", replacesRuleId: edited.id });
    expect((await bankOfTeam()).directives.has(`rule:${key}`)).toBe(false);
    expect((await documentIds()).filter((id) => id?.startsWith(`rule:${key}:`))).toEqual([]);
  });

  it("on Remove brings back the older rule that its chain replaced", async () => {
    const older = await aPersonRule("Never praise a competitor.");
    await ctx.db.transaction((tx) => ctx.services.rules.dropWithin(tx, companyId, older, person(), REPLACED_BY_NOTE));
    await ctx.services.personRules.syncDirective(companyId, older);
    const newer = await aPersonRule("Never name a competitor.", { supersedesRuleKey: older });
    expect((await bankOfTeam()).directives.has(`rule:${older}`)).toBe(false);
    expect((await ctx.request("POST", `${base()}/${newer}/drop`)).status).toBe(200);
    const back = await currentOf(older);
    expect(back).toMatchObject({ status: "active", text: "Never praise a competitor.", retiredAt: null });
    expect((await bankOfTeam()).directives.get(`rule:${older}`)).toMatchObject({ content: "Never praise a competitor." });
    expect((await bankOfTeam()).directives.has(`rule:${newer}`)).toBe(false);
  });

  it("on Restore gets a new active row under the same key, its directive and a retained version, and the old rows stay retired", async () => {
    const key = await aPersonRule();
    const dropped = (await (await ctx.request("POST", `${base()}/${key}/drop`)).json()) as RuleBody;
    const res = await ctx.request("POST", `${base()}/${key}/restore`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "active", text: "Never praise a competitor.", replacesRuleId: dropped.id, retiredAt: null });
    const rows = await history(key);
    expect(rows.map((row) => row.status)).toEqual(["active", "dropped", "active"]);
    expect(rows.slice(0, 2).every((row) => row.retiredAt !== null)).toBe(true);
    expect((await bankOfTeam()).directives.get(`rule:${key}`)).toMatchObject({ content: "Never praise a competitor." });
    expect(await documentIds()).toContain(`rule:${key}:v3`);
  });

  it("on Restore of a rule that replaced an older rule drops the older rule again, so one directive is left", async () => {
    const older = await aPersonRule("Never praise a competitor.");
    await ctx.db.transaction((tx) => ctx.services.rules.dropWithin(tx, companyId, older, person(), REPLACED_BY_NOTE));
    await ctx.services.personRules.syncDirective(companyId, older);
    const newer = await aPersonRule("Never name a competitor.", { supersedesRuleKey: older });
    // The Remove brings the older rule back.
    expect((await ctx.request("POST", `${base()}/${newer}/drop`)).status).toBe(200);
    expect((await currentOf(older)).status).toBe("active");
    const res = await ctx.request("POST", `${base()}/${newer}/restore`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await currentOf(older)).toMatchObject({ status: "dropped", reason: REPLACED_BY_NOTE });
    expect((await currentOf(newer)).status).toBe("active");
    const directives = (await bankOfTeam()).directives;
    expect(directives.has(`rule:${newer}`)).toBe(true);
    expect(directives.has(`rule:${older}`)).toBe(false);
  });

  it("keeps a version that a Restore retained when the forget of the Remove runs late", async () => {
    const key = await aPersonRule();
    await ctx.request("POST", `${base()}/${key}/drop`);
    expect((await ctx.request("POST", `${base()}/${key}/restore`)).status).toBe(200);
    expect(await documentIds()).toContain(`rule:${key}:v3`);
    // The forget of the Remove, for the dropped row at version 2, runs only now.
    await ctx.services.personRules.forgetRule(companyId, key, 2);
    expect(await documentIds()).toContain(`rule:${key}:v3`);
  });

  it("refuses a Restore of a rule that is not removed", async () => {
    const key = await aPersonRule();
    expect((await ctx.request("POST", `${base()}/${key}/restore`)).status).toBe(409);
    const token = await anAgentKey();
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", text: "Post twice a day.", reason: "The channel grows faster with two posts." }, asAgent(token))).json()) as RuleBody;
    await ctx.request("POST", `${base()}/${proposal.id}/drop`);
    expect((await ctx.request("POST", `${base()}/${proposal.id}/restore`)).status).toBe(409);
  });

  it("is listed under Learned from you with its key and its first date, and under Removed for 30 days after a Remove", async () => {
    const kept = await aPersonRule("Never praise a competitor.");
    await ctx.request("PATCH", `${base()}/${kept}`, { text: "Never praise a rival." });
    const gone = await aPersonRule("Use short words.");
    await ctx.request("POST", `${base()}/${gone}/drop`);
    const old = await aPersonRule("Write in plain words.");
    const oldDrop = (await (await ctx.request("POST", `${base()}/${old}/drop`)).json()) as RuleBody;
    await ctx.db.update(rules).set({ createdAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(rules.id, oldDrop.id));
    // A rule that a later note replaced is no rule the person removed.
    const replaced = await aPersonRule("Post at noon.");
    await ctx.db.transaction((tx) => ctx.services.rules.dropWithin(tx, companyId, replaced, person(), REPLACED_BY_NOTE));
    // A rule the person wrote by hand quotes no note, so it is no rule the team learned.
    await created({ businessFunctionId: functionId, text: "Never post on a Sunday." });

    const list = await learned();
    const [first] = await ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.id, kept)));
    expect(list.items.map((item) => [item.key, item.rule.text, item.createdAt])).toEqual([[kept, "Never praise a rival.", first!.createdAt.toISOString()]]);
    expect(list.items[0]!.newestQuote).toMatchObject({ quote: "Never praise a competitor.", taskIdentifier: null });
    expect(list.removed.map((item) => [item.key, item.rule.status])).toEqual([[gone, "dropped"]]);
  });
});

/** Plan Part K, Task K1: the share of the person's notes that restate a rule the team already had. */
describe("the repeat rate", () => {
  const hit = (sourceId: string, kind: string, over: { businessFunctionId?: string | null; createdAt?: Date } = {}) =>
    ctx.db.insert(ruleHits).values({ id: newId(), companyId, businessFunctionId: over.businessFunctionId === undefined ? functionId : over.businessFunctionId, ruleKey: kind === "claimed" || kind === "none" ? null : newId(), sourceId, kind, ...(over.createdAt ? { createdAt: over.createdAt } : {}) });
  const rate = async (query: string) => {
    const res = await ctx.request("GET", `${base()}/repeat-rate?${query}`);
    expect(res.status, await res.clone().text()).toBe(200);
    return res.json();
  };

  it("counts the notes with a new, repeat, replaces or none hit, and leaves out check_failed, claimed, tried and failed", async () => {
    await hit("comment:1", "new");
    await hit("comment:2", "replaces");
    await hit("comment:3", "none");
    await hit("comment:4", "repeat");
    await hit("comment:5", "claimed");
    await hit("comment:5", "new");
    // A failed check and a note with no outcome are no notes of the rate.
    await hit("review:1", "check_failed");
    await hit("review:2", "check_failed");
    await hit("comment:6", "tried");
    await hit("comment:7", "failed");
    await hit("comment:8", "claimed");
    // A note of 31 days ago, and a note of another function, are not in the window or the scope.
    await hit("comment:9", "repeat", { createdAt: new Date(Date.now() - 31 * 86_400_000) });
    const other = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Other channel", slug: "other-channel" })).id;
    await hit("comment:10", "repeat", { businessFunctionId: other });
    expect(await rate(`businessFunctionId=${functionId}&days=30`)).toEqual({ days: 30, notes: 5, repeated: 1 });
    // The team reads the notes of each of its functions.
    expect(await rate(`teamId=${teamId}`)).toEqual({ days: 30, notes: 6, repeated: 2 });
  });

  it("counts a note that repeats 2 rules once", async () => {
    await hit("comment:1", "repeat");
    await hit("comment:1", "repeat");
    await hit("comment:2", "new");
    await hit("comment:2", "repeat");
    await hit("comment:3", "new");
    expect(await rate(`businessFunctionId=${functionId}`)).toEqual({ days: 30, notes: 3, repeated: 2 });
  });

  it("asks for a function or a team", async () => {
    expect((await ctx.request("GET", `${base()}/repeat-rate`)).status).toBe(400);
  });
});
