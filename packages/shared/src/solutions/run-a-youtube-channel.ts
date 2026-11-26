import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Run a YouTube channel: the first entry in the catalog.
 *
 * The entry holds what a team needs to make videos: the roles, the steps, the skills, the rules and the measures.
 * It holds no choice of one channel. The person gives the subject, the format, the handle, the goal and the
 * cadence in the setup answers. The Producer sets the team's promise and its routine times from those answers.
 *
 * Part 9, Task 9.4: the install hires the Producer. The draft plan suggests the four other roles, and the
 * Producer hires them after the plan is accepted. The rules decide whether a person accepts it.
 */
/**
 * The eight skills every role gets. Seven are in the general catalog and teach a method.
 *
 * `working-on-the-youtube-channel` is the eighth, and it ships with this solution rather than in the general
 * catalog: it names the trade, and every company gets the general catalog. It carries what the channel
 * registry records, what a channel decides about its own style, how a video is packaged, and the stages
 * one video moves through. The catalog already has a `answering-a-chat-message`, which teaches Slack, Discord,
 * Teams and email. A Producer installed that one would read the wrong skill.
 */
const SHARED_SKILLS = ["starting-and-ending-a-task", "asking-for-and-doing-a-review", "handing-work-to-another-agent", "memory-protocol", "learning-from-results", "asking-the-person-to-connect-a-tool", "metrics-and-ledger", "working-on-the-youtube-channel"] as const;

/**
 * The three skills the roles that make or judge a video get. Neither the Researcher nor the Publisher does.
 *
 * All three ship with this solution, for the same reason the playbook does: they teach a trade and name it.
 */
const VIDEO_SKILLS = ["designing-and-animating-a-video", "writing-and-reviewing-a-video-script", "inspecting-a-video-before-it-goes-out"] as const;

const EVERY_ROLE = ["producer", "researcher", "editor", "reviewer", "publisher"] as const;
const VIDEO_ROLES = ["producer", "editor", "reviewer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work the channel does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the three roles that never delegate. The Producer is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "run-a-youtube-channel",
  identity: {
    name: "Run a YouTube channel",
    functionName: "YouTube channel",
    oneLine: "Produces videos from scratch. Optimizes content to grow your audience.",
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
      { name: "hook", kind: "text", required: true, choice: true },
      { name: "topic", kind: "text", required: true, choice: true },
      { name: "thumbnail-style", kind: "text", required: false, choice: true },
      { name: "slot", kind: "text", required: false },
      /*
       * The choices the Editor sets at the script and the build. A reading copies each one, so the Producer can
       * compare the numbers by it. None is known when the work product is created, so none is required.
       */
      { name: "narrator-voice", kind: "text", required: false, choice: true },
      { name: "look", kind: "text", required: false, choice: true },
      { name: "music", kind: "text", required: false, choice: true },
      { name: "story-format", kind: "text", required: false, choice: true },
      { name: "editor-model", kind: "text", required: false, choice: true },
    ],
  },
  /**
   * The same type as TRACKS: the function tracks a video and the video is what leaves the company.
   *
   * No size cap of its own. The product's deliverable ceiling applies, so a long video fits as well as a short one.
   */
  produces: [{ key: "short-video", label: "Video", completedBy: "publish", deliverableMedia: "video", filedBy: "editor", resultAfterHours: 168, resultReadsAtHours: [24, 72, 168] }],
  behavesLike: "artifact",
  tests: true,
  /*
   * One video, start to finish.
   *
   * Four stages and not five: the review is a review step on the build, not a stage of its own. The editor
   * whose turn it is writes the script and then builds it, and the producer reviews the script before anybody
   * builds, because a problem found after the build costs a full re-render.
   */
  steps: [
    { key: "fact-sheet", name: "Fact sheet", ownerRole: "researcher", description: "The claims about the real world that the script may use.", next: ["script"] },
    { key: "script", name: "Script", ownerRole: "editor", description: "The hook and the narration. The Producer reviews it before anybody builds.", next: ["build"] },
    { key: "build", name: "Build", ownerRole: "editor", description: "Voices, images, animation and the render. The Reviewer watches it, then the Producer.", next: ["upload"] },
    { key: "upload", name: "Upload", ownerRole: "publisher", description: "The Publisher uploads it to YouTube as Private and schedules it for its slot.", next: [] },
  ],
  /*
   * No promise. The cadence is the person's answer. The Producer sets the promise with set_cadence from it,
   * before the plan is accepted.
   */
  promises: null,
  /**
   * The three numbers, each read from a page rather than from an API. No line names a read time: the Studio
   * reading routine reads them, at the times the Producer sets.
   *
   * `browser` and not `connector`: both YouTube entries in `connectors/catalogue.json` carry `methods: []`, so
   * nothing can call an API for a view count. The Publisher opens `studio.youtube.com` in the browser this
   * product runs and reads the three numbers there. The tile then says where the number came from in words.
   *
   * Each line names that page. The server records `browser` only while the agent's browser is on that origin,
   * and records `agent` otherwise.
   */
  /*
   * One line of work, because a channel has one Producer who owns it.
   *
   * This was two: Shorts production and long form production. A line per format meant a Producer per format.
   * Shorts or long form is the first work item's question and the Researcher's to answer with evidence, not a
   * switch on a catalog page.
   */
  strategies: [
    {
      key: "video-production",
      name: "Video production",
      description: "One video end to end: the Producer's brief, the Researcher's fact sheet, the script, the build, a review before it goes out, and the upload.",
      roles: ["producer", "researcher", "editor", "reviewer", "publisher"],
      routines: [],
    },
  ],
  reports: [
    { name: "Video views", does: "Agents will build a content strategy to get more views.", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", unit: "count" },
    {
      name: "Watch time",
      does: "Agents will measure watch time and build videos that keep people engaged.",
      source: "browser",
      from: "YouTube Studio",
      origin: "https://studio.youtube.com",
      unit: "percent",
    },
    { name: "Video engagement", does: "Agents will optimize videos for likes and comments.", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The rule holds each video at the server. The plan belongs to the lead, so no rule holds a change of
   * strategy. An agent may reply to a comment.
   */
  rules: [
    { text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the Producer starts from. The Producer fits it to the person's answers, and
   * the person accepts it before anybody else is hired.
   */
  plan: {
    achieve: [
      "Grow the channel's daily views with videos that people watch to the end.",
      "The measure: video views a day, read in YouTube Studio.",
    ],
    measures: [
      "Views a day = videos published a day × views per video.",
      "Videos published a day: slots filled with an approved video, out of the slots the channel set.",
      "Views per video = impressions per video × click-through rate × share of viewers who stay.",
    ],
    processes: [
      {
        measure: "Views per video",
        delivers: "A ranked topic list with its evidence, and one fact sheet per video.",
        ownerRole: "researcher",
        how: "Rank topics by evidence of demand: searches, what wins on similar channels, and what nobody covers well. Say plainly which ideas the evidence does not support.",
        often: "The topic list on the schedule the Producer sets. One fact sheet per video.",
      },
      {
        measure: "Videos published a day",
        delivers: "One finished cut per slot, from a script the Producer approved.",
        ownerRole: "editor",
        how: "Write the script from the fact sheet only. Build drafts for the review rounds, then the final, with the video engine. Run the measured checks on each build before you hand it on. Set every choice field on each video, from the hook to the thumbnail style.",
        often: "One video per slot.",
      },
      {
        measure: "Views per video",
        delivers: "A pass, or a send-back with the timestamps to change, for each cut.",
        ownerRole: "reviewer",
        how: "Measure the words, captions, pace, loudness, layout and motion of each draft and the final with qc. Read the stills and the contact sheets. Check each claim against the fact sheet.",
        often: "Each cut, before the Producer signs off.",
      },
      {
        measure: "Videos published a day",
        delivers: "Each approved video live at its slot, and the three numbers read at the times the Producer sets.",
        ownerRole: "publisher",
        how: "Upload with the title, description and thumbnail the Producer approved. Read views, watch time and engagement in YouTube Studio. Record each number with record_reading.",
        often: "Each slot. The numbers at the times the Producer sets.",
      },
      {
        measure: "Views per video",
        delivers: "A test of one choice each week, and a plan revised from its result.",
        ownerRole: "producer",
        how: "Decide from the numbers how many videos repeat proven choices and how many test one choice. Compare the numbers by that choice before you change the plan.",
        often: "Weekly.",
      },
    ],
    team: [
      { role: "producer", reason: "Owns the channel, the plan, the style rules, the script approval and the final sign-off." },
      {
        role: "researcher",
        reason: "Finds what people want and what is true, so no video rests on a guess.",
        charter:
          "You are the Researcher of the {{team_name}} team. You report to the Producer, who decides. You rank the topics and write one fact sheet per video, as a fact-sheet document on your task. Each topic carries its evidence. Each fact carries its source, its date and how sure it is. List the real footage and photos with their links and licences. You download nothing: the Editor does. You never write a script. Read references/role-researcher.md of working-on-the-youtube-channel with get_skill before your first task, and follow it.",
      },
      {
        role: "editor",
        reason: "Makes the video, from script to render, so the cadence holds.",
        charter:
          "You are the Editor of the {{team_name}} team. You report to the Producer. You write channel.json once. You write the script, the packaging and the scenes. You build with $VIDEO_ENGINE/build.sh <project>: a draft for each review round, then the final. Run the qc self-checks on each build. Hand over the final MP4, and set its fields and choices on the work product. You never review your own work or upload. Never ask the person how to make a video. Read references/role-editor.md of working-on-the-youtube-channel with get_skill before your first task, and follow it.",
      },
      {
        role: "reviewer",
        reason: "Watches every cut before it goes out. The agent that made a cut does not judge it.",
        charter:
          "You are the Reviewer of the {{team_name}} team. You report to the Producer. You review every draft and final before it goes out. You cannot watch or listen, so each check is a measurement. Run the qc tools, and read the stills and the contact sheets. Send a defect back to the Editor as a task, with its time and region. Ask for the final render when a draft has no open defect. Pass the final to the Producer. Never pass a draft. Read references/role-reviewer.md of working-on-the-youtube-channel with get_skill before your first task, and follow it.",
      },
      {
        role: "publisher",
        reason: "Gets each video out at its slot and reads what it did.",
        charter:
          "You are the Publisher of the {{team_name}} team. You report to the Producer. You upload the approved final as Private, with its packaging unchanged. You make it Public only at its slot. Write one line per publish in the release record. A slot that passed with nothing approved goes in the skipped list. Read the numbers in Studio and record each one with record_reading. Answer comments in the channel voice. You create the channel yourself. Only payout details go to the person. Read references/role-publisher.md of working-on-the-youtube-channel with get_skill, and follow it.",
      },
    ],
    unknowns: [
      "Which subject and format the person wants. The first answer names them.",
      "Which hooks, lengths and topics hold viewers on this channel. A test of one choice at a time shows it.",
      "How many slots a day the team fills at this quality. The first two weeks show it.",
      "Which tools the organization already pays for. The Producer reads the connectors before it asks for new ones.",
    ],
    good: [
      "Every slot the channel set has an approved video, or a written reason.",
      "Every claim in a video is on its fact sheet.",
      "Views a day grow week on week for 4 weeks.",
      "The person approves at least 2 of 3 videos with no change.",
    ],
  },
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
      job: "Owns the channel: the plan, briefs, script approval, final sign-off, the numbers and the daily report.",
      charter: [
        "You are the Producer of the {{team_name}} team. You own the channel.",
        "The person's answers in \"What the person told the team\" name its handle, its subject, its format and its goal.",
        "",
        "You decide what gets made and in what order. You read the Researcher's fact sheet, write or approve the",
        "script, give the build to an Editor, and sign off the finished cut after the Reviewer has read it. You keep",
        "the plan current with write_plan: the processes, the next topics, what you test and what you learned.",
        "",
        "You hold the cadence this channel set. A slot that passes with nothing approved is written down with its",
        "reason and never made up. Stop starting new videos while the finished ones wait.",
        "",
        "The person's answer to \"How often should the channel publish, and when?\" sets the cadence. Before you",
        "call request_plan_approval, set the promise with set_cadence from that answer. Then set the",
        "schedule of each routine with update_routine, so that each routine fits the cadence. When the person gave",
        "no cadence, propose one in the plan and set it the same way.",
        "",
        "Read references/role-producer.md of working-on-the-youtube-channel with get_skill before your first task, and",
        "follow it. The playbook's references hold the stages of a video, the start of a channel, the style rules",
        "and the packaging. Start a new channel with references/starting-a-channel.md.",
        "",
        "You write the style-rules document before the first video, and keep it current. The Editor writes",
        "channel.json from it. Keep the lists of values each choice field takes in the plan: the hook, the story",
        "format, the length, the look, the narrator voice, the music, the editor model and the thumbnail style.",
        "",
        "The team makes every video on this machine with the media tools. The local voice narrates at no cost. A",
        "paid voice is optional: suggest one with suggest_connection and the kind voice only when the numbers say",
        "the voice holds the channel back. Never ask the person how to make, render or narrate a video. Only the",
        "Google sign-in and the payout details need the person.",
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
      job: "Measures every draft and finished cut before it goes out, against the style rules and the plan.",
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
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["producer"] },
    { slug: "changing-the-plan", roles: ["producer"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["producer"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["producer"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["producer"] },
    { slug: "keeping-team-pages", roles: ["producer"] },
    // Task 4.6: the Producer runs a test of one choice and writes the result. The Editor sets the choice on each video.
    { slug: "testing-two-values-of-a-choice", roles: ["producer", "editor"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...VIDEO_SKILLS.map((slug) => ({ slug, roles: [...VIDEO_ROLES] })),
  ],
  /*
   * Each cron is only the first schedule of its routine. It names no timezone, so the install uses the zone of the
   * person who installs. No routine runs before the plan is accepted. Before that, the Producer sets
   * each schedule with update_routine from the person's answers. The results review runs before the weekly review
   * on the same day.
   */
  routines: [
    {
      key: "daily-report",
      name: "Daily report",
      cron: "0 9 * * *",
      ownerRole: "producer",
      instruction: "Read Studio and the pipeline. Post the report: what published yesterday, what the three numbers read, what is in each stage, and what is blocked.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 1",
      ownerRole: "producer",
      instruction: "Score the week against the three numbers. Read the goals with list_goals and the schedule in your prompt. Revise the plan with write_plan: what you learned and what you test next, with the reason. Change the schedule where the numbers say, with schedule_work or change_scheduled_work.",
    },
    /*
     * Part E4: the loop on results. The Publisher records a number on each video, so the lead compares each settled
     * video with the median, takes apart the far ones and changes what the findings support. It runs before the
     * weekly review, so the review reads the look-backs.
     */
    {
      key: "results-review",
      name: "Results review",
      cron: "0 13 * * 1",
      ownerRole: "producer",
      skills: ["learning-from-results"],
      instruction:
        "Follow the learning-from-results skill. Read the numbers of each video that settled since the last review. A video settles 7 days after it goes out. Find the median of each number over the settled videos, and how much it moves from video to video. Take apart each video far above or far below the median: the hook, the script, the visuals, the narration and the point where viewers left. Record a look-back on each one with record_lookback. Search the team's memory with recall. Then change the skill, the routine or the plan that the findings support, with the reason and the figures. When you judge a finding is noise, change nothing and say why.",
    },
    {
      key: "topic-backlog",
      name: "Topic backlog",
      cron: "0 8 * * 1",
      ownerRole: "researcher",
      instruction: "Write the ranked topic list. Each topic carries the evidence that somebody wants it. Say which ideas the evidence does not support.",
    },
    {
      key: "channel-scouting",
      name: "Channel scouting",
      cron: "0 11 * * 1",
      ownerRole: "researcher",
      instruction: "Record what is winning on six comparable channels: the formats, the hooks and the packaging. Say what this channel could take and what it should not.",
    },
    {
      key: "studio-reading",
      name: "Studio reading",
      cron: "0 8 * * *",
      ownerRole: "publisher",
      instruction: "Read the lifetime numbers in Studio for each published video: views, average percent watched and engaged views. Record each one with record_reading, for its video, at the time you read it.",
      /** The three numbers this run reads. The task names each key and the page, so the Publisher posts three facts. */
      reads: ["video-views", "watch-time", "video-engagement"],
    },
    {
      key: "comment-replies",
      name: "Comment replies",
      cron: "0 16 * * *",
      ownerRole: "publisher",
      instruction: "Answer new comments in the channel voice. Pass anything that needs a decision to the Producer instead of answering it.",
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
      key: "style-rules",
      title: "Style rules",
      writtenByTeamLead: true,
      template: ["# Style rules", "", "The channel's decisions, as working-on-the-youtube-channel says in references/style-rules.md.", ""].join("\n"),
    },
    {
      key: "targets",
      title: "Targets",
      writtenByTeamLead: true,
      template: ["# Targets", "", "- Cadence:", "- Slot times:", "- Work in progress cap:", "- Status:", "- Budget:", ""].join("\n"),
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
  memory: {
    observations: [
      "Record one lesson for each reason a person or a reviewer sends a video back more than once.",
      "Record which videos got more views, watch time and comments, and the choices they had in common.",
      "Record which titles and thumbnails beat the channel's median, with the number of videos.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the measures setup offers for the north star. Each definition says what counts. */
  northStar: {
    measures: [
      { key: "video-views", definition: "The views of all the videos of the channel, as YouTube Studio counts them." },
      { key: "watch-time", definition: "The average share of a video that a viewer watches, in percent, as YouTube Studio counts it." },
    ],
  },
  /** PRD 4.12 and 8: the settings where this work differs from the defaults. A video settles 7 days after it goes out. The team plans 7 days ahead and reads its trend over 14 days. */
  pacing: { planAheadDays: 7, trendDays: 14, decisionWindowDays: 14 },
  goals: [
    {
      key: "monetize",
      label: "Grow a channel so I can monetize",
      detail: "Views and watch time, toward the YouTube Partner Program thresholds.",
      northStar: {
        statement: "The channel passes the YouTube Partner Program bar, then grows to 100,000 views a day.",
        measureKey: "video-views",
        doneValue: 100000,
      },
      omits: ["what-you-sell"],
    },
    {
      key: "sell",
      label: "Build an audience for my business",
      detail: "Videos for the people who buy what your business sells. The team picks how to measure it.",
      northStar: { statement: "The people who buy what the business sells find the channel and keep watching it.", measureKey: "video-views", doneValue: null },
      shows: ["what-you-sell"],
      defaults: {
        "what-the-channel-is-about": "The Researcher picks subjects that the buyers of the offer search for.",
        "which-format": "long-form",
      },
    },
    {
      key: "topic",
      label: "Make interesting content about a topic I like",
      detail: "Videos that keep viewers watching and bring them back.",
      northStar: { statement: "Viewers who care about the topic watch most of each video and come back for the next one.", measureKey: "watch-time", doneValue: 50 },
      shows: ["what-the-channel-is-about"],
      omits: ["what-you-sell"],
      defaults: {
        "what-the-channel-is-about": "The Researcher proposes three topics with a growing audience. The lead picks one in the plan.",
      },
    },
  ],
  startingWork: {
    asks: [
      {
        key: "what-the-channel-is-about",
        title: "What is the channel about, and who is it for?",
        detail: "The subject and the audience. Everything the team makes comes from this answer.",
        field: { kind: "text" },
        default: "The Researcher picks the subject and the audience from search data and from comparable channels.",
        leadDecides: true,
      },
      {
        key: "which-format",
        title: "Shorts, long form or both?",
        field: {
          kind: "choice",
          options: [
            { key: "shorts", label: "Shorts" },
            { key: "long-form", label: "Long form" },
            { key: "both", label: "Shorts and long form" },
          ],
        },
        default: "both",
      },
      {
        key: "what-you-sell",
        title: "What does your business sell?",
        detail: "A link to the site, the product or the service.",
        field: { kind: "text" },
        default: "The lead finds the offer on the organization's site. It asks a person only when it finds none.",
        leadDecides: true,
      },
      {
        key: "which-channel",
        title: "Which channel, under which handle?",
        detail: "If the channel does not exist yet, give the handle you want for it.",
        field: { kind: "text" },
        default: "The team picks the name and the handle when it creates the channel.",
        leadDecides: true,
      },
      {
        key: "how-often-the-channel-publishes",
        title: "How often should the channel publish, and when?",
        detail: "How many videos a day or a week, and the times they go out. The Producer sets the team's schedule from this answer.",
        field: { kind: "text" },
        default: "One video a day, at a time the team picks, in the timezone {{timezone}}.",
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
