import { describe, expect, it } from "vitest";
import { PRESETS, Solution } from "../../src/api/solutions";
import { RUN_A_YOUTUBE_CHANNEL } from "../../src/solutions/run-a-youtube-channel";
import { SOLUTIONS, findSolution, solutionSummaries } from "../../src/solutions/index";

/**
 * The catalog entry, against the schema and against the spec's own figures.
 *
 * The constant parses at import, so a broken entry fails every suite that touches it. These tests say which
 * figure moved when one does: five agents, sixteen skills, seven routines, four documents and the draft plan.
 */
describe("run a YouTube channel", () => {
  it("parses against the schema", () => {
    expect(Solution.safeParse(RUN_A_YOUTUBE_CHANNEL).success).toBe(true);
  });

  it("is the first entry in the catalog, under its own key", () => {
    expect(findSolution("run-a-youtube-channel")).toBe(RUN_A_YOUTUBE_CHANNEL);
    expect(findSolution("send-invoices")).toBeNull();
    expect(Object.keys(SOLUTIONS)[0]).toBe("run-a-youtube-channel");
    expect(solutionSummaries()[0]).toEqual({ key: "run-a-youtube-channel", name: "Run a YouTube channel", oneLine: RUN_A_YOUTUBE_CHANNEL.identity.oneLine, category: "marketing", behavesLike: "artifact", roleCount: 5, routineCount: 2, measures: ["Video views", "Average percentage viewed", "Video likes", "Video comments", "Channel daily views"], tools: ["youtube", "vimeo", "wistia"] });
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

  it("gives two skills to the three roles that make or judge a video, and one to the other two", () => {
    const skillsOf = (role: string) => RUN_A_YOUTUBE_CHANNEL.skills.filter((skill) => skill.roles.includes(role)).map((skill) => skill.slug);
    // Sixteen declared: working-on-the-youtube-channel for every role, inspecting-a-video-before-it-goes-out for the
    // roles that make or judge a video, the four skills of the stages for no role, and
    // what-is-normal-on-a-youtube-channel, finding-the-channel-with-the-boss, researching-before-the-plan, writing-the-north-star, writing-the-first-plan,
    // changing-the-plan, changing-how-the-team-works, keeping-hypotheses, planning-the-schedule-of-a-goal and
    // reviewing-the-strategy
    // for the Producer, who leads.
    expect(RUN_A_YOUTUBE_CHANNEL.skills).toHaveLength(16);
    expect(skillsOf("producer")).toHaveLength(12);
    expect(skillsOf("producer")[0]).toBe("what-is-normal-on-a-youtube-channel");
    expect(skillsOf("producer")).toContain("finding-the-channel-with-the-boss");
    expect(skillsOf("producer")).toContain("keeping-hypotheses");
    expect(skillsOf("producer")).toContain("planning-the-schedule-of-a-goal");
    expect(skillsOf("producer")).toContain("reviewing-the-strategy");
    for (const role of ["editor", "reviewer"]) expect(skillsOf(role)).toEqual(["working-on-the-youtube-channel", "inspecting-a-video-before-it-goes-out"]);
    for (const role of ["researcher", "publisher"]) expect(skillsOf(role)).toEqual(["working-on-the-youtube-channel"]);
  });

  /** Plan 2026-12-01, task 1.1: each stage has its own skill, and no role holds one. A run of a task of the stage reads it. */
  it("gives each step a skill of its own, and gives that skill to no role", () => {
    const stageSkills = ["researching-a-video-topic", "writing-and-reviewing-a-video-script", "designing-and-animating-a-video", "uploading-a-video"];
    expect(RUN_A_YOUTUBE_CHANNEL.steps.map((step) => [step.key, step.skill])).toEqual([
      ["fact-sheet", stageSkills[0]],
      ["script", stageSkills[1]],
      ["build", stageSkills[2]],
      ["upload", stageSkills[3]],
    ]);
    for (const slug of stageSkills) expect(RUN_A_YOUTUBE_CHANNEL.skills.find((skill) => skill.slug === slug)?.roles, slug).toEqual([]);
  });

  /**
   * Seven routines, and none of them names a format. Plan Task N2: the daily start of a fixed batch is gone. The
   * Producer schedules the videos of each goal.
   *
   * A routine per format meant a Producer per format, and a channel has one Producer who owns it. What the
   * channel makes comes out of the first work item and the Researcher's topic list.
   */
  it("creates two routines at install, the ones that read results and learn from them, and suggests the other five", () => {
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.routines.map((routine) => [routine.key, routine]));
    expect(RUN_A_YOUTUBE_CHANNEL.routines).toHaveLength(2);
    expect(RUN_A_YOUTUBE_CHANNEL.routines.filter((routine) => routine.enabled)).toHaveLength(2);
    expect(byKey.get("results-review")).toMatchObject({ name: "Results review", ownerRole: "producer" });
    expect(byKey.get("studio-reading")).toMatchObject({ ownerRole: "publisher" });
    const suggested = new Map(RUN_A_YOUTUBE_CHANNEL.suggestedRoutines.map((routine) => [routine.key, routine]));
    expect([...suggested.keys()]).toEqual(["report-to-the-boss", "topic-backlog", "channel-scouting", "comment-replies"]);
    expect(suggested.get("report-to-the-boss")).toMatchObject({ ownerRole: "producer" });
    expect(suggested.has("plan-review")).toBe(false);
    expect(suggested.get("topic-backlog")).toMatchObject({ ownerRole: "researcher" });
    expect(suggested.get("channel-scouting")).toMatchObject({ ownerRole: "researcher" });
    expect(suggested.get("comment-replies")).toMatchObject({ ownerRole: "publisher" });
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
    const owners = new Set([...RUN_A_YOUTUBE_CHANNEL.routines, ...RUN_A_YOUTUBE_CHANNEL.suggestedRoutines].map((routine) => routine.ownerRole));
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
  it("offers nine choices on a video, and requires only the length and the topic", () => {
    const choices = RUN_A_YOUTUBE_CHANNEL.tracks!.fields.filter((field) => field.choice);
    expect(choices.map((field) => field.name)).toEqual(["duration-seconds", "hook", "topic", "thumbnail-style", "narrator-voice", "look", "music", "story-format", "editor-model"]);
    expect(choices.filter((field) => field.required).map((field) => field.name)).toEqual(["duration-seconds", "topic"]);
    expect(choices.find((field) => field.name === "topic")).toMatchObject({ kind: "text", required: true });
    for (const name of ["hook", "thumbnail-style", "narrator-voice", "look", "music", "story-format", "editor-model"]) {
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
    // 2026-11-30: the Producer set a promise and read its role file before the plan. The first task comes first.
    const flat = charter.replace(/\s+/g, " ");
    expect(flat).toContain("Until the boss accepts the plan, work through your getting-started tasks in the order the server opens them.");
    expect(flat).toContain("Set no promise and create no routine before the boss accepts the plan.");
    expect(flat).toContain("After the boss accepts the plan, open references/role-producer.md");
    expect(flat).not.toMatch(/before your first task|Before you call request_plan_approval|Start a new channel with/);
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
   * The entry gives the Producer no plan. The four other roles each have a reason and a short charter in ROLES.
   * Nothing the agents read names a direction document.
   */
  it("gives the Producer four other roles to hire and no plan", () => {
    expect(RUN_A_YOUTUBE_CHANNEL).not.toHaveProperty("plan");
    expect(RUN_A_YOUTUBE_CHANNEL.roles.map((role) => role.key)).toEqual(["producer", "researcher", "editor", "reviewer", "publisher"]);
    for (const role of RUN_A_YOUTUBE_CHANNEL.roles.filter((candidate) => !candidate.lead)) {
      expect(role.why.length, role.key).toBeGreaterThan(0);
      expect(role.charter.length, role.key).toBeGreaterThan(0);
      expect(role.charter.length, role.key).toBeLessThanOrEqual(700);
    }
    const agentText = [...RUN_A_YOUTUBE_CHANNEL.roles.flatMap((role) => [role.job, role.charter]), ...RUN_A_YOUTUBE_CHANNEL.routines.flatMap((routine) => [routine.name, routine.instruction])];
    for (const text of agentText) expect(text).not.toMatch(/direction|mission/i);
    expect(RUN_A_YOUTUBE_CHANNEL.roles.find((role) => role.key === "producer")!.charter).toMatch(/write_plan/);
  });

  it("keeps four documents, and says who writes each", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.documents.map((doc) => doc.key)).toEqual(["release-record", "channel-changes", "channel-study", "targets"]);
    const byKey = new Map(RUN_A_YOUTUBE_CHANNEL.documents.map((doc) => [doc.key, doc]));
    expect(byKey.get("release-record")).toMatchObject({ writtenByRoles: ["publisher"] });
    expect(byKey.get("channel-changes")).toMatchObject({ writtenByRoles: ["publisher"] });
    expect(byKey.get("targets")).toMatchObject({ writtenByTeamLead: true, writtenByRoles: [] });
    expect(byKey.get("channel-study")).toMatchObject({ writtenByTeamLead: true, writtenByRoles: [] });
    // The study holds headings and no sample content.
    expect(byKey.get("channel-study")!.template.split("\n").filter((line) => line.startsWith("## "))).toEqual(["## The channels", "## What their videos do", "## What the boss said", "## What this channel takes from them"]);
  });

  /** Each charter points to its role's reference file, because only SKILL.md reaches the prompt. */
  it("points each role to its reference file in the playbook", () => {
    for (const role of RUN_A_YOUTUBE_CHANNEL.roles.filter((candidate) => !candidate.lead)) expect(role.charter, role.key).toContain(`references/role-${role.key}.md`);
    const producer = RUN_A_YOUTUBE_CHANNEL.roles.find((role) => role.key === "producer")!.charter;
    expect(producer).toContain("references/role-producer.md");
    expect(producer).toContain("channel-study");
    expect(producer).not.toMatch(/style.rules/i);
    // Plan 2026-12-01, task 3.4: the discovery with the boss is the first getting-started step, before the plan task.
    const flat = producer.replace(/\s+/g, " ");
    expect(flat.indexOf("The first is the discovery with the boss")).toBeGreaterThan(-1);
    expect(flat.indexOf("The first is the discovery with the boss")).toBeLessThan(flat.indexOf('the plan task, "Write the plan"'));
    expect(flat.indexOf("The first is the discovery with the boss")).toBeLessThan(flat.indexOf("Propose the cadence in the plan"));
    expect(producer).toMatch(/suggest_connection and the kind voice/);
  });

  /**
   * An agent makes the channel under the business Google login. The channel, its handle and its verification are
   * never a step for the boss. `hindsight-os media install` puts the media tools on the machine, so the boss
   * connects nothing for them. The boss may skip each question of the Start form.
   */
  it("asks for the channel or a topic, one pick and the channels the boss likes, and names one account", () => {
    const { asks, jobs, connections } = RUN_A_YOUTUBE_CHANNEL.startingWork;
    expect(asks.map((ask) => [ask.key, ask.field.kind])).toEqual([
      ["your-channel", "link"],
      ["the-topic", "text"],
      ["what-you-want-from-it", "choice"],
      ["something-else", "text"],
      ["channels-you-like", "links"],
    ]);
    expect(jobs).toEqual([]);
    expect(connections.map((connection) => connection.key)).toEqual(["google"]);
    expect(connections[0]).toMatchObject({ kind: "video-hosting", suggested: "youtube" });
  });

  /**
   * Plan 2026-12-01, task 3.7: the steps from install to the first approved video. Each opens after the one before it,
   * so the Producer has one getting-started task at a time.
   */
  it("takes the boss from the discovery to an approved pilot video, one step at a time", () => {
    const path = RUN_A_YOUTUBE_CHANNEL.gettingStarted;
    expect(path.map((step) => [step.key, step.kind, step.after])).toEqual([
      ["discovery", "discovery", []],
      ["plan", "plan", ["discovery"]],
      ["voice-and-look", "step", ["plan"]],
      ["how-each-stage-is-done", "step", ["voice-and-look"]],
      ["pilot", "pilot", ["how-each-stage-is-done"]],
    ]);
    expect(path.map((step) => step.skill ?? null)).toEqual(["finding-the-channel-with-the-boss", null, "finding-the-channel-with-the-boss", "changing-how-the-team-works", null]);
    // Issue #13: only the voice and the look end with the boss. The stage-skill sections are the team's own work.
    expect(path.map((step) => step.checkpoint?.shows ?? null)).toEqual([null, null, ["audio", "image"], null, null]);
    expect(path[3]!.enough).not.toMatch(/boss|approv/);
    // The Producer holds each skill a step gives.
    const held = new Set(RUN_A_YOUTUBE_CHANNEL.skills.filter((skill) => skill.roles.includes("producer")).map((skill) => skill.slug));
    for (const step of path) if (step.skill) expect(held.has(step.skill), step.key).toBe(true);
    // The Editor chooses the music of each video, so the boss is asked about the voice and the look only.
    expect(path[2]!.goal).not.toMatch(/music/);
    expect(path[2]!.checkpoint!.asks).not.toMatch(/least|music/);
    expect(path[2]!.goal).toContain("samples the Editor makes");
    expect(path[3]!.goal).toContain('"How this channel does it"');
    expect(path[4]!.goal).toContain("The team picks its topic");
    // Issue #12: nothing waits on the channel's name before the first upload.
    expect(path[0]!.enough).toBe("The boss confirmed the north star.");
    for (const step of path) expect(`${step.goal} ${step.enough}`, step.key).not.toMatch(/\bname\b|handle/i);
    const publisher = RUN_A_YOUTUBE_CHANNEL.roles.find((role) => role.key === "publisher")!.charter;
    expect(publisher).toContain("Only its name and handle, asked once before you create it, and the payout details go to the boss.");
    // The Start form asks what it asked before. The rest comes from these steps.
    expect(RUN_A_YOUTUBE_CHANNEL.startingWork.asks).toHaveLength(5);
    // The charter names the steps after the plan.
    const charter = RUN_A_YOUTUBE_CHANNEL.roles.find((role) => role.key === "producer")!.charter.replace(/\s+/g, " ");
    expect(charter).toContain("voice-and-look, how-each-stage-is-done and the pilot");
    expect(charter).toContain("After the boss approves the pilot, set the promise with set_cadence");
    expect(charter).toContain("Start no video before the pilot step, and no video but the pilot until the boss approves it going out.");
  });

  it("reads the video and channel numbers from Studio, and holds each video for approval", () => {
    expect(RUN_A_YOUTUBE_CHANNEL.reports).toHaveLength(5);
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
