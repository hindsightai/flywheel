#!/usr/bin/env node
// P9 W9 / P10a: a demo company with enough in it to judge the pages with data rather than empty states.
//
// Talks to the running API (HOS_API_URL, default http://localhost:4800) like the web app does, and then
// spreads what it made across the last fourteen days straight in Postgres (HOS_DATABASE_URL), because the API
// has no way to say "this happened last Tuesday" and the dashboard's charts are about when things happened.
//
//   node scripts/seed-demo-company.mjs                   # creates "Demo Studio" (slug demo-studio) or tops it up
//   node scripts/seed-demo-company.mjs --slug=my-demo    # another slug (HOS_DEMO_SLUG=my-demo does the same)
//
// The company starts the way a P10a company does: onboarding hires the Chief of Staff on the fake harness (the dev
// server offers it outside production), and the seed then walks her orientation with the same routes her desk tools
// use — drafts the OKR board as the Chief, marks it agreed, proposes the Video Production Team with one hire owning
// each key result, and approves the proposal as the operator. That leaves one active objective with three owned key
// results, four hires reporting to the Chief, the orientation at `running`, and no CEO.
//
// Runs: the seed never comments on the Chief's conversation (every Boss comment would wake her). Approving the team
// enqueues exactly one `approval_approved` wake for the Chief — one scripted run on the fake harness, accepted. The
// assigned tasks wake their hires on the same fake harness; with HOS_RUNTIME=on the scheduler runs them within a few
// seconds, which is what gives the dashboard its runs.
//
// A company seeded before P10a (a CEO and no Chief) is refused rather than converted: pick another slug or delete it.
import { createRequire } from "node:module";
import { loadDotEnv, withDefaults } from "./env.mjs";

// The driver lives with the db package; a root script borrows it rather than adding a second copy.
const postgres = createRequire(new URL("../packages/db/package.json", import.meta.url))("postgres");

loadDotEnv();
const env = withDefaults(process.env);
const API = `${env.HOS_API_URL}/api/v1`;
const SLUG = process.argv.find((a) => a.startsWith("--slug="))?.slice("--slug=".length) || env.HOS_DEMO_SLUG || "demo-studio";
const DAY = 86_400_000;
const HARNESS = { kind: "fake", model: "demo-1" };

// Operator calls carry no bearer (local mode); the Chief's calls carry her agent key.
async function call(method, path, body, token) {
  const headers = { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const OBJECTIVE = "Grow the channel into a business";
// Three key results; the first three hires own one each (plan D10), in this order.
const KEY_RESULTS = [
  { metric: "Videos published", unit: "/wk", current: 1, target: 3 },
  { metric: "Subscribers", unit: "count", current: 1200, target: 10000 },
  { metric: "Watch hours", unit: "/mo", current: 400, target: 4000 },
];
const TEAM = [
  { name: "Priya Natarajan", title: "Showrunner", roleKey: "showrunner", lead: true, mission: "Take the channel from one video a week to three without the quality slipping; you answer for the videos-published number and for the week's plan being real." },
  { name: "Sasha Petrov", title: "Channel Analyst", roleKey: "channel_analyst", lead: false, mission: "Own the topic pipeline and the subscriber number: map the niche, back every topic with evidence, and say which ideas the data does not support." },
  { name: "Tomás Reyes", title: "Writer", roleKey: "writer", lead: false, mission: "Own watch hours: hooks, scripts and structure that hold a viewer to the end, built from the analyst's topics and handed to the Showrunner ready to shoot." },
  { name: "Jonah Okafor", title: "Thumbnail & Title Lead", roleKey: "thumbnail_title_lead", lead: false, mission: "Own the packaging that earns each video its chance: two or three tested thumbnail and title options per video, with a recommendation and the record of what worked." },
];

const TOPICS = [
  "Launch post for the memory layer",
  "Weekly channel report",
  "Cut the 30-second trailer",
  "Script: why agents forget",
  "Fact sheet: context loss in agent sessions",
  "Thumbnail options for the explainer",
  "Rewrite the onboarding email",
  "Research: what competitors ship this month",
  "Backup the published catalogue",
  "Upload: the three-minute explainer",
  "Draft the pricing page",
  "Review the pilot's first week",
  "Audit the landing page copy",
  "Shorts: the five-second hook",
  "Interview questions for the design partner",
  "Monthly numbers for the board",
  "Caption the Tuesday video",
  "Clean up the tag taxonomy",
  "Outline the webinar",
  "Collect quotes from the forum thread",
];
const STATUSES = ["done", "done", "done", "in_progress", "in_review", "todo", "todo", "blocked", "backlog", "done"];

const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * The Chief's orientation, walked from wherever it stands to `running`. Each step is the route the matching desk tool
 * calls, so the rows are exactly what a real orientation leaves behind. `token` is her key; a repeat run has none from
 * onboarding, so one is minted only if a step still needs it.
 */
async function walkOrientation(c, chiefId, token) {
  let state = await call("GET", `${c}/chief`);
  const asChief = async () => {
    if (!token) token = (await call("POST", `${c}/agents/${chiefId}/api-keys`, { name: "seed" })).token;
    return token;
  };
  if (state.stage === "objective" || state.stage === "details") {
    const dueDate = isoDate(Date.now() + 150 * DAY);
    await call("POST", "/agents/me/okr-drafts", { objective: OBJECTIVE, keyResults: KEY_RESULTS.map((kr) => ({ ...kr, dueDate })) }, await asChief());
    state = await call("GET", `${c}/chief`);
    console.log(`drafted the OKR board (${state.draftGoal.keyResults.length} key results)`);
  }
  if (state.stage === "okr") {
    await call("POST", "/agents/me/okr-drafts/agree", undefined, await asChief());
    state = await call("GET", `${c}/chief`);
    console.log("objective agreed");
  }
  if (state.stage === "team_pending") {
    const krs = state.draftGoal.keyResults;
    const hires = TEAM.map((hire, i) => ({ ...hire, templateKey: "video_production", ownsKeyResultId: krs[i]?.id ?? null }));
    await call("POST", "/agents/me/org-proposals", { templateKey: "video_production", hires }, await asChief());
    state = await call("GET", `${c}/chief`);
    console.log("team proposed");
  }
  if (state.stage === "team") {
    if (!state.proposal) throw new Error("the orientation is at team but no proposal is pending; decide it in the app and run the seed again");
    // Hires the team active, hands each key result to its owner, moves the orientation to running; wakes the Chief once.
    await call("POST", `${c}/approvals/${state.proposal.id}/approve`, { decisionNote: "" });
    state = await call("GET", `${c}/chief`);
    console.log(`team approved; orientation at ${state.stage}`);
  }
  if (state.stage !== "running" && state.stage !== "complete") throw new Error(`the orientation stopped at ${state.stage}`);
  return state;
}

async function main() {
  // The company, or the one already there.
  const companies = (await call("GET", "/companies")).items;
  let company = companies.find((c) => c.slug === SLUG);
  if (!company) {
    company = await call("POST", "/companies", { name: "Demo Studio", slug: SLUG, description: "A small studio of agents making short videos and the writing around them.", mission: "Ship one good video a day and learn from every one." });
    console.log(`created company ${company.name} (${company.id})`);
  } else {
    console.log(`using company ${company.name} (${company.id})`);
  }
  const c = `/companies/${company.id}`;

  // The Chief of Staff, hired by onboarding; the 201 carries her key, a repeat answers 200 without one.
  const before = (await call("GET", `${c}/agents`)).items;
  if (before.some((a) => a.role === "ceo")) throw new Error(`${company.name} was seeded before P10a (it has a CEO); seed another slug with --slug=… or delete the company first`);
  const onboarded = await call("POST", `${c}/onboarding`, { harness: HARNESS });
  console.log(onboarded.changed ? `hired ${onboarded.chief.name} as Chief of Staff` : `${onboarded.chief.name} is already Chief of Staff`);
  const state = await walkOrientation(c, onboarded.chief.id, onboarded.chief.apiKey?.token);
  const conversationTaskId = state.conversationTaskId;
  const notConversation = (t) => t.id !== conversationTaskId;

  // The team: the Chief, and the hires reporting to her. The Showrunner leads Production.
  const roster = (await call("GET", `${c}/agents`)).items;
  const chief = roster.find((a) => a.role === "chief_of_staff");
  const hires = roster.filter((a) => a.role === "general" && a.reportsToAgentId === chief.id);
  if (hires.length === 0) throw new Error("no hires report to the Chief; the team proposal did not hire anyone");
  const showrunner = hires.find((a) => a.title === "Showrunner") ?? hires[0];
  console.log(`${roster.length} agents: the Chief and ${hires.length} hires`);

  // The agreed objective (active, with its owned key results) and two projects under it.
  const goals = (await call("GET", `${c}/goals`)).items;
  const goal = goals.find((g) => g.id === state.draftGoal?.id) ?? goals.find((g) => g.status === "active") ?? goals[0];
  if (!goal) throw new Error("the orientation left no goal behind");
  const projects = (await call("GET", `${c}/projects`)).items;
  const production = projects.find((p) => p.key === "PROD") ?? (await call("POST", `${c}/projects`, { key: "PROD", name: "Production", summary: "Topic to published video.", status: "active", goalId: goal.id, lead: { kind: "agent", id: showrunner.id } }));
  const writing = projects.find((p) => p.key === "WRITE") ?? (await call("POST", `${c}/projects`, { key: "WRITE", name: "Writing", summary: "Posts, pages and the newsletter.", status: "active", goalId: goal.id }));

  // Forty tasks over the two projects, mixed statuses, most assigned to a hire. The Chief's conversation is a task
  // too; it is never counted, commented on, or restamped.
  const tasks = (await call("GET", `${c}/tasks?limit=200`)).items.filter(notConversation);
  const made = [];
  if (tasks.length < 40) {
    for (let i = tasks.length; i < 40; i++) {
      const topic = TOPICS[i % TOPICS.length];
      const title = i < TOPICS.length ? topic : `${topic} (round ${Math.floor(i / TOPICS.length) + 1})`;
      const agent = hires[i % hires.length];
      const status = STATUSES[i % STATUSES.length];
      const task = await call("POST", `${c}/tasks`, {
        title,
        description: `## What this is\n\n${topic}, as part of ${i % 2 === 0 ? "Production" : "Writing"}.\n\n## Done when\n\n- The piece is published or handed to review.\n- The board can read what changed in one comment.`,
        status,
        priority: (i % 4) + 1,
        assignee: status === "backlog" ? null : { kind: "agent", id: agent.id },
        projectId: i % 2 === 0 ? production.id : writing.id,
        goalId: goal.id,
        parentTaskId: i > 0 && i % 7 === 0 && made[i - 1] ? made[i - 1].id : null,
      });
      made.push(task);
    }
    console.log(`${made.length} tasks created`);
  } else {
    console.log(`${tasks.length} tasks already there`);
  }
  const all = (await call("GET", `${c}/tasks?limit=200`)).items.filter(notConversation);

  // A few comments so threads have turns.
  for (const task of all.slice(0, 6)) {
    await call("POST", `${c}/tasks/${task.id}/comments`, { body: "Looks right. Keep the first line shorter." }).catch(() => null);
  }

  // Six routines, spread over the hires.
  const routines = (await call("GET", `${c}/routines`)).items;
  const ROUTINES = [
    ["Morning standup", "Standup for {date}", 1440],
    ["Channel numbers", "Numbers for {date}", 1440],
    ["Topic backlog", "Topics for the week of {date}", 10_080],
    ["LinkedIn reading", "Reading for {date}", 1440],
    ["Weekly direction", "Direction for {date}", 10_080],
    ["Daily recap", "Recap {date} {time}", 1440],
  ];
  for (const [i, [name, taskTitle, every]] of ROUTINES.entries()) {
    if (routines.some((r) => r.name === name)) continue;
    await call("POST", `${c}/routines`, { name, taskTitle, instructions: `Do the ${name.toLowerCase()} and leave one comment on the task.`, agentId: hires[i % hires.length].id, projectId: production.id, trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: every }, enabled: true } });
  }
  console.log("routines ready");

  // Ten text artifacts on the done tasks.
  const artifacts = (await call("GET", `${c}/artifacts`)).items ?? [];
  if (artifacts.length < 10) {
    const done = all.filter((t) => t.status === "done").slice(0, 10);
    for (const [i, task] of done.entries()) {
      await call("POST", `${c}/artifacts`, { kind: "text", title: `${task.title} — summary`, body: `Shipped ${task.title.toLowerCase()}. ${i % 2 ? "Retention held through the first ten seconds." : "Two sources confirmed, one disputed."} Next: cut the intro by a line.`, taskId: task.id });
    }
    console.log("artifacts ready");
  }

  // Let the scheduler run the assigned tasks on the fake harness before spreading things over time.
  console.log("waiting 20 s for the fake harness to run what was assigned…");
  await new Promise((r) => setTimeout(r, 20_000));

  // Spread creation, updates and runs across the last fourteen days. The Chief's conversation and her runs on it stay
  // where they are, so the orientation reads as it happened.
  const sql = postgres(env.HOS_DATABASE_URL, { max: 1 });
  try {
    const rows = await sql`select id from hindsight_os.tasks where company_id = ${company.id} and id <> ${conversationTaskId} order by created_at`;
    for (const [i, row] of rows.entries()) {
      const daysAgo = (i * 7) % 14;
      const createdAt = new Date(Date.now() - daysAgo * DAY - (i % 5) * 3_600_000);
      const updatedAt = new Date(createdAt.getTime() + (i % 3) * 3_600_000);
      await sql`update hindsight_os.tasks set created_at = ${createdAt}, updated_at = ${updatedAt} where id = ${row.id}`;
    }
    const runs = await sql`select id from hindsight_os.runs where company_id = ${company.id} and finished_at is not null and (task_id is null or task_id <> ${conversationTaskId}) order by created_at`;
    for (const [i, row] of runs.entries()) {
      const daysAgo = (i * 5) % 14;
      const started = new Date(Date.now() - daysAgo * DAY - (i % 6) * 3_600_000);
      const finished = new Date(started.getTime() + 20_000 + (i % 4) * 15_000);
      await sql`update hindsight_os.runs set created_at = ${started}, started_at = ${started}, finished_at = ${finished}, status = ${i % 9 === 4 ? "failed" : "completed"} where id = ${row.id}`;
    }
    console.log(`spread ${rows.length} tasks and ${runs.length} runs over fourteen days`);
  } finally {
    await sql.end();
  }
  console.log(`open ${env.HOS_API_URL.replace(String(env.HOS_SERVER_PORT), String(env.HOS_WEB_PORT))}/c/${SLUG}/overview`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
