import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import { WORK_PRODUCT_DELIVERABLE_KEY, type DocumentDetail, type Task } from "@hindsight-os/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Plan Part B, Task B4: the person's own words go to memory wherever the person writes them. A task, a skill version
 * and a deliverable revision each have a retain. The same write by an agent does not use these retains.
 */
type Agent = { id: string; name: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let writer: Agent;
let teamId: string;
let functionId: string;
let typeId: string;
const BANK = "hos-acme-videos-team";

const skillMd = (line: string) => `---\nname: writing-a-hook\ndescription: How the team writes a hook.\n---\n\n# Writing a hook\n\n${line}\n`;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const base = () => `/api/v1/companies/${companyId}`;
const settle = () => new Promise((r) => setTimeout(r, 100));

/** The retain runs after the commit. Wait for an item with this document id, bounded. */
async function retainedAs(documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const item = ctx.hindsight.retained(BANK).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "personwords", runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer", claims: { extra: ["delegation:tasks:create"] } })) as Agent;
  teamId = (await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", leadAgentId: writer.id, agentIds: [writer.id] })).id;
  const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Videos", slug: "videos", deliverableTypes: [{ key: "script", label: "Script", isDeliverable: true }] });
  functionId = fn.id;
  typeId = fn.deliverableTypes[0]!.id;
});
afterAll(() => ctx.close());

describe("a task the person creates", () => {
  it("is retained as brief:<task id> with the title, the description, kind:feedback and person:<id>", async () => {
    const task = (await createTask(ctx, companyId, { title: "Every video opens with a number", description: "Do this on each video from now on.", businessFunctionId: functionId })) as Task;
    const item = await retainedAs(`brief:${task.id}`);
    expect(item?.content).toContain("(the person) wrote:");
    expect(item?.content).toContain("Every video opens with a number");
    expect(item?.content).toContain("Do this on each video from now on.");
    expect(item?.tags).toEqual(expect.arrayContaining(["kind:feedback", `person:${ctx.operator.id}`, "fn:videos"]));
    expect(item?.scopes).toEqual([["fn:videos"]]);
    expect(item?.metadata).toMatchObject({ authority: "person" });
  });

  it("an agent's task is not retained as a brief", async () => {
    const routine = (await createTask(ctx, companyId, { title: "Plan the week", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, routine.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Draft the hook", assigneeAgentId: writer.id }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    const filed = (await res.json()) as Task;
    await settle();
    expect(ctx.hindsight.retained(BANK).some((i) => i.documentId === `brief:${filed.id}`)).toBe(false);
  });
});

describe("a skill version the person writes", () => {
  it("is retained as change:skill:<id>:v<n> with kind:change and person:<id>, and scopes to fn:", async () => {
    const made = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("Open with the question.") }] }, person(), { teamId });
    await ctx.services.skills.write(companyId, made.id, { files: [{ path: "SKILL.md", body: skillMd("Open with the number.") }], summary: "Numbers kept viewers." }, person());
    const item = await retainedAs(`change:skill:${made.id}:v2`);
    expect(item?.content).toContain("Reason: Numbers kept viewers.");
    expect(item?.content).toContain("Open with the number.");
    expect(item?.tags).toEqual(expect.arrayContaining(["kind:change", `person:${ctx.operator.id}`, "fn:videos"]));
    expect(item?.scopes).toEqual([["fn:videos"]]);
    expect(item?.metadata).toMatchObject({ authority: "person" });
    expect(await retainedAs(`change:skill:${made.id}:v1`)).toBeDefined();
  });

  it("an agent's version keeps the agent's retain, with no person tag", async () => {
    const made = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("Open with the question.") }] }, person(), { teamId });
    await ctx.services.skills.putAgents(companyId, made.id, [writer.id], null);
    const res = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "writing-a-hook", files: [{ path: "SKILL.md", body: skillMd("Open with the number.") }], reason: "Numbers kept viewers." }, { authorization: `Bearer ${writer.apiKey.token}` });
    expect(res.status, await res.clone().text()).toBe(201);
    const item = await retainedAs(`change:skill:${made.id}:v2`);
    expect(item?.metadata).toMatchObject({ authority: "agent", speaker: "Writer" });
    expect(item?.tags.some((tag) => tag.startsWith("person:"))).toBe(false);
  });
});

describe("a deliverable revision the person writes", () => {
  it("is retained as exemplar:<wp id>:r<n> with kind:exemplar and the type key, and its content says to copy the voice", async () => {
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Hook video" });
    const created = await ctx.request("POST", `${base()}/documents`, { ownerKind: "work_product", ownerId: workProduct.id, key: WORK_PRODUCT_DELIVERABLE_KEY, title: "Hook video", body: "An outline." });
    expect(created.status, await created.clone().text()).toBe(201);
    const doc = (await created.json()) as DocumentDetail;
    expect((await retainedAs(`exemplar:${workProduct.id}:r1`))?.content).toContain("An outline.");
    const long = `Open with the number. ${"x".repeat(3000)}`;
    const revised = await ctx.request("PUT", `${base()}/documents/${doc.id}`, { body: long, summary: "My script." });
    expect(revised.status, await revised.clone().text()).toBe(200);
    const item = await retainedAs(`exemplar:${workProduct.id}:r2`);
    expect(item?.content.split("\n")[1]).toBe("An example the person wrote of a good Script. Copy its voice and its shape. Do not copy its facts.");
    expect(item?.content).toContain("Open with the number.");
    // The body is cut at 2,000 characters.
    expect(item!.content.length).toBeLessThan(2300);
    expect(item?.tags).toEqual(expect.arrayContaining(["kind:exemplar", "type:script", "fn:videos", `wp:${workProduct.id}`, `person:${ctx.operator.id}`]));
    expect(item?.scopes).toEqual([["fn:videos"]]);
    expect(item?.metadata).toMatchObject({ authority: "person" });
  });

  it("an agent's revision is not retained as an exemplar", async () => {
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Hook video", task: { assignee: { kind: "agent", id: writer.id }, businessFunctionId: functionId } });
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    const res = await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "The agent's script.", note: "A draft." }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    await settle();
    expect(ctx.hindsight.retained(BANK).some((i) => i.documentId?.startsWith(`exemplar:${workProduct.id}`))).toBe(false);
  });
});
