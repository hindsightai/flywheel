#!/usr/bin/env node
// P9 W9: a demo company with enough in it to judge the pages with data rather than empty states.
//
// Talks to the running API (HOS_API_URL, default http://localhost:4800) like the web app does, and then
// spreads what it made across the last fourteen days straight in Postgres (HOS_DATABASE_URL), because the API
// has no way to say "this happened last Tuesday" and the dashboard's charts are about when things happened.
//
//   node scripts/seed-demo-company.mjs            # creates "Demo Studio" (slug demo-studio) or tops it up
//   HOS_DEMO_SLUG=my-demo node scripts/seed-demo-company.mjs
//
// Agents are hired on the fake harness, which the dev server offers outside production; with HOS_RUNTIME=on the
// scheduler runs the assigned tasks within a few seconds, which is what gives the dashboard its runs.
import { createRequire } from "node:module";
import { loadDotEnv, withDefaults } from "./env.mjs";

// The driver lives with the db package; a root script borrows it rather than adding a second copy.
const postgres = createRequire(new URL("../packages/db/package.json", import.meta.url))("postgres");

loadDotEnv();
const env = withDefaults(process.env);
const API = `${env.HOS_API_URL}/api/v1`;
const SLUG = env.HOS_DEMO_SLUG ?? "demo-studio";
const DAY = 86_400_000;

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const AGENTS = [
  { role: "ceo", name: "Avery Lane" },
  { role: "cmo", name: "Priya Natarajan" },
  { role: "engineer", name: "Tomás Reyes" },
  { role: "engineer", name: "Mei-Lin Chou" },
  { role: "designer", name: "Jonah Okafor" },
  { role: "researcher", name: "Sasha Petrov" },
  { role: "qa", name: "Ines Moreau" },
  { role: "general", name: "Kai Tanaka" },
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

  // Agents on the fake harness; the CEO first so everyone else can report to them.
  const existing = (await call("GET", `${c}/agents`)).items;
  const agents = [];
  for (const spec of AGENTS) {
    const found = existing.find((a) => a.name === spec.name);
    if (found) {
      agents.push(found);
      continue;
    }
    const hired = await call("POST", `${c}/agents`, { role: spec.role, name: spec.name, harness: { kind: "fake", config: { model: "demo-1" } }, ...(agents[0] && spec.role !== "ceo" ? { reportsToAgentId: agents[0].id } : {}) });
    agents.push(hired);
  }
  console.log(`${agents.length} agents`);

  // A goal and two projects.
  const goals = (await call("GET", `${c}/goals`)).items;
  const goal = goals.find((g) => g.slug === "grow-the-channel") ?? (await call("POST", `${c}/goals`, { title: "Grow the channel", slug: "grow-the-channel", description: "10k subscribers by spring." }));
  const projects = (await call("GET", `${c}/projects`)).items;
  const production = projects.find((p) => p.key === "PROD") ?? (await call("POST", `${c}/projects`, { key: "PROD", name: "Production", summary: "Topic to published video.", status: "active", goalId: goal.id, lead: { kind: "agent", id: agents[1].id } }));
  const writing = projects.find((p) => p.key === "WRITE") ?? (await call("POST", `${c}/projects`, { key: "WRITE", name: "Writing", summary: "Posts, pages and the newsletter.", status: "active", goalId: goal.id }));

  // Forty tasks over the two projects, mixed statuses, most assigned.
  const tasks = (await call("GET", `${c}/tasks?limit=200`)).items;
  const made = [];
  if (tasks.length < 40) {
    for (let i = tasks.length; i < 40; i++) {
      const topic = TOPICS[i % TOPICS.length];
      const title = i < TOPICS.length ? topic : `${topic} (round ${Math.floor(i / TOPICS.length) + 1})`;
      const agent = agents[1 + (i % (agents.length - 1))];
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
  const all = (await call("GET", `${c}/tasks?limit=200`)).items;

  // A few comments so threads have turns.
  for (const task of all.slice(0, 6)) {
    await call("POST", `${c}/tasks/${task.id}/comments`, { body: "Looks right. Keep the first line shorter." }).catch(() => null);
  }

  // Six routines.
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
    await call("POST", `${c}/routines`, { name, taskTitle, instructions: `Do the ${name.toLowerCase()} and leave one comment on the task.`, agentId: agents[1 + (i % (agents.length - 1))].id, projectId: production.id, trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: every }, enabled: true } });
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

  // Spread creation, updates and runs across the last fourteen days.
  const sql = postgres(env.HOS_DATABASE_URL, { max: 1 });
  try {
    const rows = await sql`select id from hindsight_os.tasks where company_id = ${company.id} order by created_at`;
    for (const [i, row] of rows.entries()) {
      const daysAgo = (i * 7) % 14;
      const createdAt = new Date(Date.now() - daysAgo * DAY - (i % 5) * 3_600_000);
      const updatedAt = new Date(createdAt.getTime() + (i % 3) * 3_600_000);
      await sql`update hindsight_os.tasks set created_at = ${createdAt}, updated_at = ${updatedAt} where id = ${row.id}`;
    }
    const runs = await sql`select id from hindsight_os.runs where company_id = ${company.id} and finished_at is not null order by created_at`;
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
