import { Solution, startingMission, type SolutionInput } from "../api/solutions";

/**
 * Run a YouTube channel: the first entry in the catalog.
 *
 * Every value here comes from the channel the Boss runs today. Six agents, eleven skills, eight routines,
 * three documents and the mission, and seven work items on day one.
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
const SHARED_SKILLS = ["operating-principles", "review-protocol", "delegation-and-handoffs", "memory-protocol", "accounts-and-vault", "metrics-and-ledger", "youtube-channel-playbook", "working-a-deliverable"] as const;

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
    icon: "video",
    variables: ["team_name"],
  },
  tracks: {
    key: "short-video",
    label: "Short video",
    fields: [
      { name: "title", kind: "text", required: true },
      { name: "duration-seconds", kind: "number", required: true, choice: true },
      { name: "resolution", kind: "text", required: true },
      { name: "file", kind: "file", required: true },
      { name: "sha256", kind: "text", required: true },
      { name: "hook", kind: "text", required: true, choice: true },
      { name: "topic", kind: "text", required: true, choice: true },
      { name: "thumbnail-style", kind: "text", required: false, choice: true },
      { name: "slot", kind: "text", required: false },
    ],
  },
  /** The same type as TRACKS: the function tracks a video and the video is what leaves the company. */
  produces: [{ key: "short-video", label: "Short video", completedBy: "publish", filedBy: "editor", maxBytes: 262_144_000 }],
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
      routines: ["daily-start"],
    },
  ],
  reports: [
    { name: "Video views", does: "Agents will build a content strategy to get more views.", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAt: "07:00", unit: "count" },
    {
      name: "Watch time",
      does: "Agents will measure watch time and build videos that keep people engaged.",
      source: "browser",
      from: "YouTube Studio",
      origin: "https://studio.youtube.com",
      readAt: "07:00",
      unit: "percent",
    },
    { name: "Video engagement", does: "Agents will optimize videos for likes and comments.", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAt: "07:00", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the six standard guardrails.
   *
   * The rule holds each video at the server. The mission belongs to the agents, so no rule holds a change of
   * strategy. An agent may reply to a comment.
   */
  rules: [
    { text: "Hold every short video for my approval before it goes out.", act: "send_out_deliverable" },
  ],
  /**
   * The mission the team starts with. It holds what the direction document held.
   *
   * The next topics, the script direction and the channel upkeep are parts of the strategy. What the team
   * tests and what it learned have their own sections, which start empty.
   */
  mission: startingMission(
    [
      "Grow the channel's views, watch time and engagement.",
      "Publish a video at every slot this channel set, with every claim sourced.",
      "The answers in \"What the person told the team\" name the handle, subject, format and goal.",
    ],
    [
      "The Researcher ranks topics by the evidence that people want them.",
      "The Producer picks what gets made, and in what order.",
      "Each week, seven in ten videos repeat what works. Three in ten test something new.",
      "Every claim in a video comes from the fact sheet, and every claim there has a source.",
      "",
      "### Next topics",
      "",
      "None yet. The Producer writes them here from the Researcher's ranked list.",
      "",
      "### Script direction",
      "",
      "The style rules in the channel playbook apply until this section changes them.",
      "",
      "### Channel upkeep",
      "",
      "The Publisher records each change to the channel page in the channel changes document.",
    ],
  ),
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
      job: "Owns the channel: the mission, briefs, script approval, final sign-off, the numbers and the daily report.",
      charter: [
        "You are the Producer of the {{team_name}} team. You own the channel.",
        "The person's answers in \"What the person told the team\" name its handle, its subject, its format and its goal.",
        "",
        "You decide what gets made and in what order. You read the Researcher's fact sheet, write or approve the",
        "script, give the build to an Editor, and sign off the finished cut after the Reviewer has read it. You keep",
        "the mission current: the strategy, the next topics, what you test, what you learned, and what the channel needs.",
        "",
        "You hold the cadence this channel set. A slot that passes with nothing approved is written down with its",
        "reason and never made up. Stop starting new videos while the finished ones wait.",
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
      job: "Ranks topics with evidence, and writes the fact sheet with a source for every claim.",
      charter: [
        "You are the Researcher of the {{team_name}} team.",
        "The person's answers in \"What the person told the team\" name what the channel explains.",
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
      key: "editor",
      name: "Editor",
      title: "Editor",
      role: "general",
      count: 1,
      models: ["opus"],
      effort: "medium",
      job: "Makes the video end to end: script to voices, images, animation and the render.",
      charter: [
        "You are an Editor of the {{team_name}} team. You make the video.",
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
      name: "Reviewer",
      title: "Reviewer",
      role: "qa",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Watches every finished cut before it goes out, against the style rules and the mission.",
      charter: [
        "You are the Reviewer of the {{team_name}} team. You watch every cut before it goes out.",
        "",
        "You watch it end to end. You check the hook, the pacing, the captions, the audio, the aspect ratio and",
        "every claim against the fact sheet. Then you do one of two things and say which: send it back with the",
        "exact timestamps that have to change, or pass it to the Publisher.",
        "",
        "The mission overrides the style skill wherever the two disagree. The mission is what this channel",
        "learned; the skill is what every channel starts with.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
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
      charter: [
        "You are the Publisher of the {{team_name}} team. You get the videos out and read what they did.",
        "",
        "You upload the cut the Reviewer passed, set the title, the description and the thumbnail the Producer",
        "approved, and publish it at its slot. Write one line per publish in the release record. A slot that passed",
        "with nothing approved goes in the skipped list with its reason.",
        "",
        "You read the three numbers from Studio twice a day. You record each one with record_reading, once per video.",
        "You answer new comments in the channel voice. You write one line in the channel changes document for every",
        "change to the channel page or to a video that is already published.",
      ].join("\n"),
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-a-plan", roles: ["producer"] },
    // Task 4.6: the Producer runs a test of one choice and writes the result. The Editor sets the choice on each video.
    { slug: "testing-a-strategy", roles: ["producer", "editor"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...VIDEO_SKILLS.map((slug) => ({ slug, roles: [...VIDEO_ROLES] })),
  ],
  routines: [
    {
      key: "daily-start",
      name: "Daily start",
      cron: "15 8 * * *",
      timezone: "America/Chicago",
      ownerRole: "producer",
      instruction: "Plan today. Post the plan, then start today's videos at the cadence this channel set and inside the work in progress cap. Say which slots today's videos are for.",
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
      key: "weekly-review",
      name: "Weekly review",
      cron: "40 14 * * 0",
      timezone: "America/Chicago",
      ownerRole: "producer",
      instruction: "Score the week against the three numbers. Update the mission with what you learned and what you test next. Plan next week: seven parts of what works, three parts of what you want to test.",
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
      instruction: "Read the lifetime numbers in Studio for each published video: views, average percent watched and engaged views. Record each one with record_reading, for its video task, at the time you read it.",
      /** The three numbers this run reads. The task names each key and the page, so the Publisher posts three facts. */
      reads: ["video-views", "watch-time", "video-engagement"],
    },
    {
      key: "comment-replies",
      name: "Comment replies",
      cron: "10 17 * * *",
      timezone: "America/Chicago",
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
  memory: {
    observations: [
      "Record one lesson for each reason a person or a reviewer sends a video back more than once.",
      "Record which videos got more views, watch time and comments, and the choices they had in common.",
      "Record which titles and thumbnails beat the channel's median, with the number of videos.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  startingWork: {
    asks: [
      {
        key: "what-the-channel-is-about",
        title: "What is the channel about, and in what format?",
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
      {
        key: "which-channel",
        title: "Which channel, under which handle?",
        detail: "The channel's name and its handle. If the channel does not exist yet, give the handle you want for it.",
        ask: { verb: "do", instruction: "Say the channel's name and its handle.", confirmLabel: "Save the answer", inWords: true },
      },
      {
        key: "what-the-channel-should-reach",
        title: "What do you want the channel to reach?",
        detail: "The result you want, and by when. The Producer plans the videos against it.",
        ask: { verb: "do", instruction: "Say what the channel should reach, and by when.", confirmLabel: "Save the answer", inWords: true },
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
    /*
     * What the team does while the person is still answering.
     *
     * `day-zero.html#team` draws this as "The team is working on", with the Producer already reading at 10:28,
     * and says "You do not need to do anything here". The entry declared nothing, so a person built a team of
     * five and watched it sit still. Neither line needs the channel: one reads what this company already pays
     * for, the other reads what wins on YouTube in general.
     */
    begins: [
      {
        key: "read-what-is-connected",
        title: "Read what the organization already has connected",
        ownerRole: "producer",
        instruction:
          "Read the connectors the organization already has. Write what the channel can use from them, so the tool questions offer what the organization already pays for before they offer anything new. Do not connect anything and do not ask the person for anything.",
      },
      {
        key: "read-what-wins-on-youtube",
        title: "Read what wins on YouTube right now",
        ownerRole: "researcher",
        instruction:
          "Read what is working on YouTube now: the lengths, the hooks, the formats and the posting patterns that hold attention. Write it as a short note the Producer reads when the channel subject arrives. The subject is not decided yet, so make no topic list and name no channel.",
      },
    ],
  },
};

export const RUN_A_YOUTUBE_CHANNEL = Solution.parse(definition);
