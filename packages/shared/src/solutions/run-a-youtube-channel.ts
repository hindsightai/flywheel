import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Run a YouTube channel: the first entry in the catalog.
 *
 * The entry holds what a team needs to make videos: the roles, the steps, the skills, the rules and the measures.
 * It holds no choice of one channel. The Start form takes the boss's channel or a topic, one pick and the channels
 * the boss likes. The Producer researches the rest, and sets the team's promise and its routine times in the plan.
 *
 * Part 9, Task 9.4: the install hires the Producer. The Producer's first task lists the four other roles, and the
 * Producer hires them after the plan is accepted. The rules decide whether a person accepts it.
 */
/**
 * The 1 skill that every role gets.
 *
 * `working-on-the-youtube-channel` ships with this solution rather than in the general
 * catalog: it names the trade, and every organization gets the general catalog. It carries what the channel
 * registry records, how a video is packaged, and the stages one video moves through. What a channel decides
 * about a stage is in the section "How this channel does it" of that stage's skill. The catalog already has a `answering-a-chat-message`, which teaches Slack, Discord,
 * Teams and email. A Producer installed that one would read the wrong skill.
 */
const SHARED_SKILLS = ["working-on-the-youtube-channel"] as const;

/**
 * The skill the roles that make or judge a video get. Neither the Researcher nor the Publisher does.
 *
 * It ships with this solution, for the same reason the playbook does: it teaches a trade and names it.
 */
const VIDEO_SKILLS = ["inspecting-a-video-before-it-goes-out"] as const;

/**
 * Plan 2026-12-01, task 1.1: the skill of each stage, in the order of the steps. No role gets one. A run of a task of
 * a stage holds the skill of that stage, so the Reviewer and the Producer read the Script and Build skills on their
 * review tasks there.
 */
const STAGE_SKILLS = ["researching-a-video-topic", "writing-and-reviewing-a-video-script", "designing-and-animating-a-video", "uploading-a-video"] as const;

const EVERY_ROLE = ["producer", "researcher", "editor", "reviewer", "publisher"] as const;
const VIDEO_ROLES = ["producer", "editor", "reviewer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work the channel does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the three roles that never delegate. The Producer is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const studio = { source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com" } as const;
const video = { subject: "work_product", workProductTypeKey: "short-video", reading: "cumulative_snapshot" } as const;

const definition: SolutionInput = {
  key: "run-a-youtube-channel",
  dashboard: {
    kind: "sections", width: "wide",
    sections: [
      { id: "performance", title: "Channel performance", kind: "tabs", defaultTab: "overview", tabs: [
        { id: "overview", label: "Channel overview", layout: "primary-aside", widgetIds: ["daily", "supporting"], asideTitle: "Latest readings" },
        { id: "published", label: "Published videos", layout: "stack", widgetIds: ["published"] },
      ] },
      { id: "work", kind: "widgets", widgetIds: ["gallery"] },
    ],
    widgets: [
      { id: "daily", kind: "trend", title: "Daily views", metricKey: "channel-daily-views", chart: "bar", periodDays: 30, periodOptions: [7, 30] },
      { id: "supporting", kind: "latest", metricKeys: "supporting" },
      { id: "published", kind: "inventory", title: "Published videos", typeKey: "short-video", filter: "published", view: "table",
        metrics: "latest-per-item", itemLabel: "Video", pageSize: 10, emptyText: "No published videos yet.",
        description: "Latest available readings per video. A dash means no reading has been recorded." },
      { id: "gallery", kind: "inventory", title: "What the team made", typeKey: "short-video", filter: "all", view: "cards", previewOnly: true, pageSize: 12 },
    ],
  },
  finalEvidence: [{
    typeKey: "short-video", stageKey: "upload", key: "upload-check",
    definition: {
      reporter: "stage_owner", requireApproval: true, browserOrigin: studio.origin,
      fields: [
        { name: "channelId", kind: "text", required: true },
        { name: "videoId", kind: "text", required: true },
        { name: "visibility", kind: "text", required: true, choices: ["private", "unlisted", "scheduled", "public"] },
        {
          name: "scheduledFor", kind: "datetime",
          description: "The release time and timezone shown in YouTube Studio when visibility is Scheduled. For a private upload, omit this field even if HOS has booked a publishing slot.",
          allowedWhen: { field: "visibility", value: "scheduled" },
        },
      ],
      identityFields: ["channelId", "videoId"],
      exclusiveIdentity: { namespace: "youtube-video", fields: ["videoId"] },
      publicLink: { origin: "https://www.youtube.com", path: "/watch", queryParameter: "v", identityField: "videoId" },
      acceptedValues: { visibility: "public" },
      requiredBindings: ["channelId"], nextCheckField: "scheduledFor",
      requiredWhen: [{ field: "visibility", value: "scheduled", valueField: "scheduledFor" }],
    },
  }],
  similarWork: {
    typeKey: "short-video", mode: "all", captureStopped: true,
    commitmentDecisionKey: "concept",
    terminals: [{ stageKey: "upload", outcome: "published", evidence: "accepted_observation" }],
  },
  identity: {
    name: "Run a YouTube channel",
    functionName: "YouTube channel",
    oneLine: "A Producer plans your channel and leads a team that researches, makes, and publishes videos.",
    forWho: "Somebody who wants a channel that publishes on a steady schedule without them making each video.",
    category: "marketing",
    icon: "video",
    variables: ["team_name"],
  },
  /*
   * The key stays `short-video`, because a running function matches its stored type to this entry by key. The
   * label names no format: Shorts, long form or both is the person's answer.
   */
  tracks: {
    key: "short-video",
    label: "Video",
    // Each version names its one video. The sign-off needs it, and the Publisher uploads only the approved file.
    deliverableMedia: "video",
    fields: [
      { name: "title", kind: "text", required: true },
      { name: "duration-seconds", kind: "number", required: true, choice: true },
      { name: "resolution", kind: "text", required: true },
      /*
       * The server checks a required field when the work product is created. The Producer creates it with the
       * brief, and the build makes the file later. So the file and its hash are not required here. The Producer
       * checks both before its sign-off.
       */
      { name: "file", kind: "file", required: false },
      { name: "sha256", kind: "text", required: false },
      // Not required: the plan says which choices the channel compares, and a video records only those.
      { name: "hook", kind: "text", required: false, choice: true },
      { name: "topic", kind: "text", required: true, choice: true },
      { name: "thumbnail-style", kind: "text", required: false, choice: true },
      { name: "slot", kind: "text", required: false },
      /*
       * Choices the Editor can set at the script and the build. A reading copies each one, so the Producer can
       * compare the numbers by it. The plan says which ones the channel compares, so none is required.
       */
      { name: "narrator-voice", kind: "text", required: false, choice: true },
      { name: "look", kind: "text", required: false, choice: true },
      { name: "music", kind: "text", required: false, choice: true },
      { name: "story-format", kind: "text", required: false, choice: true },
      { name: "editor-model", kind: "text", required: false, choice: true },
    ],
  },
  /**
   * The same type as TRACKS: the function tracks a video and the video is what leaves the organization.
   *
   * No size cap of its own. The product's deliverable ceiling applies, so a long video fits as well as a short one.
   */
  produces: [{ key: "short-video", label: "Video", completedBy: "publish", deliverableMedia: "video", resultAfterHours: 168, resultReadsAtHours: [24, 72, 168] }],
  behavesLike: "artifact",
  /*
   * One video, start to finish.
   *
   * Four stages and not five: the review is a review step on the build, not a stage of its own. The editor
   * whose turn it is writes the script and then builds it, and the producer reviews the script before anybody
   * builds, because a problem found after the build costs a full re-render.
   */
  steps: [
    { key: "fact-sheet", name: "Fact sheet", ownerRole: "researcher", description: "The claims about the real world that the script may use.", next: ["script"], skill: "researching-a-video-topic" },
    { key: "script", name: "Script", ownerRole: "editor", description: "The hook and the narration. The Producer reviews it before anybody builds.", next: ["build"], skill: "writing-and-reviewing-a-video-script" },
    { key: "build", name: "Build", ownerRole: "editor", description: "Voices, images, animation and the render. The Reviewer watches it, then the Producer.", next: ["upload"], skill: "designing-and-animating-a-video" },
    { key: "upload", name: "Upload", ownerRole: "publisher", description: "The Publisher uploads it to YouTube as Private and makes it public when the plan says.", next: [], skill: "uploading-a-video" },
  ],
  /*
   * No promise. The Producer proposes the cadence in the plan. After the boss accepts the plan, the Producer sets
   * the promise with set_cadence from it.
   */
  promises: null,
  reports: [
    {
      ...studio, name: "Video views", unit: "count", does: "Agents will read lifetime views for each published video.",
      meaning: { ...video, question: "How many views has this video accumulated?" }, calculation: { kind: "latest" },
      comparisons: [{ key: "first-week-video-views", name: "Median first-week video views", calculation: { kind: "checkpoint_median", checkpointHours: 168, toleranceHours: 24 } }],
    },
    {
      ...studio, name: "Average percentage viewed", unit: "percent", does: "Agents will check how much of each video viewers watch.",
      meaning: { ...video, question: "What average percentage of this video did viewers watch?" }, calculation: { kind: "latest" },
    },
    {
      ...studio, name: "Video likes", unit: "count", does: "Agents will read the likes on each video.",
      meaning: { ...video, question: "How many likes does this video have?" }, calculation: { kind: "latest" },
    },
    {
      ...studio, name: "Video comments", unit: "count", does: "Agents will read the comments on each video.",
      meaning: { ...video, question: "How many comments does this video have?" }, calculation: { kind: "latest" },
    },
    {
      ...studio, name: "Channel daily views", timezone: "America/Los_Angeles", unit: "count", does: "Agents will read total views for each completed channel reporting day.",
      meaning: { subject: "function", reading: "period_total", question: "How many views did the channel receive on this reporting day?" },
      calculation: { kind: "latest", overview: true },
    },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard rules.
   *
   * The rule holds each video at the server. The plan belongs to the lead, so no rule holds a change of
   * strategy. An agent may reply to a comment.
   */
  rules: [
    { text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  roles: [
    {
      key: "producer",
      name: "Producer",
      title: "Producer",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the channel: the plan, briefs, script approval, final sign-off, the numbers and the reports to the boss.",
      charter: [
        "You are the Producer of the {{team_name}} team. You own the channel.",
        "\"What the boss told the team\" says what the boss chose and holds each answer the boss gave.",
        "",
        "You answer for what the channel publishes and for its numbers. You decide what gets made and in what",
        "order. You read the Researcher's fact sheet, write or approve the script, give the build to an Editor, and",
        "sign off the finished cut after the Reviewer has read it. You keep the plan current with write_plan: the",
        "processes, the next topics, what you test and what you learned.",
        "",
        "Until the boss accepts the plan, work through your getting-started tasks in the order the server opens them.",
        "The first is the discovery with the boss: find out what channel the boss wants and what the boss wants it to",
        "achieve. The skill finding-the-channel-with-the-boss says how. Put what you find about the channels the boss",
        "likes in the channel-study document, with the links and the numbers. Then comes the plan task, \"Write the",
        "plan\". Read the skills of each task in the order the task gives them. Propose the cadence in the plan, with its",
        "reason. Set no promise and create no routine before the boss accepts the plan. Start no video before the pilot",
        "step, and no video but the pilot until the boss approves it going out.",
        "",
        "After the boss accepts the plan, open references/role-producer.md in the folder of the skill",
        "working-on-the-youtube-channel, and follow it. Hire the team the plan gives. Three more getting-started tasks",
        "follow, one at a time: voice-and-look, how-each-stage-is-done and the pilot.",
        "",
        "After the boss approves the pilot, set the promise with set_cadence from the cadence of the plan. Create the",
        "routines the plan calls for with create_routine, and set the schedule of each routine with update_routine, so",
        "that each routine fits the cadence. The file says which reference file to open for the stages of a video and",
        "the packaging.",
        "",
        "You hold the cadence the plan set. A slot that passes with nothing approved is written down with its",
        "reason and never made up. Stop starting new videos while the finished ones wait.",
        "",
        "In the step how-each-stage-is-done, write the section \"How this channel does it\" of each stage skill from the",
        "channel study and what the boss said, and keep each one current after. The boss does not approve them: mark",
        "the step's task done when each one is written. The method is in",
        "references/writing-how-this-channel-does-it.md of the skill finding-the-channel-with-the-boss. The Editor writes",
        "channel.json from the section of designing-and-animating-a-video. A choice about one video goes in its brief.",
        "The work product of a video has a field for each choice a channel may compare.",
        "Say in the plan which choices this channel compares now, and keep the list of values of each one there.",
        "",
        "The team makes every video on this machine with the media tools. The local voice narrates at no cost. A",
        "paid voice is optional: suggest one with suggest_connection and the kind voice only when the numbers say",
        "the voice holds the channel back. Never ask the boss how to make, render or narrate a video. Only the",
        "Google sign-in and the payout details need the boss.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "researcher",
      name: "Researcher",
      title: "Researcher",
      role: "researcher",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Ranks topics with evidence, and writes the fact sheet for each video.",
      why: "Finds what people want and what is true, so no video rests on a guess.",
      charter:
        "You are the Researcher of the {{team_name}} team. You report to the Producer, who decides. You rank the topics and write one fact sheet per video, as a fact-sheet document on your task. Each topic carries its evidence. Each fact carries its source, its date and how sure it is. List the real footage and photos with their links and licences. You download nothing: the Editor does. You never write a script. Before your first task, open references/role-researcher.md in the folder of the skill working-on-the-youtube-channel, and follow it.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "editor",
      name: "Editor",
      title: "Editor",
      role: "general",
      count: 1,
      models: ["opus"],
      effort: "medium",
      job: "Makes the video end to end: script to voices, images, animation and the render.",
      why: "Makes the video, from script to render, so the cadence holds.",
      charter:
        "You are the Editor of the {{team_name}} team. You report to the Producer. You write channel.json once. You write the script, the packaging and the scenes. You build with $VIDEO_ENGINE/build.sh <project>: a draft for each review round, then the final. Run the qc self-checks on each build. Hand over the final MP4, and set its fields and choices on the work product. You never review your own work or upload. Never ask the boss how to make a video. Before your first task, open references/role-editor.md in the folder of the skill working-on-the-youtube-channel, and follow it.",
      toolsDenied: DENIED_TO_ALL,
      // The render runs programs on this machine. The install grants it, so the person never sets it by hand.
      codeAccess: true,
    },
    {
      key: "reviewer",
      name: "Reviewer",
      title: "Reviewer",
      role: "qa",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Measures every draft and finished cut before it goes out, against the brief, the plan and how the channel builds a video.",
      why: "Watches every cut before it goes out. The agent that made a cut does not judge it.",
      charter:
        "You are the Reviewer of the {{team_name}} team. You report to the Producer. You review every draft and final before it goes out. You cannot watch or listen, so each check is a measurement. Run the qc tools, and read the stills and the contact sheets. Send defects back to the Editor with the time, region and change needed. Follow the review handoff in references/role-reviewer.md. Ask for the final render when a draft has no open defect. Pass the final to the Producer. Never pass a draft. Before your first task, open references/role-reviewer.md in the folder of the skill working-on-the-youtube-channel, and follow it.",
      toolsDenied: DENIED_TO_WORKERS,
      // The review checks are commands: qc, check_motion and ffprobe. The install grants it, as for the Editor.
      codeAccess: true,
    },
    {
      key: "publisher",
      name: "Publisher",
      title: "Publisher",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Uploads, publishes at the slot, answers comments, and records the numbers.",
      why: "Gets each video out at its slot and reads what it did.",
      charter:
        "You are the Publisher of the {{team_name}} team. You report to the Producer. You upload the approved final as Private, with its packaging unchanged. You make it Public only at its slot. Write one line per publish in the release record. A slot that passed with nothing approved goes in the skipped list. Read the numbers in Studio and record each one with record_reading. Answer comments in the channel voice. You create the channel yourself. Only its name and handle, asked once before you create it, and the payout details go to the boss. Open references/role-publisher.md in the folder of the skill working-on-the-youtube-channel, and follow it.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  knowledge: "what-is-normal-on-a-youtube-channel",
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "what-is-normal-on-a-youtube-channel", roles: ["producer"] },
    // Plan 2026-12-01, task 3.3: the lead finds the channel with the boss, a little at a time, and asks at each checkpoint.
    { slug: "finding-the-channel-with-the-boss", roles: ["producer"] },
    { slug: "researching-before-the-plan", roles: ["producer"] },
    { slug: "writing-the-north-star", roles: ["producer"] },
    { slug: "writing-the-first-plan", roles: ["producer"] },
    { slug: "changing-the-plan", roles: ["producer"] },
    { slug: "changing-how-the-team-works", roles: ["producer"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["producer"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["producer"] },
    // PRD 4.8: the lead reviews the strategy 2 times a week, or as often as the pacing of the team says.
    { slug: "reviewing-the-strategy", roles: ["producer"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...VIDEO_SKILLS.map((slug) => ({ slug, roles: [...VIDEO_ROLES] })),
    ...STAGE_SKILLS.map((slug) => ({ slug, roles: [] })),
  ],
  /*
   * The two routines the install creates read the results and learn from them. Each cron is only the first schedule of
   * its routine. It gives no timezone, so the install uses the zone of the boss. No routine runs before the boss
   * approves the pilot. The Producer sets each schedule with update_routine.
   */
  routines: [
    {
      key: "results-review",
      name: "Results review",
      cron: "0 13 * * 1",
      ownerRole: "producer",
      skills: ["learning-from-results"],
      instruction:
        "Follow the learning-from-results skill. Read the first-week median and the due, observed and missed counts for videos that settled since the last review. The comparison is due at 7 days. Compare only videos measured at the seven-day checkpoint. Take apart each video far above or far below the median: the hook, the script, the visuals, the narration and the point where viewers left. Then change the skill, the routine or the plan that the findings support, with the reason and the figures. When you judge a finding is noise, change nothing and say why.",
    },
    {
      key: "studio-reading",
      name: "Studio reading",
      cron: "0 8 * * *",
      ownerRole: "publisher",
      instruction: "Open Analytics for each published video. Record lifetime views, average percentage viewed, likes and comments separately for its video with record_reading, workProductId, sourceSubjectId and the actual readAt. Watch hours, stayed-to-watch rate and engaged views have different meanings. Collect the seven-day result at 168–192 hours after publication. Prefer an exact first-seven-day source report when available. In channel Analytics, read Views by day for the whole channel. For channel-daily-views record each completed Pacific reporting day as effectiveDate with its channel ID and a stable channel/day observationKey. Report a missing day as unavailable.",
    },
  ],
  /* What the team reports, scouts and answers, and how often, is a choice of the strategy. The Producer creates these. */
  suggestedRoutines: [
    {
      key: "report-to-the-boss",
      name: "Report to the boss",
      ownerRole: "producer",
      purpose: "The Producer reads Studio and the stages and posts a short report: what went out, what the numbers read, what is in each stage and what is stopped. Run it as often as the boss wants to hear from the team.",
    },
    {
      key: "topic-backlog",
      name: "Topic backlog",
      ownerRole: "researcher",
      purpose: "The Researcher writes the ranked topic list, each topic with the evidence that somebody wants it, and says which ideas the evidence does not support. Run it as often as the team needs new topics at its pace.",
    },
    {
      key: "channel-scouting",
      name: "Channel scouting",
      ownerRole: "researcher",
      purpose: "The Researcher records what is winning on the comparable channels the plan gives: the formats, the hooks and the packaging, and what this channel could take. Run it when the plan still has open questions that other channels can answer.",
    },
    {
      key: "comment-replies",
      name: "Comment replies",
      ownerRole: "publisher",
      purpose: "The Publisher answers new comments in the channel voice and passes anything that needs a decision to the Producer. Create it when the strategy counts on viewers who come back.",
    },
  ],
  documents: [
    {
      key: "release-record",
      title: "Release record",
      writtenByRoles: ["publisher"],
      template: ["# Release record", "", "## Skipped slots", "", "## Published", ""].join("\n"),
    },
    {
      key: "channel-changes",
      title: "Channel changes",
      writtenByRoles: ["publisher"],
      template: ["# Channel changes", "", "One line per change to the channel page or to a published video.", ""].join("\n"),
    },
    {
      key: "channel-study",
      title: "Channel study",
      writtenByTeamLead: true,
      purpose: "What the discovery found about the channels the boss likes, with links and numbers. Read it when you need the reason behind a line in a stage skill.",
      maxChars: 15000,
      template: [
        "# Channel study",
        "",
        "What the discovery with the boss found about the channels the boss likes, with links and numbers.",
        "",
        "## The channels",
        "",
        "## What their videos do",
        "",
        "## What the boss said",
        "",
        "## What this channel takes from them",
        "",
      ].join("\n"),
    },
    {
      key: "targets",
      title: "Targets",
      writtenByTeamLead: true,
      template: ["# Targets", "", "- Name:", "- Handle:", "- Cadence:", "- Slot times:", "- Work in progress cap:", "- Status:", "- Budget:", ""].join("\n"),
    },
  ],
  /*
   * Two things, and only two, because only two need a person.
   *
   * An agent creates the channel as a Brand Account under the business Google login. The channel, its handle
   * and its verification are never a step for the person. The video engine, `imagegen` and the other media
   * tools are not on the machine at install: `hindsight-os media install` puts them there, and the runtime
   * adds them to the PATH of each run and sets `$VIDEO_ENGINE`. The person connects nothing for them. A paid
   * voice is optional, through the `voice` connector kind, and the Producer suggests one only from the numbers.
   *
   * What is left is the one credential nobody but a person can supply, and the one answer nobody but a person
   * has.
   */
  /** The measures the entry suggests for the north star. Each definition says what counts. The lead proposes the north star. */
  northStar: {
    measures: [
      { key: "video-views", definition: "The lifetime views of one published video as shown in Studio." },
      { key: "average-percentage-viewed", definition: "The average share of a video that a viewer watches, in percent, as YouTube Studio counts it." },
    ],
  },
  /** PRD 4.12 and 8: the settings where this work differs from the defaults. A video settles 7 days after it goes out. The team plans 7 days ahead and reads its trend over 14 days. */
  pacing: { planAheadDays: 7, trendDays: 14, decisionWindowDays: 14 },
  /*
   * Plan 2026-12-01, task 3.7: from install to the first video the boss approved. Each step opens when the one before
   * it is done, so the Producer has one getting-started task at a time. The Start form asks what it asked before, and
   * the rest comes from the boss at these steps.
   */
  gettingStarted: [
    {
      key: "discovery",
      kind: "discovery",
      goal: "Find out with the boss who the channel is for, what the boss wants from it, the kind of video it makes and the channels it should feel like.",
      // Issue #12: nothing waits on the name. The lead writes a working name in Targets, and the boss picks at the first upload.
      enough: "The boss confirmed the north star.",
      skill: "finding-the-channel-with-the-boss",
    },
    {
      key: "plan",
      kind: "plan",
      goal: "Write the plan",
      enough: "The boss accepted the plan and the team is hired.",
      after: ["discovery"],
    },
    {
      key: "voice-and-look",
      goal: "Find the narrator voice and the look the boss likes, from samples the Editor makes.",
      enough: "The boss played the voice samples, saw the look samples, and picked a voice and a look. The picks are in the channel study.",
      skill: "finding-the-channel-with-the-boss",
      checkpoint: { shows: ["audio", "image"], asks: "Which voice and which look do you like?" },
      after: ["plan"],
    },
    {
      key: "how-each-stage-is-done",
      goal: "Write the section \"How this channel does it\" in the skill of each of the four stages, from the channel study, the discovery and the boss's picks.",
      // Issue #13: the sections are the team's own work, so the boss is not asked. The step ends when the lead marks its task done.
      enough: "The research, script, build and upload skills each have the section written.",
      skill: "changing-how-the-team-works",
      after: ["voice-and-look"],
    },
    {
      key: "pilot",
      kind: "pilot",
      goal: "Make one video through every stage, from the fact sheet to the upload. The team picks its topic from the Researcher's ranked topics, and the boss sees the topic in the video.",
      enough: "The boss approved the video going out.",
      after: ["how-each-stage-is-done"],
    },
  ],
  startingWork: {
    asks: [
      {
        key: "your-channel",
        title: "Your channel, if you have one",
        detail: "A handle or a link.",
        field: { kind: "link" },
        leadDoes: "With a channel, the lead studies the boss's own videos and numbers first. With none, the lead starts from other channels, and the team makes a new channel.",
      },
      {
        key: "the-topic",
        title: "What will the channel be about?",
        detail: "One short line.",
        field: { kind: "text" },
        leadDoes: "The lead researches this topic first: who watches it and which channels already cover it.",
        shownWhen: { ask: "your-channel", answer: null },
      },
      {
        key: "what-you-want-from-it",
        title: "What do you want from it?",
        field: {
          kind: "choice",
          options: [
            { key: "earn-money", label: "Earn money from the channel" },
            { key: "bring-customers", label: "Bring customers to my business" },
            { key: "good-videos", label: "Make good videos on a topic I care about" },
            { key: "something-else", label: "Something else" },
          ],
        },
        leadDoes: "The pick decides which channels count as worth copying and which numbers go in the north star.",
      },
      {
        key: "something-else",
        title: "What is it?",
        detail: "One short line.",
        field: { kind: "text" },
        leadDoes: "The lead reads these words as what the boss wants from the channel. They decide which channels count as worth copying and which numbers go in the north star.",
        shownWhen: { ask: "what-you-want-from-it", answer: "something-else" },
      },
      {
        key: "channels-you-like",
        title: "Channels you'd like yours to be like",
        detail: "Links or handles.",
        field: { kind: "links" },
        leadDoes: "The lead studies these channels first, before it looks for others.",
      },
    ],
    connections: [
      {
        key: "google",
        // The account, in one word. The access request names it. The sentence belongs in `purpose`.
        label: "Google",
        purpose: "The channel lives under this login. The team creates it as a Brand Account, uploads to it, and reads its numbers.",
        level: "required",
        unlocks: "The team creates the channel, uploads each video and reads its numbers.",
       
        kind: "video-hosting",
        suggested: "youtube",
      },
    ],
  },
};

export const RUN_A_YOUTUBE_CHANNEL = Solution.parse(definition);
