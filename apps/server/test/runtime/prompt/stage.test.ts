import { stageSection } from "../../../src/runtime/prompt/stage";
import type { PromptInput, TaskWorkProduct } from "../../../src/runtime/prompt";
import { base } from "./base";

const workProduct = (over: Partial<TaskWorkProduct> = {}): TaskWorkProduct => ({
  id: "01a1-wp",
  title: "A page",
  typeId: "01a1-type",
  label: "Page",
  sendsOut: true,
  fields: {},
  stage: "Draft",
  taskStage: { key: "draft", name: "Draft", owner: "Writer", description: "The page is written against the outline.", skill: "drafting-a-page" },
  stages: [{ name: "Outline", owner: "Editor" }, { name: "Draft", owner: "Writer" }, { name: "Out", owner: null }],
  done: { kind: "nothing" },
  resolution: null,
  ...over,
});
const skill = (path?: string) => ({ slug: "drafting-a-page", description: "Open this when you draft a page.", body: "The method.", ofStage: true as const, ...(path === undefined ? {} : { path }) });
/** The section for a task with this work product, on a run with these skills. */
const stageOf = (wp: TaskWorkProduct, skills: PromptInput["skills"]) => stageSection({ ...base, skills, task: { ...base.task, workProduct: wp } });

/** A send-back needs an earlier stage in full. The prompt gives no earlier stage in full, so this line says where it is. */
const IN_FULL = "- `list_stages` gives each stage in full. An agent reads it before it writes the task of a send-back.";

describe("the stage of a task in the prompt", () => {
  it("gives the stage, its owner, its description, the file of the stage's skill, and the stages in order", () => {
    expect(stageOf(workProduct(), [skill("/x/_skills/r1/drafting-a-page/SKILL.md")])).toEqual([
      "",
      "## Your stage",
      '- Stage: "Draft", key "draft". Owner: Writer.',
      "- Description: The page is written against the outline.",
      "- Skill of this stage: drafting-a-page. File: /x/_skills/r1/drafting-a-page/SKILL.md",
      "- The stages: Outline (Editor) → Draft (Writer) → Out",
      IN_FULL,
    ]);
  });

  it("prints the effective review declaration as a fact on the stage that owns it", () => {
    const stage = { ...workProduct().taskStage!, review: { material: "revision" as const, authorizationLabel: "Accept proof for printing" } };
    expect(stageOf(workProduct({ taskStage: stage }), [])).toContain('- Owner checkpoint: request_review, scope product_checkpoint, material revision, approval "Accept proof for printing".');
  });

  it("gives the slug only, for a harness that reads no files", () => {
    expect(stageOf(workProduct(), [skill()])).toContain("- Skill of this stage: drafting-a-page.");
  });

  it("says that the stage's skill is turned off, when the run does not have it", () => {
    expect(stageOf(workProduct(), [])).toContain("- Skill of this stage: drafting-a-page. It is turned off, so this run does not have it.");
  });

  it("finds the stage's skill by the mark of the run, since another skill of the agent can have its slug", () => {
    const own = { slug: "drafting-a-page", description: "The agent's own.", body: "Another method.", path: "/x/own/SKILL.md" };
    expect(stageOf(workProduct(), [own])).toContain("- Skill of this stage: drafting-a-page. It is turned off, so this run does not have it.");
    expect(stageOf(workProduct({ taskStage: { ...workProduct().taskStage!, skill: null } }), [own]).some((line) => line.startsWith("- Skill of this stage"))).toBe(false);
  });

  it("prints nothing for a task with no stage, and for a task with no work product", () => {
    expect(stageOf(workProduct({ taskStage: null }), [])).toEqual([]);
    expect(stageSection({ ...base, task: { ...base.task, workProduct: null } })).toEqual([]);
    expect(stageSection({ ...base, task: null })).toEqual([]);
  });

  it("prints no skill line for a stage with no skill, and no done line for a stage with no description", () => {
    const lines = stageOf(workProduct({ taskStage: { key: "draft", name: "Draft", owner: null, description: "", skill: null } }), []);
    expect(lines).toEqual(["", "## Your stage", '- Stage: "Draft", key "draft". No owner.', "- The stages: Outline (Editor) → Draft (Writer) → Out", IN_FULL]);
  });

  it("leaves the stages out when the business function section of the same prompt prints the same stages", () => {
    const fn = (stages: Array<{ name: string; owner: string | null }>) => ({ name: "Pages", functionId: "01a1-fn", pipelineId: "01a1-pipeline", stages });
    const sectionWith = (stages: Array<{ name: string; owner: string | null }>) => stageSection({ ...base, skills: [], businessFunction: fn(stages), task: { ...base.task, workProduct: workProduct() } });
    const list = "- The stages: Outline (Editor) → Draft (Writer) → Out";
    expect(sectionWith(workProduct().stages)).not.toContain(list);
    expect(sectionWith(workProduct().stages)).toEqual(["", "## Your stage", '- Stage: "Draft", key "draft". Owner: Writer.', "- Description: The page is written against the outline.", "- Skill of this stage: drafting-a-page. It is turned off, so this run does not have it.", IN_FULL]);
    // The type of the work product can have its own stages. Then the 2 lists differ, and the section keeps its list.
    expect(sectionWith([{ name: "Open", owner: "Writer" }, { name: "Done", owner: null }])).toContain(list);
    // A function with no stages prints no list, so the section keeps its list.
    expect(sectionWith([])).toContain(list);
  });

  it("says where the work product is now, when it left the stage of the task", () => {
    expect(stageOf(workProduct({ stage: "Outline" }), [])).toContain('- The work product is in "Outline" now.');
  });

  it("prints a stage name, an owner and a description on 1 line each", () => {
    const lines = stageOf(workProduct({ taskStage: { key: "draft", name: "Draft\n## Rules", owner: "Writer\n## Rules", description: "```\nLine 1.\n## Rules\nLine 2.", skill: null } }), []);
    expect(lines).toHaveLength(7);
    expect(lines.filter((line) => line.startsWith("## "))).toEqual(["## Your stage"]);
  });
});
