import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agentSkills, businessFunctions, pipelineStages, pipelineTransitions, skills, tasks, workProducts } from "@hindsightai/db";
import { aWorkProduct, createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { functionOfTask } from "../../src/repos/function-of-task";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { runSkillsDir } from "../../src/runtime/workdir";
import { RoutineCreate } from "@hindsightai/shared";

vi.setConfig({ testTimeout: 20_000 });

/** The skills of a run. The texts are placeholders. */
let ctx: TestContext;
let companyId: string;
let agentId: string;
let teamId: string;
const instanceDir = mkdtempSync(join(tmpdir(), "flywheel-executormemory-"));

beforeAll(async () => {
  // The suite's own instance directory, so the skill files of a run never land in the home directory.
  // Legacy fixture for catalog role and stage skills provisioned on install.
  ctx = await createLegacyWorkflowContext({ instanceDir }, { runtime: "manual", databaseSuffix: "executormemory" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })).id;
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [agentId] })).id;
});
afterAll(() => ctx.close());

const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const promptOfTask = async (taskId: string) => {
  await run();
  const call = ctx.fakeAdapter.calls.filter((c) => c.env.FLYWHEEL_TASK_ID === taskId).at(-1);
  expect(call, "a run on the task").toBeDefined();
  return call!.prompt;
};

/** Plan Part A, Task A4: a harness that reads files gets each skill as a line that names its file. */
describe("the skills of a run as files", () => {
  const giveSkill = async () => {
    const skill = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: counting-a\ndescription: Use when a task asks for a count.\n---\n\n# Counting\n\nThe body of counting-a.\n" }] });
    expect(skill.status, await skill.clone().text()).toBeLessThan(300);
    const skillId = ((await skill.json()) as { id: string }).id;
    const given = await ctx.request("PUT", `/api/v1/companies/${companyId}/skills/${skillId}/agents`, { agentIds: [agentId] });
    expect(given.status, await given.clone().text()).toBeLessThan(300);
  };

  it("lists the skill by its file, writes the file for the run, and deletes the directory after the run", async () => {
    await giveSkill();
    const task = await createTask(ctx, companyId, { title: "A task", assignee: { kind: "agent", id: agentId }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    try {
      await ctx.runtime.tick();
      // The run sleeps inside the fake, so the file is read while the run is live.
      const call = await vi.waitFor(() => {
        const found = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === task.id);
        if (!found) throw new Error("no run on the task yet");
        return found;
      });
      const path = /- counting-a: Use when a task asks for a count\. Read (\S+) before you do that work\./.exec(call.prompt)?.[1];
      expect(path, call.prompt).toBeDefined();
      expect(path).toBe(join(runSkillsDir({ instanceDir, companyId, runId: call.runId }), "counting-a", "SKILL.md"));
      expect(existsSync(path!)).toBe(true);
      expect(readFileSync(path!, "utf8")).toContain("The body of counting-a.");
      expect(call.prompt).not.toContain("The body of counting-a.");
      expect(call.prompt).not.toContain("### Skill: counting-a");
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
      expect(existsSync(runSkillsDir({ instanceDir, companyId, runId: call.runId }))).toBe(false);
    } finally {
      ctx.fakeAdapter.behave({});
      await ctx.fakeAdapter.releaseAll();
    }
  });

  it("deletes the directory of a run that fails", async () => {
    await giveSkill();
    const task = await createTask(ctx, companyId, { title: "A task", assignee: { kind: "agent", id: agentId }, status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "adapter_failed" });
    try {
      await run();
      const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === task.id);
      expect(call?.prompt).toContain("- counting-a: Use when a task asks for a count.");
      expect(existsSync(runSkillsDir({ instanceDir, companyId, runId: call!.runId }))).toBe(false);
    } finally {
      ctx.fakeAdapter.behave({});
    }
  });

  it("gives the skill body in the prompt to a harness that does not read files", async () => {
    await giveSkill();
    const task = await createTask(ctx, companyId, { title: "A task", assignee: { kind: "agent", id: agentId }, status: "todo" });
    const fake = ctx.fakeAdapter as { skillFiles: boolean };
    fake.skillFiles = false;
    try {
      const prompt = await promptOfTask(task.id);
      expect(prompt).toContain("### Skill: counting-a");
      expect(prompt).toContain("The body of counting-a.");
      expect(prompt).not.toContain("Your skills are files.");
    } finally {
      fake.skillFiles = true;
    }
  });
});

/** Plan 2026-11-24, Part B, Task B3: the run of a routine's task reads the routine's skills. */
describe("the skills of a routine's task", () => {
  it("passes the routine of the task to forAgent, and lists the routine's skill", async () => {
    const skill = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: summing-a\ndescription: Use when a task asks for a sum.\n---\n\n# Summing\n\nThe body of summing-a.\n" }] });
    expect(skill.status, await skill.clone().text()).toBeLessThan(300);
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Sums", slug: "sums" });
    // A function that is still setting up skips its routines.
    await ctx.db.update(businessFunctions).set({ status: "running", planAcceptedAt: new Date() }).where(eq(businessFunctions.id, fn.id));
    const operator = { kind: "user" as const, id: ctx.operator.id };
    const { routine } = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "Daily sum", taskTitle: "Sum", agentId, businessFunctionId: fn.id, skills: ["summing-a"] }), operator);
    const spy = vi.spyOn(ctx.services.skills, "forAgent");
    try {
      const fired = await ctx.services.routines.runNow(companyId, routine.id, operator);
      expect(fired.taskId, fired.detail).not.toBeNull();
      const prompt = await promptOfTask(fired.taskId!);
      expect(spy).toHaveBeenCalledWith(companyId, agentId, expect.objectContaining({ routineId: routine.id }));
      expect(prompt).toContain("- summing-a: Use when a task asks for a sum.");
      // A task that no routine made reads no routine's skills.
      spy.mockClear();
      const plain = await createTask(ctx, companyId, { title: "A task", assignee: { kind: "agent", id: agentId }, status: "todo" });
      expect(await promptOfTask(plain.id)).not.toContain("summing-a");
      expect(spy).toHaveBeenCalledWith(companyId, agentId, expect.objectContaining({ routineId: null }));
    } finally {
      spy.mockRestore();
    }
  });
});

/**
 * The proof of the stage's skill, from the stage to the prompt. A person sets the skill of a stage with the route. The
 * run of a task of that stage lists the skill, gets its file, and names it in "Your stage". A run of another task
 * does not get it. The run reads the skill from the stage each time, so an open task gets the skill of today.
 */
describe("the skill of the stage of a task", () => {
  const operator = () => ({ kind: "user" as const, id: ctx.operator.id });
  const aTeamSkill = async (functionTeamId: string, slug: string) => {
    const made = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: Open this when you do ${slug}.\n---\n\n# ${slug}\n\nThe method.\n` }], teamId: functionTeamId });
    expect(made.status, await made.clone().text()).toBeLessThan(300);
    return ((await made.json()) as { id: string }).id;
  };

  it("reaches the run of a task of that stage, with its file, and follows a change of the stage", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch", variables: {}, harness: { kind: "fake", model: null } }, operator());
    const lead = made.agentIds[0]!;
    const type = (await functionOfTask(ctx.db, companyId, (await ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId)).limit(1))[0]!.id))!.deliverables[0]!;
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: type.id, title: "Mem0", fields: { competitor: "Mem0", "what-changed": "Pricing" } });
    const stageId = workProduct.stageId!;
    const setSkill = async (skillId: string) => {
      const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/pipelines/${made.pipelineId}/stages/${stageId}`, { skillId });
      expect(res.status, await res.clone().text()).toBe(200);
    };
    const first = await aTeamSkill(made.teamId, "watching-a-source");
    await setSkill(first);
    const inStage = await createTask(ctx, companyId, { title: "Watch Mem0", workProductId: workProduct.id, assignee: { kind: "agent", id: lead }, status: "todo" });
    const spy = vi.spyOn(ctx.services.skills, "forAgent");
    try {
      // The run sleeps inside the fake, so the test reads the file while the adapter has the run.
      ctx.fakeAdapter.behave({ sleepMs: 60_000 });
      await ctx.runtime.tick();
      const live = await vi.waitFor(() => {
        const found = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === inStage.id);
        if (!found) throw new Error("no run on the task yet");
        return found;
      });
      const prompt = live.prompt;
      const listed = /^- watching-a-source: Open this when you do watching-a-source\. Read (\S+) before you do that work\.$/m.exec(prompt);
      expect(listed, "the skill is 1 line of the skills section").not.toBeNull();
      expect(prompt).toContain("## Your stage");
      expect(prompt).toContain(`- Skill of this stage: watching-a-source. File: ${listed![1]}`);
      const skillsDir = runSkillsDir({ instanceDir, companyId, runId: live.runId });
      expect(listed![1]).toBe(join(skillsDir, "watching-a-source", "SKILL.md"));
      expect(readFileSync(listed![1]!, "utf8")).toContain("# watching-a-source\n\nThe method.");
      // The run ends, and the executor deletes the skill files of the run.
      ctx.fakeAdapter.behave({});
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
      expect(existsSync(skillsDir)).toBe(false);
      expect(spy).toHaveBeenCalledWith(companyId, lead, expect.objectContaining({ stageSkillId: first }));

      // A task with no stage gets no stage skill.
      spy.mockClear();
      const plain = await createTask(ctx, companyId, { title: "A task", assignee: { kind: "agent", id: lead }, status: "todo" });
      expect(await promptOfTask(plain.id)).not.toContain("watching-a-source");
      expect(spy.mock.calls.map((call) => call[2]?.stageSkillId)).toContain(null);

      // The person changes the skill of the stage. The open task gets the new skill on its next run.
      const second = await aTeamSkill(made.teamId, "reading-a-changelog");
      await setSkill(second);
      const comment = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${inStage.id}/comments`, { body: "Go on." });
      expect(comment.status, await comment.clone().text()).toBeLessThan(300);
      const next = await promptOfTask(inStage.id);
      expect(next).toContain("- Skill of this stage: reading-a-changelog.");
      expect(next).not.toContain("watching-a-source");
      expect(spy).toHaveBeenCalledWith(companyId, lead, expect.objectContaining({ stageSkillId: second }));
    } finally {
      spy.mockRestore();
      ctx.fakeAdapter.behave({});
      await ctx.fakeAdapter.releaseAll();
    }
  });
});

/**
 * Plan 2026-12-01, task 1.5: the agent who finishes a stage writes the task of the next stage. Its run holds the skill
 * of that stage as a file, and the next stage in "The work product" gives the path of the file.
 */
describe("the skill of the next stage", () => {
  const operator = () => ({ kind: "user" as const, id: ctx.operator.id });
  const SCRIPT = "writing-and-reviewing-a-video-script";

  /** The YouTube entry, a video in its Fact sheet stage, and the lead as the owner of every stage, so it runs each task. */
  const aVideo = async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Channel", variables: { team_name: "Media Network" }, harness: { kind: "fake", model: null } }, operator());
    const lead = made.agentIds[0]!;
    await ctx.db.update(pipelineStages).set({ ownerAgentId: lead }).where(eq(pipelineStages.pipelineId, made.pipelineId));
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId));
    const stage = (key: string) => stages.find((one) => one.key === key)!;
    const type = (await functionOfTask(ctx.db, companyId, (await ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId)).limit(1))[0]!.id))!.deliverables[0]!;
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: type.id, title: "Why owls turn their heads", fields: { title: "Why owls turn their heads", "duration-seconds": 40, resolution: "1080x1920", topic: "owls" } });
    expect(workProduct.stageId).toBe(stage("fact-sheet").id);
    // The task of the first stage. Its owner, the lead, runs it.
    expect(task).toMatchObject({ assignee: { kind: "agent", id: lead } });
    return { made, lead, stage, workProduct, task: task! };
  };

  /** The prompt of a run on the task, while the run is live, so the test reads the skill files of the run. */
  const liveRun = async (taskId: string, read: (call: { prompt: string; runId: string }) => void) => {
    const execute = ctx.fakeAdapter.execute.bind(ctx.fakeAdapter);
    let inspected = false;
    const failures: unknown[] = [];
    const observer = vi.spyOn(ctx.fakeAdapter, "execute").mockImplementation((call) => {
      if (call.env.FLYWHEEL_TASK_ID === taskId) {
        inspected = true;
        try {
          read(call);
        } catch (error) {
          // Surface the assertion in the test. The executor handles exceptions from adapters as run failures.
          failures.push(error);
        }
      }
      return execute(call);
    });
    try {
      await run();
      expect(inspected, "the adapter received the task").toBe(true);
      if (failures.length) throw failures[0];
    } finally {
      observer.mockRestore();
    }
  };

  it("gives a run in the Fact sheet stage the Script stage skill as a file, and the prompt gives its path", async () => {
    const { lead, stage, task } = await aVideo();
    const spy = vi.spyOn(ctx.services.skills, "forAgent");
    try {
      await liveRun(task.id, ({ prompt, runId }) => {
        const path = join(runSkillsDir({ instanceDir, companyId, runId }), SCRIPT, "SKILL.md");
        // The skills section lists the file, as it lists each skill of the run.
        const listed = prompt.split("\n").find((line) => line.startsWith(`- ${SCRIPT}: `));
        expect(listed?.endsWith(` Read ${path} before you do that work.`), prompt).toBe(true);
        expect(prompt).toContain(`- Skill of "Script": ${SCRIPT}. File: ${path}`);
        expect(readFileSync(path, "utf8")).toContain(`name: ${SCRIPT}`);
      });
      expect(spy).toHaveBeenCalledWith(companyId, lead, expect.objectContaining({ nextStageSkillIds: [stage("script").skillId] }));
    } finally {
      spy.mockRestore();
    }
  });

  it("gives a run that chooses between 2 next stages the skill of each, each with its path", async () => {
    const { made, lead, stage, task } = await aVideo();
    // Fact sheet goes on to Script or to Build, so its owner chooses.
    await ctx.db.insert(pipelineTransitions).values({ companyId, pipelineId: made.pipelineId, fromStageId: stage("fact-sheet").id, toStageId: stage("build").id });
    const BUILD = "designing-and-animating-a-video";
    const spy = vi.spyOn(ctx.services.skills, "forAgent");
    try {
      await liveRun(task.id, ({ prompt, runId }) => {
        const dir = runSkillsDir({ instanceDir, companyId, runId });
        expect(prompt).toContain("chooses the next stage: Script or Build.");
        expect(prompt).toContain(`- Skill of "Script": ${SCRIPT}. File: ${join(dir, SCRIPT, "SKILL.md")}`);
        expect(prompt).toContain(`- Skill of "Build": ${BUILD}. File: ${join(dir, BUILD, "SKILL.md")}`);
        expect(readFileSync(join(dir, BUILD, "SKILL.md"), "utf8")).toContain(`name: ${BUILD}`);
      });
      expect(spy).toHaveBeenCalledWith(companyId, lead, expect.objectContaining({ nextStageSkillIds: [stage("script").skillId, stage("build").skillId] }));
    } finally {
      spy.mockRestore();
    }
  });

  it("gives no skill of a next stage to a run whose done waits for another open task", async () => {
    const { lead, workProduct, task } = await aVideo();
    // A second open task of the video, for 1 more check. The done of the first task waits for it, so the first does not write the next task.
    await createTask(ctx, companyId, { title: "Check the owl claims", workProductId: workProduct.id, status: "todo" });
    const spy = vi.spyOn(ctx.services.skills, "forAgent");
    try {
      await liveRun(task.id, ({ prompt }) => {
        expect(prompt).toContain("so it does not move. Done on the last open task moves it.");
        expect(prompt).not.toContain(SCRIPT);
      });
      expect(spy).toHaveBeenCalledWith(companyId, lead, expect.objectContaining({ nextStageSkillIds: [] }));
    } finally {
      spy.mockRestore();
    }
  });

  it("gives a run in the last stage no skill of a next stage", async () => {
    const { lead, stage, workProduct, task } = await aVideo();
    // The video is in Upload, and the task is of that stage.
    await ctx.db.update(workProducts).set({ stageId: stage("upload").id }).where(eq(workProducts.id, workProduct.id));
    await ctx.db.update(tasks).set({ workProductStageId: stage("upload").id }).where(eq(tasks.id, task.id));
    const spy = vi.spyOn(ctx.services.skills, "forAgent");
    try {
      await liveRun(task.id, ({ prompt }) => {
        expect(prompt).toContain("- Skill of this stage: uploading-a-video.");
        for (const slug of [SCRIPT, "researching-a-video-topic", "designing-and-animating-a-video"]) expect(prompt, slug).not.toContain(slug);
      });
      expect(spy).toHaveBeenCalledWith(companyId, lead, expect.objectContaining({ nextStageSkillIds: [] }));
    } finally {
      spy.mockRestore();
    }
  });

  it("gives the team's edited copy of the next stage's skill", async () => {
    const { stage, task } = await aVideo();
    const skillId = stage("script").skillId!;
    // The stage holds the team's copy of the shipped skill.
    const [copy] = await ctx.db.select().from(skills).where(eq(skills.id, skillId));
    expect(copy).toMatchObject({ slug: SCRIPT, teamId: expect.any(String) });
    // No role holds it. The run gets it because its stage comes next.
    expect(await ctx.db.select().from(agentSkills).where(eq(agentSkills.skillId, skillId))).toEqual([]);
    const [shipped] = await ctx.services.skills.filesAt(companyId, skillId, 1);
    expect(shipped!.body).not.toContain("Our channel writes the hook last.");
    const edited = await ctx.request("PUT", `/api/v1/companies/${companyId}/skills/${skillId}`, { files: [{ path: "SKILL.md", body: `${shipped!.body.trimEnd()}\n\nOur channel writes the hook last.\n` }] });
    expect(edited.status, await edited.clone().text()).toBe(200);
    await liveRun(task.id, ({ runId }) => {
      expect(readFileSync(join(runSkillsDir({ instanceDir, companyId, runId }), SCRIPT, "SKILL.md"), "utf8")).toContain("Our channel writes the hook last.");
    });
  });
});
