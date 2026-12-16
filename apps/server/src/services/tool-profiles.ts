import { lockCompany } from "../repos/companies";
import { sql } from "drizzle-orm";
import { newId, type Database, type Tx, type Executor } from "@hindsight-os/db";
import {
  decideToolAccess,
  type ToolAccessSnapshot,
  type ToolCatalogEntry,
  type ToolPolicyInput,
  type ToolProfile,
  type ToolProfileBinding,
  type ToolProfileCreate,
  type ToolProfileDetail,
  type ToolProfileEntry,
  type ToolProfileEntryCreate,
  type ToolProfileInput,
  type ToolProfileNewTools,
  type ToolSelector,
} from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { findProject, projectIdsForAgent } from "../repos/projects";
import { listEnabledPolicyInputs } from "../repos/tool-policies";
import * as profiles from "../repos/tool-profiles";
import { composioToolkits, connectorReach, refusalOf, snapshotToolkitsOf, type ComposioToolkit } from "./connection-reach";
import type { CallableCatalogItem, ToolConnectionsService } from "./tool-connections";
import type { TrustService } from "./trust";

export interface ToolProfilesDeps {
  db: Database;
  log: Logger;
  /** `callableCatalog` is the one catalog read the profile layer shares with the policy layer. */
  toolConnections: Pick<ToolConnectionsService, "callableCatalog">;
  /** The one gate P4 will replace with the sandbox: a reviewed agent is not handed a tool that writes. */
  trust: Pick<TrustService, "assertCanBindConnection" | "get">;
}

export interface ToolProfilePatchInput {
  name?: string | undefined;
  description?: string | undefined;
  status?: "active" | "disabled" | undefined;
  defaultAction?: "allow" | "deny" | undefined;
}

/** A profile key stays inside `ToolProfileCreate`'s 40 characters even after `-copy-9` is appended. */
const KEY_MAX = 40;

/**
 * The agent a question about the rules themselves is asked as: what does this profile reach, never what may one
 * agent call today. Standard, so the reviewed-agent fence does not pre-empt the answer — the fence is exactly what
 * `assertCanBindConnection` is then asked, with the real agent's id.
 */
const PROBE: ToolAccessSnapshot["agent"] = { id: "00000000-0000-0000-0000-000000000000", preset: "standard", boundary: null };

/** The shape the pure decision takes a profile in: its default and its rules, nothing else. */
const asInput = (row: profiles.ToolProfileRow, entries: readonly profiles.ToolProfileEntryRow[]): ToolProfileInput => ({
  id: row.id,
  defaultAction: row.defaultAction as ToolProfileInput["defaultAction"],
  entries: entries.filter((e) => e.profileId === row.id).map((e) => ({ effect: e.effect as "include" | "exclude", selector: e.selector as ToolSelector })),
});

export async function effectiveProfilesFor(db: Executor, companyId: string, agentId: string): Promise<ToolProfileInput[]> {
  const projectIds = await projectIdsForAgent(db, companyId, agentId);
  const bindings = await profiles.listBindingsForAgent(db, companyId, agentId, projectIds);
  if (bindings.length === 0) return [];
  const ordered: string[] = [];
  for (const binding of bindings) if (!ordered.includes(binding.profileId)) ordered.push(binding.profileId);
  const rows = (await profiles.listProfiles(db, companyId)).filter((row) => ordered.includes(row.id) && row.status === "active");
  const entries = await profiles.listEntries(
    db,
    companyId,
    rows.map((r) => r.id),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ordered.flatMap((id) => {
    const row = byId.get(id);
    return row ? [asInput(row, entries)] : [];
  });
}

export function createToolProfilesService(deps: ToolProfilesDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  async function requireProfile(companyId: string, id: string): Promise<profiles.ToolProfileRow> {
    const row = await profiles.findProfile(db, companyId, id);
    if (!row) throw new NotFoundError("No such profile", { profileId: id });
    return row;
  }

  const profileView = (row: profiles.ToolProfileRow): ToolProfile => ({
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    name: row.name,
    description: row.description,
    status: row.status as ToolProfile["status"],
    defaultAction: row.defaultAction as ToolProfile["defaultAction"],
    newToolsReviewedAt: row.newToolsReviewedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  const entryView = (row: profiles.ToolProfileEntryRow): ToolProfileEntry => ({
    id: row.id,
    profileId: row.profileId,
    effect: row.effect as ToolProfileEntry["effect"],
    selector: row.selector as ToolSelector,
    createdAt: row.createdAt.toISOString(),
  });

  const bindingView = (row: profiles.ToolProfileBindingRow): ToolProfileBinding => ({
    id: row.id,
    profileId: row.profileId,
    targetType: row.targetType as ToolProfileBinding["targetType"],
    targetId: row.targetId,
    priority: row.priority,
    createdAt: row.createdAt.toISOString(),
  });

  /** The snapshot one entry is decided on. `counters` is empty on purpose: see `effectiveTools`. */
  const snapshotFor = (
    item: CallableCatalogItem,
    agent: ToolAccessSnapshot["agent"],
    policies: readonly ToolPolicyInput[],
    inputs: readonly ToolProfileInput[],
    now: Date,
  ): ToolAccessSnapshot => ({
    entry: {
      id: item.entry.id,
      connectionId: item.entry.connectionId,
      applicationKey: item.applicationKey,
      toolName: item.entry.toolName,
      riskLevel: item.entry.riskLevel,
      versionHash: item.entry.versionHash,
      status: item.entry.status,
    },
    agent,
    policies,
    profiles: inputs,
    counters: {},
    now,
  });

  const service = {
    // ---- The profiles themselves ----

    async list(companyId: string): Promise<ToolProfile[]> {
      await requireCompany(companyId);
      return (await profiles.listProfiles(db, companyId)).map(profileView);
    },

    async create(companyId: string, input: ToolProfileCreate): Promise<ToolProfile> {
      await requireCompany(companyId);
      if (await profiles.findProfileByKey(db, companyId, input.key)) throw new ConflictError("This organization already has a profile with that key", { key: input.key });
      const row = await profiles.insertProfile(db, {
        id: newId(),
        companyId,
        key: input.key,
        name: input.name,
        description: input.description,
        defaultAction: input.defaultAction,
        status: "active",
      });
      deps.log.info("tool profile created", { companyId, key: row.key, defaultAction: row.defaultAction });
      return profileView(row);
    },

    /**
     * The profile a company has until it writes one of its own.
     *
     * `decideToolAccess` denies with `no_profile` when nothing is bound, which is the right default for a
     * rulebook and the wrong default for a product: this page tells the operator that connecting an aggregator
     * makes its tools available to their agents, and with no profile that sentence is false — they connect
     * Composio, grant it, and every agent still sees nothing. So the first connection an organization makes seeds
     * one allow-all profile bound at organization level, and the
     * operator narrows it from there.
     *
     * Created once and never recreated: it looks for *any* profile, not for its own key, so an operator who
     * deletes it has deleted it. Nothing here weakens the decision engine — the reviewed-agent fence, the
     * policies and the grants all still run, and this only stops the rulebook being empty.
     */
    async ensureDefault(companyId: string, existingTx?: Tx): Promise<void> {
      const seed = async (tx: Tx) => {
        await lockCompany(tx, companyId, "no key update");
        if ((await profiles.listProfiles(tx, companyId)).length) return;
        const profile = await profiles.insertProfile(tx, { id: newId(), companyId, key: "default", name: "Everything connected",
          description: "Every tool on every connection this organization has granted. Narrow it by adding rules, or replace it.",
          defaultAction: "allow", status: "active" });
        await profiles.insertBinding(tx, { id: newId(), companyId, profileId: profile.id, targetType: "company", targetId: null, priority: 100 });
        deps.log.info("seeded the default tool profile", { companyId, profileId: profile.id });
      };
      if (existingTx) await seed(existingTx);
      else await db.transaction(seed);
    },

    async get(companyId: string, id: string): Promise<ToolProfileDetail> {
      const row = await requireProfile(companyId, id);
      return {
        ...profileView(row),
        entries: (await profiles.listEntries(db, companyId, [id])).map(entryView),
        bindings: (await profiles.listBindings(db, companyId, [id])).map(bindingView),
      };
    },

    async patch(companyId: string, id: string, patch: ToolProfilePatchInput): Promise<ToolProfile> {
      const current = await requireProfile(companyId, id);
      // The third way a profile can widen: flipping the default from deny to allow opens everything it does not
      // exclude. It passes the same gate as a binding and an entry, or a reviewed agent would reach a write tool
      // through an edit that never named one.
      if (patch.defaultAction === "allow" && current.defaultAction !== "allow") {
        const entries = await profiles.listEntries(db, companyId, [id]);
        for (const agentId of await profiles.agentIdsBoundTo(db, companyId, id)) {
          const reached = await service.connectionsReachedByEntries(
            companyId,
            "allow",
            entries.map((e) => ({ effect: e.effect as "include" | "exclude", selector: e.selector as ToolSelector })),
            agentId,
          );
          for (const connection of reached) await deps.trust.assertCanBindConnection(companyId, agentId, connection);
        }
      }
      const next: Partial<profiles.NewToolProfileRow> = {};
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.status !== undefined) next.status = patch.status;
      if (patch.defaultAction !== undefined) next.defaultAction = patch.defaultAction;
      const row = await profiles.updateProfile(db, companyId, id, next);
      if (!row) throw new NotFoundError("No such profile", { profileId: id });
      return profileView(row);
    },

    async remove(companyId: string, id: string): Promise<void> {
      await requireProfile(companyId, id);
      await profiles.deleteProfile(db, companyId, id);
      deps.log.info("tool profile deleted", { companyId, profileId: id });
    },

    /**
     * A copy carries the rules and not the bindings: a duplicate that was live the moment it was made would hand
     * every agent of the original a second copy of the same permissions without anyone asking for it.
     */
    async duplicate(companyId: string, id: string): Promise<ToolProfile> {
      const source = await requireProfile(companyId, id);
      const taken = new Set(await profiles.takenKeys(db, companyId));
      const stem = source.key.slice(0, KEY_MAX - "-copy-9".length);
      let key = `${stem}-copy`;
      for (let n = 2; taken.has(key); n += 1) key = `${stem}-copy-${n}`;
      const entries = await profiles.listEntries(db, companyId, [id]);
      const copy = await db.transaction(async (tx) => {
        const created = await profiles.insertProfile(tx, {
          id: newId(),
          companyId,
          key,
          name: source.name,
          description: source.description,
          defaultAction: source.defaultAction,
          status: source.status,
        });
        for (const entry of entries) {
          await profiles.insertEntry(tx, { id: newId(), companyId, profileId: created.id, effect: entry.effect, selector: entry.selector });
        }
        return created;
      });
      deps.log.info("tool profile duplicated", { companyId, from: id, to: copy.id, entries: entries.length });
      return profileView(copy);
    },

    // ---- Entries: one rule each ----

    async addEntry(companyId: string, profileId: string, input: ToolProfileEntryCreate): Promise<ToolProfileEntry> {
      await requireProfile(companyId, profileId);
      // The same gate the grant path has, at the other place a profile can reach an agent: an entry added to a
      // profile a reviewed agent is already bound to would widen that agent's reach without passing the fence.
      const reached = await service.connectionsReachedByEntries(companyId, "deny", [{ effect: input.effect, selector: input.selector }]);
      for (const agentId of await profiles.agentIdsBoundTo(db, companyId, profileId)) {
        for (const connection of reached) await deps.trust.assertCanBindConnection(companyId, agentId, connection);
      }
      const row = await profiles.insertEntry(db, { id: newId(), companyId, profileId, effect: input.effect, selector: input.selector });
      return entryView(row);
    },

    async removeEntry(companyId: string, profileId: string, entryId: string): Promise<void> {
      await requireProfile(companyId, profileId);
      if (!(await profiles.deleteEntry(db, companyId, profileId, entryId))) throw new NotFoundError("No such entry on this profile", { entryId });
    },

    // ---- Bindings: who the profile applies to ----

    async bind(companyId: string, profileId: string, input: { targetType: "company" | "agent" | "project"; targetId: string | null; priority: number }): Promise<ToolProfileBinding> {
      const profile = await requireProfile(companyId, profileId);
      if (input.targetType === "agent") {
        if (!input.targetId || !(await findAgent(db, companyId, input.targetId))) throw new NotFoundError("Agent not found", { agentId: input.targetId });
        // Roadmap P5 item 2, at the second place access can be handed over: everything this profile would permit
        // is checked against the one gate, so a profile cannot reach a write tool a grant would have refused.
        const entries = await profiles.listEntries(db, companyId, [profileId]);
        const reached = await service.connectionsReachedByEntries(
          companyId,
          profile.defaultAction as "allow" | "deny",
          entries.map((e) => ({ effect: e.effect as "include" | "exclude", selector: e.selector as ToolSelector })),
          input.targetId,
        );
        for (const connection of reached) await deps.trust.assertCanBindConnection(companyId, input.targetId, connection);
      }
      if (input.targetType === "project") {
        if (!input.targetId || !(await findProject(db, companyId, input.targetId))) throw new NotFoundError("Project not found", { projectId: input.targetId });
      }
      const targetId = input.targetType === "company" ? null : input.targetId;
      if (await profiles.findBindingFor(db, companyId, profileId, input.targetType, targetId)) {
        throw new ConflictError("This profile is already bound to that", { targetType: input.targetType, ...(targetId ? { targetId } : {}) });
      }
      const row = await profiles.insertBinding(db, { id: newId(), companyId, profileId, targetType: input.targetType, targetId, priority: input.priority });
      deps.log.info("tool profile bound", { companyId, profileId, targetType: row.targetType, targetId: row.targetId });
      return bindingView(row);
    },

    async unbind(companyId: string, profileId: string, bindingId: string): Promise<void> {
      await requireProfile(companyId, profileId);
      if (!(await profiles.deleteBinding(db, companyId, profileId, bindingId))) throw new NotFoundError("No such binding on this profile", { bindingId });
    },

    // ---- The two questions everything else leans on ----

    /**
     * Every active profile bound to this agent, the company, or one of the agent's projects, in binding priority
     * then creation order. This is what `decideToolAccess` is handed and what the agent's tool list is built from,
     * so there is exactly one answer to "which profiles apply" and both callers get it from here.
     *
     * It costs four queries and asks the connector nothing: the projects the agent holds work in, the bindings
     * that reach it, the profiles those name, and their entries. Everything the decision needs about a tool is
     * already on the catalog row Task 6 stored.
     */
    effectiveProfiles(companyId: string, agentId: string) {
      return effectiveProfilesFor(db, companyId, agentId);
    },

    /**
     * The tools this agent may call right now: the catalog filtered by the decision, so the list cannot disagree
     * with the call. `counters` is empty on purpose — a rate limit is a thing that happens to a call, not a reason
     * to hide a tool — and a tool whose decision is `require_approval` is kept, because hiding it would make the
     * agent work around a fence it cannot see.
     */
    async effectiveTools(companyId: string, agentId: string): Promise<ToolCatalogEntry[]> {
      const trust = await deps.trust.get(companyId, agentId);
      // The rules come from `repos/tool-policies.ts`, the same reader the policy layer's own decision uses: the
      // list of tools an agent is shown must be computed from the rulebook the call will be decided by.
      const [catalog, policies, inputs, reach] = await Promise.all([
        deps.toolConnections.callableCatalog(companyId),
        listEnabledPolicyInputs(db, companyId),
        service.effectiveProfiles(companyId, agentId),
        connectorReach(db, companyId, agentId),
      ]);
      const agent = { id: agentId, preset: trust.preset, boundary: trust.boundary };
      const now = new Date();
      // The toolkits the account sweep found, read once per Composio connection the agent is constrained on.
      const toolkitsOf = new Map<string, readonly ComposioToolkit[]>();
      for (const item of catalog) {
        const connectionId = item.entry.connectionId;
        if (item.applicationKey !== "composio" || toolkitsOf.has(connectionId) || !reach.constrained(connectionId)) continue;
        toolkitsOf.set(connectionId, composioToolkits(await snapshotToolkitsOf(db, companyId, connectionId)));
      }
      return catalog
        .filter((item) => {
          // §5.3: a tool out of the agent's reach is not listed. A Composio meta-tool that reads its arguments
          // stays listed, because one meta-tool serves every Composio tool. Its call is checked by its arguments.
          const toolkits = toolkitsOf.get(item.entry.connectionId);
          const call = { applicationKey: item.applicationKey, connectionId: item.entry.connectionId, toolName: item.entry.toolName, ...(toolkits ? { toolkits } : {}) };
          if (refusalOf(reach, call) !== null) return false;
          const { decision } = decideToolAccess(snapshotFor(item, agent, policies, inputs, now));
          return decision === "allow" || decision === "require_approval";
        })
        .map((item) => item.entry);
    },

    /**
     * What has arrived since the operator last looked: every tool this profile's rules reach whose row is newer
     * than the review, oldest first. `updatedAt` moves only when a tool was added or changed shape (a refresh
     * that found it unchanged touches `lastSeenAt` alone), so a connector that grows a tool under an operator who
     * already approved the connection puts exactly that tool on this list and nothing else.
     */
    async newTools(companyId: string, profileId: string): Promise<ToolProfileNewTools> {
      const profile = await requireProfile(companyId, profileId);
      const entries = await profiles.listEntries(db, companyId, [profileId]);
      const input = asInput(profile, entries);
      const since = profile.newToolsReviewedAt;
      const catalog = await deps.toolConnections.callableCatalog(companyId);
      const now = new Date();
      const items = catalog
        .filter((item) => {
          // Probed as a standard agent with no policy: the question is what the profile's rules reach, not what
          // one agent may call today — a tool a policy currently blocks is still a tool that arrived.
          if (decideToolAccess(snapshotFor(item, PROBE, [], [input], now)).decision !== "allow") return false;
          if (!since) return true;
          return Date.parse(item.entry.firstSeenAt) > since.getTime() || Date.parse(item.updatedAt) > since.getTime();
        })
        .map((item) => item.entry)
        .sort((a, b) => Date.parse(a.firstSeenAt) - Date.parse(b.firstSeenAt) || (a.name < b.name ? -1 : 1));
      return { items, since: since?.toISOString() ?? null };
    },

    /**
     * Accept what has arrived: the list is empty until the next thing does.
     *
     * The stamp comes from the *database* clock, not this process's. `firstSeenAt` and `updatedAt` on a catalog row
     * are Postgres defaults, and `newTools` compares them with this value — a `new Date()` here would compare two
     * clocks, and a container a millisecond ahead of the host would leave a tool pending that was just reviewed.
     */
    async reviewNewTools(companyId: string, profileId: string): Promise<ToolProfile> {
      await requireProfile(companyId, profileId);
      const row = await profiles.updateProfile(db, companyId, profileId, { newToolsReviewedAt: sql`now()` as unknown as Date });
      if (!row) throw new NotFoundError("No such profile", { profileId });
      deps.log.info("tool profile new-tools reviewed", { companyId, profileId });
      return profileView(row);
    },

    /**
     * Every connection a set of profile rules could reach, which is what the low-trust gate is asked of. It reads
     * the derived `riskLevel` through `trust.assertCanBindConnection` per connection, so the answer is the same one
     * the grant path gives and P4 replaces one function body for both.
     */
    async connectionsReachedByEntries(
      companyId: string,
      defaultAction: "allow" | "deny",
      entries: ReadonlyArray<{ effect: "include" | "exclude"; selector: ToolSelector }>,
      agentId?: string,
    ): Promise<Array<{ id: string; name: string }>> {
      const catalog = await deps.toolConnections.callableCatalog(companyId);
      const input: ToolProfileInput = { id: "probe", defaultAction, entries };
      // Probed as the real agent id where there is one, so a rule that names an agent is matched as it will be.
      const agent = agentId ? { ...PROBE, id: agentId } : PROBE;
      const now = new Date();
      const reached = new Map<string, string>();
      for (const item of catalog) {
        if (decideToolAccess(snapshotFor(item, agent, [], [input], now)).decision !== "allow") continue;
        reached.set(item.entry.connectionId, item.connectionName);
      }
      return [...reached].map(([id, name]) => ({ id, name }));
    },
  };

  return service;
}

export type ToolProfilesService = ReturnType<typeof createToolProfilesService>;
