import { describe, expect, it } from "vitest";
import { PRESETS, Solution } from "../../src/api/solutions";
import { RUN_A_YOUTUBE_CHANNEL } from "../../src/solutions/run-a-youtube-channel";
import { SOLUTIONS, findSolution, solutionSummaries } from "../../src/solutions/index";

/**
 * The catalog entry, against the schema and against the spec's own figures.
 *
 * The constant parses at import, so a broken entry fails every suite that touches it. These tests say which
 * figure moved when one does: five agents, eighteen skills, seven routines, four documents and the draft plan.
 */
describe("run a YouTube channel", () => {
  it("parses against the schema", () => {
    expect(Solution.safeParse(RUN_A_YOUTUBE_CHANNEL).success).toBe(true);
  });

  it("is the first entry in the catalog, under its own key", () => {
    expect(findSolution("run-a-youtube-channel")).toBe(RUN_A_YOUTUBE_CHANNEL);
    expect(findSolution("send-invoices")).toBeNull();
    expect(Object.keys(SOLUTIONS)[0]).toBe("run-a-youtube-channel");
    expect(solutionSummaries()[0]).toEqual({ key: "run-a-youtube-channel", name: "Run a YouTube channel", oneLine: RUN_A_YOUTUBE_CHANNEL.identity.oneLine, category: "marketing", behavesLike: "artifact", roleCount: 5, routineCount: 7, measures: ["Video views", "Watch time", "Video engagement"], tools: ["youtube", "vimeo", "wistia"] });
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

  it("gives eleven skills to the four roles that make or judge a video, and eight to the other two", () => {
    const skillsOf = (role: string) => RUN_A_YOUTUBE_CHANNEL.skills.filter((skill) => skill.roles.includes(role)).map((skill) => skill.slug);
    // Eighteen declared: the eleven, writing-the-first-plan, changing-the-plan, keeping-hypotheses, planning-the-schedule-of-a-goal,
    // reviewing-the-strategy and keeping-team-pages for the Producer, who leads, and testing-two-values-of-a-choice for the
    // Producer and the Editor (Task 4.6). Part E3 gave every role learning-from-results.
    expect(RUN_A_YOUTUBE_CHANNEL.skills).toHaveLength(18);
    expect(skillsOf("producer")).toHaveLength(18);
    expect(skillsOf("producer")).toContain("keeping-team-pages");
    expect(skillsOf("producer")).toContain("keeping-hypotheses");
    expect(skillsOf("producer")).toContain("planning-the-schedule-of-a-goal");
    expect(skillsOf("producer")).toContain("reviewing-the-strategy");
    expect(skillsOf("editor")).toHaveLength(12);
    expect(skillsOf("reviewer")).toHaveLength(11);
    for (const role of ["producer", "researcher", "editor", "reviewer", "publisher"]) expect(skillsOf(role)).toContain("learning-from-results");
    expect(skillsOf("producer")).toContain("testing-two-values-of-a-choice");
    expect(skillsOf("editor")).toContain("testing-two-values-of-a-choice");
    for (const role of ["researcher", "publisher"]) {
      expect(skillsOf(role)).toHaveLength(8);
      expect(skillsOf(role)).not.toContain("designing-and-animating-a-video");
      expect(skillsOf(role)).not.toContain("writing-and-reviewing-a-video-script");
      expect(skillsOf(role)).not.toContain("inspecting-a-video-before-it-goes-out");
    }
  });

  /**
   * Seven routines, and none of them names a format. Plan Task N2: the daily start of a fixed batch is gone. The
   * Producer schedules the videos of each goal.
   *
   * A routine per format meant a Producer per format, and a channel has one Producer who owns it. What the
   * channel makes comes out of the first work item and the Researcher's topic list.
   */
  it("declares seven routines, all running, each owned by the role that starts it", () => {
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => [routine.key, routine]));
    expect(RUN_A_YOUTUBE_CHANNEL.routines).toHaveLength(7);
    expect(RUN_A_YOUTUBE_CHANNEL.routines.filter((routine) => routine.enabled)).toHaveLength(7);
    // Part E4: the lead reviews the results of the settled videos before the weekly review.
    expect(byKey.get("results-review")).toMatchObject({ name: "Results review", ownerRole: "producer" });
    expect(byKey.get("daily-start")).toBeUndefined();
    expect(byKey.get("daily-report")).toMatchObject({ ownerRole: "producer" });
    expect(byKey.get("weekly-review")).toMatchObject({ name: "Weekly review", ownerRole: "producer" });
    expect(byKey.get("topic-backlog")).toMatchObject({ ownerRole: "researcher" });
    expect(byKey.get("channel-scouting")).toMatchObject({ ownerRole: "researcher" });
    expect(byKey.get("studio-reading")).toMatchObject({ ownerRole: "publisher" });
    // The only routine that reads numbers. Its task names these three keys and the page they are read on.
    expect(byKey.get("studio-reading")?.reads).toEqual(["video-views", "watch-time", "video-engagement"]);
    for (const routine of RUN_A_YOUTUBE_CHANNEL.routines.filter((r) => r.key !== "studio-reading")) expect(routine.reads).toEqual([]);
    expect(byKey.get("comment-replies")).toMatchObject({ ownerRole: "publisher" });
    expect(byKey.get("weekly-explainer")).toBeUndefined();
  });

  /**
   * The Boss's rule of 2026-11-12: the entry holds none of the choices of the channel he runs.
   *
   * The entry keeps a cron only as the first schedule of a routine. The Producer sets the team's own times from
   * the person's answer, before the person accepts the plan. No routine runs before that.
   */
  it("names no timezone, and keeps none of the schedule of the channel the Boss runs", () => {
    const BOSS_CRONS = ["15 8 * * *", "40 6 * * *", "40 14 * * 0", "0 13 * * 0", "0 5 * * 1,3,5", "20 11 * * 1,4", "0 7,19 * * *", "10 17 * * *"];
    for (const routine of RUN_A_YOUTUBE_CHANNEL.routines) {
      expect(routine.timezone, routine.key).toBeNull();
      expect(BOSS_CRONS, routine.key).not.toContain(routine.cron);
    }
    // The results review still runs before the weekly review on the same day, so the review reads the look-backs.
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => [routine.key, routine]));
    const hourOf = (cron: string) => Number(cron.split(" ")[1]);
    expect(byKey.get("results-review")!.cron.split(" ")[4]).toBe(byKey.get("weekly-review")!.cron.split(" ")[4]);
    expect(hourOf(byKey.get("results-review")!.cron)).toBeLessThan(hourOf(byKey.get("weekly-review")!.cron));
    for (const report of RUN_A_YOUTUBE_CHANNEL.reports) expect(report.readAt, report.name).toBeNull();
  });

  it("holds no topic, look, length, split or posting time of the channel the Boss runs", () => {
    const text = JSON.stringify(RUN_A_YOUTUBE_CHANNEL);
    for (const choice of [/America\/Chicago/, /\b07:00\b/, /\b19:00\b/, /\b08:00\b/, /twice a day/i, /three times a week/i, /every day/i, /seven in ten/i, /three in ten/i, /seven parts/i, /three parts/i, /short video/i, /explainer/i, /business history/i, /generated genius/i]) {
      expect(text, String(choice)).not.toMatch(choice);
    }
    // The size cap fit a short of under a minute. The deliverable ceiling of the product applies instead.
    expect(RUN_A_YOUTUBE_CHANNEL.produces[0]!.maxBytes).toBeNull();
  });

  it("gives no routine to an Editor or to the Reviewer", () => {
    const owners = new Set(RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => routine.ownerRole));
    expect(owners).toEqual(new Set(["producer", "researcher", "publisher"]));
  });

  it("tracks and produces the same type, and says what finishes one", () => {
    // The key stays: a running function matches its stored type to the entry by key. The label names no format.
    expect(RUN_A_YOUTUBE_CHANNEL.tracks!.key).toBe("short-video");
    expect(RUN_A_YOUTUBE_CHANNEL.tracks!.label).toBe("Video");
    expect(RUN_A_YOUTUBE_CHANNEL.produces[0]!.label).toBe("Video");
    expect(RUN_A_YOUTUBE_CHANNEL.tracks!.fields.map((field) => field.name)).toEqual(["title", "duration-seconds", "resolution", "file", "sha256", "hook", "topic", "thumbnail-style", "slot", "narrator-voice", "look", "music", "story-format", "editor-model"]);
    // The server checks a required field at create. The Producer creates the video before the build makes the file.
    const byName = new Map(RUN_A_YOUTUBE_CHANNEL.tracks!.fields.map((field) => [field.name, field]));
    expect(byName.get("file")).toMatchObject({ required: false });
    expect(byName.get("sha256")).toMatchObject({ required: false });
    expect(RUN_A_YOUTUBE_CHANNEL.produces).toHaveLength(1);
    expect(RUN_A_YOUTUBE_CHANNEL.produces[0]).toMatchObject({ key: "short-video", completedBy: "publish" });
  });

  /** Part 4: a reading of a video copies these into its dimensions, so a number splits by the choice. */
  it("records nine choices on a video, and requires only the ones the Producer knows at create", () => {
    const choices = RUN_A_YOUTUBE_CHANNEL.tracks!.fields.filter((field) => field.choice);
    expect(choices.map((field) => field.name)).toEqual(["duration-seconds", "hook", "topic", "thumbnail-style", "narrator-voice", "look", "music", "story-format", "editor-model"]);
    expect(choices.filter((field) => field.required).map((field) => field.name)).toEqual(["duration-seconds", "hook", "topic"]);
    expect(choices.find((field) => field.name === "topic")).toMatchObject({ kind: "text", required: true });
    for (const name of ["thumbnail-style", "narrator-voice", "look", "music", "story-format", "editor-model"]) {
      expect(choices.find((field) => field.name === name), name).toMatchObject({ kind: "text", required: false });
    }
  });

  /**
   * The cadence is the person's. The entry promises nothing, and the Producer sets the promise with set_cadence
   * from the person's answer. The Producer also sets the time of each routine with update_routine.
   */
  it("behaves like an artifact, promises no cadence, and tells the Producer to set the cadence from the answer", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.behavesLike).toBe("artifact");
    expect(PRESETS[RUN_A_YOUTUBE_CHANNEL.behavesLike].reviewableOutput).toBe(true);
    expect(RUN_A_YOUTUBE_CHANNEL.promises).toBeNull();
    const charter = RUN_A_YOUTUBE_CHANNEL.roles.find((role) => role.key === "producer")!.charter;
    expect(charter).toMatch(/set_cadence/);
    expect(charter).toMatch(/update_routine/);
  });

  /**
   * The pipeline of one video, start to finish.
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

  it("keeps four documents, and says who writes each", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.documents.map((doc) => doc.key)).toEqual(["release-record", "channel-changes", "style-rules", "targets"]);
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.documents.map((doc) => [doc.key, doc]));
    expect(byKey.get("release-record")).toMatchObject({ writtenByRoles: ["publisher"] });
    expect(byKey.get("channel-changes")).toMatchObject({ writtenByRoles: ["publisher"] });
    expect(byKey.get("targets")).toMatchObject({ writtenByTeamLead: true, writtenByRoles: [] });
    expect(byKey.get("style-rules")).toMatchObject({ writtenByTeamLead: true, writtenByRoles: [] });
  });

  /** Each suggested charter points to its role's reference file, because only SKILL.md reaches the prompt. */
  it("points each role to its reference file in the playbook", () => {
    for (const member of RUN_A_YOUTUBE_CHANNEL.plan!.team.slice(1)) expect(member.charter, member.role).toContain(`references/role-${member.role}.md`);
    const producer = RUN_A_YOUTUBE_CHANNEL.roles.find((role) => role.key === "producer")!.charter;
    expect(producer).toContain("references/role-producer.md");
    expect(producer).toContain("style-rules");
    expect(producer).toMatch(/suggest_connection and the kind voice/);
  });

  /**
   * Five pieces of setup: one sign-in and four answers.
   *
   * An agent makes the channel under the business Google login. The channel, its handle and its verification are
   * never a step for the person. `hindsight-os media install` puts the media tools on the machine, so the person
   * connects nothing for them. So the person signs in once. Every other question is an optional field of the Start
   * form, with a default the team uses when it is empty.
   */
  it("asks nothing that holds the start, and needs one account signed in", () => {
    const { asks, jobs, connections } = RUN_A_YOUTUBE_CHANNEL.startingWork;
    expect(asks.map((ask) => ask.key)).toEqual(["what-the-channel-is-about", "which-format", "what-you-sell", "which-channel", "how-often-the-channel-publishes"]);
    expect(asks.filter((ask) => ask.required)).toEqual([]);
    expect(jobs).toEqual([]);
    // Empty, the Researcher picks the subject. The format is Shorts and long form. The cadence is one video a day.
    expect(asks[0]).toMatchObject({ leadDecides: true, default: expect.stringContaining("Researcher") });
    expect(asks[1]).toMatchObject({ field: { kind: "choice" }, default: "both" });
    expect(asks[4]!.default).toContain("One video a day");
    expect(asks[4]!.default).toContain("{{timezone}}");
    expect(connections.map((connection) => connection.key)).toEqual(["google"]);
    expect(connections[0]).toMatchObject({ kind: "video-hosting", suggested: "youtube" });
  });

  it("offers three goals, and each sets its own north star", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.goals.map((goal) => [goal.key, goal.northStar?.measureKey])).toEqual([
      ["monetize", "video-views"],
      ["sell", "video-views"],
      ["topic", "watch-time"],
    ]);
    // Only the goal to sell shows the field for the offer.
    expect(RUN_A_YOUTUBE_CHANNEL.goals.filter((goal) => !goal.omits.includes("what-you-sell")).map((goal) => goal.key)).toEqual(["sell"]);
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
      expect(report).toMatchObject({ source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAt: null });
    }
    // The old stop on a change of strategy is gone: the plan belongs to the lead. A reply to a comment
    // started at never, so it has no rule, and an agent may reply.
    expect(RUN_A_YOUTUBE_CHANNEL.rules).toEqual([{ text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" }]);
  });
});
