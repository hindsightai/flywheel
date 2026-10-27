import { TEAM_TEMPLATES } from "@hindsight-os/shared";
import type { OrientationPrompt, OrientationPromptKeyResult } from "../services/orientation";
import { orientationBrief, STARTER_OBJECTIVES } from "./orientation-brief";

const at = (stage: OrientationPrompt["stage"], rest: Partial<OrientationPrompt> = {}): OrientationPrompt => ({
  stage,
  shape: null,
  questionsAsked: 0,
  draft: null,
  proposal: null,
  recentEdits: [],
  evidence: { findings: 0, assumptions: 0 },
  ...rest,
});

/** A number on the draft board, for the marks the okr paragraph counts. */
const aNumber = (over: Partial<OrientationPromptKeyResult> = {}): OrientationPromptKeyResult => ({
  metric: "Subscribers",
  current: 0,
  target: 1000,
  unit: "count",
  dueDate: "2027-04-01",
  owner: null,
  stale: false,
  unmeasured: false,
  ...over,
});

describe("orientationBrief", () => {
  it("teaches the frame and forbids drafting at the objective stage", () => {
    const b = orientationBrief(at("objective"));
    expect(b).toMatch(/Do not write key results yet/);
    // The brief names the same two starters the greeting offers, so she recognises a pick. Named from the
    // constant rather than retyped: a copy change in one place should not leave the other saying the old words.
    for (const starter of STARTER_OBJECTIVES) expect(b).toContain(starter);
    // P10b: the four moves she has on the Boss's words, and the one thing she may never do with them.
    expect(b).toMatch(/Take them as they are/);
    expect(b).toMatch(/Scope them/);
    expect(b).toMatch(/Push back/);
    expect(b).toMatch(/Never give him a menu of rewrites/);
    expect(b).toMatch(/his words are the objective/);
    expect(b).toMatch(/writing-okrs/);
  });

  /**
   * Discovery is not an intake form. The Boss watched the Chief promise to accomplish the objective for him and
   * then send him a list of questions, which is what a weak employee does. One question per message, and the
   * question has to be a fork: his answer must remove plans, not fill in a field.
   */
  it("asks one question at a time, points at the method, and offers to find out instead", () => {
    const b = orientationBrief(at("details", { questionsAsked: 1 }));
    expect(b).toMatch(/Ask ONE question in each message/);
    expect(b).toMatch(/Never two\. Never a list/);
    expect(b).toMatch(/narrowing-the-objective/);
    expect(b).toMatch(/you go and find out/);
    expect(b).toMatch(/what his answer removed/);
  });

  /**
   * The greeting offers two starter objectives. They are examples, not the shape of the product: the Boss can
   * give any objective at all, and a brief that teaches the YouTube road teaches her to force every objective
   * into it.
   */
  it("does not treat the two starters as a template for every objective", () => {
    const b = orientationBrief(at("details", { questionsAsked: 1 }));
    expect(b).toMatch(/The two starters are not a template/);
    expect(b).not.toMatch(/Partner Program/);
    expect(b).not.toMatch(/1,000 subscribers|4,000 public watch hours|10 million Shorts/);
    // The rule that survived from the old brief: she names a road, she never recites its current numbers.
    expect(b).toMatch(/Name a rule\. Never quote one/);
    expect(b).toMatch(/Never draft from a starter alone/);
    expect(b).toMatch(/call `start_decomposition`/);
  });

  it("at research: hire first, her two tasks, the team that is not hers yet, and the instruction not to go quiet", () => {
    const b = orientationBrief(at("research"));
    expect(b).toMatch(/two tasks/);
    expect(b).toMatch(/blocked by the first/);
    // The first thing the Boss sees his company do: she brings people in and hands the question out.
    expect(b).toMatch(/`hire_agent`/);
    expect(b).toMatch(/`create_task`/);
    expect(b).toMatch(/first thing the Boss sees his company do/);
    expect(b).toMatch(/A hire here is for the finding out/);
    expect(b).toMatch(/Do not propose that team yet/);
    expect(b).toMatch(/record_fact/);
    expect(b).toMatch(/record_assumption/);
    expect(b).toMatch(/Post what you find as you find it/);
    expect(b).toMatch(/Do not go quiet/);
  });

  it("at okr: how much evidence the draft rests on, and the stale and unmeasured marks it carries", () => {
    const bare = orientationBrief(at("okr", { evidence: { findings: 0, assumptions: 0 } }));
    expect(bare).toContain("rests on 0 facts and 0 named guesses");
    expect(bare).toMatch(/That is nothing/);
    expect(bare).not.toMatch(/stale/);

    const b = orientationBrief(
      at("okr", {
        evidence: { findings: 2, assumptions: 1 },
        draft: { objective: "Become the channel runners come back to", keyResults: [aNumber({ stale: true }), aNumber({ metric: "Watch hours", unmeasured: true }), aNumber({ metric: "Gear revenue" })] },
      }),
    );
    expect(b).toContain("rests on 2 facts and 1 named guess");
    expect(b).not.toMatch(/That is nothing/);
    expect(b).toContain("1 number on the board rests on a fact that has been replaced (stale)");
    expect(b).toContain("1 number has nobody reading it (unmeasured)");
    // Every change still goes through the tree tool, which is the board's only writer.
    expect(b).toMatch(/draft_okr_tree/);
    expect(b).not.toMatch(/`draft_okr`/);
  });

  it("never mentions a team before the OKR is agreed", () => {
    for (const stage of ["objective", "details", "okr"] as const) expect(orientationBrief(at(stage))).not.toMatch(/propose_team/);
  });

  it("tells the Chief to explain how work gets done, then propose, once agreed", () => {
    expect(orientationBrief(at("team_pending"))).toMatch(/small team of AI agents.*propose_team/s);
  });

  /**
   * D1: she picks the shape from what the Boss said. She never asks him to classify his own request: at `details`
   * the product has done nothing for him, and a question like that is a form.
   */
  it("teaches her to pick the shape at the handoff and to say why", () => {
    const b = orientationBrief(at("details", { questionsAsked: 2 }));
    expect(b).toMatch(/initiative/);
    expect(b).toMatch(/project/);
    expect(b).toMatch(/Never ask the Boss which shape/);
    expect(b).toMatch(/say why in one sentence/);
  });

  /** D2: at `research` a project's next move is the plan, and the tree is not available to her at all. */
  it("sends a project to the plan and an initiative to the tree", () => {
    const project = orientationBrief(at("research", { shape: "project" }));
    expect(project).toMatch(/Write the plan/);
    expect(project).toMatch(/propose_team/);
    // She needs the tool's name to know which tool refuses her, so the copy keeps it and nothing asserts its absence.
    expect(project).toMatch(/`draft_okr_tree` refuses this company/);
    expect(project).toMatch(/This company has no key results/);
    expect(project).not.toMatch(/Do not propose that team yet/);

    const initiative = orientationBrief(at("research", { shape: "initiative" }));
    expect(initiative).toMatch(/draft_okr_tree/);
    expect(initiative).not.toMatch(/Write the plan/);
  });

  /** The four things a project's plan answers, in order, and the one it does not. */
  it("names what a project's plan says", () => {
    const b = orientationBrief(at("research", { shape: "project" }));
    expect(b).toMatch(/what you hand over/);
    expect(b).toMatch(/how you get there/);
    expect(b).toMatch(/who does it/);
    expect(b).toMatch(/what you are not doing/);
  });

  /** The Boss can change his mind, and she has a tool for that rather than a quiet rewrite. */
  it("names set_shape as how the Boss overrules her", () => {
    for (const stage of ["research", "okr", "team"] as const) {
      expect(orientationBrief(at(stage, { shape: "initiative" }))).toMatch(/set_shape/);
    }
  });

  /** The project path renders the whole state, so her brief says which shape she is acting on. */
  it("puts the shape in the state JSON", () => {
    expect(orientationBrief(at("research", { shape: "project" }))).toContain('"shape":"project"');
  });

  /**
   * D2: a running project has no numbers. The brief used to send her to watch stale and unmeasured key results and
   * to call `report_key_result`, which a project does not have and cannot do.
   */
  it("gives a running project the deliverable to watch instead of numbers", () => {
    const plan = { hires: [{ name: "Battlecard Lead", role: "Battlecard Lead", benched: false as const }], templateKey: null, deliverable: "A battlecard for each of the three competitors" };
    const b = orientationBrief(at("running", { shape: "project", proposal: plan }));
    expect(b).toMatch(/no numbers to watch/);
    expect(b).not.toMatch(/report_key_result/);
    expect(b).not.toMatch(/stale/);
    // Her own deliverable in the Go line, rather than the template fallback she never had.
    expect(b).toContain("A battlecard for each of the three competitors");
    // `GENERIC_DELIVERABLE` is module-private, so the assertion names the clause the fallback adds instead.
    expect(b).not.toMatch(/adapt the deliverable clause/);
  });

  it("still sends a running initiative to the numbers", () => {
    const b = orientationBrief(at("running", { shape: "initiative", proposal: { hires: [], templateKey: "video_production", deliverable: null } }));
    expect(b).toMatch(/report_key_result/);
    expect(b).toMatch(/stale/);
  });

  /**
   * D3: the plan answers how. She is told at the two stages where she writes it, because a field nobody is told
   * about is a field nobody fills, and the route refuses the proposal without it.
   */
  it("teaches her the operational layer where she proposes the team", () => {
    for (const stage of ["team_pending", "research"] as const) {
      const brief = orientationBrief(at(stage, stage === "research" ? { shape: "project" } : {}));
      expect(brief, stage).toMatch(/workstreams/);
      expect(brief, stage).toMatch(/hands over/);
    }
  });

  it("tells her which kind of work is which, and what each number needs", () => {
    const brief = orientationBrief(at("team_pending"));
    expect(brief).toMatch(/bounded/);
    expect(brief).toMatch(/repeats/);
    expect(brief).toMatch(/one number/);
    expect(brief).toMatch(/at least one piece of work/);
    // D5's rule out loud: a date only when the world fixed it.
    expect(brief).toMatch(/outside this company fixes the day/);
  });

  it("tells her a piece of work can be a test of a guess she recorded", () => {
    expect(orientationBrief(at("team_pending"))).toMatch(/testsAssumptionId/);
  });

  /** D2 and D3: a project's plan carries the same layer, and nothing on it has to repeat. */
  it("tells her a project's plan names no number and need not repeat", () => {
    const brief = orientationBrief(at("research", { shape: "project" }));
    expect(brief).toMatch(/workstreams/);
    expect(brief).toMatch(/No piece of work on a project names a number/);
    expect(brief).not.toMatch(/approach/);
  });

  it("renders the board state and the Boss's edits", () => {
    const b = orientationBrief(
      at("okr", {
        questionsAsked: 1,
        draft: { objective: "Become the channel runners come back to", keyResults: [aNumber()] },
        recentEdits: ["Subscribers target now 2,000"],
      }),
    );
    expect(b).toMatch(/Subscribers/);
    expect(b).toMatch(/2,000/);
    expect(b).toContain("Current state (JSON):");
  });

  it("names the proposal's template, custom when it has none", () => {
    const hires = [{ name: "Mara", role: "Producer", benched: false as const }];
    expect(orientationBrief(at("team", { proposal: { hires, templateKey: "video_production", deliverable: null } }))).toContain('"template":"video_production"');
    expect(orientationBrief(at("team", { proposal: { hires, templateKey: null, deliverable: null } }))).toContain('"template":"custom"');
  });

  it("tells the Chief at running not to post again while the Boss has not replied, and to end the run without a wake", () => {
    const brief = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production", deliverable: null } }));
    expect(brief).toContain("If the Boss has not replied since your last message, do not post again: end the run without a wake.");
    expect(orientationBrief(at("running"))).toMatch(/do not post again/);
  });

  it("says the approved line in its words at running, naming the template's first deliverable, and proposes nothing new", () => {
    const video = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production", deliverable: null } }));
    expect(video).toContain("They're hired and starting now. the Channel Analyst's niche map is the first thing they'll hand you. Watch them work below, and I'll say something here the moment there's news.");
    // The team is running by the time he reads this, so the line never sends him away from the page.
    expect(video).not.toMatch(/in about an hour/);
    expect(video).toMatch(/Do not propose anything new/);
    expect(video).not.toMatch(/adapt the deliverable clause/);
    const social = orientationBrief(at("running", { proposal: { hires: [], templateKey: "social_media", deliverable: null } }));
    expect(social).toContain("the Platform Analyst's audience read is the first thing they'll hand you.");
    expect(TEAM_TEMPLATES.video_production.roles.find((r) => r.key === "channel_analyst")?.firstDeliverable).toBe("the Channel Analyst's niche map");
  });

  /** P10b Task 11: the weekly refresh replaces the facts under the board, and the board keeps the marks. */
  it("tells the Chief at running that a stale or unmeasured number is the thing to raise with the Boss", () => {
    const brief = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production", deliverable: null } }));
    expect(brief).toContain("a number marked stale (the fact under it was replaced) or unmeasured (nobody can read it) is the thing to raise with the Boss");
    // Said once, at running, and not before: at `okr` the marks are already counted for her in their own clause.
    expect(orientationBrief(at("okr"))).not.toMatch(/the thing to raise with the Boss/);
  });

  it("leaves the deliverable clause to the Chief for a custom team, an unknown template, or no proposal", () => {
    for (const templateKey of ["newsletter", null]) {
      const other = orientationBrief(at("running", { proposal: { hires: [], templateKey, deliverable: null } }));
      expect(other).not.toContain("Channel Analyst");
      expect(other).toMatch(/They're hired and starting now\./);
      expect(other).toMatch(/adapt the deliverable clause to this team's lead/);
    }
    expect(orientationBrief(at("running"))).toMatch(/adapt the deliverable clause/);
  });

  it("renders nothing once the orientation is complete", () => {
    expect(orientationBrief(at("complete"))).toBe("");
  });
});

it("tells the Chief which template fits, and to name a hire for its work rather than as a person", () => {
  const b = orientationBrief(at("team_pending"));
  expect(b).toMatch(/video_production/);
  expect(b).toMatch(/social_media/);
  expect(b).toMatch(/Never a person's name/);
  expect(b).not.toMatch(/first and last/);
});
/**
 * She read her inbox, found no Boss reply and no marked number, and wrote "I posted nothing and scheduled no wake"
 * while thirteen of her team's deliverables sat in review behind her and every number stayed at zero.
 */
it("tells the Chief at running that clearing her team's review queue is her own work", () => {
  const brief = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production", deliverable: null } }));
  expect(brief).toMatch(/anything in review there is your team's finished work, waiting on you/);
  expect(brief).toMatch(/Clear the queue before you decide whether there is anything to tell him/);
  expect(brief).toMatch(/report it yourself with `report_key_result`/);
  expect(brief).toMatch(/still zero because the work has not reached it yet is correct/);
  expect(brief).toMatch(/Say nothing to him and still do the work above/);
});

