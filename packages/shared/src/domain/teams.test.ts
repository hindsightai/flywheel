import { HOW_YOU_WORK } from "./roles";
import { composeHireCharter, TEAM_TEMPLATE_KEYS, TEAM_TEMPLATES, templateRole } from "./teams";

describe("team templates", () => {
  it("ships two templates whose roles are media roles that each name a key result to own", () => {
    expect(Object.keys(TEAM_TEMPLATES).sort()).toEqual(["social_media", "video_production"]);
    expect([...TEAM_TEMPLATE_KEYS].sort()).toEqual(["social_media", "video_production"]);
    for (const t of Object.values(TEAM_TEMPLATES)) {
      expect(t.roles.length).toBeGreaterThanOrEqual(3);
      expect(t.roles.filter((r) => r.lead)).toHaveLength(1);
      expect(t.starterObjective.length).toBeGreaterThan(0);
      for (const r of t.roles) {
        expect(r.charter, r.key).not.toMatch(/software|engineer/i);
        expect(r.ownsHint.length, r.key).toBeGreaterThan(0);
        expect(r.firstDeliverable.length, r.key).toBeGreaterThan(0);
      }
    }
  });

  it("names the spec's roles under stable keys, with the browser only where the role reads the outside", () => {
    expect(TEAM_TEMPLATES.video_production.roles.map((r) => r.key)).toEqual(["showrunner", "channel_analyst", "writer", "thumbnail_title_lead"]);
    expect(TEAM_TEMPLATES.social_media.roles.map((r) => r.key)).toEqual(["head_of_audience", "platform_analyst", "community_manager", "scheduler"]);
    expect(TEAM_TEMPLATES.video_production.roles.find((r) => r.lead)?.title).toBe("Showrunner");
    expect(TEAM_TEMPLATES.social_media.roles.find((r) => r.lead)?.title).toBe("Head of Audience");
    const withBrowser = Object.values(TEAM_TEMPLATES)
      .flatMap((t) => t.roles)
      .filter((r) => r.tools.includes("browser"))
      .map((r) => r.key)
      .sort();
    expect(withBrowser).toEqual(["channel_analyst", "community_manager", "platform_analyst"]);
    expect(TEAM_TEMPLATES.video_production.starterObjective).toBe("Create a YouTube channel to make money");
    expect(TEAM_TEMPLATES.social_media.starterObjective).toBe("Use LinkedIn to advance my career");
  });

  it("finds a role by template and role key, and returns null for anything else", () => {
    const role = templateRole("video_production", "channel_analyst");
    expect(role?.title).toBe("Channel Analyst");
    expect(role?.firstDeliverable).toBe("the Channel Analyst's niche map");
    expect(templateRole("nope", "x")).toBeNull();
    expect(templateRole("video_production", "x")).toBeNull();
    expect(templateRole(null, "channel_analyst")).toBeNull();
    expect(templateRole("video_production", undefined)).toBeNull();
  });

  it("composes a charter from the role, the objective and the mission, in that order", () => {
    const c = composeHireCharter({
      roleTitle: "Channel Analyst",
      roleCharter: "You study what is winning…",
      objective: "Become the channel runners come back to",
      mission: "Owns Subscribers: 0 → 1,000 by April.",
    });
    expect(c.indexOf("Channel Analyst")).toBeLessThan(c.indexOf("Become the channel"));
    expect(c.indexOf("Become the channel")).toBeLessThan(c.indexOf("Owns Subscribers"));
    expect(c.startsWith("# Channel Analyst\n\nYou study what is winning…\n\n## The objective you serve\n")).toBe(true);
    expect(c).toContain("## Your mission\nOwns Subscribers: 0 → 1,000 by April.");
    expect(c.endsWith(HOW_YOU_WORK)).toBe(true);
  });
});
