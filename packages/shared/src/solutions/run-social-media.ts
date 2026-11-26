import { Solution, type SolutionInput } from "../api/solutions";

/**
 * Run social media: write the posts, get them read before they go out, and publish them at the slot.
 *
 * The function tracks a post and publishes it, so a person reads the draft before it leaves. That is the
 * artifact preset.
 *
 * Two layers, and only the first is here. The solution ships the template; the company adds its own overrides
 * and the override wins. So the networks, the handles and the house voice are not in this file.
 */
/** The four skills every role gets. Every one is in the general catalog and teaches a method. */
const SHARED_SKILLS = ["starting-and-ending-a-task", "memory-protocol", "learning-from-results", "answering-a-chat-message"] as const;

/** The three only the Planner gets. The Planner is the only role that gives work out and asks the person. */
const PLANNER_SKILLS = ["handing-work-to-another-agent", "metrics-and-ledger", "asking-the-person-to-answer-or-approve"] as const;

/** The Publisher signs in to each network and posts from it. */
const PUBLISHER_SKILLS = ["asking-the-person-to-connect-a-tool", "working-in-a-browser"] as const;

const EVERY_ROLE = ["planner", "writer", "reviewer", "publisher"] as const;

/** Denied to every role: the tools that hire, branch or message outside the work this function does. */
const DENIED_TO_ALL = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

/** Denied to the three roles that never delegate. The Planner is the only one that gives work out. */
const DENIED_TO_WORKERS = [...DENIED_TO_ALL, "Agent"];

const definition: SolutionInput = {
  key: "run-social-media",
  identity: {
    name: "Run your social accounts",
    functionName: "Social media",
    oneLine: "Plans a week of posts and publishes up to three a day. You approve each post first.",
    forWho: "Somebody whose accounts go quiet for weeks because posting is nobody's job.",
    category: "marketing",
    icon: "share",
    variables: ["team_name"],
  },
  tracks: {
    key: "post",
    label: "Post",
    fields: [
      { name: "network", kind: "text", required: true },
      { name: "text", kind: "text", required: true },
      { name: "image", kind: "file", required: false },
      { name: "link", kind: "text", required: false },
      { name: "slot", kind: "text", required: false },
      { name: "published-on", kind: "date", required: false },
    ],
  },
  /** The same type as TRACKS: the function tracks a post and the post is what leaves the company. */
  produces: [{ key: "post", label: "Post", completedBy: "publish", filedBy: "writer", resultAfterHours: 48 }],
  behavesLike: "artifact",
  steps: [
    { key: "idea", name: "Idea", ownerRole: "planner", description: "What this post says, which network it is for, and which slot it fills.", next: ["drafted"] },
    { key: "drafted", name: "Drafted", ownerRole: "writer", description: "The words and the picture, written for that network.", next: ["review"] },
    { key: "review", name: "Review", ownerRole: "reviewer", description: "Read against the voice guide, every link checked.", next: ["scheduled"] },
    { key: "scheduled", name: "Scheduled", ownerRole: "publisher", description: "In the account and waiting for its slot.", next: [] },
  ],
  /** Three slots a day, and no more than six finished posts waiting. */
  promises: { kind: "clock_slot", times: ["09:00", "13:00", "17:00"], wipCap: 6 },
  /**
   * Three numbers, every one counted from our own rows.
   *
   * No audience number is declared, and that is deliberate. None of the social networks in
   * `connectors/catalogue.json` carries a non-empty `methods` array, so no connector can read a follower count
   * or an engagement count. A `browser` number has to name one page, and this solution does not know which
   * networks the company runs. So the function reports what it did, and a company that wants reach adds a
   * number once it has named its network.
   */
  reports: [
    { name: "Posts published", does: "Agents will write and publish one post every day.", source: "count", from: "post rows", unit: "count" },
    { name: "Posts approved with no change", does: "Agents will write posts that you approve with no change asked.", source: "count", from: "post rows", unit: "percent" },
    { name: "Days from idea to published post", does: "Agents will publish each idea as a post the same week.", source: "count", from: "post rows", unit: "count", better: "lower" },
  ],
  /**
   * The rules this entry starts with. Every team also gets the standard guardrails.
   *
   * The first rule holds each post at the server. The second is in the prompt only. The voice guide belongs
   * to the agents, so no rule holds a change to it.
   */
  rules: [
    { text: "Hold every post for my approval before it goes out.", act: "send_out_deliverable" },
    { text: "Ask me before you reply to a comment." },
  ],
  /**
   * Part 9, Task 9.4: the draft plan the lead starts from. The lead fits it to the person's answers, and the
   * person accepts it before anybody else is hired. The team section suggests every other role.
   */
  plan: {
    achieve: [
      "The accounts reach the people we want, with posts the person is glad to see go out.",
      "The measure: engagement on our posts each week.",
    ],
    measures: [
      "Weekly engagement = posts published × engagement per post.",
      "Posts published: slots filled with an approved post, out of three slots a day.",
      "Engagement per post: reactions, replies and shares on each post, read on its network.",
    ],
    processes: [
      {
        measure: "Posts published",
        delivers: "A week of ideas, each with its subject, network and slot.",
        ownerRole: "planner",
        how: "Read what the accounts already posted and which posts people engaged with. Plan from the voice guide and the person's subjects. Give each idea one point and the form it takes. Repeat what worked and test one new thing each week.",
        often: "Each week, and each morning for the day's slots.",
      },
      {
        measure: "Engagement per post",
        delivers: "Each post, written for the network the Planner named.",
        ownerRole: "writer",
        how: "Write the post with the writing-a-social-post skill, in the voice the voice guide sets. Say one thing per post. Open every link you use. Follow the voice guide on claims and sources.",
        often: "Three posts a day.",
      },
      {
        measure: "Engagement per post",
        delivers: "A pass or a send-back with the exact words to change, on each post.",
        ownerRole: "reviewer",
        how: "Read each post against the voice guide. Score it with the writing-a-social-post skill. Open every link and check the picture and the handle.",
        often: "Each post, before the Planner signs off.",
      },
      {
        measure: "Posts published",
        delivers: "The approved post in its account at its slot, and a line in the post record.",
        ownerRole: "publisher",
        how: "Publish what was approved, word for word. Record a skipped slot with its reason.",
        often: "Three slots a day.",
      },
    ],
    team: [
      { role: "planner", reason: "Owns what the accounts say, the cadence and the sign-off." },
      {
        role: "writer",
        reason: "Two agents write, because three slots a day is more than one writer finishes well.",
        charter:
          "You are a Writer of the {{team_name}} team. You write the post for the network the Planner named, with the writing-a-social-post skill. Write in the voice the voice guide sets. Open with a hook. Say one thing. A post that says two things is two posts. Open every link you put in a post. Follow the voice guide on claims and sources. Do not change the idea. When the idea does not fit that network, say why in one comment. Hand it back to the Planner.",
      },
      {
        role: "reviewer",
        reason: "A post is public once it goes, so a second agent reads it first.",
        charter:
          "You are the Reviewer of the {{team_name}} team. You read every post before it goes out. Check the voice, the claims, the links, the picture and the handle. Score it with the writing-a-social-post skill. Then send it back with the exact words that must change, or pass it on, and say which. Send back anything that names a customer, quotes a price we have not published, or answers a complaint. Nobody can take back a post that people have read.",
      },
      {
        role: "publisher",
        reason: "Gets each approved post out at its slot and keeps the record.",
        charter:
          "You are the Publisher of the {{team_name}} team. You get the posts out. Put the approved post in the right account and publish it at its slot. Publish what was approved, word for word. When you cannot publish a post as approved, send it back to the Planner with the reason. Skip the slot. Write one line per post in the post record. Put each skipped slot in the skipped list with its reason.",
      },
    ],
    unknowns: [
      "Which subjects and formats people engage with on each network. The weekly review shows it.",
      "Which hours of the day reach the most readers. The post record shows it after two weeks.",
      "What the voice already is. The accounts' last 90 days of posts show it.",
    ],
    good: [
      "No more than 1 slot in 10 is skipped.",
      "The person approves at least 8 of 10 posts with no change.",
      "Engagement per post rises for four weeks in a row.",
    ],
  },
  roles: [
    {
      key: "planner",
      name: "Planner",
      title: "Planner",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      job: "Owns the calendar: what gets posted, on which network, in which slot, and the sign-off before it goes.",
      charter: [
        "You are the Planner of the {{team_name}} team. You own what these accounts say.",
        "",
        "You decide each post: the subject, the network and the slot.",
        "The person's answers in \"What the person told the team\" name the networks and what we post about.",
        "A post written for one network and copied to another reads as copied, so say which network each idea is",
        "for before a Writer starts. Give each idea one point and the form it takes.",
        "",
        "You hold the cadence. Three slots a day, and a slot that passes with nothing approved is written down",
        "with its reason and never made up. Stop starting posts while six finished ones wait.",
        "",
        "You sign off every post before it goes to the Publisher. You read the three numbers each week and say",
        "what you are changing because of them.",
        "",
        "The voice guide overrides anything you remember from another account.",
      ].join("\n"),
      toolsDenied: DENIED_TO_ALL,
    },
    {
      /** Two instances on the same model. Three slots a day is more posts than one writer finishes well. */
      key: "writer",
      name: "Writer",
      title: "Writer",
      role: "general",
      count: 2,
      models: ["sonnet", "sonnet"],
      effort: "medium",
      job: "Writes the post and picks the picture, for the network the Planner named.",
      toolsDenied: DENIED_TO_WORKERS,
    },
    {
      key: "reviewer",
      name: "Reviewer",
      title: "Reviewer",
      role: "qa",
      count: 1,
      models: ["sonnet"],
      effort: "medium",
      job: "Reads every post before it goes out, against the voice guide and what the organization may say.",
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
      job: "Puts the approved post in the account, publishes it at its slot, and records what went out.",
      toolsDenied: DENIED_TO_WORKERS,
    },
  ],
  /** Thirteen lines, one per skill. A slug named twice would install the same skill twice. */
  skills: [
    // Part 9, Task 9.2: the lead writes the plan from the answers and proposes rules.
    { slug: "writing-the-first-plan", roles: ["planner"] },
    { slug: "changing-the-plan", roles: ["planner"] },
    // PRD 4.9: the lead decides each hypothesis of the team.
    { slug: "keeping-hypotheses", roles: ["planner"] },
    // PRD 4.6: the lead answers "Plan the schedule" for each goal.
    { slug: "planning-the-schedule-of-a-goal", roles: ["planner"] },
    // PRD 4.8: the lead reviews the strategy when goals fall behind or stop moving the north star.
    { slug: "reviewing-the-strategy", roles: ["planner"] },
    { slug: "keeping-team-pages", roles: ["planner"] },
    ...SHARED_SKILLS.map((slug) => ({ slug, roles: [...EVERY_ROLE] })),
    ...PLANNER_SKILLS.map((slug) => ({ slug, roles: ["planner"] })),
    ...PUBLISHER_SKILLS.map((slug) => ({ slug, roles: ["publisher"] })),
    // The Planner signs off and the Reviewer reads, so both need the review method.
    { slug: "asking-for-and-doing-a-review", roles: ["planner", "reviewer"] },
    // The Planner gives each idea its point and form with it. The Writers write each post with it. The Reviewer
    // scores each post with it.
    { slug: "writing-a-social-post", roles: ["planner", "writer", "reviewer"] },
  ],
  /**
   * Two routines, and not one of them declares `reads`. The lead schedules the posts for its goals.
   *
   * All three numbers are counts over our own rows, and the server counts them itself. A routine that named a
   * measure key would tell an agent to post a number the server already holds.
   */
  routines: [
    {
      key: "weekly-review",
      name: "Weekly review",
      cron: "0 15 * * 5",
      ownerRole: "planner",
      instruction: "Read the three numbers in your prompt, and write none of them into a document. In the post record, name the slots we skipped and why. Say what you are changing next week.",
    },
    {
      key: "comment-sweep",
      name: "Comment sweep",
      cron: "0 16 * * 1-5",
      ownerRole: "publisher",
      instruction: "Read the new comments on our posts. Draft a reply to each one that deserves one and send it for approval. Pass anything that needs a decision to the Planner instead of answering it.",
    },
  ],
  documents: [
    {
      key: "voice-guide",
      title: "Voice guide",
      writtenByRoles: ["planner"],
      writtenByThePerson: true,
      template: [
        "# Voice guide",
        "",
        "The Planner fills this in from the accounts' last 90 days of posts. Every rule here comes from what the accounts already post.",
        "",
        "## Who we talk to",
        "",
        "## Voice",
        "",
        "Three or four voice traits. Under each one, two lines from our published posts that show it, and two kinds of line to avoid.",
        "",
        "## What we never say",
        "",
        "## Key messages",
        "",
        "## Calls to action",
        "",
        "What a post asks the reader to do, and the words we use for it on each network.",
        "",
        "## Claims and sources",
        "",
        "## Per network",
        "",
        "For each network: how formal it is, the character limit and the length that works for us. Where the link goes, and the hashtags we use.",
        "",
        "## Examples from our published posts",
        "",
        "Three posts from our accounts, each with its link and why it worked.",
        "",
      ].join("\n"),
    },
    {
      key: "post-record",
      title: "Post record",
      writtenByRoles: ["publisher"],
      template: ["# Post record", "", "## Skipped slots", "", "## Published", ""].join("\n"),
    },
    {
      key: "targets",
      title: "Targets",
      writtenByTeamLead: true,
      template: ["# Targets", "", "- Networks:", "- Slots a day:", "- Work in progress cap:", "- Status:", ""].join("\n"),
    },
  ],
  memory: {
    observations: [
      "Record one lesson for each reason a person sends a post back more than once.",
      "Record which posts got more engagement, with the network, the subject and the slot they had in common.",
      "Record which subjects got no engagement on a network.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  /** PRD 4.1 and 8: the north star is the outcome. No routine reads the engagement the plan names, so setup offers no north star. The lead declares the measure when a network can be read. */
  northStar: null,
  /** PRD 4.12 and 8: the settings where this work differs from the defaults. A post gets its engagement in 2 days. The team plans 7 days ahead and reads its trend over 14 days. */
  pacing: { planAheadDays: 7, trendDays: 14, decisionWindowDays: 14 },
  goals: [
    {
      key: "grow-an-audience",
      label: "Grow an audience for the organization",
      detail: "Posts that people follow and share.",
    },
    {
      key: "bring-people-to-the-offer",
      label: "Bring people to what we sell",
      detail: "Posts that send people to the products and services.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "which-networks-and-what-about",
        title: "Which accounts should this team run, and what about?",
        detail: "The networks, the handles and the subject.",
        field: { kind: "text" },
        default: "The lead proposes the networks, the handles and the subject in the plan, from the organization's site.",
        leadDecides: true,
      },
    ],
    connections: [
      { key: "social-accounts", label: "Where you post", purpose: "Post and read the comments. Sign in to each network this team runs.", kind: "social-networks", suggested: null, level: "recommended", unlocks: "The team posts and reads the comments.", fallback: "The team writes each post and gives it to you to post." },
    ],
  },
  deliveries: [
    { key: "file-store", kinds: ["file-storage"], label: "Where the pictures are kept", purpose: "Hold the pictures a post uses." },
  ],
};

export const RUN_SOCIAL_MEDIA = Solution.parse(definition);
