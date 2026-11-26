import { ACT_KINDS, ActKind, HINDSIGHT_OS_GUARDRAILS, ORGANIZATION_GUARDRAILS, RuleSetting, SERVER_HELD_ACTS, STANDARD_GUARDRAILS } from "../../src/domain/guardrails";

const BANNED = ["objective", "key result", "assumption", "org proposal", "workstream", "chief of staff", "company"];

describe("the acts the server holds", () => {
  it("lists act kinds only, once each, and leaves out the acts only the agents check", () => {
    for (const act of SERVER_HELD_ACTS) expect(ACT_KINDS).toContain(act);
    expect(new Set(SERVER_HELD_ACTS).size).toBe(SERVER_HELD_ACTS.length);
    for (const act of ["outside_tool_write", "message_many", "spend", "account_change", "accept_terms"] as const) expect(SERVER_HELD_ACTS).not.toContain(act);
  });

  it("holds a change of the pacing", () => {
    expect(SERVER_HELD_ACTS).toContain("change_pacing");
  });

  it("holds a change of the north star", () => {
    expect(SERVER_HELD_ACTS).toContain("change_north_star");
  });

  it("holds a decision on a hypothesis, and no standard guardrail names it", () => {
    expect(SERVER_HELD_ACTS).toContain("decide_hypothesis");
    expect(STANDARD_GUARDRAILS.some((g) => g.act === "decide_hypothesis")).toBe(false);
  });

  it("holds a goal that is set or changed, and the end of a goal, and no standard guardrail names the end", () => {
    expect(SERVER_HELD_ACTS).toContain("set_goal");
    expect(SERVER_HELD_ACTS).toContain("decide_goal");
    expect(STANDARD_GUARDRAILS.some((g) => g.act === "decide_goal")).toBe(false);
  });
});

describe("standard guardrails", () => {
  // Fifteen: 0098 dropped the delete guardrail. A tool that deletes asks first by its permission.
  it("has fifteen entries", () => {
    expect(STANDARD_GUARDRAILS).toHaveLength(15);
  });

  it("holds no delete. The tool's permission asks first", () => {
    expect(STANDARD_GUARDRAILS.some((g) => g.act === "delete_outside")).toBe(false);
  });

  /** 2026-11-20: a connection the person connected is the team's to use. No guardrail asks before a tool's first use. */
  it("holds no first use of a tool", () => {
    expect(STANDARD_GUARDRAILS.some((g) => g.act === "new_kind_of_act")).toBe(false);
  });

  it("holds a goal that the lead sets or changes", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "set_goal")).toMatchObject({ key: "set-goal", text: "Ask me before the lead sets or changes a goal." });
  });

  it("holds a change of the north star", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "change_north_star")).toMatchObject({ key: "change-north-star", text: "Ask me before the lead changes the north star." });
  });

  it("holds a change of the pacing", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "change_pacing")).toMatchObject({ key: "change-pacing", text: "Ask me before the lead changes how often the team plans and reviews." });
  });

  it("holds no new team or function for each function. The organization guardrail holds it once", () => {
    expect(STANDARD_GUARDRAILS.some((g) => g.act === "create_function")).toBe(false);
    expect(ORGANIZATION_GUARDRAILS).toEqual([{ key: "create-function", text: "Ask me before an agent creates a team, a function or installs a catalog entry.", act: "create_function" }]);
  });

  it("holds a retirement of an agent", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "retire_agent")).toMatchObject({ key: "retire-agent", text: "Ask me before an agent retires another agent." });
  });

  it("holds a pick of the repository", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "choose_repository")).toMatchObject({ key: "choose-repository", text: "Ask me before the lead picks the repository." });
  });

  it("holds a change of testing", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "change_testing")).toMatchObject({ key: "change-testing", text: "Ask me before the lead turns testing on or off." });
  });

  it("holds a cancel of a task the agent did not create", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "cancel_task")).toMatchObject({ key: "cancel-task", text: "Ask me before an agent cancels a task it did not create." });
  });

  it("holds the acceptance of the team's plan", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "accept_plan")).toMatchObject({ key: "accept-plan", text: "Ask me before the team's plan is accepted." });
  });

  it("holds a merge and a close of a pull request", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "merge_pull_request")).toMatchObject({ key: "merge-pull-request", text: "Ask me before a pull request is merged." });
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "close_pull_request")).toMatchObject({ key: "close-pull-request", text: "Ask me before an agent closes a pull request with no merge." });
  });

  it("holds the approval of a preview", () => {
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "approve_preview")).toMatchObject({ key: "approve-preview", text: "Ask me to approve the preview of a pull request before it can be merged." });
  });

  it("uses a valid act kind in each entry", () => {
    for (const g of STANDARD_GUARDRAILS) expect(ActKind.safeParse(g.act).success).toBe(true);
  });

  it("keeps each text under 20 words", () => {
    for (const g of STANDARD_GUARDRAILS) expect(g.text.split(/\s+/).length).toBeLessThan(20);
  });

  it("sets recipientsOver 10 on message-many", () => {
    const g = STANDARD_GUARDRAILS.find((x) => x.key === "message-many");
    expect(g?.setting).toEqual({ recipientsOver: 10 });
    expect(RuleSetting.safeParse(g?.setting).success).toBe(true);
  });

  it("uses no banned word", () => {
    for (const g of STANDARD_GUARDRAILS) {
      for (const word of BANNED) expect(g.text.toLowerCase()).not.toContain(word);
    }
  });

  it("has unique keys", () => {
    const keys = STANDARD_GUARDRAILS.map((g) => g.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("lists twenty-six act kinds", () => {
    expect([...ACT_KINDS]).toEqual([
      "send_out_deliverable", "outside_tool_write", "message_many", "spend", "delete_outside",
      "account_change", "accept_terms", "new_kind_of_act", "hire_agent", "change_skill",
      "approve_preview", "merge_pull_request", "accept_plan", "cancel_task", "change_testing",
      "choose_repository", "create_function", "retire_agent", "close_pull_request",
      "change_north_star", "set_goal", "decide_goal", "change_pacing", "schedule_work",
      "decide_hypothesis", "keep_page",
    ]);
  });

  /** Part C2: only the person adds a rule that holds a skill change. */
  it("has no guardrail that holds a skill change", () => {
    expect(STANDARD_GUARDRAILS.some((g) => g.act === "change_skill")).toBe(false);
  });

  it("rejects unknown setting keys", () => {
    expect(RuleSetting.safeParse({ sampleOneIn: 1 }).success).toBe(false);
    expect(RuleSetting.safeParse({ other: 1 }).success).toBe(false);
  });
});

describe("the guardrails of the Hindsight OS group (Task C2)", () => {
  it("are the standard guardrails on acts inside Hindsight OS, in order, each with a phrase", () => {
    expect(HINDSIGHT_OS_GUARDRAILS.map((guardrail) => guardrail.act)).toEqual(["approve_preview", "merge_pull_request", "close_pull_request", "accept_plan", "cancel_task", "change_testing", "choose_repository", "retire_agent", "change_pacing", "change_north_star", "set_goal"]);
    for (const guardrail of STANDARD_GUARDRAILS) expect(guardrail.phrase !== undefined, guardrail.key).toBe(SERVER_HELD_ACTS.includes(guardrail.act));
  });
});
