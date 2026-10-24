import type { OrientationPrompt } from "../services/orientation";
import { orientationBrief } from "./orientation-brief";

const at = (stage: OrientationPrompt["stage"], rest: Partial<OrientationPrompt> = {}): OrientationPrompt => ({ stage, questionsAsked: 0, draft: null, proposal: null, recentEdits: [], ...rest });

describe("orientationBrief", () => {
  it("teaches the frame and forbids drafting at the objective stage", () => {
    const b = orientationBrief(at("objective"));
    expect(b).toMatch(/Do not draft key results yet/);
    expect(b).toMatch(/Use LinkedIn to advance my career/);
  });

  it("allows one more question after the first, and forces a draft after two", () => {
    const one = orientationBrief(at("details", { questionsAsked: 1 }));
    expect(one).toMatch(/ONE more/);
    expect(one).toMatch(/draft now/i);
    const two = orientationBrief(at("details", { questionsAsked: 2 }));
    expect(two).toMatch(/draft now/i);
    expect(two).not.toMatch(/ONE more/);
    expect(two).toMatch(/do not ask another/);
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
        draft: { objective: "Become the channel runners come back to", keyResults: [{ metric: "Subscribers", current: 0, target: 1000, unit: "count", dueDate: "2027-04-01", owner: null }] },
        recentEdits: ["Subscribers target now 2,000"],
      }),
    );
    expect(b).toMatch(/Subscribers/);
    expect(b).toMatch(/2,000/);
    expect(b).toContain("Current state (JSON):");
  });

  it("names the proposal's template, custom when it has none", () => {
    const hires = [{ name: "Mara", role: "Producer", benched: false as const }];
    expect(orientationBrief(at("team", { proposal: { hires, templateKey: "video" } }))).toContain('"template":"video"');
    expect(orientationBrief(at("team", { proposal: { hires, templateKey: null } }))).toContain('"template":"custom"');
  });

  it("says the approved line in its words at running, with the niche map for a video team, and proposes nothing new", () => {
    const video = orientationBrief(at("running", { proposal: { hires: [], templateKey: "video" } }));
    expect(video).toContain("Approved. I'm briefing the team now. The first thing you'll see is the Channel Analyst's niche map, in about an hour. I'll check in here when there's something worth your time.");
    expect(video).toMatch(/Do not propose anything new/);
    const other = orientationBrief(at("running", { proposal: { hires: [], templateKey: "newsletter" } }));
    expect(other).not.toContain("Channel Analyst");
    expect(other).toMatch(/Approved\. I'm briefing the team now\./);
  });

  it("renders nothing once the orientation is complete", () => {
    expect(orientationBrief(at("complete"))).toBe("");
  });
});
