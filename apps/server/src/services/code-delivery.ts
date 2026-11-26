import { and, eq } from "drizzle-orm";
import { agents, businessFunctions, chatEndpoints, deliverableTypes, functionDeliveries, newId, pipelineStages, pipelineTransitions, repositories, teams, type Database, type Executor } from "@hindsight-os/db";
import { shippedSkills, type CatalogSkill } from "@hindsight-os/skills-catalog";
import { CODING_HARNESS_KINDS, findSolution, type Actor, type FunctionDelivery, type RepositoryDeliver, type RepositoryDelivered } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { AgentService } from "./agents";
import { appHasCodePermissions, GithubApiError, githubCredentialRejected, type GithubAppIdentity, type GithubClient } from "./github";
import type { PipelineService } from "./pipelines";
import type { SecretsService } from "./secrets";

export interface CodeDeliveryDeps {
  db: Database;
  log: Logger;
  github: Pick<GithubClient, "listInstallations" | "readRepository">;
  secrets: Pick<SecretsService, "readValue">;
  agents: Pick<AgentService, "hireWithin">;
  pipelines: Pick<PipelineService, "addStageWithin" | "shiftStagesWithin" | "putTransitionsWithin">;
  /** Gives the engineer its method. The skill service is built later, so `app.ts` binds this. */
  skills: { installForAgentsWithin(tx: Executor, companyId: string, teamId: string, entry: CatalogSkill, agentIds: string[], actor: Actor | null): Promise<string> };
  /** What the catalog ships. A test can replace it. */
  catalog?: () => readonly CatalogSkill[];
  /** The harness kinds that may change code. A flow test passes the fake harness. */
  codingKinds?: readonly string[];
}

const CODE_KIND = "code";
const PREVIEW_KEY = "preview";
const IN_PULL_REQUEST_KEY = "in-pull-request";
const ENGINEER_SKILL = "changing-code-through-a-pull-request";
/** The one slot of a function with no catalog entry. The settings page uses the same key. */
const OWN_SLOT = "repository";

/** Part C5: what GitHub said about a repository at the pick. A held pick keeps it on its request. */
export interface ReachedRepository {
  deliveryKey: string;
  endpointId: string;
  installationId: string;
  owner: string;
  name: string;
  defaultBranch: string;
  protected: boolean;
}

const say = {
  notThatApp: "This channel has no GitHub App that can reach code. Finish its install on GitHub first.",
  noCode: "The GitHub App cannot change code yet. On GitHub, open the App's settings and give it Contents read and write, and Checks, Commit statuses and Deployments read. Then accept the change on the installation, and try again.",
  noReach: (full: string) => `The GitHub App cannot reach ${full}. On GitHub, add that repository to the App's installation, and try again.`,
  unreachable: "GitHub did not answer. Try again in a few minutes.",
  noLead: "This team has no lead, so the server cannot choose how the engineer runs. Name a lead first.",
  kinds: (kind: string, allowed: readonly string[]) => `The lead runs on ${kind}. An engineer can change code only on ${allowed.join(", ")}.`,
  otherRepository: (full: string) => `This function already delivers to ${full}. Pull requests stay with that repository, so the server does not change it.`,
  noStages: "This function has no work product type with stages, so nothing can go to a repository.",
  noOrder: (label: string) => `A ${label} has no transitions between its stages, so the server cannot find its last stage.`,
  manyEnds: (label: string, names: string) => `A ${label} ends in more than one stage: ${names}. The server cannot choose where a merge leads.`,
  keyTaken: (label: string, key: string) => `A ${label} already has a stage with the key ${key}. Rename it first.`,
  notAHome: (key: string) => `This function has no delivery named ${key} that accepts a repository.`,
  noCodeSlot: "This function has no delivery that accepts a repository.",
  giveKey: (keys: string[]) => `This function has more than one delivery that accepts a repository. Give deliveryKey: ${keys.join(", ")}.`,
};

type RepositoryRow = typeof repositories.$inferSelect;

const present = (deliveryKey: string, kind: string, repository: RepositoryRow | null, isProtected: boolean | null = null): FunctionDelivery => ({
  deliveryKey,
  kind,
  repository: repository ? { id: repository.id, owner: repository.owner, name: repository.name, defaultBranch: repository.defaultBranch, previewHost: repository.previewHost } : null,
  protected: isProtected,
});

/**
 * A person picks a repository for a delivery. One call stores the delivery, hires the engineer, adds the stages and moves
 * the App's channel to the engineer. It runs on a live team, so a work product on its way gets the new stages too.
 */
export function createCodeDeliveryService(deps: CodeDeliveryDeps) {
  const { db, log, github } = deps;
  const codingKinds = deps.codingKinds ?? CODING_HARNESS_KINDS;

  async function loadFunction(tx: Executor, companyId: string, functionId: string, options: { lock?: boolean } = {}) {
    const query = tx
      .select()
      .from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)));
    const [row] = await (options.lock ? query.for("update") : query);
    if (!row) throw new NotFoundError("Business function not found", { businessFunctionId: functionId });
    return row;
  }

  /** The App behind a channel. GitHub's answers come before the transaction, so a slow call holds no lock. */
  async function appOf(companyId: string, endpointId: string): Promise<{ app: GithubAppIdentity; installationId: string; endpointId: string }> {
    const [endpoint] = await db
      .select()
      .from(chatEndpoints)
      .where(and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.id, endpointId)));
    if (!endpoint || endpoint.provider !== "github") throw new NotFoundError("Channel not found", { endpointId });
    const privateKey = endpoint.appPrivateKeySecretKey ? await deps.secrets.readValue(companyId, endpoint.appPrivateKeySecretKey) : null;
    if (endpoint.status !== "active" || !endpoint.providerAppId || !endpoint.providerAccountId || !privateKey) throw new ConflictError(say.notThatApp, { endpointId });
    return { app: { appId: endpoint.providerAppId, privateKey }, installationId: endpoint.providerAccountId, endpointId };
  }

  async function readGithub(reach: { app: GithubAppIdentity; installationId: string }, owner: string, name: string) {
    const full = `${owner}/${name}`;
    try {
      const installation = (await github.listInstallations({ app: reach.app })).find((row) => row.installationId === reach.installationId);
      if (!installation || !appHasCodePermissions(installation)) throw new ConflictError(say.noCode, { code: "app_cannot_change_code" });
      return await github.readRepository({ ...reach, owner, repo: name });
    } catch (err) {
      if (err instanceof ConflictError) throw err;
      // GitHub answers 404 for a repository the App cannot reach. So 404 comes first, because the check below also counts it.
      if (err instanceof GithubApiError && err.status === 404) throw new ValidationError(say.noReach(full), { field: "name" });
      if (githubCredentialRejected(err)) throw new ConflictError(say.noCode, { code: "app_cannot_change_code" });
      log.warn("a repository read failed", { full, status: err instanceof GithubApiError ? err.status : null });
      throw new ConflictError(say.unreachable, { code: "github_unavailable" });
    }
  }

  async function findRepository(tx: Executor, companyId: string, owner: string, name: string): Promise<RepositoryRow | null> {
    const rows = await tx.select().from(repositories).where(eq(repositories.companyId, companyId));
    return rows.find((row) => row.provider === "github" && row.owner.toLowerCase() === owner.toLowerCase() && row.name.toLowerCase() === name.toLowerCase()) ?? null;
  }

  async function hireEngineer(tx: Executor, companyId: string, fn: typeof businessFunctions.$inferSelect, by: Actor): Promise<string> {
    const [team] = await tx.select({ leadAgentId: teams.leadAgentId }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, fn.teamId)));
    const leadId = fn.leadAgentId ?? team?.leadAgentId ?? null;
    const [lead] = leadId ? await tx.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, leadId))) : [];
    if (!lead) throw new ConflictError(say.noLead, { businessFunctionId: fn.id });
    const harness = lead.harness;
    if (!harness || !codingKinds.includes(harness.kind)) throw new ConflictError(say.kinds(harness?.kind ?? "no harness", codingKinds), { code: "harness_cannot_change_code", kinds: [...codingKinds] });
    const { cwd: _cwd, webAccess: _webAccess, codeAccess: _codeAccess, ...config } = harness.config;
    // `webAccess` is explicit, because the hire fills a missing value from the role. A later role table must not change it.
    const hired = await deps.agents.hireWithin(
      tx,
      companyId,
      { role: "engineer", status: "active", reportsToAgentId: lead.id, harness: { kind: harness.kind, config: { ...config, codeAccess: true, webAccess: false } }, teamId: fn.teamId, businessFunctionId: fn.id },
      by,
      { codingKinds },
    );
    const method = (deps.catalog ?? shippedSkills)().find((skill) => skill.slug === ENGINEER_SKILL);
    if (!method) throw new Error(`The catalog does not ship ${ENGINEER_SKILL}`);
    await deps.skills.installForAgentsWithin(tx, companyId, fn.teamId, method, [hired.id], by);
    return hired.id;
  }

  /** Null when GitHub does not answer. A read on a settings page must not fail for that. */
  async function protectionOf(repository: RepositoryRow): Promise<boolean | null> {
    try {
      const reach = await appOf(repository.companyId, repository.endpointId);
      return (await github.readRepository({ ...reach, owner: repository.owner, repo: repository.name })).protected;
    } catch {
      return null;
    }
  }

  /** The agent that owns the stage a merge leaves. The stage's owner is the engineer, also after a person renames the agent. */
  async function engineerOf(tx: Executor, companyId: string, functionId: string): Promise<string | null> {
    const [row] = await tx
      .select({ ownerAgentId: pipelineStages.ownerAgentId })
      .from(pipelineStages)
      .innerJoin(deliverableTypes, eq(deliverableTypes.pipelineId, pipelineStages.pipelineId))
      .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId), eq(pipelineStages.advancedByServer, true)));
    return row?.ownerAgentId ?? null;
  }

  /** Puts Preview and In pull request before the last stage of one pipeline, and sends each edge into that stage through them. */
  async function addStages(tx: Executor, companyId: string, pipelineId: string, label: string, engineerId: string): Promise<void> {
    const [stages, edges] = await Promise.all([tx.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)), tx.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, pipelineId))]);
    if (edges.length === 0) throw new ConflictError(say.noOrder(label), { pipelineId });
    const ends = stages.filter((stage) => !edges.some((edge) => edge.fromStageId === stage.id));
    if (ends.length !== 1) throw new ConflictError(say.manyEnds(label, ends.map((stage) => stage.name).join(", ")), { pipelineId });
    for (const key of [PREVIEW_KEY, IN_PULL_REQUEST_KEY]) if (stages.some((stage) => stage.key === key)) throw new ConflictError(say.keyTaken(label, key), { pipelineId, key });
    const end = ends[0]!;
    await deps.pipelines.shiftStagesWithin(tx, companyId, pipelineId, end.position, 2);
    const preview = await deps.pipelines.addStageWithin(tx, companyId, pipelineId, {
      key: PREVIEW_KEY,
      name: "Preview",
      description: "A draft pull request holds the change. Its preview is ready, or the repository has no preview. The rules decide whether a person approves the finished work first.",
      position: end.position,
      ownerAgentId: engineerId,
      isTerminal: false,
      slaMinutes: null,
    });
    const inPullRequest = await deps.pipelines.addStageWithin(tx, companyId, pipelineId, {
      key: IN_PULL_REQUEST_KEY,
      name: "In pull request",
      description: "The finished work passed its preview. The pull request waits for a merge. Answer each review comment and failed check with a new commit. Merge with merge_pull_request when the work is done and its checks pass. The rules decide whether a person approves the merge. A merge ends this stage.",
      position: end.position + 1,
      ownerAgentId: engineerId,
      isTerminal: false,
      slaMinutes: null,
      advancedByServer: true,
    });
    const rewired = edges.map((edge) => ({ fromStageId: edge.fromStageId, toStageId: edge.toStageId === end.id ? preview : edge.toStageId }));
    await deps.pipelines.putTransitionsWithin(tx, companyId, pipelineId, [...rewired, { fromStageId: preview, toStageId: inPullRequest }, { fromStageId: inPullRequest, toStageId: end.id }]);
  }

  /**
   * Part C5: what a pick needs from GitHub, read before any transaction, so a slow GitHub holds no lock. A held pick
   * keeps this on its request, and the yes writes it with no second read.
   */
  async function reachRepository(companyId: string, functionId: string, deliveryKey: string, input: RepositoryDeliver): Promise<ReachedRepository> {
    const before = await loadFunction(db, companyId, functionId);
    const entry = findSolution(before.solutionKey);
    if (entry && !entry.deliveries.some((delivery) => delivery.key === deliveryKey && delivery.kinds.includes(CODE_KIND))) throw new ValidationError(say.notAHome(deliveryKey), { field: "deliveryKey" });
    const reach = await appOf(companyId, input.endpointId);
    const read = await readGithub(reach, input.owner, input.name);
    return { deliveryKey, endpointId: reach.endpointId, installationId: reach.installationId, owner: input.owner, name: input.name, defaultBranch: read.defaultBranch, protected: read.protected };
  }

  /** The pick, on the caller's transaction, from what `reachRepository` read. */
  async function deliverWithin(tx: Executor, companyId: string, functionId: string, reached: ReachedRepository, by: Actor): Promise<RepositoryDelivered> {
    const { deliveryKey } = reached;
    const full = `${reached.owner}/${reached.name}`;
    const fn = await loadFunction(tx, companyId, functionId, { lock: true });
    const known = await findRepository(tx, companyId, reached.owner, reached.name);
    const stored = await tx
      .select({ delivery: functionDeliveries, repository: repositories })
      .from(functionDeliveries)
      .innerJoin(repositories, eq(repositories.id, functionDeliveries.repositoryId))
      .where(and(eq(functionDeliveries.companyId, companyId), eq(functionDeliveries.businessFunctionId, functionId)));
    const current = stored[0];
    if (current && current.repository.id !== known?.id) throw new ConflictError(say.otherRepository(`${current.repository.owner}/${current.repository.name}`), { code: "repository_taken" });
    if (current && current.delivery.deliveryKey !== deliveryKey) throw new ConflictError(say.otherRepository(`${current.repository.owner}/${current.repository.name}`), { code: "repository_taken" });
    if (current) return { delivery: present(deliveryKey, current.delivery.kind, current.repository), engineerAgentId: await engineerOf(tx, companyId, functionId), protected: reached.protected, changed: false };

    const types = (await tx.select().from(deliverableTypes).where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId)))).filter((type) => type.isDeliverable && type.pipelineId);
    if (types.length === 0) throw new ConflictError(say.noStages, { businessFunctionId: functionId });
    const engineerId = await hireEngineer(tx, companyId, fn, by);
    const seen = new Set<string>();
    for (const type of types) {
      if (seen.has(type.pipelineId!)) continue;
      seen.add(type.pipelineId!);
      await addStages(tx, companyId, type.pipelineId!, type.label, engineerId);
    }
    const repository: RepositoryRow = known
      ? (await tx.update(repositories).set({ defaultBranch: reached.defaultBranch, installationId: reached.installationId, endpointId: reached.endpointId }).where(eq(repositories.id, known.id)).returning())[0]!
      : (await tx.insert(repositories).values({ id: newId(), companyId, provider: "github", owner: reached.owner, name: reached.name, defaultBranch: reached.defaultBranch, installationId: reached.installationId, endpointId: reached.endpointId }).returning())[0]!;
    await tx
      .insert(functionDeliveries)
      .values({ id: newId(), companyId, businessFunctionId: functionId, deliveryKey, kind: CODE_KIND, repositoryId: repository.id })
      .onConflictDoUpdate({ target: [functionDeliveries.businessFunctionId, functionDeliveries.deliveryKey], set: { kind: CODE_KIND, repositoryId: repository.id } });
    await tx.update(chatEndpoints).set({ agentId: engineerId, updatedAt: new Date() }).where(eq(chatEndpoints.id, reached.endpointId));
    log.info("a function now delivers to a repository", { companyId, businessFunctionId: functionId, full, engineerId });
    return { delivery: present(deliveryKey, CODE_KIND, repository), engineerAgentId: engineerId, protected: reached.protected, changed: true };
  }

  return {
    /**
     * Where this function delivers. A slot of its solution entry that accepts a repository shows with no repository until a
     * person picks one. A protection rule can change at any time on GitHub, so each read asks GitHub.
     */
    async list(companyId: string, functionId: string): Promise<FunctionDelivery[]> {
      const fn = await loadFunction(db, companyId, functionId);
      const rows = await db
        .select({ delivery: functionDeliveries, repository: repositories })
        .from(functionDeliveries)
        .leftJoin(repositories, eq(repositories.id, functionDeliveries.repositoryId))
        .where(and(eq(functionDeliveries.companyId, companyId), eq(functionDeliveries.businessFunctionId, functionId)));
      const stored = await Promise.all(rows.map(async (row) => present(row.delivery.deliveryKey, row.delivery.kind, row.repository, row.repository ? await protectionOf(row.repository) : null)));
      const open = (findSolution(fn.solutionKey)?.deliveries ?? []).filter((slot) => slot.kinds.includes(CODE_KIND) && !stored.some((row) => row.deliveryKey === slot.key));
      return [...stored, ...open.map((slot) => present(slot.key, CODE_KIND, null))];
    },

    /**
     * `deliverToRepository`. A second call with the same repository changes nothing, and a call with another repository is
     * refused, because the open pull requests stay with the first one.
     */
    async deliverToRepository(companyId: string, functionId: string, deliveryKey: string, input: RepositoryDeliver, by: Actor): Promise<RepositoryDelivered> {
      const reached = await reachRepository(companyId, functionId, deliveryKey, input);
      return db.transaction((tx) => deliverWithin(tx, companyId, functionId, reached, by));
    },

    reachRepository,
    deliverWithin,

    /**
     * Part C5: the delivery key and the App an agent leaves out. The key is the one code slot of the function's entry.
     * A function with no entry has one slot of its own, as the settings page shows. The App is the first GitHub
     * channel whose installation reaches the repository.
     */
    async reachForAgent(companyId: string, functionId: string, input: { owner: string; name: string; deliveryKey?: string | undefined; endpointId?: string | undefined }): Promise<ReachedRepository> {
      const fn = await loadFunction(db, companyId, functionId);
      const entry = findSolution(fn.solutionKey);
      let deliveryKey = input.deliveryKey;
      if (!deliveryKey) {
        const [stored] = await db.select({ key: functionDeliveries.deliveryKey }).from(functionDeliveries).where(and(eq(functionDeliveries.companyId, companyId), eq(functionDeliveries.businessFunctionId, functionId))).limit(1);
        const slots = entry ? entry.deliveries.filter((slot) => slot.kinds.includes(CODE_KIND)).map((slot) => slot.key) : [stored?.key ?? OWN_SLOT];
        if (slots.length !== 1) throw new ValidationError(slots.length === 0 ? say.noCodeSlot : say.giveKey(slots), { field: "deliveryKey" });
        deliveryKey = slots[0]!;
      }
      const payload = { owner: input.owner, name: input.name };
      if (input.endpointId) return reachRepository(companyId, functionId, deliveryKey, { ...payload, endpointId: input.endpointId });
      const channels = await db.select({ id: chatEndpoints.id }).from(chatEndpoints).where(and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.provider, "github"), eq(chatEndpoints.status, "active")));
      if (channels.length === 0) throw new ConflictError(say.notThatApp, { code: "no_github_app" });
      let refusal: unknown = null;
      for (const channel of channels) {
        try {
          return await reachRepository(companyId, functionId, deliveryKey, { ...payload, endpointId: channel.id });
        } catch (err) {
          refusal ??= err;
        }
      }
      throw refusal;
    },
  };
}

export type CodeDeliveryService = ReturnType<typeof createCodeDeliveryService>;
