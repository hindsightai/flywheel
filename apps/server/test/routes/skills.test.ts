import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { skillTestRuns, skillVersions, tasks } from "@hindsightai/db";
import type { AgentSkillList, CatalogEntry, Skill, SkillDetail, SkillSource, SkillTestRun, SkillVersionCompare } from "@hindsightai/shared";
import type { CatalogSkill } from "@hindsightai/skills-catalog";
import { createSkillGit, type GitRunner } from "../../src/services/skill-git";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** Two shipped skills the test controls: one that requires the other, so install-with-requirements is provable. */
const SHIPPED: CatalogSkill[] = [
  {
    slug: "starting-and-ending-a-task",
    frontmatter: { name: "starting-and-ending-a-task", description: "How work is done here.", version: "1", inputs: [], outputs: [], tags: ["doctrine"], requires: [] },
    files: [{ path: "SKILL.md", body: "---\nname: starting-and-ending-a-task\ndescription: How work is done here.\nversion: 1\ntags: [doctrine]\n---\n\n# Operating principles\n\nFinish what you start.\n" }],
  },
  {
    slug: "asking-for-and-doing-a-review",
    frontmatter: { name: "asking-for-and-doing-a-review", description: "How a review is done.", version: "2", inputs: [], outputs: [], tags: ["doctrine"], requires: ["starting-and-ending-a-task"] },
    files: [
      { path: "SKILL.md", body: "---\nname: asking-for-and-doing-a-review\ndescription: How a review is done.\nversion: 2\nrequires: [starting-and-ending-a-task]\n---\n\n# Review protocol\n\nRead the description first.\n" },
      { path: "references/checklist.md", body: "- does it do what the task asked" },
    ],
  },
];
/** What a test can swap in to prove an update is noticed: the same skill, one version on. */
let catalogVersion = "2";
let principlesVersion = "1";
/** A skill one solution ships, which a team gets when the solution is picked. */
const SOLUTION_SKILL: CatalogSkill = {
  slug: "channel-craft",
  frontmatter: { name: "channel-craft", description: "How the channel's videos are made.", version: "1", inputs: [], outputs: [], tags: [], requires: [] },
  files: [{ path: "SKILL.md", body: "---\nname: channel-craft\ndescription: How the channel's videos are made.\nversion: 1\n---\n\n# Channel craft\n\nDraw a subject.\n" }],
};
let solutionVersion = "1";
const solutionCatalog = () => [bump(SOLUTION_SKILL, solutionVersion)];
/** When true, the shipped starting-and-ending-a-task has a SKILL.md with no frontmatter, so its update fails. */
let principlesBroken = false;
const bump = (entry: CatalogSkill, version: string): CatalogSkill => ({ ...entry, frontmatter: { ...entry.frontmatter, version }, files: entry.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: file.body.replace(/version: \d+/, `version: ${version}`) } : file)) });
const catalog = () => SHIPPED.map((entry) => (entry.slug === "asking-for-and-doing-a-review" ? bump(entry, catalogVersion) : entry.slug === "starting-and-ending-a-task" ? broken(bump(entry, principlesVersion)) : entry));
function broken(entry: CatalogSkill): CatalogSkill {
  return principlesBroken ? { ...entry, files: [{ path: "SKILL.md", body: "No frontmatter here." }] } : entry;
}

/** A git that "clones" by writing a skills directory into the checkout. The secret it was handed is recorded, never used. */
function fakeGit(rootDir: string) {
  const calls: { args: string[]; credential: string | null | undefined }[] = [];
  const runner: GitRunner = {
    async run(args, options) {
      calls.push({ args, credential: options.credential });
      const { mkdirSync, writeFileSync, existsSync } = await import("node:fs");
      const { join } = await import("node:path");
      if (args[0] === "rev-parse" && args[1] === "--is-inside-work-tree") {
        if (!existsSync(join(options.cwd, ".git"))) throw new Error("fatal: not a git repository");
        return { stdout: "true\n", stderr: "" };
      }
      if (args[0] === "clone") {
        const dir = args.at(-1) as string;
        if (args.includes("https://example.invalid/broken.git")) throw new Error("fatal: could not read from remote repository");
        mkdirSync(join(dir, ".git"), { recursive: true });
        mkdirSync(join(dir, "team", "answering-a-chat-message"), { recursive: true });
        writeFileSync(join(dir, "team", "answering-a-chat-message", "SKILL.md"), "---\nname: answering-a-chat-message\ndescription: How to behave in channels.\nversion: 1\n---\n\n# Channels\n\nShort answers.\n");
      }
      if (args[0] === "rev-parse" && args[1] === "HEAD") return { stdout: "deadbeef\n", stderr: "" };
      if (args[0] === "ls-remote") return { stdout: "a\trefs/heads/main\nb\trefs/heads/next\n", stderr: "" };
      return { stdout: "", stderr: "" };
    },
  };
  return { git: createSkillGit({ git: runner, rootDir }), calls };
}

let ctx: TestContext;
let companyId: string;
let gitCalls: { args: string[]; credential: string | null | undefined }[];
beforeAll(async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const fake = fakeGit(mkdtempSync(join(tmpdir(), "flywheel-skill-sources-")));
  gitCalls = fake.calls;
  ctx = await createTestContext({}, { runtime: "manual", skillGit: fake.git, skillCatalog: catalog, skillSolutionCatalog: solutionCatalog });
});
beforeEach(async () => {
  await ctx.reset();
  catalogVersion = "2";
  principlesVersion = "1";
  solutionVersion = "1";
  principlesBroken = false;
  gitCalls.length = 0;
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const skillMd = (name: string, body = "# Body\n\nDo it.", extra = "") => `---\nname: ${name}\ndescription: What ${name} is for.\n${extra}---\n\n${body}\n`;
const write = (name: string, extra: Record<string, unknown> = {}) => json<SkillDetail>("POST", "/skills", { files: [{ path: "SKILL.md", body: skillMd(name) }], ...extra });

describe("writing a skill", () => {
  it("takes its name and description from the frontmatter, and writes version 1", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    expect(skill).toMatchObject({ slug: "asking-for-and-doing-a-review", name: "asking-for-and-doing-a-review", description: "What asking-for-and-doing-a-review is for.", origin: "authored", currentVersion: 1, agentCount: 0 });
    expect(skill.versions.map((version) => version.versionNumber)).toEqual([1]);
    expect(skill.files[0]?.path).toBe("SKILL.md");
  });

  /** The validator is the specification: every refusal names its field, and none is a stack trace. */
  it("refuses a bad frontmatter by field", async () => {
    const res = await ctx.request("POST", `${base()}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: Review Protocol\ndescription: x\n---\n\n# x\n" }] });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { message: string; details?: { field?: string } } };
    expect(body.error.message).toMatch(/lower-case words joined by dashes/);
    expect(body.error.details?.field).toBe("SKILL.md.name");
  });

  it("refuses files with no SKILL.md, a duplicate path, or a path that escapes the skill", async () => {
    expect((await ctx.request("POST", `${base()}/skills`, { files: [{ path: "notes.md", body: "x" }] })).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/skills`, { files: [{ path: "SKILL.md", body: skillMd("a-b") }, { path: "SKILL.md", body: "again" }] })).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/skills`, { files: [{ path: "SKILL.md", body: skillMd("a-b") }, { path: "../escape.md", body: "x" }] })).status).toBe(400);
  });

  it("refuses a second skill with the same name", async () => {
    await write("asking-for-and-doing-a-review");
    expect((await ctx.request("POST", `${base()}/skills`, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review") }] })).status).toBe(409);
  });

  it("writes a new version on every edit, and puts an old one back as a newer one", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const edited = await json<SkillDetail>("PUT", `/skills/${skill.id}`, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", "# Changed") }], summary: "Tightened it" });
    expect(edited.currentVersion).toBe(2);
    expect(edited.files[0]?.body).toContain("# Changed");
    const reset = await json<SkillDetail>("POST", `/skills/${skill.id}/versions/1/reset`);
    expect(reset.currentVersion).toBe(3);
    expect(reset.files[0]?.body).toContain("Do it.");
    expect((await json<{ items: { path: string; body: string }[] }>("GET", `/skills/${skill.id}/versions/2/files`)).items[0]?.body).toContain("# Changed");
  });

  it("goes back to a version with a new version by the person, whose summary gives the version", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    await json<SkillDetail>("PUT", `/skills/${skill.id}`, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", "# Changed") }, { path: "notes.md", body: "A note." }] });
    const back = await json<SkillDetail>("POST", `/skills/${skill.id}/versions/1/reset`);
    expect(back.currentVersion).toBe(3);
    expect(back.files).toEqual([{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review") }]);
    expect(back.versions[0]).toMatchObject({ versionNumber: 3, summary: "Reset to version 1", author: { kind: "user", id: ctx.operator.id } });
    const [newest] = await ctx.db.select().from(skillVersions).where(and(eq(skillVersions.skillId, skill.id), eq(skillVersions.versionNumber, 3)));
    expect(newest).toMatchObject({ taskId: null });
  });

  it("refuses to go back to the current version, to a version that does not exist, and in another organization", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    await json<SkillDetail>("PUT", `/skills/${skill.id}`, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", "# Changed") }] });
    const current = await ctx.request("POST", `${base()}/skills/${skill.id}/versions/2/reset`);
    expect(current.status).toBe(409);
    expect(((await current.json()) as { error: { message: string } }).error.message).toBe("Version 2 is the current version. Give an earlier version.");
    expect((await ctx.request("POST", `${base()}/skills/${skill.id}/versions/3/reset`)).status).toBe(404);
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("POST", `/api/v1/companies/${other}/skills/${skill.id}/versions/1/reset`)).status).toBe(404);
    expect((await json<SkillDetail>("GET", `/skills/${skill.id}`)).currentVersion).toBe(2);
  });

  it("compares the SKILL.md of 2 versions part by part", async () => {
    const skill = await write("asking-for-and-doing-a-review", {});
    await json<SkillDetail>("PUT", `/skills/${skill.id}`, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", "# Body\n\nDo it well.\n\n## Two\n\nText two.") }] });
    await json<SkillDetail>("PUT", `/skills/${skill.id}`, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", "## Two\n\nText two.\n\n## Three\n\nText three.") }] });
    const compare = (n: number, against: number, company = companyId) => ctx.request("GET", `/api/v1/companies/${company}/skills/${skill.id}/versions/${n}/compare?against=${against}`);
    expect(await (await compare(2, 1)).json()).toEqual({
      skillId: skill.id,
      versionNumber: 2,
      against: 1,
      parts: [
        { heading: "Body", status: "changed", before: "# Body\n\nDo it.", after: "# Body\n\nDo it well." },
        { heading: "Two", status: "added", before: null, after: "## Two\n\nText two." },
      ],
    });
    expect(((await (await compare(3, 2)).json()) as SkillVersionCompare).parts).toEqual([
      { heading: "Body", status: "removed", before: "# Body\n\nDo it well.", after: null },
      { heading: "Two", status: "same", before: "## Two\n\nText two.", after: "## Two\n\nText two." },
      { heading: "Three", status: "added", before: null, after: "## Three\n\nText three." },
    ]);
    expect((await compare(3, 4)).status).toBe(404);
    expect((await compare(4, 3)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/skills/${skill.id}/versions/3/compare`)).status).toBe(400);
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await compare(2, 1, other)).status).toBe(404);
  });

  /** A rename changes the address every prompt knows the skill by; an edit must not do it by accident. */
  it("refuses an edit whose frontmatter renames the skill, and renames through rename", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    expect((await ctx.request("PUT", `${base()}/skills/${skill.id}`, { files: [{ path: "SKILL.md", body: skillMd("something-else") }] })).status).toBe(400);
    const renamed = await json<SkillDetail>("POST", `/skills/${skill.id}/rename`, { slug: "review-rules" });
    expect(renamed.slug).toBe("review-rules");
    expect(renamed.files[0]?.body).toContain("name: review-rules");
    expect(renamed.versions[0]?.summary).toBe("Renamed from asking-for-and-doing-a-review");
  });

  it("forks into an authored copy under a new name, and says beforehand whether the name is free", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    expect(await json<{ ok: boolean }>("GET", "/skills/fork-precheck?slug=asking-for-and-doing-a-review")).toMatchObject({ ok: false });
    expect(await json<{ ok: boolean }>("GET", "/skills/fork-precheck?slug=my-review")).toMatchObject({ ok: true });
    const fork = await json<SkillDetail>("POST", `/skills/${skill.id}/fork`, { slug: "my-review" });
    expect(fork).toMatchObject({ slug: "my-review", origin: "authored" });
    expect(fork.id).not.toBe(skill.id);
  });
});

describe("who has it", () => {
  it("takes the whole set of agents, and the card counts them", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const a = (await hireAgent(ctx, companyId, { role: "engineer", name: "Ann" })) as { id: string };
    const b = (await hireAgent(ctx, companyId, { role: "engineer", name: "Bob", slug: "bob" })) as { id: string };
    const given = await json<SkillDetail>("PUT", `/skills/${skill.id}/agents`, { agentIds: [a.id, b.id] });
    expect(given.agentCount).toBe(2);
    expect((await json<SkillDetail>("PUT", `/skills/${skill.id}/agents`, { agentIds: [a.id] })).agentIds).toEqual([a.id]);
    expect((await json<AgentSkillList>("GET", `/agents/${a.id}/skills`)).items.map((item) => item.slug)).toEqual(["asking-for-and-doing-a-review"]);
    expect((await json<AgentSkillList>("GET", `/agents/${b.id}/skills`)).items).toEqual([]);
    expect((await json<{ items: { slug: string; agentIds: string[] }[] }>("GET", "/skills/audit")).items).toEqual([{ skillId: skill.id, slug: "asking-for-and-doing-a-review", agentIds: [a.id] }]);
  });

  /** The agent page lists what each run reads: the skills given, and the skills they need. */
  it("gives and takes one skill from the agent's side, and names the skills a given one needs", async () => {
    const rules = await json<SkillDetail>("POST", "/skills", { files: [{ path: "SKILL.md", body: skillMd("house-rules") }] });
    const review = await json<SkillDetail>("POST", "/skills", { files: [{ path: "SKILL.md", body: skillMd("checking-work", "# Body\n\nDo it.", "requires: [house-rules]\n") }] });
    const a = (await hireAgent(ctx, companyId, { role: "engineer", name: "Ann" })) as { id: string };
    const res = await ctx.request("PUT", `${base()}/agents/${a.id}/skills/${review.id}`);
    expect(res.status, await res.clone().text()).toBe(200);
    const given = (await res.json()) as AgentSkillList;
    expect(given.items.map((item) => item.slug)).toEqual(["checking-work"]);
    expect(given.required.map((entry) => [entry.skill.id, entry.requiredBy])).toEqual([[rules.id, ["checking-work"]]]);
    // Giving it twice changes nothing.
    expect((await json<AgentSkillList>("PUT", `/agents/${a.id}/skills/${review.id}`)).items).toHaveLength(1);
    // A needed skill given too is a given skill, not a needed one.
    expect((await json<AgentSkillList>("PUT", `/agents/${a.id}/skills/${rules.id}`)).required).toEqual([]);
    const taken = await json<AgentSkillList>("DELETE", `/agents/${a.id}/skills/${review.id}`);
    expect(taken.items.map((item) => item.slug)).toEqual(["house-rules"]);
    expect((await ctx.request("PUT", `${base()}/agents/${review.id}/skills/${review.id}`)).status).toBe(404);
  });

  it("refuses an agent from another company", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const other = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    const theirs = (await hireAgent(ctx, other, { role: "engineer", name: "Theirs" })) as { id: string };
    expect((await ctx.request("PUT", `${base()}/skills/${skill.id}/agents`, { agentIds: [theirs.id] })).status).toBe(404);
  });

  /**
   * The join that makes a skill a skill: the agent's next run carries it in its prompt, requirements first.
   *
   * Everything else in this file is bookkeeping. Without this the company's doctrine is a page nobody reads.
   */
  it("puts the skill, and what it requires, into the agent's prompt on its next run", async () => {
    await write("starting-and-ending-a-task");
    const review = await json<SkillDetail>("POST", "/skills", { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", "# Review\n\nRead the description first.", "requires: [starting-and-ending-a-task]\n") }] });
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `${base()}/skills/${review.id}/agents`, { agentIds: [agent.id] });
    await createTask(ctx, companyId, { title: "Review the draft", assignee: { kind: "agent", id: agent.id } });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const prompt = ctx.fakeAdapter.calls[0]?.prompt ?? "";
    // The fake reads skill files, so each skill is one line that names its file. The body is in the file.
    expect(prompt).toContain("## Skills");
    expect(prompt).toContain("- asking-for-and-doing-a-review: What asking-for-and-doing-a-review is for. Read ");
    // The requirement is there too, and before the skill that needs it.
    expect(prompt).toContain("- starting-and-ending-a-task: What starting-and-ending-a-task is for. Read ");
    expect(prompt.indexOf("- starting-and-ending-a-task:")).toBeLessThan(prompt.indexOf("- asking-for-and-doing-a-review:"));
  });

  it("leaves a skill that is turned off out of the prompt", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `${base()}/skills/${skill.id}/agents`, { agentIds: [agent.id] });
    await ctx.request("PATCH", `${base()}/skills/${skill.id}`, { enabled: false });
    await createTask(ctx, companyId, { title: "Work", assignee: { kind: "agent", id: agent.id } });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    expect(ctx.fakeAdapter.calls[0]?.prompt ?? "").not.toContain("- asking-for-and-doing-a-review:");
  });
});

describe("the catalog", () => {
  it("lists what the product ships, marked installed or not", async () => {
    const before = await json<{ items: CatalogEntry[] }>("GET", "/skills/catalog");
    expect(before.items.map((item) => [item.slug, item.installed])).toEqual([["starting-and-ending-a-task", false], ["asking-for-and-doing-a-review", false]]);
    await json<SkillDetail>("POST", "/skills/install", { slug: "starting-and-ending-a-task" });
    const after = await json<{ items: CatalogEntry[] }>("GET", "/skills/catalog");
    expect(after.items.find((item) => item.slug === "starting-and-ending-a-task")?.installed).toBe(true);
  });

  it("previews an entry's files before installing", async () => {
    const preview = await json<{ entry: CatalogEntry; files: { path: string }[] }>("GET", "/skills/catalog/asking-for-and-doing-a-review");
    expect(preview.entry.requires).toEqual(["starting-and-ending-a-task"]);
    expect(preview.files.map((file) => file.path)).toEqual(["SKILL.md", "references/checklist.md"]);
  });

  /** A skill that needs another and arrives alone is a prompt with a hole in it. */
  it("installs what an entry requires along with it, and gives it to the agents named", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const installed = await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review", agentIds: [agent.id] });
    expect(installed).toMatchObject({ slug: "asking-for-and-doing-a-review", origin: "catalog", agentCount: 1 });
    expect((await json<{ items: Skill[] }>("GET", "/skills")).items.map((item) => item.slug)).toEqual(["asking-for-and-doing-a-review", "starting-and-ending-a-task"]);
  });

  it("installs the whole catalog in one call, and does not duplicate what is there", async () => {
    await json<SkillDetail>("POST", "/skills/install", { slug: "starting-and-ending-a-task" });
    const all = await json<{ items: Skill[] }>("POST", "/skills/install-catalog");
    expect(all.items.map((item) => item.slug)).toEqual(["asking-for-and-doing-a-review", "starting-and-ending-a-task"]);
    expect(all.items.find((item) => item.slug === "starting-and-ending-a-task")?.currentVersion).toBe(1);
  });

  /** An update is a different declared version upstream, and installing it is a new version with the agents kept. */
  it("notices when the catalog has moved on, and brings the skill up to it without losing its agents", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const installed = await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review", agentIds: [agent.id] });
    expect(installed.updateAvailable).toBe(false);
    catalogVersion = "3";
    expect((await json<SkillDetail>("GET", `/skills/${installed.id}`)).updateAvailable).toBe(true);
    expect((await json<{ items: CatalogEntry[] }>("GET", "/skills/catalog")).items.find((item) => item.slug === "asking-for-and-doing-a-review")?.updateAvailable).toBe(true);
    const updated = await json<SkillDetail>("POST", `/skills/${installed.id}/install-update`);
    expect(updated).toMatchObject({ currentVersion: 2, declaredVersion: "3", updateAvailable: false, agentCount: 1 });
  });

  /** A fork is this company's to edit; an update to the entry it came from must not overwrite it. */
  it("refuses to install over a skill written here, and refuses to update one", async () => {
    const mine = await write("asking-for-and-doing-a-review");
    expect((await ctx.request("POST", `${base()}/skills/install`, { slug: "asking-for-and-doing-a-review" })).status).toBe(409);
    expect((await ctx.request("POST", `${base()}/skills/${mine.id}/install-update`)).status).toBe(409);
  });
});

describe("a skill changed here", () => {
  const edit = (id: string, body: string) => json<SkillDetail>("PUT", `/skills/${id}`, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", body, "version: 2\nrequires: [starting-and-ending-a-task]\n") }] });

  it("is not edited right after an install or an update from the catalog", async () => {
    const installed = await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review" });
    expect(installed.edited).toBe(false);
    catalogVersion = "3";
    expect((await json<SkillDetail>("POST", `/skills/${installed.id}/install-update`)).edited).toBe(false);
  });

  it("is not edited right after an install from a source", async () => {
    const source = await json<SkillSource>("POST", "/skill-sources", { name: "Team skills", remoteUrl: "https://github.com/acme/skills.git", branch: "main", subpath: "team" });
    await json<SkillSource>("POST", `/skill-sources/${source.id}/refresh`);
    expect((await json<SkillDetail>("POST", "/skills/install", { slug: "answering-a-chat-message", sourceId: source.id })).edited).toBe(false);
  });

  it("is edited after a person or an agent writes a new version", async () => {
    const byPerson = await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review" });
    expect((await edit(byPerson.id, "# Ours")).edited).toBe(true);
    expect((await json<{ items: Skill[] }>("GET", "/skills")).items.find((item) => item.id === byPerson.id)?.edited).toBe(true);

    const principles = (await json<{ items: Skill[] }>("GET", "/skills")).items.find((item) => item.slug === "starting-and-ending-a-task")!;
    expect(principles.edited).toBe(false);
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const byAgent = await ctx.services.skills.write(companyId, principles.id, { files: [{ path: "SKILL.md", body: skillMd("starting-and-ending-a-task", "# Learned") }] }, { kind: "agent", id: agent.id });
    expect(byAgent.edited).toBe(true);
  });

  it("is never edited when it was written here, because it has nothing upstream", async () => {
    const mine = await write("house-style");
    expect(mine.edited).toBe(false);
  });

  it("update-unedited updates each skill nobody changed, and skips each one somebody changed", async () => {
    const review = await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review" });
    await edit(review.id, "# Ours");
    catalogVersion = "3";
    principlesVersion = "2";
    const res = await ctx.request("POST", `${base()}/skills/update-unedited`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { updated: Skill[]; skipped: Skill[] };
    expect(body.updated.map((skill) => skill.slug)).toEqual(["starting-and-ending-a-task"]);
    expect(body.updated[0]).toMatchObject({ declaredVersion: "2", updateAvailable: false, edited: false });
    expect(body.skipped.map((skill) => skill.slug)).toEqual(["asking-for-and-doing-a-review"]);
    expect(body.skipped[0]).toMatchObject({ updateAvailable: true, edited: true });
    const after = await json<SkillDetail>("GET", `/skills/${review.id}`);
    expect(after.files[0]?.body).toContain("# Ours");
  });

  /** 2026-11-20: a video team kept the version 1 copies of its solution's skills, because no update was ever found. */
  it("a team's copy of a solution skill sees the solution's new version, and update-unedited brings it", async () => {
    const team = await json<{ id: string }>("POST", "/teams", { name: "Video", slug: "video" });
    const skillId = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, team.id, solutionCatalog()[0]!, [], null));
    expect((await json<SkillDetail>("GET", `/skills/${skillId}`)).updateAvailable).toBe(false);
    solutionVersion = "2";
    expect((await json<SkillDetail>("GET", `/skills/${skillId}`)).updateAvailable).toBe(true);
    const body = await json<{ updated: Skill[]; skipped: Skill[] }>("POST", "/skills/update-unedited");
    expect(body.updated.map((skill) => skill.slug)).toEqual(["channel-craft"]);
    expect(body.updated[0]).toMatchObject({ teamId: team.id, declaredVersion: "2", updateAvailable: false, edited: false });
  });

  it("update-unedited does nothing when no skill has an update", async () => {
    await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review" });
    expect(await json("POST", "/skills/update-unedited")).toEqual({ updated: [], skipped: [], failed: [] });
  });

  it("update-unedited reports a skill whose update fails, and still updates the others", async () => {
    const review = await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review" });
    catalogVersion = "3";
    principlesVersion = "2";
    principlesBroken = true;
    const body = await json<{ updated: Skill[]; skipped: Skill[]; failed: { skill: Skill; reason: string }[] }>("POST", "/skills/update-unedited");
    expect(body.updated.map((skill) => skill.slug)).toEqual(["asking-for-and-doing-a-review"]);
    expect(body.failed.map((entry) => entry.skill.slug)).toEqual(["starting-and-ending-a-task"]);
    expect(body.failed[0]?.reason).toMatch(/frontmatter/i);
    expect((await json<SkillDetail>("GET", `/skills/${review.id}`)).declaredVersion).toBe("3");
  });

  it("update-unedited skips a skill that somebody edited after it read the list", async () => {
    const review = await json<SkillDetail>("POST", "/skills/install", { slug: "asking-for-and-doing-a-review" });
    catalogVersion = "3";
    const service = ctx.services.skills;
    const list = service.list;
    // The edit lands after the list is read and before the install runs.
    service.list = async (...args: Parameters<typeof list>) => {
      const read = await list(...args);
      await service.write(companyId, review.id, { files: [{ path: "SKILL.md", body: skillMd("asking-for-and-doing-a-review", "# Late edit", "version: 2\nrequires: [starting-and-ending-a-task]\n") }] }, { kind: "user", id: ctx.operator.id });
      return read;
    };
    try {
      const body = await json<{ updated: Skill[]; skipped: Skill[]; failed: unknown[] }>("POST", "/skills/update-unedited");
      expect(body.updated).toEqual([]);
      expect(body.skipped.map((skill) => skill.slug)).toEqual(["asking-for-and-doing-a-review"]);
      expect(body.skipped[0]?.edited).toBe(true);
    } finally {
      service.list = list;
    }
    expect((await json<SkillDetail>("GET", `/skills/${review.id}`)).files[0]?.body).toContain("# Late edit");
  });

  it("refuses a summary that only an install or an update may write", async () => {
    const mine = await write("house-style");
    for (const summary of ["Installed from catalog", "  updated from SOURCE ", "Updated from catalog"]) {
      const res = await ctx.request("PUT", `${base()}/skills/${mine.id}`, { files: [{ path: "SKILL.md", body: skillMd("house-style") }], summary });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { message: string } }).error.message).toBe("Only an install or an update can use this summary. Write another summary.");
    }
    expect((await ctx.request("POST", `${base()}/skills`, { files: [{ path: "SKILL.md", body: skillMd("other-style") }], summary: "Installed from source" })).status).toBe(400);
  });
});

describe("a source", () => {
  const addSource = (body: Record<string, unknown> = {}) => json<SkillSource>("POST", "/skill-sources", { name: "Team skills", remoteUrl: "https://github.com/acme/skills.git", branch: "main", subpath: "team", ...body });

  it("refuses a remote that would read this machine", async () => {
    for (const remoteUrl of ["file:///etc", "/etc/passwd", "ext::sh -c id"]) {
      await addSource({ remoteUrl });
      const source = (await json<{ items: SkillSource[] }>("GET", "/skill-sources")).items.at(-1)!;
      const refreshed = await json<SkillSource>("POST", `/skill-sources/${source.id}/refresh`);
      expect(refreshed.lastError, remoteUrl).toMatch(/https:\/\/ or ssh:\/\//);
      expect(gitCalls.some((call) => call.args[0] === "clone"), remoteUrl).toBe(false);
    }
  });

  it("clones on refresh, offers what it found in the catalog, and installs from it", async () => {
    const source = await addSource();
    const refreshed = await json<SkillSource>("POST", `/skill-sources/${source.id}/refresh`);
    expect(refreshed).toMatchObject({ lastCommit: "deadbeef", lastError: null, skillCount: 1 });
    expect(refreshed.lastRefreshedAt).not.toBeNull();
    const offered = (await json<{ items: CatalogEntry[] }>("GET", "/skills/catalog")).items.find((item) => item.sourceId === source.id);
    expect(offered).toMatchObject({ slug: "answering-a-chat-message", sourceName: "Team skills", installed: false });
    const installed = await json<SkillDetail>("POST", "/skills/install", { slug: "answering-a-chat-message", sourceId: source.id });
    expect(installed).toMatchObject({ origin: "source", sourceId: source.id });
    expect(installed.files[0]?.body).toContain("Short answers.");
  });

  /** The credential is named by vault key, read at refresh, handed to git beside the arguments, and never shown. */
  it("reads the credential from the vault by key and never returns or logs it", async () => {
    await ctx.request("PUT", `${base()}/secrets/GIT_TOKEN`, { value: "ghp_SECRET_TOKEN" });
    const source = await addSource({ credentialKey: "GIT_TOKEN" });
    expect(JSON.stringify(source)).not.toContain("ghp_SECRET_TOKEN");
    await json<SkillSource>("POST", `/skill-sources/${source.id}/refresh`);
    const clone = gitCalls.find((call) => call.args[0] === "clone");
    expect(clone?.credential).toBe("ghp_SECRET_TOKEN");
    for (const call of gitCalls) expect(call.args.join(" ")).not.toContain("ghp_SECRET_TOKEN");
    expect(JSON.stringify(await json<{ items: SkillSource[] }>("GET", "/skill-sources"))).not.toContain("ghp_SECRET_TOKEN");
  });

  it("records a failed refresh as a sentence on the source", async () => {
    const source = await addSource({ remoteUrl: "https://example.invalid/broken.git" });
    const refreshed = await json<SkillSource>("POST", `/skill-sources/${source.id}/refresh`);
    expect(refreshed.lastError).toMatch(/could not read from remote/);
    expect(refreshed.lastRefreshedAt).toBeNull();
  });

  it("lists the remote's branches without cloning", async () => {
    const source = await addSource();
    expect(await json<{ items: string[] }>("GET", `/skill-sources/${source.id}/branches`)).toEqual({ items: ["main", "next"] });
    expect(gitCalls.some((call) => call.args[0] === "clone")).toBe(false);
  });

  it("removes a source and leaves the skills installed from it", async () => {
    const source = await addSource();
    await json<SkillSource>("POST", `/skill-sources/${source.id}/refresh`);
    await json<SkillDetail>("POST", "/skills/install", { slug: "answering-a-chat-message", sourceId: source.id });
    expect((await ctx.request("DELETE", `${base()}/skill-sources/${source.id}`)).status).toBe(204);
    expect((await json<{ items: Skill[] }>("GET", "/skills")).items.map((item) => item.slug)).toEqual(["answering-a-chat-message"]);
  });
});

describe("the policy", () => {
  it("allows everything until somebody says otherwise", async () => {
    expect(await json<{ allowedOrigins: string[]; allowedSlugs: null }>("GET", "/skill-policy")).toMatchObject({ allowedOrigins: ["authored", "catalog", "source"], allowedSlugs: null });
  });

  it("refuses to give an agent a skill the policy does not allow, and says why", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    await ctx.request("PUT", `${base()}/skill-policy`, { allowedOrigins: ["catalog"] });
    const res = await ctx.request("PUT", `${base()}/skills/${skill.id}/agents`, { agentIds: [agent.id] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/does not give agents authored skills/);
    expect(await json<{ allowed: boolean }>("GET", `/skills/${skill.id}/policy`)).toMatchObject({ allowed: false });
    // And an allowlist by name.
    await ctx.request("PUT", `${base()}/skill-policy`, { allowedOrigins: ["authored"], allowedSlugs: ["something-else"] });
    expect((await ctx.request("PUT", `${base()}/skills/${skill.id}/agents`, { agentIds: [agent.id] })).status).toBe(409);
    await ctx.request("DELETE", `${base()}/skill-policy`);
    expect((await ctx.request("PUT", `${base()}/skills/${skill.id}/agents`, { agentIds: [agent.id] })).status).toBe(200);
  });

  it("refuses an install the policy does not allow", async () => {
    await ctx.request("PUT", `${base()}/skill-policy`, { allowedOrigins: ["authored"] });
    expect((await ctx.request("POST", `${base()}/skills/install`, { slug: "starting-and-ending-a-task" })).status).toBe(409);
  });
});

describe("stars and comments", () => {
  it("stars once per person, and counts", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    expect((await json<Skill>("PUT", `/skills/${skill.id}/star`)).starred).toBe(true);
    expect((await json<Skill>("PUT", `/skills/${skill.id}/star`)).starCount).toBe(1);
    expect((await json<Skill>("DELETE", `/skills/${skill.id}/star`)).starred).toBe(false);
  });

  it("takes comments in order and deletes one", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    await json<unknown>("POST", `/skills/${skill.id}/comments`, { body: "First" });
    const { items } = await json<{ items: { id: string; body: string }[] }>("POST", `/skills/${skill.id}/comments`, { body: "Second" });
    expect(items.map((item) => item.body)).toEqual(["First", "Second"]);
    expect((await ctx.request("DELETE", `${base()}/skills/${skill.id}/comments/${items[0]?.id}`)).status).toBe(204);
  });
});

describe("trying a skill", () => {
  /** A real task on the agent, through the real executor: a test that ran another way would prove only that way works. */
  it("runs the input on the agent as a task, and settles the result against the run", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const inputs = await json<{ items: { id: string }[] }>("POST", `/skills/${skill.id}/test-inputs`, { name: "Plain", prompt: "Say hello.", expects: ["Fake agent"] });
    const queued = await json<SkillTestRun>("POST", `/skills/${skill.id}/test-runs`, { inputId: inputs.items[0]?.id, agentId: agent.id });
    expect(queued.status).toBe("queued");
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const settled = await json<SkillTestRun>("GET", `/skills/${skill.id}/test-runs/${queued.id}`);
    expect(["passed", "failed"]).toContain(settled.status);
    expect(settled.runId).not.toBeNull();
    // The skill was in the prompt the test ran with.
    expect(ctx.fakeAdapter.calls[0]?.prompt ?? "").toContain("- asking-for-and-doing-a-review:");
  });

  it("keeps the task done when its test is cancelled before the test result settles", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const agent = await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" });
    const inputs = await json<{ items: { id: string }[] }>("POST", `/skills/${skill.id}/test-inputs`, { name: "Plain", prompt: "Say hello." });
    const queued = await json<SkillTestRun>("POST", `/skills/${skill.id}/test-runs`, { inputId: inputs.items[0]?.id, agentId: agent.id });
    const [run] = await ctx.db.select().from(skillTestRuns).where(eq(skillTestRuns.id, queued.id));
    const taskId = run!.taskId!;
    await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, taskId));
    await json("POST", `/skills/${skill.id}/test-runs/${queued.id}/cancel`);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, taskId)))[0]?.status).toBe("done");
  });

  it("cancels a queued try, and deletes one with its task", async () => {
    const skill = await write("asking-for-and-doing-a-review");
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const inputs = await json<{ items: { id: string }[] }>("POST", `/skills/${skill.id}/test-inputs`, { name: "Plain", prompt: "Say hello." });
    const queued = await json<SkillTestRun>("POST", `/skills/${skill.id}/test-runs`, { inputId: inputs.items[0]?.id, agentId: agent.id });
    const [run] = await ctx.db.select().from(skillTestRuns).where(eq(skillTestRuns.id, queued.id));
    const taskId = run!.taskId!;
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "awaiting_reply", params: {} });
    expect((await json<SkillTestRun>("POST", `/skills/${skill.id}/test-runs/${queued.id}/cancel`)).status).toBe("cancelled");
    expect((await ctx.runtime.blockers.history(companyId, taskId)).items[0]?.resolvedBy).toBe("operator");
    expect((await ctx.request("DELETE", `${base()}/skills/${skill.id}/test-runs/${queued.id}`)).status).toBe(204);
    expect((await json<{ items: unknown[] }>("GET", `/skills/${skill.id}/test-runs`)).items).toEqual([]);
    expect((await json<{ items: unknown[] }>("GET", "/tasks")).items).toEqual([]);
  });
});
