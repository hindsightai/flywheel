import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentSkills, skills } from "@hindsightai/db";
import { createTestContext } from "../support/harness";
import { asAgent, boundAgent, startRun, createCompany, createBusinessFunction, createTask, hireAgent } from "../support/fixtures";

it("keeps direct discovery, files, dependencies and grants consistent through two repairs", async () => {
  const lab = await createTestContext({}, { databaseSuffix: "eligibility", runtime: "manual" });
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(
      id,
      "start-from-nothing",
      {
        name: "Research",
        want: "Help people learn.",
        variables: {},
      },
      { kind: "user", id: lab.operator.id },
    );
    const agent = made.agentIds[0]!;
    const service = lab.services.skills;
    const key = await lab.services.keys.issueForAgent(id, agent, "Audit", "standing");
    const plan = "writing-the-first-plan";
    const start = "starting-and-ending-a-task";
    const [stock] = (await lab.db.select().from(skills).where(eq(skills.teamId, made.teamId))).filter((s) => s.slug === plan);
    expect(stock).toBeDefined();
    for (let pass = 0; pass < 3; pass++) {
      if (pass) await service.giveLeadSkillsAll();
      const response = await lab.request(
        "GET",
        "/api/v1/agents/me/skills/" + plan + "?version=1&path=SKILL.md",
        undefined,
        asAgent(key.token),
      );
      expect(response.status).toBe(404);
      const grants = await lab.db.select().from(agentSkills).where(eq(agentSkills.skillId, stock!.id));
      expect(grants).toEqual([]);
      const items = (await service.listForTeamOfAgent(id, agent)).items;
      expect(items.map((i) => i.slug)).not.toContain(plan);
      expect(items.map((i) => i.slug)).not.toContain("writing-for-a-reader");
      await expect(service.readForAgent(id, agent, plan)).rejects.toThrow();
      await expect(service.readFileForAgent(id, agent, plan, "SKILL.md", 1)).rejects.toThrow();
      const prompt = await service.forAgent(id, agent, { stageSkillId: stock!.id });
      expect(prompt.map((s) => s.slug)).not.toContain(plan);
      const file = await service.readForAgent(id, agent, start);
      expect(file.file.body).toContain("## The assignment");
      expect(file.file.body).toContain(prompt.find((s) => s.slug === start)!.body);
    }
    const replacement = await hireAgent(lab, id, { name: "New lead", title: "Lead" });
    const patch = await lab.request("PATCH", "/api/v1/companies/" + id + "/teams/" + made.teamId, {
      agentIds: [agent, replacement.id],
      leadAgentId: replacement.id,
    });
    expect(patch.status, await patch.clone().text()).toBe(200);
    expect(await lab.db.select().from(agentSkills).where(eq(agentSkills.skillId, stock!.id))).toEqual([]);
    const configured = await createBusinessFunction(lab, id, { name: "Configured", slug: "configured", teamId: made.teamId });
    const task = await createTask(lab, id, {
      title: "Check schedule",
      businessFunctionId: configured.id,
      assignee: { kind: "agent", id: agent },
    });
    const run = await startRun(lab, id, agent, task.id);
    const endpoint = "/api/v1/agents/me/skills/" + plan;
    expect((await lab.request("GET", endpoint, undefined, asAgent(key.token))).status).toBe(404);
    expect((await lab.request("GET", endpoint, undefined, boundAgent(key.token, run.id))).status).toBe(200);
    await expect(service.readForAgent(id, agent, plan, 1, made.taskIds[0])).rejects.toThrow();
    const by = { kind: "user" as const, id: lab.operator.id };
    const copy = await service.fork(id, stock!.id, "our-planning", by);
    expect((await service.readForAgent(id, agent, copy.slug)).file.body).toContain("our-planning");
    const detail = await service.get(id, stock!.id, null);
    await service.write(id, stock!.id, { files: detail.files.map((file) => ({ ...file, body: file.body + "\nOur edit." })) }, by);
    expect((await service.readForAgent(id, agent, plan)).file.body).toContain("Our edit.");
    await expect(service.readForAgent(id, agent, plan, 1)).rejects.toThrow();
  } finally {
    await lab.close();
  }
}, 60000);
