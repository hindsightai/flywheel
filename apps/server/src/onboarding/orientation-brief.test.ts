import { TEAM_TEMPLATES } from "@hindsight-os/shared";
import type { OrientationPrompt } from "../services/orientation";
import { orientationBrief } from "./orientation-brief";

const at = (stage: OrientationPrompt["stage"], rest: Partial<OrientationPrompt> = {}): OrientationPrompt => ({ stage, questionsAsked: 0, draft: null, proposal: null, recentEdits: [], ...rest });

describe("orientationBrief", () => {
  it("teaches the frame and forbids drafting at the objective stage", () => {
    const b = orientationBrief(at("objective"));
    expect(b).toMatch(/Do not draft key results yet/);
    expect(b).toMatch(/Use LinkedIn to advance my career/);
  });

  it("runs discovery until the three things are known, names the gate for the Boss's kind of objective, and never drafts from the starter", () => {
    const b = orientationBrief(at("details", { questionsAsked: 1 }));
    expect(b).toMatch(/starting point/);
    expect(b).toMatch(/already earning or monetized/);
    expect(b).toMatch(/who it is for/);
    expect(b).toMatch(/how much, by when/);
    expect(b).toMatch(/Partner Program/);
    expect(b).toMatch(/Draft only when you have all three/);
    expect(b).toMatch(/Never draft from the starter alone/);
    expect(b).not.toMatch(/do not ask another/);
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
    expect(video).toContain("Approved. I'm briefing the team now. The first thing you'll see is the Channel Analyst's niche map, in about an hour. I'll check in here when there's something worth your time.");
    expect(video).toMatch(/Do not propose anything new/);
    expect(video).not.toMatch(/adapt the deliverable clause/);
    const social = orientationBrief(at("running", { proposal: { hires: [], templateKey: "social_media" } }));
    expect(social).toContain("The first thing you'll see is the Platform Analyst's audience read, in about an hour.");
    expect(TEAM_TEMPLATES.video_production.roles.find((r) => r.key === "channel_analyst")?.firstDeliverable).toBe("the Channel Analyst's niche map");
  });

  it("leaves the deliverable clause to the Chief for a custom team, an unknown template, or no proposal", () => {
    for (const templateKey of ["newsletter", null]) {
      const other = orientationBrief(at("running", { proposal: { hires: [], templateKey } }));
      expect(other).not.toContain("Channel Analyst");
      expect(other).toMatch(/Approved\. I'm briefing the team now\./);
      expect(other).toMatch(/adapt the deliverable clause to this team's lead/);
    }
    expect(orientationBrief(at("running"))).toMatch(/adapt the deliverable clause/);
  });

  it("renders nothing once the orientation is complete", () => {
    expect(orientationBrief(at("complete"))).toBe("");
  });
});

it("tells the Chief which template fits and to name people like people, once agreed", () => {
  const b = orientationBrief({ stage: "team_pending", questionsAsked: 0, draft: null, proposal: null, recentEdits: [] });
  expect(b).toMatch(/video_production/);
  expect(b).toMatch(/social_media/);
  expect(b).toMatch(/first and last/);
});
