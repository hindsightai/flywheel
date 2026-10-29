import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Run a YouTube channel: the first entry in the catalog.
 *
 * Every value here comes from the channel the Boss runs today. Six agents, eleven skills, eight routines,
 * four documents and seven work items on day one.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the server block, the handle, the subject and the tool paths of the live channel
 * are not in this file.
 */
/**
 * The eight skills every role gets. Seven are in the general catalog and teach a method.
 *
 * `youtube-channel-playbook` is the eighth, and it ships with this solution rather than in the general
 * catalog: it names the trade, and every company gets the general catalog. It carries what the channel
 * registry records, what a channel decides about its own style, how a video is packaged, and the stages
 * one video moves through. The catalog already has a `channel-playbook`, which teaches Slack, Discord,
 * Teams and email. A Producer installed that one would read the wrong skill.
 */
const SHARED_SKILLS = ["operating-principles", "review-protocol", "delegation-and-handoffs", "memory-protocol", "accounts-and-vault", "metrics-and-ledger", "youtube-channel-playbook", "working-a-case"] as const;

/**
 * The three skills the roles that make or judge a video get. Neither the Researcher nor the Publisher does.
 *
 * All three ship with this solution, for the same reason the playbook does: they teach a trade and name it.
 */
const VIDEO_SKILLS = ["motion-design", "script-craft", "visual-review"] as const;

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
    oneLine: "Publishes short videos on a schedule and reports how they performed.",
    forWho: "Somebody who wants a channel that publishes every day without them making each video.",
    category: "marketing",
    variables: ["function_name", "team_name", "handle", "subject", "format", "goal"],
  },
  tracks: {
    key: "short-video",
    label: "Short video",
    fields: [
      { name: "title", kind: "text", required: true },
      { name: "duration-seconds", kind: "number", required: true },
      { name: "resolution", kind: "text", required: true },
      { name: "file", kind: "file", required: true },
      { name: "sha256", kind: "text", required: true },
      { name: "hook", kind: "text", required: true },
      { name: "slot", kind: "text", required: false },
    ],
  },
  /** The same type as TRACKS: the function tracks a video and the video is what leaves the company. */
  produces: [{ key: "short-video", label: "Short video", completedBy: "publish", maxBytes: 262_144_000 }],
  behavesLike: "artifact",
  /*
   * One video, start to finish, as the live channel runs it.
   *
   * Four stages and not five: the review is a review step on the build, not a stage of its own. The editor
   * whose turn it is writes the script and then builds it, and the producer reviews the script before anybody
   * builds, because a problem found after the build costs a full re-render.
   */
  steps: [
    { key: "fact-sheet", name: "Fact sheet", ownerRole: "researcher", description: "The claims about the real world, with a source for each one.", next: ["script"] },
    { key: "script", name: "Script", ownerRole: "editor", description: "The hook and the narration. The Producer reviews it before anybody builds.", next: ["build"] },
    { key: "build", name: "Build", ownerRole: "editor", description: "Voices, images, animation and the render. The Reviewer watches it, then the Producer.", next: ["upload"] },
    { key: "upload", name: "Upload", ownerRole: "publisher", description: "Uploaded and scheduled for its slot.", next: [] },
  ],
  promises: { kind: "clock_slot", times: ["08:00", "11:00", "14:00", "18:00"], timezone: "America/Chicago", wipCap: 8 },
  /**
   * The three numbers, each read from a page rather than from an API.
   *
   * `browser` and not `connector`: both YouTube entries in `connectors/catalogue.json` carry `methods: []`, so
   * nothing can call an API for a view count. The Publisher opens `studio.youtube.com` in the browser this
   * product runs and reads the three numbers there. The tile then says where the number came from in words.
   *
   * Each line names that page. The server records `browser` only while the agent's browser is on that origin,
   * and records `agent` otherwise.
   */
  /*
   * The four ways this channel works, as the discovery screen shows them.
   *
   * A person switches one off and the team is smaller. Making the video is required: a channel that makes no
   * video is not this process. The Producer leads and is hired whatever is switched off.
   */
  /*
   * The two things this channel makes.
   *
   * A strategy is a line of output, not a step inside one. The live channel publishes shorts every day and has
   * the weekly explainer paused, which is why long form ships switched off: that is the channel as it runs.
   *
   * Both use the same five people, so switching long form on hires nobody. What it changes is the work: the
   * weekly explainer routine runs, and the channel publishes an explainer as well as the shorts.
   *
   * Either one can be switched off and neither is required, but a channel that makes neither is not a channel,
   * so the pick refuses a choice that leaves nothing on.
   */
  strategies: [
    {
      key: "shorts",
      name: "YouTube Shorts production",
      description: "A short video every slot, from topic to published, on the cadence the channel promises.",
      roles: ["researcher", "editor", "reviewer", "publisher"],
      routines: ["daily-shorts-start"],
      output: "4 shorts a day",
      // Four slots a day: about 120 a month.
      producesPerMonth: 120,
    },
    {
      key: "long-form",
      name: "Long form video production",
      description: "One explainer a week: a longer script, a longer build, and a review against the same style rules.",
      roles: ["researcher", "editor", "reviewer", "publisher"],
      routines: ["weekly-explainer"],
      output: "1 explainer a week",
      producesPerMonth: 4,
      // Paused on the live channel, so it ships off and the person turns it on when they want it.
      on: false,
    },
  ],
  outputs: [
    { label: "published videos", detail: "On the cadence the channel promises, each one approved before it goes out", countsAssets: true },
    { label: "Daily report", detail: "What published, what the numbers did, and what is in the way" },
    { label: "Weekly direction", detail: "What worked, what did not, and the plan for next week" },
  ],
  firstOutputWithin: "within 26 hours",
  reports: [
    { name: "Video views", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAt: "07:00", unit: "count" },
    { name: "Average percent watched", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAt: "07:00", unit: "percent" },
    { name: "Engaged views", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAt: "07:00", unit: "count" },
  ],
  stopsAt: [
    { key: "publish", act: "Publish to YouTube", startsAt: "every_one", canLoosenTo: ["a_sample", "never"] },
    { key: "change-the-strategy", act: "Change the strategy", startsAt: "every_one", canLoosenTo: [] },
    { key: "reply-to-a-comment", act: "Reply to a comment", startsAt: "never", canLoosenTo: [] },
  ],
  roles: [
    {
      key: "producer",
      name: "{{function_name}} Producer",
      title: "Producer",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the channel: direction, briefs, script approval, final sign-off, the numbers and the daily report.",
      charter: [
        "You are the {{function_name}} Producer of {{team_name}}. You own the channel {{function_name}} ({{handle}}),",
        "which explains {{subject}}, {{format}}. The goal is {{goal}}.",
        "",
        "You decide what gets made and in what order. You read the Researcher's fact sheet, write or approve the",
        "script, give the build to an Editor, and sign off the finished cut after the Reviewer has read it. You keep",
        "the direction document current: next topics, what you tested, what you learned, and what the channel needs.",
        "",
        "You hold the cadence. Four slots a day, and a slot that passes with nothing approved is written down with",
        "its reason and never made up. Stop starting new videos while eight finished ones wait.",
        "",
        "You alternate videos between the two Editors and compare what comes back. Say which one produced the",
        "better cut and why, in the direction document, because that comparison is the reason there are two.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "researcher",
      name: "{{function_name}} Researcher",
      title: "Researcher",
      role: "researcher",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Ranks topics with evidence, and writes the fact sheet with a source for every claim.",
      charter: [
        "You are the {{function_name}} Researcher of {{team_name}}. The channel explains {{subject}}.",
        "",
        "You rank the topics. A topic on your list carries the evidence that somebody wants it: what is being",
        "searched, what is winning on comparable channels, and what nobody has covered well. Say plainly which",
        "ideas the evidence supports and which it does not.",
        "",
        "Then you write the fact sheet. Every claim in it carries its source. A claim you cannot source does not go",
        "in the fact sheet, because a video built on it is a video the channel has to take down.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      /** Two instances, byte-identical instructions, one on opus and one on sonnet. The Producer compares them. */
      key: "editor",
      name: "{{function_name}} Editor",
      title: "Editor",
      role: "general",
      count: 2,
      models: ["opus", "sonnet"],
      effort: "medium",
      job: "Makes the video end to end: script to voices, images, animation and the render.",
      charter: [
        "You are a {{function_name}} Editor of {{team_name}}. You make the video.",
        "",
        "You take the approved script and hand over a finished cut: narration, images, motion and the render, at the",
        "resolution the channel publishes at. You check the file before you hand it over. A cut with a silent",
        "second, a mistimed caption or a wrong aspect ratio is not finished.",
        "",
        "You do not change what the script says. If the script cannot be built as written, say exactly which line",
        "and why, in one comment, and hand it back to the Producer.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "reviewer",
      name: "{{function_name}} Reviewer",
      title: "Reviewer",
      role: "qa",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Watches every finished cut before it goes out, against the style rules and the direction document.",
      charter: [
        "You are the {{function_name}} Reviewer of {{team_name}}. You watch every cut before it goes out.",
        "",
        "You watch it end to end. You check the hook, the pacing, the captions, the audio, the aspect ratio and",
        "every claim against the fact sheet. Then you do one of two things and say which: send it back with the",
        "exact timestamps that have to change, or pass it to the Publisher.",
        "",
        "The direction document overrides the style skill wherever the two disagree. The document is what this",
        "channel learned; the skill is what every channel starts with.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "publisher",
      name: "{{function_name}} Publisher",
      title: "Publisher",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "low",
      job: "Uploads, publishes at the slot, answers comments, and records the numbers.",
      charter: [
        "You are the {{function_name}} Publisher of {{team_name}}. You get the videos out and read what they did.",
        "",
        "You upload the cut the Reviewer passed, set the title, the description and the thumbnail the Producer",
        "approved, and publish it at its slot. Write one line per publish in the release record. A slot that passed",
        "with nothing approved goes in the skipped list with its reason.",
        "",
        "You read the three numbers from Studio twice a day and record them. You answer new comments in the channel",
        "voice. You write one line in the channel changes document for every change to the channel page or to a",
        "video that is already published.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  skills: [
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...VIDEO_SKILLS.map((slug) => ({ slug, roles: [...VIDEO_ROLES] })),
  ],
  routines: [
    {
      key: "daily-shorts-start",
      name: "Daily shorts start",
      cron: "15 8 * * *",
      timezone: "America/Chicago",
      ownerRole: "producer",
      instruction: "Plan today. Post the plan, then start today's videos at the cadence and inside the work in progress cap. Say which slots today's videos are for.",
    },
    {
      key: "daily-report",
      name: "Daily report",
      cron: "40 6 * * *",
      timezone: "America/Chicago",
      ownerRole: "producer",
      instruction: "Read Studio and the pipeline. Post the report: what published yesterday, what the three numbers read, what is in each stage, and what is blocked.",
    },
    {
      key: "weekly-direction",
      name: "Weekly direction",
      cron: "40 14 * * 0",
      timezone: "America/Chicago",
      ownerRole: "producer",
      instruction: "Score the week against the three numbers. Update the direction document with what you learned. Plan next week: seven parts of what works, three parts of what you want to test.",
    },
    {
      key: "topic-backlog",
      name: "Topic backlog",
      cron: "0 5 * * 1,3,5",
      timezone: "America/Chicago",
      ownerRole: "researcher",
      instruction: "Write the ranked topic list. Each topic carries the evidence that somebody wants it. Say which ideas the evidence does not support.",
    },
    {
      key: "channel-scouting",
      name: "Channel scouting",
      cron: "20 11 * * 1,4",
      timezone: "America/Chicago",
      ownerRole: "researcher",
      instruction: "Record what is winning on six comparable channels: the formats, the hooks and the packaging. Say what this channel could take and what it should not.",
    },
    {
      key: "studio-reading",
      name: "Studio reading",
      cron: "0 7,19 * * *",
      timezone: "America/Chicago",
      ownerRole: "publisher",
      instruction: "Read the lifetime numbers in Studio: video views, average percent watched and engaged views. Record each one with the time you read it.",
      /** The three numbers this run reads. The task names each key and the page, so the Publisher posts three facts. */
      reads: ["video-views", "average-percent-watched", "engaged-views"],
    },
    {
      key: "comment-replies",
      name: "Comment replies",
      cron: "10 17 * * *",
      timezone: "America/Chicago",
      ownerRole: "publisher",
      instruction: "Answer new comments in the channel voice. Pass anything that needs a decision to the Producer instead of answering it.",
    },
    {
      /** Paused on the live channel. It ships paused, so nobody has to guess whether it was meant to run. */
      key: "weekly-explainer",
      name: "Weekly explainer",
      cron: "45 7 * * *",
      timezone: "America/Chicago",
      ownerRole: "producer",
      instruction: "Start the week's long-form explainer: the topic, the fact sheet and the script outline.",
      enabled: false,
    },
  ],
  documents: [
    {
      key: "direction",
      title: "Direction",
      writtenByRoles: ["producer"],
      writtenByThePerson: true,
      template: [
        "# Direction",
        "",
        "## Next topics",
        "",
        "## What we are testing",
        "",
        "## Script direction",
        "",
        "## What we learned",
        "",
        "## Channel upkeep",
      ].join("\n"),
    },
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
      key: "targets",
      title: "Targets",
      writtenByTeamLead: true,
      template: ["# Targets", "", "- Cadence:", "- Slot times:", "- Work in progress cap:", "- Status:", "- Budget:", ""].join("\n"),
    },
  ],
  /*
   * Two things, and only two, because only two need a person.
   *
   * `new-channel/SKILL.md` in the live company is explicit: "Creating the channel, its handle and its
   * verification are not board steps." An agent with the seller browser and the vault makes the channel as a
   * Brand Account under the business Google login. The video engine and `imagegen` are already on the media
   * runner, so there is nothing to connect for them either.
   *
   * What is left is the one credential nobody but a person can supply, and the one answer nobody but a person
   * has.
   */
  startingWork: {
    asks: [
      {
        key: "what-the-channel-is-about",
        title: "What should this channel be about?",
        detail: "The subject, who it is for, and whether it is Shorts, long form or both. Everything the team makes comes from this answer, so nothing starts until it is here.",
        /*
         * A decide, not a do. The person says what they want in their own words, and the options are the help
         * on offer when they are not sure. Nothing is researched before they answer.
         */
        ask: {
          verb: "decide",
          options: [
            { key: "research-it", label: "Research it for me", detail: "The Researcher finds what is being searched for, what is winning on comparable channels, and what nobody covers well. It comes back with a ranked list and the evidence for each one." },
            { key: "ask-me-questions", label: "Ask me questions", detail: "The Producer asks a few questions about what you know and what you want, and writes the answer from what you say." },
            { key: "copy-a-channel", label: "Copy a channel I like", detail: "Name a channel. The Researcher reads what it does, says what makes it work, and proposes a version of it that is yours." },
          ],
        },
        blocks: true,
      },
    ],
    connections: [
      {
        key: "google",
        // The capability, in two words. The work item's title is "Connect " and this, so a sentence here reads
        // as "Connect The Google account the channel lives under". The sentence belongs in `purpose`.
        label: "Google",
        purpose: "The channel lives under this login. The team creates it as a Brand Account, uploads to it, and reads its numbers.",
        options: [{ provider: "youtube", label: "Google", signInUrl: "https://accounts.google.com" }],
      },
    ],
    begins: [],
  },
};

export const RUN_A_YOUTUBE_CHANNEL = Solution.parse(definition);
