import { decisionOf, describeDecision, ObjectiveDecision, OkrTreeDraft } from "./okr-tree";

const FINDING = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const ASSUMPTION = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51";

const keyResult = (overrides: Record<string, unknown> = {}) => ({
  metric: "Subscribers",
  unit: "count",
  target: 1000,
  dueDate: "2027-04-01",
  kind: "lagging",
  basis: { kind: "boss", note: "You said a thousand by April" },
  ...overrides,
});

const node = (overrides: Record<string, unknown> = {}) => ({
  title: "Publish every week without fail",
  why: "A channel nobody can predict is a channel nobody comes back to",
  ...overrides,
});

const draft = (overrides: Record<string, unknown> = {}) => ({
  objective: { title: "Become the channel runners come back to", decision: "as_is" },
  children: [node({ keyResults: [keyResult()] })],
  research: {},
  ...overrides,
});

describe("OkrTreeDraft", () => {
  it("parses a three-level tree with the numbers on the leaves, and defaults the note and the research lists", () => {
    const parsed = OkrTreeDraft.parse(
      draft({
        children: [node({ children: [node({ title: "Ship a gear review a week", keyResults: [keyResult()] })] })],
      }),
    );
    expect(parsed.objective.decisionNote).toBe("");
    expect(parsed.research).toEqual({ findingIds: [], assumptionIds: [] });
    expect(parsed.children[0]?.children?.[0]?.keyResults?.[0]?.measurement).toEqual({ kind: "boss", cadence: "weekly", connectionId: null });
  });

  it("rejects a digit in any title: the number belongs to a key result, where it has a date and a basis", () => {
    expect(OkrTreeDraft.safeParse(draft({ objective: { title: "Reach 1000 subscribers", decision: "as_is" } })).success).toBe(false);
    expect(OkrTreeDraft.safeParse(draft({ children: [node({ title: "Publish 52 videos", keyResults: [keyResult()] })] })).success).toBe(false);
  });

  it("rejects key results on a sub-objective that has children of its own", () => {
    const refused = OkrTreeDraft.safeParse(
      draft({ children: [node({ keyResults: [keyResult()], children: [node({ title: "Ship a gear review a week" })] })] }),
    );
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.path).toEqual(["children"]);
  });

  it("rejects a fourth level: a tree the Boss cannot hold in his head is not a decomposition", () => {
    const refused = OkrTreeDraft.safeParse(
      draft({ children: [node({ children: [node({ children: [node()] })] })] }),
    );
    expect(refused.success).toBe(false);
  });

  it("rejects a basis the research does not name, and takes it once it is named", () => {
    const onAFinding = { children: [node({ keyResults: [keyResult({ basis: { kind: "finding", id: FINDING } })] })] };
    const refused = OkrTreeDraft.safeParse(draft(onAFinding));
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.path).toEqual(["research"]);
    expect(OkrTreeDraft.safeParse(draft({ ...onAFinding, research: { findingIds: [FINDING] } })).success).toBe(true);
    // A finding id listed among the assumptions is not the same claim, so it does not satisfy a finding basis.
    expect(OkrTreeDraft.safeParse(draft({ ...onAFinding, research: { assumptionIds: [FINDING] } })).success).toBe(false);
  });

  it("names an assumption's id in the research too, so an untested guess is declared rather than buried", () => {
    const onAGuess = { children: [node({ keyResults: [keyResult({ basis: { kind: "assumption", id: ASSUMPTION } })] })] };
    expect(OkrTreeDraft.safeParse(draft(onAGuess)).success).toBe(false);
    expect(OkrTreeDraft.safeParse(draft({ ...onAGuess, research: { assumptionIds: [ASSUMPTION] } })).success).toBe(true);
  });

  it("bounds the siblings at four and the numbers on a leaf at three, and refuses a tree with no children at all", () => {
    expect(OkrTreeDraft.safeParse(draft({ children: [] })).success).toBe(false);
    expect(OkrTreeDraft.safeParse(draft({ children: Array.from({ length: 5 }, () => node({ keyResults: [keyResult()] })) })).success).toBe(false);
    expect(OkrTreeDraft.safeParse(draft({ children: [node({ keyResults: Array.from({ length: 4 }, () => keyResult()) })] })).success).toBe(false);
  });

  it("refuses a sub-objective that cannot say why it is on the tree, and an unknown key beside it", () => {
    expect(OkrTreeDraft.safeParse(draft({ children: [{ title: "Publish every week without fail", keyResults: [keyResult()] }] })).success).toBe(false);
    expect(OkrTreeDraft.safeParse(draft({ children: [node({ why: "   " })] })).success).toBe(false);
    expect(OkrTreeDraft.safeParse(draft({ children: [node({ owner: "Mara" })] })).success).toBe(false);
  });

  it("carries what she did with the Boss's words, and refuses a move she did not make", () => {
    expect(ObjectiveDecision.options).toEqual(["as_is", "clarified", "scoped", "pushed_back"]);
    const scoped = OkrTreeDraft.parse(draft({ objective: { title: "Make the channel pay for itself", decision: "scoped", decisionNote: "You said this year; the Partner Program takes two quarters, so I scoped it to April." } }));
    expect(scoped.objective.decision).toBe("scoped");
    expect(OkrTreeDraft.safeParse(draft({ objective: { title: "Make the channel pay for itself", decision: "rewritten" } })).success).toBe(false);
  });
});

/**
 * The one format the decision travels in. Both halves live here because the web renders the badge off a goal's
 * description: a reader in the server only would be a second parser in the browser.
 */
describe("the decision on a root objective's description", () => {
  it("writes the decision on the first line and the note from the second, and reads both back", () => {
    const written = describeDecision("clarified", "  You said a channel runners come back to; I read that as subscribers who watch more than one video.  ");
    expect(written).toBe("Decision: clarified\nYou said a channel runners come back to; I read that as subscribers who watch more than one video.");
    expect(decisionOf(written)).toEqual({ decision: "clarified", note: "You said a channel runners come back to; I read that as subscribers who watch more than one video." });
  });

  it("keeps the words alone when she changed nothing, and reads an empty note back", () => {
    expect(describeDecision("as_is", "   ")).toBe("Decision: as_is");
    expect(decisionOf("Decision: as_is")).toEqual({ decision: "as_is", note: "" });
  });

  it("answers null for a description that is not one of ours — a sub-objective's `why`, or an operator's prose", () => {
    expect(decisionOf("The channel cannot pay for itself until the platform lets it")).toBeNull();
    expect(decisionOf("")).toBeNull();
    expect(decisionOf("Decision: rewritten\nI changed the words")).toBeNull();
  });
});
