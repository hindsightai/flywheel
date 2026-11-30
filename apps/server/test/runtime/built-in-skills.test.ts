import { builtInOf, shippedSkills } from "@hindsight-os/skills-catalog";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "builtinskills" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

/** An agent that a person hires by hand has no team and no skill of an entry. It still gets the built-in skills. */
describe("the prompt of an agent that a person hired by hand", () => {
  it("lists each built-in skill with its file", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    await createTask(ctx, companyId, { title: "Write the page", assignee: { kind: "agent", id: agent.id } });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const prompt = ctx.fakeAdapter.calls[0]?.prompt ?? "";
    // The agent has no team, so no function of its team tests. The testing skill stays out.
    const listed = builtInOf(shippedSkills).filter((entry) => entry.frontmatter.always !== true && entry.slug !== "testing-two-values-of-a-choice");
    expect(prompt).not.toContain("- testing-two-values-of-a-choice: ");
    expect(listed.length).toBeGreaterThan(0);
    for (const skill of listed) expect(prompt, skill.slug).toContain(`- ${skill.slug}: `);
    expect(prompt).toContain("### Skill: writing-for-a-reader");
    expect(prompt).toContain("Write the way you talk to a colleague across a table.");
    expect(prompt).not.toContain("- writing-for-a-reader: ");
    expect(ctx.fakeAdapter.calls[0]?.systemPrompt ?? "").not.toContain("Simplified Technical English");
  });
});
