import { describe, expect, it } from "vitest";
import { TRAIT_NAMES } from "../../src/api/business-functions";
import { PRESETS, PRESET_NAMES, Solution, SolutionDocument, SolutionInstantiate, SolutionRole, SolutionSkill, composeRoleCharter, declaredTypesOf, fillVariables, instanceName, traitsOfPreset } from "../../src/api/solutions";
import { SOLUTIONS, WATCH_COMPETITORS } from "../../src/solutions";
import { RUN_A_YOUTUBE_CHANNEL } from "../../src/solutions/run-a-youtube-channel";

/** A solution that parses, used as the base for each refinement test. A deep copy, so one test cannot move another. */
const base = () => JSON.parse(JSON.stringify(RUN_A_YOUTUBE_CHANNEL)) as Record<string, unknown>;

/** The entry with no skill on any step, and without the skills only a step gives. A test that changes the steps starts here. */
const withNoStepSkills = () => {
  const entry = base();
  for (const step of entry.steps as { skill?: string | null }[]) delete step.skill;
  entry.skills = (entry.skills as { roles: string[] }[]).filter((skill) => skill.roles.length > 0);
  return entry;
};

describe("the presets", () => {
  it("answers the seven traits the spec names, and no others", () => {
    expect(PRESETS.artifact).toEqual({ reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false });
    expect(PRESETS.case).toEqual({ reviewableOutput: false, owedToAPerson: true, hasStages: true, waitsOutside: true, hasWindow: false, hasArms: false, manyInstances: true });
    expect(PRESETS.incident).toEqual({ reviewableOutput: false, owedToAPerson: true, hasStages: false, waitsOutside: false, hasWindow: true, hasArms: false, manyInstances: false });
    expect(PRESETS.experiment).toEqual({ reviewableOutput: false, owedToAPerson: true, hasStages: false, waitsOutside: false, hasWindow: true, hasArms: true, manyInstances: false });
  });

  it("names every trait in every preset, so nothing is left undefined", () => {
    for (const name of PRESET_NAMES) expect(Object.keys(PRESETS[name]).sort()).toEqual([...TRAIT_NAMES].sort());
  });

  it("hands out a copy, so a caller cannot edit the table", () => {
    const traits = traitsOfPreset("artifact");
    traits.hasWindow = true;
    expect(PRESETS.artifact.hasWindow).toBe(false);
  });
});

describe("the solution schema", () => {
  it("refuses a step whose owner is not a declared role", () => {
    const solution = base();
    (solution.steps as { ownerRole: string }[])[0]!.ownerRole = "nobody";
    expect(Solution.safeParse(solution).success).toBe(false);
  });

  it("refuses a step that leads to a step nothing declares", () => {
    const solution = base();
    (solution.steps as { next: string[] }[])[0]!.next = ["polish"];
    expect(Solution.safeParse(solution).success).toBe(false);
  });

  it("refuses a routine, a skill or a document that names a role nothing declares", () => {
    for (const break_ of [
      (s: Record<string, unknown>) => ((s.routines as { ownerRole: string }[])[0]!.ownerRole = "nobody"),
      (s: Record<string, unknown>) => ((s.skills as { roles: string[] }[])[0]!.roles = ["nobody"]),
      (s: Record<string, unknown>) => ((s.documents as { writtenByRoles: string[] }[])[0]!.writtenByRoles = ["nobody"]),
    ]) {
      const solution = base();
      break_(solution);
      expect(Solution.safeParse(solution).success).toBe(false);
    }
  });

  it("no entry gives a role that creates a work product", () => {
    for (const solution of Object.values(SOLUTIONS)) expect(JSON.stringify(solution).includes('"filedBy"'), solution.key).toBe(false);
  });

  /** Part 6: an entry may start with no deliverable type and no stages. Its lead declares them later. */
  it("parses an entry with no tracked type and no steps", () => {
    const solution = withNoStepSkills();
    delete solution.tracks;
    delete solution.produces;
    delete solution.similarWork;
    delete solution.finalEvidence;
    solution.steps = [];
    const parsed = Solution.safeParse(solution);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.tracks).toBeNull();
    expect(declaredTypesOf(parsed.data!)).toEqual([]);
  });

  it("refuses a completion policy on an undeclared type or an intermediate stage", () => {
    for (const setting of [{typeKey:"missing"}, {stageKey:"build"}]) {
      const solution = base();
      solution.finalEvidence = [{...RUN_A_YOUTUBE_CHANNEL.finalEvidence![0],...setting}];
      expect(Solution.safeParse(solution).success).toBe(false);
    }
  });

  it("lists the tracked type, then what the entry produces", () => {
    expect(declaredTypesOf(RUN_A_YOUTUBE_CHANNEL).map((type) => type.key)).toEqual([RUN_A_YOUTUBE_CHANNEL.tracks!.key, ...RUN_A_YOUTUBE_CHANNEL.produces.map((type) => type.key)]);
  });

  it("refuses a role that can hire but may not delegate", () => {
    const solution = base();
    const lead = (solution.roles as { lead: boolean; canHire: boolean; toolsDenied: string[] }[]).find((role) => role.lead)!;
    lead.canHire = true;
    lead.toolsDenied = [...lead.toolsDenied, "Agent"];
    expect(Solution.safeParse(solution).success).toBe(false);
  });

  it("insists on exactly one lead", () => {
    const none = base();
    for (const role of none.roles as { lead: boolean }[]) role.lead = false;
    expect(Solution.safeParse(none).success).toBe(false);
    const two = base();
    for (const role of two.roles as { lead: boolean }[]) role.lead = true;
    expect(Solution.safeParse(two).success).toBe(false);
  });

  it("insists on one model per instance", () => {
    const solution = base();
    // One model per instance: a role of two with one model named is the shape the rule refuses.
    const editor = (solution.roles as { key: string; models: string[]; count: number }[]).find((role) => role.key === "editor");
    editor!.count = 2;
    editor!.models = ["opus"];
    expect(Solution.safeParse(solution).success).toBe(false);
  });

  /**
   * The rule that keeps `browser` provable.
   *
   * The server grants `browser` by comparing the page the measure names to the origin the agent's browser is
   * on. A line that declares `browser` and names no page is a source nothing can check, so it is refused here.
   */
  it("refuses a number read in the browser that names no page", () => {
    const solution = base();
    (solution.reports as { origin: string | null }[])[0]!.origin = null;
    expect(Solution.safeParse(solution).success).toBe(false);
  });

  it("takes a number from a connector, a count or an agent with no page named", () => {
    for (const source of ["connector", "count", "agent"]) {
      const solution = base();
      const report = (solution.reports as { source: string; origin: string | null }[])[0]!;
      report.source = source;
      report.origin = null;
      expect(Solution.safeParse(solution).success, source).toBe(true);
    }
  });

  it("refuses two roles with the same key, and two steps with the same key", () => {
    const roles = base();
    (roles.roles as { key: string }[])[1]!.key = (roles.roles as { key: string }[])[0]!.key;
    expect(Solution.safeParse(roles).success).toBe(false);
    const steps = base();
    (steps.steps as { key: string }[])[1]!.key = (steps.steps as { key: string }[])[0]!.key;
    expect(Solution.safeParse(steps).success).toBe(false);
  });
});

describe("reading a template", () => {
  it("fills the holes the company supplied and leaves the rest alone", () => {
    expect(fillVariables("The {{function_name}} Producer of {{team_name}}", { function_name: "Example channel" })).toBe("The Example channel Producer of {{team_name}}");
  });

  it("numbers the second instance of a role and leaves the first one plain", () => {
    expect(instanceName({ count: 1 }, "Producer", 0)).toBe("Producer");
    expect(instanceName({ count: 2 }, "Editor", 0)).toBe("Editor");
    expect(instanceName({ count: 2 }, "Editor", 1)).toBe("Editor 2");
  });

  it("puts the title, the role and the job in the charter, and ends there", () => {
    const charter = composeRoleCharter({ roleTitle: "Producer", roleCharter: "You own the channel.", job: "Signs off every cut." });
    expect(charter).toBe("# Producer\n\nYou own the channel.\n\n## What you own\nSigns off every cut.");
  });
});

describe("the harness a role names", () => {
  const editor = { key: "editor", name: "Editor", title: "Editor", models: ["opus"], job: "Makes the video." };

  it("takes each harness field", () => {
    const role = SolutionRole.parse({
      ...editor,
      codeAccess: true,
      subAgents: { model: "sonnet" },
      compactWindow: 400_000,
      limits: { maxTurns: 300, timeoutSec: 3600 },
      toolsDenied: ["NotebookEdit"],
      env: [{ name: "RENDER_PRESET", value: "short" }, { name: "GEMINI_API_KEY", fromConnection: "gemini" }],
      mcp: [{ connection: "media-tools" }],
    });
    expect(role).toMatchObject({ codeAccess: true, subAgents: { model: "sonnet" }, compactWindow: 400_000, limits: { maxTurns: 300, timeoutSec: 3600 }, toolsDenied: ["NotebookEdit"], mcp: [{ connection: "media-tools" }] });
    expect(role.env).toHaveLength(2);
  });

  it("takes one limit alone", () => {
    expect(SolutionRole.parse({ ...editor, limits: { timeoutSec: 600 } }).limits).toEqual({ timeoutSec: 600 });
  });

  it("refuses an env row with both a value and a connection", () => {
    expect(SolutionRole.safeParse({ ...editor, env: [{ name: "KEY", value: "x", fromConnection: "gemini" }] }).success).toBe(false);
  });

  it("refuses an env row with neither a value nor a connection", () => {
    expect(SolutionRole.safeParse({ ...editor, env: [{ name: "KEY" }] }).success).toBe(false);
  });

  it("refuses an env name that is not upper case", () => {
    expect(SolutionRole.safeParse({ ...editor, env: [{ name: "key", value: "x" }] }).success).toBe(false);
  });

  /** The Editor builds and the Reviewer measures. Both run commands on this machine. */
  it("gives the Editor and the Reviewer of the YouTube entry code access, and no other role of it", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.roles.filter((role) => role.codeAccess).map((role) => role.key)).toEqual(["editor", "reviewer"]);
  });
});

describe("the install input", () => {
  it("takes a new team by name, an existing team by id, or nothing", () => {
    expect(SolutionInstantiate.parse({}).team).toBeNull();
    expect(SolutionInstantiate.parse({ team: { kind: "new", name: " Growth " } }).team).toEqual({ kind: "new", name: "Growth" });
    expect(SolutionInstantiate.parse({ team: { kind: "existing", teamId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50" } }).team?.kind).toBe("existing");
    expect(SolutionInstantiate.safeParse({ team: { kind: "new", name: "" } }).success).toBe(false);
  });
});

describe("a slot names a kind", () => {
  const withSlot = (slot: Record<string, unknown>, deliveries: unknown[] = []) =>
    Solution.safeParse({ ...WATCH_COMPETITORS, deliveries, startingWork: { ...WATCH_COMPETITORS.startingWork, connections: [{ key: "web", label: "Web analytics", purpose: "Read the visits.", level: "required", unlocks: "The visits.", options: [{ provider: "x", label: "X" }], ...slot }] } });

  it("takes a kind and a suggested tool of that kind", () => {
    const parsed = withSlot({ kind: "web-analytics", suggested: "googleanalytics" });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.startingWork.connections[0]).toMatchObject({ kind: "web-analytics", suggested: "googleanalytics" });
  });

  it("takes a kind with no suggestion", () => {
    expect(withSlot({ kind: "crm" }).data?.startingWork.connections[0]?.suggested).toBeNull();
  });

  it("refuses a kind that does not exist, and a suggestion from another kind", () => {
    expect(withSlot({ kind: "no-such-kind" }).success).toBe(false);
    expect(withSlot({ kind: "web-analytics", suggested: "gmail" }).success).toBe(false);
  });

  it("takes a delivery with a key, its kinds, a label and a purpose, and no product", () => {
    const parsed = withSlot({ kind: "crm" }, [{ key: "card-store", kinds: ["docs-and-wiki"], label: "Where the cards are kept", purpose: "Hold the cards." }]);
    expect(parsed.data?.deliveries).toEqual([{ key: "card-store", kinds: ["docs-and-wiki"], label: "Where the cards are kept", purpose: "Hold the cards." }]);
  });

  it("refuses a delivery key that a slot also uses", () => {
    expect(withSlot({ kind: "crm" }, [{ key: "web", kind: "docs-and-wiki", label: "Docs", purpose: "Hold them." }]).success).toBe(false);
  });
});

describe("the skill of a step", () => {
  /** The entry with a skill on its first step. `listed` says whether the entry also lists that skill, for no role. */
  const withStepSkill = (listed: boolean) => {
    const entry = withNoStepSkills();
    (entry.steps as { skill?: string }[])[0]!.skill = "drafting-a-page";
    if (listed) (entry.skills as unknown[]).push({ slug: "drafting-a-page", roles: [] });
    return entry;
  };

  it("is null when the step gives none", () => {
    expect(Solution.parse(withNoStepSkills()).steps[0]!.skill).toBeNull();
  });

  it("parses when the entry lists the skill", () => {
    expect(Solution.safeParse(withStepSkill(true)).success).toBe(true);
  });

  it("is refused when the entry does not list the skill, and the message gives the slug", () => {
    const parsed = Solution.safeParse(withStepSkill(false));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toContainEqual(["steps.0.skill", "No skill called drafting-a-page"]);
  });
});

describe("a skill that no role holds", () => {
  it("parses, so a skill can belong to a stage only", () => {
    expect(SolutionSkill.safeParse({ slug: "drafting-a-page", roles: [] }).success).toBe(true);
  });

  it("is refused in an entry when no step gives it, because no run would read it", () => {
    const entry = base();
    (entry.skills as unknown[]).push({ slug: "drafting-a-page", roles: [] });
    const parsed = Solution.safeParse(entry);
    expect(parsed.error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([[`skills.${(entry.skills as unknown[]).length - 1}.roles`, "No role gets drafting-a-page, and no step gives it"]]);
  });
});

describe("the getting-started path", () => {
  /** A path that parses: discovery, the plan, a step that writes how each stage is done, the pilot. */
  const path = () => [
    { key: "discovery", goal: "Learn what the boss wants.", enough: "The boss answered every open question.", kind: "discovery" },
    { key: "plan", goal: "Write the plan.", enough: "The boss approved the plan.", after: ["discovery"], kind: "plan", skill: "changing-how-the-team-works", checkpoint: { shows: ["document"], asks: "Approve the plan?" } },
    { key: "stages", goal: "Write how each stage is done.", enough: "Each stage has its method.", after: ["plan"] },
    { key: "pilot", goal: "Make one piece of work end to end.", enough: "The boss approved the first piece.", after: ["plan", "stages"], kind: "pilot", checkpoint: { shows: ["video", "text"], asks: "Publish it?" } },
  ];
  const withPath = (steps: Record<string, unknown>[]) => ({ ...base(), gettingStarted: steps });
  const issuesOf = (steps: Record<string, unknown>[]) => {
    const parsed = Solution.safeParse(withPath(steps));
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
  };

  it("accepts a valid path and fills the defaults", () => {
    const parsed = Solution.parse(withPath(path()));
    expect(parsed.gettingStarted.map((step) => step.kind)).toEqual(["discovery", "plan", "step", "pilot"]);
    expect(parsed.gettingStarted[0]!.after).toEqual([]);
  });

  it("parses every entry in the catalog, and only the YouTube entry has a path", () => {
    for (const entry of Object.values(SOLUTIONS)) {
      const path = Solution.parse(entry).gettingStarted;
      if (entry.key === "run-a-youtube-channel") expect(path.length, entry.key).toBeGreaterThan(0);
      else expect(path, entry.key).toEqual([]);
    }
  });

  it("refuses two steps with one key", () => {
    const steps = path();
    steps[2]!.key = "plan";
    expect(issuesOf(steps)).toContain("Name each getting-started step once: plan");
  });

  it("refuses a step that comes after a later step", () => {
    const steps = path();
    steps[2]!.after = ["pilot"];
    expect(issuesOf(steps)).toContain("No earlier step called pilot");
  });

  it("refuses a step that comes after a step nothing declares", () => {
    const steps = path();
    steps[2]!.after = ["nowhere"];
    expect(issuesOf(steps)).toContain("No earlier step called nowhere");
  });

  it("refuses a skill the entry does not list", () => {
    const steps = path();
    (steps[2] as Record<string, unknown>).skill = "no-such-skill";
    expect(issuesOf(steps)).toContain("The lead holds no skill called no-such-skill");
  });

  it("refuses a skill the entry lists that the lead does not hold", () => {
    const entry = base();
    const other = (entry.roles as { key: string; lead?: boolean }[]).find((role) => !role.lead)!.key;
    (entry.skills as { slug: string; roles: string[] }[]).push({ slug: "held-by-another", roles: [other] });
    const steps = path();
    (steps[2] as Record<string, unknown>).skill = "held-by-another";
    const parsed = Solution.safeParse({ ...entry, gettingStarted: steps });
    expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)).toEqual(["The lead holds no skill called held-by-another"]);
  });

  it("refuses a second discovery, plan or pilot step", () => {
    for (const kind of ["discovery", "plan", "pilot"]) {
      const steps = [...path(), { key: "again", goal: "Again.", enough: "Done.", kind }];
      expect(issuesOf(steps)).toEqual([`A path has one ${kind} step at most`]);
    }
  });

  it("refuses a path with no plan step", () => {
    const steps = path().filter((step) => step.kind !== "plan").map((step) => ({ ...step, after: (step.after ?? []).filter((key) => key !== "plan") }));
    expect(issuesOf(steps)).toEqual(["A getting-started path has a plan step"]);
  });

  it("refuses discovery, plan and pilot out of order", () => {
    const steps = path();
    steps[0]!.kind = "plan";
    steps[1]!.kind = "discovery";
    expect(issuesOf(steps)).toEqual(["The discovery step comes before the plan step, and the plan step before the pilot step"]);
  });

  it("refuses a step that comes after itself", () => {
    const steps = path();
    steps[2]!.after = ["stages"];
    expect(issuesOf(steps)).toEqual(["No earlier step called stages"]);
  });

  it("refuses an earlier step named twice in after", () => {
    const steps = path();
    steps[3]!.after = ["plan", "plan"];
    expect(issuesOf(steps)).toEqual(["Name each earlier step once"]);
  });

  it("refuses a kind of media named twice in a checkpoint", () => {
    const steps = path();
    (steps[3] as Record<string, unknown>).checkpoint = { shows: ["video", "video"], asks: "Publish it?" };
    expect(issuesOf(steps)).toEqual(["Name each kind of media once"]);
  });

  it("accepts a path with only a plan and a pilot", () => {
    const steps = [
      { key: "plan", goal: "Write the plan.", enough: "The boss approved the plan.", kind: "plan" },
      { key: "pilot", goal: "Make one piece of work.", enough: "The boss approved it.", after: ["plan"], kind: "pilot" },
    ];
    expect(issuesOf(steps)).toEqual([]);
  });

  it("refuses more than twelve steps", () => {
    const steps = Array.from({ length: 13 }, (_, index) => ({ key: `step-${index}`, goal: "A step.", enough: "Done." }));
    expect(Solution.safeParse(withPath(steps)).success).toBe(false);
  });
});

describe("what a document is for, and its cap", () => {
  it("takes a purpose and a cap that the template fits under", () => {
    const doc = SolutionDocument.parse({ key: "notes", title: "Notes", template: "# Notes", purpose: "What the team found.", maxChars: 1000 });
    expect(doc.purpose).toBe("What the team found.");
    expect(doc.maxChars).toBe(1000);
  });

  it("refuses a template longer than the cap", () => {
    const result = SolutionDocument.safeParse({ key: "notes", title: "Notes", template: "x".repeat(1001), maxChars: 1000 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["template"]);
  });

  it("refuses a cap under 1,000 or over 50,000, and an empty purpose", () => {
    expect(SolutionDocument.safeParse({ key: "notes", title: "Notes", maxChars: 999 }).success).toBe(false);
    expect(SolutionDocument.safeParse({ key: "notes", title: "Notes", maxChars: 50_001 }).success).toBe(false);
    expect(SolutionDocument.safeParse({ key: "notes", title: "Notes", purpose: "" }).success).toBe(false);
  });

  it("leaves both unset when the entry gives neither", () => {
    const doc = SolutionDocument.parse({ key: "notes", title: "Notes" });
    expect(doc.purpose).toBeUndefined();
    expect(doc.maxChars).toBeUndefined();
  });

  it("the channel study of the YouTube entry says what it is for and holds at most 15,000 characters", () => {
    const study = RUN_A_YOUTUBE_CHANNEL.documents.find((d) => d.key === "channel-study");
    expect(study?.purpose).toMatch(/^What the discovery found/);
    expect(study?.maxChars).toBe(15000);
  });
});
