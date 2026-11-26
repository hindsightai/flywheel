/**
 * Plan Part K, Task K2: the replay eval.
 *
 * The runner replays streams of feedback through the learning loop on a real Hindsight. For each note of the person,
 * it runs `distill` and `personRules.apply`, through `personRules.fromNote`. A new rule then runs the sweep against
 * the skills of the fixture. Each fixture prints 4 numbers. The runner exits 1 when a number is under 0.8.
 *
 * It needs `HOS_HINDSIGHT_URL` and the Postgres of the server tests. CI does not run it. See README.md.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, inArray, sql } from "drizzle-orm";
import { agents, newId, ruleHits, rules, skillAmendments, taskComments, teams } from "@hindsight-os/db";
import { createRealHindsight, health, type HindsightBanks } from "@hindsight-os/hindsight-client";
import { TaskCreate } from "@hindsight-os/shared";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, stagesForType } from "../../test/support/fixtures";
import { createTestContext, type TestContext } from "../../test/support/harness";

/** A number under this fails the run. */
export const PASS_MARK = 0.8;

/** One event of a stream. A note of the person has an expected outcome. A review or a reading is context only. */
export interface FixtureEvent {
  n: number;
  /** `comment`, `verdict` and `answer` are notes of the person. `review` and `reading` go into the bank as context. */
  kind: "comment" | "verdict" | "answer" | "review" | "reading";
  /** The title of the task the event is on. Events with one title share one task. */
  on: string;
  text: string;
  /** For a note: `new`, `none`, or `repeat of <n>`, where `<n>` can be `3 or 7`. */
  expect?: string;
  /** For a review: the name of the agent that wrote it. */
  by?: string;
}

export interface Fixture {
  name: string;
  description: string;
  function: { name: string; slug: string };
  stages: Array<{ key: string; name: string }>;
  /** One agent is hired for each role. The first role owns the tasks. */
  roles: Array<{ key: string; name: string }>;
  /** The skills of the team. Each is installed for the agent of its role. */
  skills: Array<{ slug: string; description: string; role: string; body: string }>;
  /** The skill lines that a rule of the stream contradicts. The sweep must find each one. */
  contradicted: Array<{ skill: string; line: string; event: number }>;
  events: FixtureEvent[];
}

type Expect = { kind: "new" } | { kind: "none" } | { kind: "repeat"; of: number[] };

export function parseExpect(value: string): Expect {
  const text = value.trim();
  if (text === "new" || text === "none") return { kind: text };
  const match = /^repeat of (\d+(?: or \d+)*)$/.exec(text);
  if (!match) throw new Error(`An expected outcome must be "new", "none" or "repeat of <n>". It is "${value}".`);
  return { kind: "repeat", of: match[1]!.split(" or ").map(Number) };
}

const NOTE_KINDS = new Set(["comment", "verdict", "answer"]);
const isNote = (event: FixtureEvent) => NOTE_KINDS.has(event.kind);

/** Checks a fixture before the run, so a bad fixture costs no LLM call. */
export function checkFixture(fixture: Fixture): void {
  const numbers = new Set<number>();
  for (const [index, event] of fixture.events.entries()) {
    if (event.n !== index + 1) throw new Error(`${fixture.name}: event ${index + 1} has the number ${event.n}.`);
    numbers.add(event.n);
    if (!isNote(event)) continue;
    if (!event.expect) throw new Error(`${fixture.name}: the note ${event.n} has no expected outcome.`);
    const expected = parseExpect(event.expect);
    if (expected.kind !== "repeat") continue;
    for (const n of expected.of) {
      const earlier = fixture.events[n - 1];
      if (!earlier || n >= event.n || !isNote(earlier)) throw new Error(`${fixture.name}: the note ${event.n} repeats ${n}, which is no earlier note.`);
    }
  }
  const slugs = new Set(fixture.skills.map((skill) => skill.slug));
  const roles = new Set(fixture.roles.map((role) => role.key));
  for (const skill of fixture.skills) if (!roles.has(skill.role)) throw new Error(`${fixture.name}: the skill ${skill.slug} names the role ${skill.role}, which the fixture does not have.`);
  for (const line of fixture.contradicted) {
    if (!slugs.has(line.skill)) throw new Error(`${fixture.name}: a contradicted line names the skill ${line.skill}, which the fixture does not have.`);
    const body = fixture.skills.find((skill) => skill.slug === line.skill)!.body;
    if (!normal(body).includes(normal(line.line))) throw new Error(`${fixture.name}: the skill ${line.skill} does not hold the line "${line.line}".`);
    if (!numbers.has(line.event)) throw new Error(`${fixture.name}: a contradicted line names the event ${line.event}, which the fixture does not have.`);
  }
}

/** The text with each run of white space as one space. A quote can span a line break of the body. */
const normal = (text: string) => text.replace(/\s+/g, " ").trim();
/** The shortest quote that counts as a match of a contradicted line. A shorter quote can match by chance. */
const MIN_QUOTE = 12;
/** True when the quote of an amendment and the contradicted line overlap: one holds the other. */
export function quoteMatches(quote: string, line: string): boolean {
  const q = normal(quote);
  const l = normal(line);
  return q.length >= MIN_QUOTE && (q.includes(l) || l.includes(q));
}

/** A share, or null when the set is empty. */
interface Share {
  hit: number;
  of: number;
}
const value = (share: Share): number | null => (share.of === 0 ? null : share.hit / share.of);
const shown = (share: Share) => (share.of === 0 ? "n/a (none in the fixture)" : `${share.hit}/${share.of} = ${(share.hit / share.of).toFixed(2)}`);

/** The counts of the calls the server made to Hindsight, by operation. */
function countingClient(inner: HindsightBanks, counts: Map<string, number>): HindsightBanks {
  return new Proxy(inner, {
    get(target, property, receiver) {
      const field = Reflect.get(target, property, receiver) as unknown;
      if (typeof field !== "function" || typeof property !== "string") return field;
      return (...args: unknown[]) => {
        counts.set(property, (counts.get(property) ?? 0) + 1);
        return (field as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

/** The LLM calls of the Hindsight server so far, by scope, from its Prometheus page. Null when the page is missing. */
async function llmCalls(url: string): Promise<Map<string, number> | null> {
  try {
    const res = await fetch(`${url.replace(/\/+$/, "")}/metrics`);
    if (!res.ok) return null;
    const counts = new Map<string, number>();
    for (const line of (await res.text()).split("\n")) {
      if (!line.startsWith("hindsight_llm_calls_total{")) continue;
      const scope = /scope="([^"]*)"/.exec(line)?.[1] ?? "other";
      const n = Number(line.slice(line.lastIndexOf(" ") + 1));
      if (Number.isFinite(n)) counts.set(scope, (counts.get(scope) ?? 0) + n);
    }
    return counts;
  } catch {
    return null;
  }
}

function difference(after: Map<string, number> | null, before: Map<string, number> | null): Map<string, number> | null {
  if (!after || !before) return null;
  const out = new Map<string, number>();
  for (const [scope, n] of after) {
    const d = n - (before.get(scope) ?? 0);
    if (d > 0) out.set(scope, d);
  }
  return out;
}

const total = (counts: Map<string, number>) => [...counts.values()].reduce((a, b) => a + b, 0);
const listed = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");

/** Waits until the bank has no pending operation, so the LLM count holds the work the fixture started. */
async function settle(client: HindsightBanks, bankId: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await client.getBankStats(bankId)).pendingOperations === 0) return true;
    } catch {
      return false;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/** The SKILL.md of a fixture skill. A body with no front matter gets one. */
function catalogSkill(skill: Fixture["skills"][number]): CatalogSkill {
  const body = skill.body.startsWith("---\n") ? skill.body : `---\nname: ${skill.slug}\ndescription: ${skill.description}\nversion: 1\n---\n\n${skill.body}`;
  return { slug: skill.slug, frontmatter: { name: skill.slug, description: skill.description, version: "1", inputs: [], outputs: [], tags: [], requires: [] }, files: [{ path: "SKILL.md", body }] };
}

interface FixtureResult {
  name: string;
  repeats: Share;
  news: Share;
  nones: Share;
  sweep: Share;
  failed: boolean;
}

async function runFixture(ctx: TestContext, client: HindsightBanks, counts: Map<string, number>, url: string, fixture: Fixture, keepBank: boolean): Promise<FixtureResult> {
  const stamp = Date.now().toString(36);
  const slug = `replay-${fixture.function.slug}-${stamp}`.slice(0, 48);
  const companyId = (await createCompany(ctx, { name: `Replay ${fixture.name}`, slug })).id;
  const roleAgents = new Map<string, string>();
  for (const role of fixture.roles) {
    const agent = (await hireAgent(ctx, companyId, { name: role.name, title: role.name, harness: { kind: "fake", config: {} } })) as { id: string };
    await ctx.db.update(agents).set({ solutionRoleKey: role.key }).where(eq(agents.id, agent.id));
    roleAgents.set(role.key, agent.id);
  }
  const owner = roleAgents.get(fixture.roles[0]!.key)!;
  const team = await createTeam(ctx, companyId, { name: fixture.function.name, slug: `${fixture.function.slug}-team`, agentIds: [...roleAgents.values()] });
  await ctx.db.update(teams).set({ leadAgentId: owner }).where(eq(teams.id, team.id));
  const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: fixture.function.name, slug: fixture.function.slug, deliverableTypes: [{ key: "work", label: "Work", isDeliverable: true }] });
  await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, fixture.stages.map((stage) => ({ ...stage, ownerAgentId: owner })));
  const skillIds = new Map<string, string>();
  for (const skill of fixture.skills) {
    const id = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, team.id, catalogSkill(skill), [roleAgents.get(skill.role)!], null));
    skillIds.set(skill.slug, id);
  }
  const [teamRow] = await ctx.db.select({ bankId: teams.hindsightBankId }).from(teams).where(eq(teams.id, team.id));
  const bankId = teamRow?.bankId;
  if (!bankId) throw new Error(`${fixture.name}: the team got no bank. Is Hindsight at ${url} up?`);
  console.log(`\n== ${fixture.name}: ${fixture.events.length} events, bank ${bankId}`);

  const calls = new Map(counts);
  const before = await llmCalls(url);
  const person = { kind: "person" as const, name: ctx.operator.displayName };
  const taskOf = new Map<string, string>();
  const sourceOf = new Map<number, string>();
  for (const event of fixture.events) {
    let taskId = taskOf.get(event.on);
    if (!taskId) {
      const task = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: event.on, assignee: { kind: "agent", id: owner }, status: "in_progress", businessFunctionId: made.id }), { kind: "user", id: ctx.operator.id });
      taskId = task.id;
      taskOf.set(event.on, taskId);
    }
    if (isNote(event)) {
      const id = newId();
      await ctx.db.insert(taskComments).values({ id, companyId, taskId, authorKind: "user", authorId: ctx.operator.id, body: event.text });
      const sourceId = `comment:${id}`;
      sourceOf.set(event.n, sourceId);
      await ctx.services.personRules.fromNote({ companyId, sourceId });
      // The server retains each note as the person's feedback. Later reflects read it.
      await ctx.services.memory.retainTaskEvent({ companyId, taskId, documentId: sourceId, kind: "feedback", content: event.text, context: `a note of the person on ${event.on}`, speaker: person, personId: ctx.operator.id });
    } else if (event.kind === "review") {
      await ctx.services.memory.retainTaskEvent({ companyId, taskId, documentId: `review:replay:${event.n}`, kind: "review", content: event.text, context: `a review of ${event.on}`, speaker: { kind: "agent", name: event.by ?? "Reviewer" } });
    } else {
      await ctx.services.memory.retainTaskEvent({ companyId, taskId, documentId: `result:replay:${event.n}`, kind: "result", content: event.text, context: `a reading of ${event.on}`, speaker: { kind: "system", name: "Hindsight OS" } });
    }
  }

  // The outcome hits of each note, and the key of the rule each note made or counted.
  // A note whose reflect failed has only `claimed` and `tried` hits. It counts as a miss in each number.
  const outcomes = new Map<number, Array<{ kind: string; ruleKey: string | null }>>();
  const failedNotes = new Set<number>();
  const keyOf = new Map<number, string>();
  const ruleOf = new Map<number, string>();
  for (const [n, sourceId] of sourceOf) {
    const hits = await ctx.db.select({ kind: ruleHits.kind, ruleKey: ruleHits.ruleKey }).from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.sourceId, sourceId)));
    const real = hits.filter((hit) => hit.kind !== "claimed" && hit.kind !== "tried");
    outcomes.set(n, real);
    if (real.length === 0) failedNotes.add(n);
    const [row] = await ctx.db.select({ id: rules.id, text: rules.text }).from(rules).where(and(eq(rules.companyId, companyId), sql`${rules.quotes} @> ${JSON.stringify([{ sourceId }])}::jsonb`)).limit(1);
    const key = row ? await ctx.services.personRules.ruleKeyOf(companyId, row.id) : null;
    if (key) keyOf.set(n, key);
    if (row && real.some((hit) => hit.kind === "new" || hit.kind === "replaces")) ruleOf.set(n, row.text);
  }

  const repeats: Share = { hit: 0, of: 0 };
  const news: Share = { hit: 0, of: 0 };
  const nones: Share = { hit: 0, of: 0 };
  const makes = (hits: Array<{ kind: string }>) => hits.some((hit) => hit.kind === "new" || hit.kind === "replaces");
  for (const event of fixture.events) {
    if (!isNote(event)) continue;
    const expected = parseExpect(event.expect!);
    const hits = outcomes.get(event.n) ?? [];
    let ok: boolean;
    if (expected.kind === "new") {
      ok = makes(hits);
      news.of += 1;
      if (ok) news.hit += 1;
    } else if (expected.kind === "none") {
      ok = !failedNotes.has(event.n) && !makes(hits);
      nones.of += 1;
      if (ok) nones.hit += 1;
    } else {
      const keys = new Set(expected.of.map((n) => keyOf.get(n)).filter((key): key is string => !!key));
      ok = hits.some((hit) => hit.kind === "repeat" && hit.ruleKey !== null && keys.has(hit.ruleKey));
      repeats.of += 1;
      if (ok) repeats.hit += 1;
    }
    const got = failedNotes.has(event.n) ? "a reflect error" : hits.map((hit) => (hit.kind === "repeat" ? `repeat of ${[...keyOf].filter(([, key]) => key === hit.ruleKey).map(([n]) => n)[0] ?? "?"}` : hit.kind)).join(", ");
    console.log(`  ${ok ? "ok  " : "MISS"} ${String(event.n).padStart(2)} expected ${event.expect}, got ${got}`);
    // A miss shows the rule the note made, so a reader can see why the distiller thought the note gave a rule.
    if (!ok && ruleOf.has(event.n)) console.log(`         rule: ${ruleOf.get(event.n)}`);
  }

  if (failedNotes.size > 0) console.log(`  The reflect failed on ${failedNotes.size} note(s). The server log says why.`);
  const amendments = skillIds.size === 0 ? [] : await ctx.db.select({ skillId: skillAmendments.skillId, quote: skillAmendments.quote }).from(skillAmendments).where(and(eq(skillAmendments.companyId, companyId), inArray(skillAmendments.skillId, [...skillIds.values()])));
  const sweep: Share = { hit: 0, of: fixture.contradicted.length };
  for (const line of fixture.contradicted) {
    const skillId = skillIds.get(line.skill);
    const found = amendments.some((a) => a.skillId === skillId && quoteMatches(a.quote, line.line));
    if (found) sweep.hit += 1;
    console.log(`  ${found ? "ok  " : "MISS"} sweep: ${line.skill}: "${line.line.slice(0, 70)}"`);
  }
  const extra = amendments.filter((a) => !fixture.contradicted.some((line) => skillIds.get(line.skill) === a.skillId && quoteMatches(a.quote, line.line)));
  if (extra.length > 0) console.log(`  The sweep also amended ${extra.length} line(s) that the fixture does not mark.`);

  const settled = await settle(client, bankId, 180_000);
  const after = await llmCalls(url);
  const used = difference(after, before);
  const ops = new Map<string, number>();
  for (const [op, n] of counts) if (n - (calls.get(op) ?? 0) > 0) ops.set(op, n - (calls.get(op) ?? 0));
  console.log(`  Hindsight calls by the server: ${listed(ops)}`);
  console.log(`  LLM calls in Hindsight: ${used ? `${total(used)} (${listed(used)})` : "unknown: the server has no /metrics page"}${settled ? "" : ". The bank still had pending work, so the count is low"}`);

  const result: FixtureResult = { name: fixture.name, repeats, news, nones, sweep, failed: false };
  result.failed = [repeats, news, nones, sweep].some((share) => {
    const v = value(share);
    return v !== null && v < PASS_MARK;
  });
  if (!keepBank) {
    try {
      await client.deleteBank(bankId);
    } catch (err) {
      console.log(`  The bank ${bankId} was not deleted: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return result;
}

/** The fixtures in `fixtures/` and in `fixtures/private/`, by name. */
function loadFixtures(dir: string): Fixture[] {
  const files = [dir, join(dir, "private")].filter((d) => existsSync(d)).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".json")).map((f) => join(d, f)));
  return files.map((file) => JSON.parse(readFileSync(file, "utf8")) as Fixture);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const only = args.includes("--only") ? args[args.indexOf("--only") + 1]!.split(",") : null;
  const keepBank = args.includes("--keep-banks");
  const url = process.env.HOS_HINDSIGHT_URL;
  if (!url) {
    console.error("Set HOS_HINDSIGHT_URL to a Hindsight server with an LLM. The eval does not run on the fake.");
    return 2;
  }
  const probe = await health(url, { timeoutMs: 5000 });
  if (!probe.ok) {
    console.error(`Hindsight at ${url} does not answer: ${probe.error}`);
    return 2;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const fixtures = loadFixtures(join(here, "fixtures")).filter((fixture) => !only || only.includes(fixture.name));
  if (fixtures.length === 0) {
    console.error("No fixture to run.");
    return 2;
  }
  for (const fixture of fixtures) checkFixture(fixture);

  const counts = new Map<string, number>();
  const client = countingClient(createRealHindsight({ baseUrl: url, apiKey: process.env.HOS_HINDSIGHT_API_KEY }), counts);
  const ctx = await createTestContext({}, { hindsight: client, runtime: "manual", databaseSuffix: "replay_eval", freshDatabase: true });
  const results: FixtureResult[] = [];
  try {
    for (const fixture of fixtures) results.push(await runFixture(ctx, client, counts, url, fixture, keepBank));
  } finally {
    await ctx.close();
  }

  console.log("\n| Fixture | Repeats matched | New made a rule | None made no rule | Sweep found |");
  console.log("| --- | --- | --- | --- | --- |");
  for (const r of results) console.log(`| ${r.name} | ${shown(r.repeats)} | ${shown(r.news)} | ${shown(r.nones)} | ${shown(r.sweep)} |`);
  const failed = results.filter((r) => r.failed);
  if (failed.length > 0) console.log(`\nUnder ${PASS_MARK} on at least one number: ${failed.map((r) => r.name).join(", ")}.`);
  return failed.length > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err);
      process.exit(2);
    },
  );
}
