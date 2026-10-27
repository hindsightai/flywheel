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
    expect(orientationBrief(at("team", { proposal: { hires, templateKey: "video_production" } }))).toContain('"template":"video_production"');
    expect(orientationBrief(at("team", { proposal: { hires, templateKey: null } }))).toContain('"template":"custom"');
  });

  it("tells the Chief at running not to post again while the Boss has not replied, and to end the run without a wake", () => {
    const brief = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production" } }));
    expect(brief).toContain("If the Boss has not replied since your last message, do not post again: end the run without a wake.");
    expect(orientationBrief(at("running"))).toMatch(/do not post again/);
  });

  it("says the approved line in its words at running, naming the template's first deliverable, and proposes nothing new", () => {
    const video = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production" } }));
    expect(video).toContain("They're hired and starting now. the Channel Analyst's niche map is the first thing they'll hand you. Watch them work below, and I'll say something here the moment there's news.");
    // The team is running by the time he reads this, so the line never sends him away from the page.
    expect(video).not.toMatch(/in about an hour/);
    expect(video).toMatch(/Do not propose anything new/);
    expect(video).not.toMatch(/adapt the deliverable clause/);
    const social = orientationBrief(at("running", { proposal: { hires: [], templateKey: "social_media" } }));
    expect(social).toContain("the Platform Analyst's audience read is the first thing they'll hand you.");
    expect(TEAM_TEMPLATES.video_production.roles.find((r) => r.key === "channel_analyst")?.firstDeliverable).toBe("the Channel Analyst's niche map");
  });

  /** P10b Task 11: the weekly refresh replaces the facts under the board, and the board keeps the marks. */
  it("tells the Chief at running that a stale or unmeasured number is the thing to raise with the Boss", () => {
    const brief = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production" } }));
    expect(brief).toContain("a number marked stale — the fact under it was replaced — or unmeasured — nobody can read it — is the thing to raise with the Boss");
    // Said once, at running, and not before: at `okr` the marks are already counted for her in their own clause.
    expect(orientationBrief(at("okr"))).not.toMatch(/the thing to raise with the Boss/);
  });

  it("leaves the deliverable clause to the Chief for a custom team, an unknown template, or no proposal", () => {
    for (const templateKey of ["newsletter", null]) {
      const other = orientationBrief(at("running", { proposal: { hires: [], templateKey } }));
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
  const brief = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video_production" } }));
  expect(brief).toMatch(/anything in review there is your team's finished work, waiting on you/);
  expect(brief).toMatch(/Clear the queue before you decide whether there is anything to tell him/);
  expect(brief).toMatch(/report it yourself with `report_key_result`/);
  expect(brief).toMatch(/still zero because the work has not reached it yet is correct/);
  expect(brief).toMatch(/Say nothing to him and still do the work above/);
});

