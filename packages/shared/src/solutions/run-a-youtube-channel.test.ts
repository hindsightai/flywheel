import { describe, expect, it } from "vitest";
import { PRESETS, Solution } from "../api/solutions";
import { RUN_A_YOUTUBE_CHANNEL } from "./run-a-youtube-channel";
import { SOLUTIONS, findSolution, solutionSummaries } from "./index";

/**
 * The catalog entry, against the schema and against the spec's own figures.
 *
 * The constant parses at import, so a broken entry fails every suite that touches it. These tests say which
 * figure moved when one does: five agents, eleven skills, seven routines, three documents and the draft plan.
 */
describe("run a YouTube channel", () => {
  it("parses against the schema", () => {
    expect(Solution.safeParse(RUN_A_YOUTUBE_CHANNEL).success).toBe(true);
  });

  it("is the first entry in the catalog, under its own key", () => {
    expect(findSolution("run-a-youtube-channel")).toBe(RUN_A_YOUTUBE_CHANNEL);
    expect(findSolution("send-invoices")).toBeNull();
    expect(Object.keys(SOLUTIONS)[0]).toBe("run-a-youtube-channel");
    expect(solutionSummaries()[0]).toEqual({ key: "run-a-youtube-channel", name: "Run a YouTube channel", oneLine: RUN_A_YOUTUBE_CHANNEL.identity.oneLine, category: "marketing", behavesLike: "artifact", roleCount: 5, routineCount: 8, measures: ["Video views", "Watch time", "Video engagement"], tools: ["youtube", "vimeo", "wistia"] });
  });

  it("declares five roles and five agents, with the models and the effort the catalog records", () => {
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.roles.map((role) => [role.key, role]));
    expect(RUN_A_YOUTUBE_CHANNEL.roles).toHaveLength(5);
    expect(RUN_A_YOUTUBE_CHANNEL.roles.reduce((total, role) => total + role.count, 0)).toBe(5);
    expect(byKey.get("producer")).toMatchObject({ models: ["opus"], effort: "high", count: 1, lead: true });
    expect(byKey.get("researcher")).toMatchObject({ models: ["sonnet"], effort: "medium", count: 1 });
    expect(byKey.get("editor")).toMatchObject({ models: ["opus"], effort: "medium", count: 1 });
    expect(byKey.get("reviewer")).toMatchObject({ models: ["sonnet"], effort: "medium", count: 1 });
    expect(byKey.get("publisher")).toMatchObject({ models: ["sonnet"], effort: "low", count: 1 });
  });

  it("gives twelve skills to the four roles that make or judge a video, and nine to the other two", () => {
    const skillsOf = (role: string) => RUN_A_YOUTUBE_CHANNEL.skills.filter((skill) => skill.roles.includes(role)).map((skill) => skill.slug);
    // Fourteen declared: the twelve, writing-a-plan for the Producer, who leads, and testing-a-strategy for
    // the Producer and the Editor (Task 4.6). Part E3 gave every role learning-from-results.
    expect(RUN_A_YOUTUBE_CHANNEL.skills).toHaveLength(14);
    expect(skillsOf("producer")).toHaveLength(14);
    expect(skillsOf("editor")).toHaveLength(13);
    expect(skillsOf("reviewer")).toHaveLength(12);
    for (const role of ["producer", "researcher", "editor", "reviewer", "publisher"]) expect(skillsOf(role)).toContain("learning-from-results");
    expect(skillsOf("producer")).toContain("testing-a-strategy");
    expect(skillsOf("editor")).toContain("testing-a-strategy");
    for (const role of ["researcher", "publisher"]) {
      expect(skillsOf(role)).toHaveLength(9);
      expect(skillsOf(role)).not.toContain("motion-design");
      expect(skillsOf(role)).not.toContain("script-craft");
      expect(skillsOf(role)).not.toContain("visual-review");
    }
  });

  /**
   * Eight routines, and none of them names a format.
   *
   * A routine per format meant a Producer per format, and a channel has one Producer who owns it. What the
   * channel makes comes out of the first work item and the Researcher's topic list.
   */
  it("declares eight routines, all running, with the cron the live channel uses", () => {
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => [routine.key, routine]));
    expect(RUN_A_YOUTUBE_CHANNEL.routines).toHaveLength(8);
    expect(RUN_A_YOUTUBE_CHANNEL.routines.filter((routine) => routine.enabled)).toHaveLength(8);
    // Part E4: the lead reviews the results of the settled videos before the weekly review.
    expect(byKey.get("results-review")).toMatchObject({ name: "Results review", cron: "0 13 * * 0", ownerRole: "producer" });
    expect(byKey.get("daily-start")).toMatchObject({ cron: "15 8 * * *", ownerRole: "producer" });
    expect(byKey.get("daily-report")).toMatchObject({ cron: "40 6 * * *", ownerRole: "producer" });
    expect(byKey.get("weekly-review")).toMatchObject({ name: "Weekly review", cron: "40 14 * * 0", ownerRole: "producer" });
    expect(byKey.get("topic-backlog")).toMatchObject({ cron: "0 5 * * 1,3,5", ownerRole: "researcher" });
    expect(byKey.get("channel-scouting")).toMatchObject({ cron: "20 11 * * 1,4", ownerRole: "researcher" });
    expect(byKey.get("studio-reading")).toMatchObject({ cron: "0 7,19 * * *", ownerRole: "publisher" });
    // The only routine that reads numbers. Its task names these three keys and the page they are read on.
    expect(byKey.get("studio-reading")?.reads).toEqual(["video-views", "watch-time", "video-engagement"]);
    for (const routine of RUN_A_YOUTUBE_CHANNEL.routines.filter((r) => r.key !== "studio-reading")) expect(routine.reads).toEqual([]);
    expect(byKey.get("comment-replies")).toMatchObject({ cron: "10 17 * * *", ownerRole: "publisher" });
    expect(byKey.get("weekly-explainer")).toBeUndefined();
    for (const routine of RUN_A_YOUTUBE_CHANNEL.routines) expect(routine.timezone).toBe("America/Chicago");
  });

  it("gives no routine to an Editor or to the Reviewer", () => {
    const owners = new Set(RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => routine.ownerRole));
    expect(owners).toEqual(new Set(["producer", "researcher", "publisher"]));
  });

  it("tracks and produces the same type, and says what finishes one", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.tracks!.key).toBe("short-video");
    expect(RUN_A_YOUTUBE_CHANNEL.tracks!.fields.map((field) => field.name)).toEqual(["title", "duration-seconds", "resolution", "file", "sha256", "hook", "topic", "thumbnail-style", "slot"]);
    expect(RUN_A_YOUTUBE_CHANNEL.produces).toHaveLength(1);
    expect(RUN_A_YOUTUBE_CHANNEL.produces[0]).toMatchObject({ key: "short-video", completedBy: "publish" });
  });

  /** Part 4: a reading of a video copies these into its dimensions, so a number splits by the choice. */
  it("records four choices on a video: the hook, the length, the topic and the thumbnail style", () => {
    const choices = RUN_A_YOUTUBE_CHANNEL.tracks!.fields.filter((field) => field.choice);
    expect(choices.map((field) => field.name)).toEqual(["duration-seconds", "hook", "topic", "thumbnail-style"]);
    expect(choices.find((field) => field.name === "topic")).toMatchObject({ kind: "text", required: true });
    expect(choices.find((field) => field.name === "thumbnail-style")).toMatchObject({ kind: "text", required: false });
  });

  it("behaves like an artifact, and promises four slots a day with a cap of eight", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.behavesLike).toBe("artifact");
    expect(PRESETS[RUN_A_YOUTUBE_CHANNEL.behavesLike].reviewableOutput).toBe(true);
    expect(RUN_A_YOUTUBE_CHANNEL.promises).toMatchObject({ kind: "clock_slot", times: ["08:00", "11:00", "14:00", "18:00"], timezone: "America/Chicago", wipCap: 8 });
  });

  /**
   * The live channel's pipeline, from `channel-playbook/channels.md`: "One video, start to finish".
   *
   * Four stages, not five. The review is a review step on the build rather than a stage, and the editor whose
   * turn it is writes the script as well as building it.
   */
  it("runs the four stages of one video, each owned by one role, ending at upload", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.steps.map((step) => [step.key, step.ownerRole])).toEqual([
      ["fact-sheet", "researcher"],
      ["script", "editor"],
      ["build", "editor"],
      ["upload", "publisher"],
    ]);
    expect(RUN_A_YOUTUBE_CHANNEL.steps.at(-1)?.next).toEqual([]);
  });

  /**
   * Task 9.4: the entry hands the Producer a draft plan. The four other roles are suggestions in it, each with a
   * reason and a short charter. Nothing the agents read names a direction document.
   */
  it("hands the Producer a draft plan that suggests the four other roles", () => {
    const plan = RUN_A_YOUTUBE_CHANNEL.plan!;
    expect(plan.team.map((member) => member.role)).toEqual(["producer", "researcher", "editor", "reviewer", "publisher"]);
    for (const member of plan.team) expect(member.reason.length, member.role).toBeGreaterThan(0);
    for (const member of plan.team.slice(1)) {
      expect(member.charter.length, member.role).toBeGreaterThan(0);
      expect(member.charter.length, member.role).toBeLessThanOrEqual(700);
    }
    for (const role of RUN_A_YOUTUBE_CHANNEL.roles.filter((candidate) => !candidate.lead)) expect(role.charter, role.key).toBe("");
    expect(plan.measures[0]).toBe("Views a day = videos published a day × views per video.");
    const agentText = [...RUN_A_YOUTUBE_CHANNEL.roles.flatMap((role) => [role.job, role.charter]), ...plan.team.map((member) => member.charter), ...RUN_A_YOUTUBE_CHANNEL.routines.flatMap((routine) => [routine.name, routine.instruction])];
    for (const text of agentText) expect(text).not.toMatch(/direction|mission/i);
    expect(RUN_A_YOUTUBE_CHANNEL.roles.find((role) => role.key === "producer")!.charter).toMatch(/write_plan/);
  });

  it("keeps three documents, and says who writes each", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.documents.map((doc) => doc.key)).toEqual(["release-record", "channel-changes", "targets"]);
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.documents.map((doc) => [doc.key, doc]));
    expect(byKey.get("release-record")).toMatchObject({ writtenByRoles: ["publisher"] });
    expect(byKey.get("channel-changes")).toMatchObject({ writtenByRoles: ["publisher"] });
    expect(byKey.get("targets")).toMatchObject({ writtenByTeamLead: true, writtenByRoles: [] });
  });

  /**
   * Four pieces of setup: one sign-in and three answers.
   *
   * `new-channel/SKILL.md` on the live company: "Creating the channel, its handle and its verification are not
   * board steps." An agent with the seller browser and the vault makes the channel under the business Google
   * login, and the video engine is already on the media runner. So the person signs in once. The person also
   * says what the channel is about, which handle it has or should have, and what it should reach. Only the
   * first answer holds the work.
   */
  it("asks a person three questions and needs one account signed in", () => {
    const { asks, connections } = RUN_A_YOUTUBE_CHANNEL.startingWork;
    // Task 2.1: the handle and the goal are answers now. Before, they were holes the pick never filled.
    expect(asks.map((ask) => ask.key)).toEqual(["what-the-channel-is-about", "which-channel", "what-the-channel-should-reach"]);
    expect(asks.map((ask) => ask.blocks)).toEqual([true, false, false]);
    expect(connections.map((connection) => connection.key)).toEqual(["google"]);
    expect(connections[0]).toMatchObject({ kind: "video-hosting", suggested: "youtube" });
  });

  /** Task 9.4: no work starts before the person accepts the plan. The Producer files the first task of each process. */
  it("starts no work before the plan", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.startingWork.begins).toEqual([]);
  });

  it("reads three numbers from a page, and holds each video for approval", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.reports).toHaveLength(3);
    // `browser` and not `connector`: no connector can read a view count, so the solution names what reads it.
    // Each line names the page as well, which is what the server compares the agent's browser against.
    for (const report of RUN_A_YOUTUBE_CHANNEL.reports) {
      expect(report).toMatchObject({ source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAt: "07:00" });
    }
    // The old stop on a change of strategy is gone: the plan belongs to the lead. A reply to a comment
    // started at never, so it has no rule, and an agent may reply.
    expect(RUN_A_YOUTUBE_CHANNEL.rules).toEqual([{ text: "Hold every short video for my approval before it goes out.", act: "send_out_deliverable" }]);
  });
});
