import { eq } from "drizzle-orm";
import { lessonInputs, lessonSets, newId } from "@hindsight-os/db";
import { createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import type { LessonTarget } from "../../src/services/lessons";

/**
 * The lessons of a skill or an agent. A set is proposed, then active. One set is active at a time. The lesson texts
 * here are placeholders. They say nothing about how to do any work.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let skill: LessonTarget;
let agent: LessonTarget;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "lessonsservice" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: doing-a-thing\ndescription: x\n---\n\n# Body\n" }] });
  skill = { skillId: ((await res.json()) as { id: string }).id };
  agent = { agentId: ((await hireAgent(ctx, companyId, { name: "Writer" })) as { id: string }).id };
});
afterAll(() => ctx.close());

const lessons = () => ctx.services.lessons;
const texts = async (target: LessonTarget) => (await lessons().activeFor(companyId, target)).map((row) => row.text);
const one = (text: string) => ({ text, authority: "agent" as const });

describe("activeFor, propose and activate", () => {
  it("returns nothing for a skill with no set, and nothing for a proposed set", async () => {
    expect(await texts(skill)).toEqual([]);
    await lessons().propose(companyId, skill, [one("Lesson A")], "three inputs");
    expect(await texts(skill)).toEqual([]);
  });

  it("returns the lessons of the active set in order, and only that set", async () => {
    const first = await lessons().propose(companyId, skill, [one("Lesson A"), one("Lesson B")], "three inputs");
    await lessons().activate(companyId, first.setId);
    expect(await texts(skill)).toEqual(["Lesson A", "Lesson B"]);
    const second = await lessons().propose(companyId, skill, [one("Lesson C")], "three more inputs");
    expect(second.versionNumber).toBe(2);
    await lessons().activate(companyId, second.setId);
    expect(await texts(skill)).toEqual(["Lesson C"]);
    const statuses = await ctx.db.select({ n: lessonSets.versionNumber, status: lessonSets.status }).from(lessonSets).where(eq(lessonSets.skillId, (skill as { skillId: string }).skillId));
    expect(statuses.sort((a, b) => a.n - b.n)).toEqual([
      { n: 1, status: "inactive" },
      { n: 2, status: "active" },
    ]);
  });

  it("keeps the lessons of an agent apart from the lessons of a skill", async () => {
    const set = await lessons().propose(companyId, agent, [one("Lesson of the agent")], "inputs");
    await lessons().activate(companyId, set.setId);
    expect(await texts(agent)).toEqual(["Lesson of the agent"]);
    expect(await texts(skill)).toEqual([]);
  });

  it("refuses to activate a set twice, and an unknown set", async () => {
    const set = await lessons().propose(companyId, skill, [one("Lesson A")], "inputs");
    await lessons().activate(companyId, set.setId);
    await expect(lessons().activate(companyId, set.setId)).rejects.toMatchObject({ status: 409 });
    await expect(lessons().activate(companyId, newId())).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a skill of another organization", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    await expect(lessons().propose(other, skill, [one("Lesson A")], "inputs")).rejects.toMatchObject({ status: 404 });
  });
});

describe("a merge", () => {
  it("gets a new key that holds the keys it replaced, with their counts and sources", async () => {
    const inputs = [newId(), newId()];
    await ctx.db.insert(lessonInputs).values(inputs.map((id, i) => ({ id, companyId, teamId, ...skill, kind: "note" as const, authority: "person" as const, sourceRef: `note:${i}`, text: `Input ${i}` })));
    const set = await lessons().propose(companyId, skill, [{ ...one("Lesson A"), timesMissed: 1, sourceInputIds: [inputs[0]!] }, { ...one("Lesson B"), timesRepeated: 2, sourceInputIds: [inputs[1]!] }], "inputs");
    await lessons().activate(companyId, set.setId);
    const rowOf = async (text: string) => (await lessons().activeFor(companyId, skill)).find((row) => row.text === text)!;
    const a = await rowOf("Lesson A");
    const b = await rowOf("Lesson B");
    const merged = await lessons().propose(companyId, skill, [{ ...one("Lesson A and B"), replacesKeys: [a.lessonKey!, b.lessonKey!] }], "merge");
    await lessons().activate(companyId, merged.setId);
    const row = await rowOf("Lesson A and B");
    expect(row.lessonKey).toBe(row.id);
    expect(row.replacedKeys).toEqual([a.id, b.id]);
    expect(row).toMatchObject({ timesMissed: 1, timesRepeated: 2 });
    expect([...row.sourceInputIds].sort()).toEqual([...inputs].sort());
  });
});
