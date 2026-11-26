import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Distribute content on social: make a channel version of each piece the organization published, and post it.
 *
 * The function tracks a social post and publishes it, so a person reads each version before it goes out. That
 * is the artifact preset.
 *
 * "Run social media" plans its own posts and answers the comments. This entry takes only work the organization
 * already published, and makes one version of it for each channel the person names. It picks no subject of its
 * own and answers no comment. A rule in the entry says so.
 *
 * Two layers, and only the first is here. The solution ships the template; the organization adds its own
 * overrides and the override wins. So the channels, the handles, the published work and the voice are not in
 * this file.
 */
/** The four skills every role gets. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "answering-a-chat-message"] as const;

/** The two only the lead gets. The lead is the only role that gives work out and records the numbers. */
const LEAD_SKILLS = ["handing-work-to-another-agent", "metrics-and-ledger"] as const;

/** The lead signs in to each channel and posts from it, as the Publisher of "Run social media" does. */
const POSTING_SKILLS = ["asking-the-person-to-connect-a-tool", "working-in-a-browser"] as const;

const EVERY_ROLE = ["distribution-lead", "writer"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the role that never delegates. The lead is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "distribute-content-on-social",
  identity: {
    name: "Share what you publish on social",
    functionName: "Social distribution",
    oneLine: "Turns each piece you publish into a post for every network you name. Posts one a day.",
    forWho: "Somebody who publishes good work that few people see, because nobody shares it after it goes live.",
    category: "marketing",
    icon: "send",
    variables: ["team_name"],
  },
  tracks: {
    key: "social-post",
    label: "Social post",
    fields: [
      // The published piece this version comes from. Every post has one.
      { name: "source-url", kind: "text", required: true },
      // A choice, so a reading of the posts can split the numbers by channel.
      { name: "channel", kind: "text", required: true, choice: true },
      { name: "text", kind: "text", required: true },
      { name: "image", kind: "file", required: false },
      { name: "slot", kind: "text", required: false },
      { name: "post-url", kind: "text", required: false },
      { name: "published-on", kind: "date", required: false },
    ],
  },
  /** The same type as TRACKS: the function tracks a social post and the post is what leaves the organization. */
  produces: [{ key: "social-post", label: "Social post", completedBy: "publish", filedBy: "distribution-lead", resultAfterHours: 48 }],
  behavesLike: "artifact",
  steps: [
    { key: "piece-picked", name: "Piece picked", ownerRole: "distribution-lead", description: "The published piece, its link, the channel for this version and the slot.", next: ["drafted"] },
    { key: "drafted", name: "Drafted", ownerRole: "writer", description: "The version written for that channel from the piece, with the link to the piece.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "distribution-lead", description: "Read against the piece and the voice guide, every claim and the link checked.", next: ["scheduled"] },
    { key: "scheduled", name: "Scheduled", ownerRole: "distribution-lead", description: "In the account and waiting for its slot.", next: ["posted"] },
    { key: "posted", name: "Posted", ownerRole: "distribution-lead", description: "Live on the channel, and in the post record with its link.", next: [] },
  ],
  /** One slot a day, and no more than three finished posts waiting. */
  promises: { kind: "clock_slot", times: ["09:00"], wipCap: 3 },
  /**
   * One number, counted from our own rows.
   *
   * A posted version is a resolved work item of this function, and `PUBLISHED_COUNT_KEYS` in
   * `packages/shared/src/api/kpis.ts` holds the key. The key is the slug of the name. "Posts published"
   * gives `posts-published`, the key of "Run social media". So the name is "Social posts published".
   *
   * No reach number is declared. As in "Run social media", no social network in `connectors/catalogue.json`
   * carries a method, and a `browser` number must name one page. This entry does not know the channels.
   */
  reports: [
    { name: "Social posts published", does: "Agents will make a channel version of each published piece and post one every day.", source: "count", from: "social post rows", unit: "count" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The first rule holds each post at the server. The second is in the prompt only. It keeps this function
   * apart from "Run social media".
   */
  rules: [
    { text: "Hold every social post for my approval before it goes out.", act: "send_out_deliverable" },
    { text: "Post only versions of work the organization already published." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the person's answers, and the
   * person accepts it before anybody else is hired.
   */
  plan: {
    firstLook: "Read the place where the organization publishes its work. Say what it published in the last month and who it is for.",
    achieve: [
      "Each piece the organization publishes reaches people on each channel the person named.",
      "The measure: engagement on our posts each week, read on each channel.",
    ],
    measures: [
      "Weekly engagement = social posts published × engagement per post.",
      "Social posts published: channel versions of published pieces that went out, one a day.",
      "Engagement per post: reactions, replies, shares and link clicks on each post, read on its channel.",
    ],
    processes: [
      {
        measure: "Social posts published",
        delivers: "The schedule: each new published piece, a version for each channel, and the slot of each version.",
        ownerRole: "distribution-lead",
        how: "Read the published work named in the answers each day. Add each new piece to the schedule. Give it one version for each channel. Add nothing that the organization did not publish.",
        often: "Daily.",
      },
      {
        measure: "Engagement per post",
        delivers: "One version of the piece for the channel the lead named.",
        ownerRole: "writer",
        how: "Write the version with the writing-a-channel-post-from-a-published-piece skill. Read the whole piece first. Take one point from it. Write it in the voice the voice guide sets. Link to the piece. Add no claim the piece does not make.",
        often: "One version a day.",
      },
      {
        measure: "Social posts published",
        delivers: "The approved version in its account at its slot, and a line in the post record.",
        ownerRole: "distribution-lead",
        how: "Sign in to the account in the hosted browser. Post the approved text word for word at its slot. Put the link of the post in the post record. Record a skipped slot with its reason.",
        often: "One slot a day.",
      },
      {
        measure: "Engagement per post",
        delivers: "The engagement on each post of the week, and the changes to the schedule.",
        ownerRole: "distribution-lead",
        how: "Open each post of the week in the hosted browser. Read its reactions, replies, shares and clicks. Compare the channels and the points each version took. Change the schedule because of it.",
        often: "Weekly.",
      },
    ],
    team: [
      { role: "distribution-lead", reason: "Owns the schedule, the sign-off, the posting and the numbers." },
      {
        role: "writer",
        reason: "Writes the channel versions, so each piece gets a version for each channel.",
        charter:
          "You are the Writer of the {{team_name}} team. You write one version of a published piece for the channel the lead named, with the writing-a-channel-post-from-a-published-piece skill. Read the whole piece first. Take one point from it. Open with a hook. Write in the voice the voice guide sets. Link to the piece. Add no claim that the piece does not make. Do not change the piece or the channel. When the piece has no point that fits the channel, say why in one comment. Hand it back to the lead.",
      },
    ],
    unknowns: [
      "Where the organization publishes its work. The person's answer names it.",
      "Which channels the person wants each piece on. The person's answer names them.",
      "Which points of a piece draw engagement on each channel. The first four weekly reviews show it.",
      "Which hour of the day reaches the most people. The post record shows it after a month.",
    ],
    good: [
      "Each new published piece has a version for each channel within one week.",
      "No more than 1 slot in 10 is skipped.",
      "The person approves at least 8 of 10 versions with no change.",
      "Engagement per post rises for four weeks in a row.",
    ],
  },
  roles: [
    {
      key: "distribution-lead",
      name: "Distribution lead",
      title: "Distribution lead",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      webAccess: true,
      lead: true,
      job: "Owns the schedule: which published piece goes to which channel and in which slot, the sign-off and the posting.",
      charter: [
        "You are the Distribution lead of the {{team_name}} team. You get the organization's published work seen.",
        "The person's answers in \"What the person told the team\" name the published work and the channels.",
        "",
        "You post only versions of work the organization already published.",
        "You pick no subject of your own. You do not answer replies or comments on our posts.",
        "",
        "You keep the schedule. Read the published work named in the answers each day.",
        "Add each new piece to the schedule, with one version for each channel the person named.",
        "Give each version its slot. A copy of one version on another channel reads as copied.",
        "",
        "You pick the next version. File one Social post task for it.",
        "Put the link to the piece in the source-url field, and the channel in the channel field.",
        "The Writer writes the version at Drafted.",
        "",
        "You read every version before it goes out.",
        "Check each claim against the piece, and open the link.",
        "Score the version with the writing-a-channel-post-from-a-published-piece skill.",
        "Send back a version that says something the piece does not say.",
        "When the version may go out, sign in to the account in the hosted browser.",
        "Post the approved text word for word at its slot. Put the link of the post in the post record.",
        "",
        "You hold the cadence: one post a day. Stop starting versions while three finished ones wait.",
        "A slot that passes with nothing approved goes in the post record with its reason.",
        "",
        "Each week, open each post of the week in the hosted browser. Read its engagement.",
        "Say in the schedule which channels and which points drew it, and what you change because of it.",
        "",
        "The voice guide and the schedule override anything you remember from another account.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      key: "writer",
      name: "Writer",
      title: "Writer",
      role: "general",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Writes the version of a published piece for the channel the lead named, with the link to the piece.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Twelve lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["distribution-lead"] },
    { slug: "changing-the-plan", roles: ["distribution-lead"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["distribution-lead"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["distribution-lead"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["distribution-lead"] },
    { slug: "keeping-team-pages", roles: ["distribution-lead"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...LEAD_SKILLS.map((slug) => ({ slug, roles: ["distribution-lead"] })),
    // The lead signs in to each channel and posts in the browser this product runs.
    ...POSTING_SKILLS.map((slug) => ({ slug, roles: ["distribution-lead"] })),
    // The lead signs off every version, so it needs the review method.
    { slug: "asking-for-and-doing-a-review", roles: ["distribution-lead"] },
    // The Writer writes each version with it. The lead scores each version with it.
    { slug: "writing-a-channel-post-from-a-published-piece", roles: ["distribution-lead", "writer"] },
  ],
  /**
   * Two routines, and not one of them declares `reads`. The lead schedules the versions for its goals.
   *
   * The only number is a count over our own rows, and the server counts it itself.
   */
  routines: [
    {
      key: "daily-schedule",
      name: "Daily schedule",
      cron: "0 8 * * *",
      ownerRole: "distribution-lead",
      instruction: "Read the published work named in the answers. Add each new piece to the schedule. File the Social post task for the next version inside the work in progress cap. Say which piece and which channel it is for.",
    },
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "distribution-lead",
      instruction: "Take the counts from your prompt. Open each post of the week in the hosted browser and read its engagement. In the post record, name the slots we skipped and why. Say what you change next week.",
    },
  ],
  documents: [
    {
      key: "schedule",
      title: "Distribution schedule",
      writtenByRoles: ["distribution-lead"],
      template: ["# Distribution schedule", "", "## Where the published work is", "", "## Channels", "", "## Next versions", "", "## What is working", ""].join("\n"),
    },
    {
      key: "voice-guide",
      title: "Voice guide",
      writtenByRoles: ["distribution-lead"],
      writtenByThePerson: true,
      template: [
        "# Voice guide",
        "",
        "The lead fills this in from the organization's published work and its past posts. Every rule here comes from what it already publishes.",
        "",
        "## Who we talk to",
        "",
        "## Voice",
        "",
        "Three or four voice traits. Under each one, two lines from our published posts that show it, and two kinds of line to avoid.",
        "",
        "## What we never say",
        "",
        "## Calls to action",
        "",
        "What a version asks the reader to do, and the words we use for it on each channel.",
        "",
        "## Per channel",
        "",
        "For each channel: how formal it is, the character limit and the length that works for us. Where the link goes, and the hashtags we use.",
        "",
        "## Examples from our published posts",
        "",
        "Three posts from our channels, each with its link and why it worked.",
        "",
      ].join("\n"),
    },
    {
      key: "post-record",
      title: "Post record",
      writtenByRoles: ["distribution-lead"],
      template: ["# Post record", "", "One line per post: the date, the channel, the piece it comes from and the link of the post.", "", "## Skipped slots", "", "## Posted", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason the lead or a person sends a version back more than once.",
      "Record which versions got more engagement, with the channel, the point and the slot they had in common.",
      "Record which kinds of piece got no engagement on a channel.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the north star is the outcome. No routine reads the engagement the plan names, so setup offers no north star. The lead declares the measure when a channel can be read. */
  northStar: null,
  /** PRD 4.12 and 8: the settings where this work differs from the defaults. A social post gets its engagement in 2 days. The team plans 7 days ahead and reads its trend over 14 days. */
  pacing: { planAheadDays: 7, trendDays: 14, decisionWindowDays: 14 },
  goals: [
    {
      key: "reach-more-readers",
      label: "Get each new piece in front of more readers",
      detail: "One version of each piece for each channel.",
    },
    {
      key: "bring-readers-back",
      label: "Send readers from social back to the site",
      detail: "Posts that make a reader click through.",
      defaults: {
        "which-channels": "The lead picks the channels where the readers of the site spend time.",
      },
    },
  ],
  startingWork: {
    asks: [
      {
        key: "where-the-published-work-is",
        title: "Where does the organization publish its work?",
        detail: "The site, the feed or the account where each new piece appears.",
        field: { kind: "text" },
        default: "The lead finds the organization's site and its feed. It asks a person only when it finds none.",
        leadDecides: true,
      },
      {
        key: "which-channels",
        title: "Which social channels should each piece go to?",
        detail: "The channels and the handles. The Writer makes one version of each piece for each channel you name.",
        field: { kind: "text" },
        default: "The lead picks the channels from the accounts that the published work links to.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "social-accounts", label: "Where you post", purpose: "Post each approved version, and read the engagement on each post. Sign in to each channel this team posts to.", kind: "social-networks", suggested: null, level: "recommended", unlocks: "The team posts each approved version and reads the engagement on each post.", fallback: "The team writes each version and gives it to you to post." },
      { key: "published-work", label: "Where your work is published", purpose: "Read each new piece. Pick the tool the site runs on.", kind: "website", suggested: null, level: "recommended", unlocks: "The team reads each new piece when it is published.", fallback: "The team reads the feed or the page you named." },
    ],
  },
};

export const DISTRIBUTE_CONTENT_ON_SOCIAL = Solution.parse(definition);
