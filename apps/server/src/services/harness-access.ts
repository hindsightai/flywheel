import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { agents, teams, agentWakeupRequests as wakes, tasks, type Database, type Executor } from "@hindsightai/db";
import type { AgentHarness, MailboxRow } from "@hindsightai/shared";
import { buildClaudeEnv } from "../adapters/claude-local/args";
import { buildCodexEnv } from "../adapters/codex-local";
import type { AdapterRegistry } from "../adapters/registry";
import { obsoleteTaskWake } from "../runtime/admission";
import type { RunRow } from "../repos/runs";
import { findWake, type WakeRow } from "../repos/wakes";
import type { SecretsService } from "./secrets";
import type { WakeService } from "./wakes";

export type CredentialHold = NonNullable<WakeRow["credentialHold"]>;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const providers = {
  claude_local: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
  codex_local: ["OPENAI_API_KEY"],
} as const;
type Provider = keyof typeof providers;
const supported = (kind: string): kind is Provider => kind === "claude_local" || kind === "codex_local";

/** Resolve with the same precedence as the child process. Revisions stay server-side. */
export function credentialFor(harness: AgentHarness, env: Record<string, string>, parent = process.env): CredentialHold | null {
  const { kind, config } = harness;
  if (!supported(kind)) return null;
  const claude = kind === "claude_local";
  const child = claude ? buildClaudeEnv(parent, env, config) : buildCodexEnv(parent, env);
  const key = claude ? child.ANTHROPIC_API_KEY : child.CODEX_API_KEY;
  const token = claude && child.CLAUDE_CODE_OAUTH_TOKEN;
  if (key || token) {
    const company = claude ? env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_OAUTH_TOKEN : env.OPENAI_API_KEY;
    return { kind, source: key ? (company ? "company-key" : "instance-key") : "company-token",
      revision: digest(key || token || ""), signedOut: false };
  }
  const home = child.HOME ?? homedir();
  const path = claude ? join(child.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), ".credentials.json")
    : join(child.CODEX_HOME ?? join(home, ".codex"), "auth.json");
  let file;
  try { file = statSync(path, { throwIfNoEntry: false }); }
  catch { /* An inaccessible file alone cannot establish a provider rejection. */ }
  return { kind, source: "login", revision: digest(path + ":" + (file?.mtimeMs ?? 0)), signedOut: false };
}

/** The failed run stays history. Its continuation goes through normal admission, with the original task and evidence guards. */
export async function holdFailedRun(tx: Executor, queue: WakeService, run: RunRow, hold: CredentialHold) {
  const original = run.wakeId ? await findWake(tx, run.wakeId) : null;
  const result = await queue.enqueue(tx, {
    companyId: run.companyId, agentId: run.agentId, taskId: run.taskId, reason: original?.reason ?? "recovery",
    detail: "credential:" + run.id, requestedBy: null,
    payload: { ...original?.payload, retryOfRunId: run.id, attempt: 1 },
  });
  const wake = result.kind === "coalesced" ? result.into : result.kind === "enqueued" || result.kind === "deferred" ? result.wake : null;
  if (wake) await tx.update(wakes).set({ credentialHold: hold }).where(eq(wakes.id, wake.id));
}

const pending = eq(wakes.status, "pending");
const scope = (companyId: string, hold: CredentialHold) =>
  [hold.kind, hold.source, hold.source.startsWith("company") ? companyId : "instance"].join(":");

/** The inbox projects pending work, so cancellation and successful admission need no second request lifecycle. */
export async function credentialRequests(db: Database, companyId: string): Promise<MailboxRow[]> {
  const rows = await db.select({ hold: wakes.credentialHold, task: wakes.taskId, team: teams.slug, since: wakes.createdAt })
    .from(wakes).innerJoin(agents, eq(agents.id, wakes.agentId)).leftJoin(teams, eq(teams.id, agents.teamId))
    .where(and(pending, eq(wakes.companyId, companyId), isNotNull(wakes.credentialHold))).orderBy(wakes.createdAt);
  const groups = new Map<string, { kind: Provider; key: boolean; since: Date; tasks: Set<string>; teams: Set<string> }>();
  for (const { hold, task, team, since } of rows) {
    if (!hold || !supported(hold.kind)) continue;
    const id = scope(companyId, hold);
    const group = groups.get(id) ?? { kind: hold.kind, key: hold.source.endsWith("-key"), since, tasks: new Set<string>(), teams: new Set<string>() };
    if (task) group.tasks.add(task);
    if (team) group.teams.add(team);
    groups.set(id, group);
  }
  return [...groups].map(([id, g]) => ({
    key: "harness:" + id + ":" + g.since.getTime(), view: "required", sender: "Flywheel", access: null, since: g.since.toISOString(),
    source: { kind: "harness", provider: g.kind, action: g.key ? "key" : "login", taskCount: g.tasks.size, teams: [...g.teams] },
  }));
}

export function createHarnessAccess(db: Database, registry: AdapterRegistry, secrets: Pick<SecretsService, "readValue">) {
  const retryAt = new Map<string, number>();
  const checks = new Map<string, { revision: string; until: number; status: string }>();
  async function login(kind: Provider, revision: string, config: Record<string, unknown>) {
    const cached = checks.get(kind);
    if (cached?.revision === revision && cached.until > Date.now()) return cached.status;
    const status = (await registry.get(kind)?.detect(config).catch(() => null))?.status ?? "unknown";
    checks.set(kind, { revision, until: Date.now() + (status === "ready" ? 60_000 : 5_000), status });
    return status;
  }

  async function readBinding(company: string, kind: Provider) {
    const env: Record<string, string> = {};
    for (const name of providers[kind]) {
      const value = await secrets.readValue(company, name, db, "inspect");
      if (value) env[name] = value;
    }
    return env;
  }

  /** No CLI probes inside a claim transaction. Only a credential change triggers a provider check. */
  async function reconcile(now: Date) {
    const rows = await db.select({ id: wakes.id, agent: wakes.agentId, company: wakes.companyId, task: wakes.taskId,
      hold: wakes.credentialHold, harness: agents.harness, status: agents.status, taskStatus: tasks.status,
      assignee: tasks.assigneeId, ownerKind: tasks.assigneeKind, author: tasks.createdById, authorKind: tasks.createdByKind,
      reason: wakes.reason, answeredAfterDone: sql<boolean>`${wakes.payload} @> '{"answeredAfterDone":true}'::jsonb` })
      .from(wakes).innerJoin(agents, eq(agents.id, wakes.agentId)).leftJoin(tasks, eq(tasks.id, wakes.taskId))
      .where(and(pending, or(isNotNull(wakes.credentialHold), isNull(wakes.notBefore), lte(wakes.notBefore, now))));
    const groups = new Map<string, { current: CredentialHold; env: Record<string, string>; rows: typeof rows }>();
    const loaded = new Map<string, Record<string, string>>();
    for (const row of rows) {
      const { harness, company } = row;
      const obsolete = row.taskStatus && obsoleteTaskWake({
        status: row.taskStatus, assigneeAgentId: row.ownerKind === "agent" ? row.assignee : null,
        authorAgentId: row.authorKind === "agent" ? row.author : null,
      }, { reason: row.reason, answeredAfterDone: row.reason === "question_answered" && row.answeredAfterDone }, row.agent);
      if (!harness || !supported(harness.kind) || row.status === "retired" || obsolete) {
        if (row.hold) await db.update(wakes).set({ credentialHold: null }).where(and(pending, eq(wakes.id, row.id)));
        continue;
      }
      const key = company + harness.kind;
      let env = loaded.get(key);
      if (!env) {
        env = await readBinding(company, harness.kind);
        loaded.set(key, env);
      }
      const current = credentialFor(harness, env)!;
      const id = scope(company, current) + ":" + current.revision;
      const group = groups.get(id) ?? { current, env, rows: [] };
      group.rows.push(row);
      groups.set(id, group);
    }
    await Promise.all([...groups].map(async ([id, { current, env, rows: group }]) => {
      const previous = group.flatMap(row => row.hold ? [row.hold] : []);
      const kind = current.kind as Provider;
      const status = current.source === "login" ? await login(kind, current.revision, group[0]!.harness!.config) : null;
      const unchanged = previous.some(h => h.revision === current.revision && h.kind === kind && h.source === current.source && !h.signedOut);
      let hold: CredentialHold | null = null;
      if (status === "needs_login") hold = { ...current, signedOut: true };
      else if (unchanged) hold = current;
      else if (previous.length) {
        // An inconclusive probe must also park newly arrived work. Back off without marking
        // the replacement credential rejected, so a network outage can heal on its own.
        hold = previous[0]!;
        if ((status === null || status === "ready") && (retryAt.get(id) ?? 0) <= now.getTime()) {
          const check = await registry.get(kind)?.testEnvironment({
            config: group[0]!.harness!.config, env, timeoutMs: 15000,
          }).catch(() => null);
          // A login or key can change while the provider is answering. Never apply that
          // answer to a different credential, even for a single tick.
          const fresh = new Map<string, Record<string, string>>();
          for (const row of group) {
            if (!fresh.has(row.company)) fresh.set(row.company, await readBinding(row.company, kind));
          }
          const stillCurrent = group.every(row =>
            isDeepStrictEqual(current, credentialFor(row.harness!, fresh.get(row.company)!)));
          if (!stillCurrent) hold = previous[0]!;
          else if (check?.status === "pass") hold = null;
          else if (check?.checks.some(c => c.code.endsWith("_login_required"))) hold = current;
          else retryAt.set(id, now.getTime() + 60_000);
        }
      }
      if (!hold || isDeepStrictEqual(hold, current)) retryAt.delete(id);
      const changed = group.filter(row => !isDeepStrictEqual(row.hold, hold));
      if (changed.length) await db.update(wakes).set({ credentialHold: hold }).where(and(pending, inArray(wakes.id, changed.map(r => r.id))));
    }));
    // A wake inserted during a slow credential check needs its own preflight on the next tick.
    return new Set(rows.map(row => row.id));
  }
  return { reconcile };
}
