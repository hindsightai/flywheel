import { authorizeMutation } from "../auth/run-authority";
import { bankSetupHints } from "./bank-setup-hints";
import { createAccessReceiptReuse } from "./access-request-shared-receipts";
import { classifyAccessRequest } from "./access-request-classification";
import catalogue from "@hindsightai/shared/connectors/catalogue.json" with { type: "json" };
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  accessRequests, accessRequestDependents, agentWakeupRequests, requestThreadSources, runs,
  connectorAppSnapshots,
  toolApplications,
  browserIdentities,
  browserSettings,
  businessFunctions,
  newId,
  tasks,
  toolConnections,
  type Database,
  type Executor,
} from "@hindsightai/db";
import {
  accessNeedKey, declaredAccessNeed, matchesRequiredAccount, accessRequestAttention,
  asksToReadTheWeb,
  skippedResolution,
  type AccessConnectBinding,
  type AggregatorProvider,
  type ConnectorConnectResult,
  type ToolWays,
  type AccessRequest,
  type AccessRequestCreate,
  type ConnectorDefinition,
  type AccessRequestDecide,
  type AccessRequestSignIn,
  type AccessRequestSignInResult,
  type AccessRequestView,
  type AccessRequestVerification,
  type RecheckAccessResource,
  type AccessRequestUseSavedLogin,
  type Actor,
} from "@hindsightai/shared";
import { readAgentVaultResource, type VaultResourceAccess } from "./access-vault-resource";
import { readAssignedTeamBank, type TeamMemoryAccess } from "./access-team-memory";
import { observationForCheck } from "./access-observations";
import type { ToolInvocationsService } from "./tool-invocations";
import { actorPair } from "../db/actors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import * as repo from "../repos/access-requests";
import { browserScopeOfCaller, entryInstalledBefore, loginInScope } from "../repos/browser-scope";
import { functionIdOfTask } from "../repos/function-of-task";
import { findCompanyById, lockCompany } from "../repos/companies";
import { appendRequestMessage, assertRequestAttemptOpenForSource, closeRequestAttemptForSource, findRequestThreadBySource, getOpenRequestAttempt, requestContextForSource } from "../repos/request-threads";
import { withdrawBlockQuestion } from "../repos/interactions";
import { activeRequestOwner, accessRequestActions, priorAuthoredRequest, publishAuthoredRequest } from "./request-thread-authorship";
import { mailRecipient, mailVisibleTo } from "../repos/mail-recipient";
import { findRun } from "../repos/runs";
import { findTask } from "../repos/tasks";
import type { BrowserService } from "./browsers";
import { providerOf, providerOfConnection } from "./browsers";
import { applicationKeyOf } from "./connection-reach";
import type { ConnectorConnectService } from "./connector-connect";
import type { ConnectorDirectService } from "./connector-direct";
import { browserCheckOrigins, loginAnswers, loginHolds, originOf } from "./saved-login-answers";
import type { SetupService } from "./setup";
import type { TaskService } from "./tasks";
import type { GovernanceBlockers } from "./governance-blockers";
import type { WakeService } from "./wakes";
import type { WaysToConnectService } from "./ways-to-connect";

/** What an agent reads when it asks for web search through `request_access`. */
export const WEB_IS_A_TOOL =
  "request_access asks the boss for an account. Web search and web fetch are tools, and the boss sets them on the Tools page. When your run has no web search, the boss turned it off for your team.";

/** What an ask answers: the connect task the install made, or nothing for an ask an agent raised. */
export interface AnswersOf {
  taskId?: string | null;
  /** The run that asked. The answer wakes the agent on the task of that run. */
  runId?: string | null;
}

/** One answered request for an account, as the run of the task that asked reads it. */
export interface AccountAnswer {
  account: string;
  status: "connected" | "declined" | "answered";
  /** Who answered. The kind `system` is the server: a saved login answered the request. */
  answeredBy: { kind: string; id: string } | null;
  answeredAt: string;
  /** The name of the connection that answered. Null for a no, and for a connection that is gone. */
  connection: string | null;
  /** The saved login of that connection that signs in for the account. Null when the connection is no browser. */
  savedLogin: { name: string; sites: string[] } | null;
  /** What the agent said the browser showed when it asked. Null for a request that said nothing seen. */
  seenInBrowser: string | null;
  verifiedResource?: { resourceId: string; name: string; identityId?: string; accountId?: string };
}

/**
 * The answered requests for an account that a run of the task made, oldest answer first. The saved login of a
 * connected request is the login on its connection that `loginAnswers` gives. A connection that is off gives no saved login.
 */
export async function accountAnswersOfTask(db: Executor, companyId: string, taskId: string): Promise<AccountAnswer[]> {
  const rows = await repo.listAnsweredAskedFromTask(db, companyId, taskId);
  if (rows.length === 0) return [];
  const [connections, logins] = await Promise.all([
    db.select({ id: toolConnections.id, name: toolConnections.name }).from(toolConnections).where(eq(toolConnections.companyId, companyId)),
    db
      .select({ id: browserIdentities.id, name: browserIdentities.name, connectionId: browserIdentities.connectionId, origins: browserIdentities.origins, teamId: browserIdentities.teamId, profileQuarantined: browserIdentities.profileQuarantined })
      .from(browserIdentities)
      .innerJoin(toolConnections, eq(toolConnections.id, browserIdentities.connectionId))
      .where(and(eq(browserIdentities.companyId, companyId), eq(toolConnections.enabled, true))),
  ]);
  return rows.map((row) => {
    const verified = row.lastCheck?.status === "verified" ? row.lastCheck : null;
    const identityId = verified?.identityId ?? row.handoff?.identityId;
    const accountId = verified?.accountId ?? row.handoff?.connector?.accountId;
    const login = row.connectionId ? logins.find((held) => held.connectionId === row.connectionId && loginInScope(held, row.teamId) &&
      (row.target ? identityId === held.id : loginAnswers(held, row))) : undefined;
    return {
      account: repo.shownAccount(row),
      status: row.informationAnswered ? "answered" : row.status === "connected" ? "connected" : "declined",
      answeredBy: row.decidedByKind && row.decidedById ? { kind: row.decidedByKind, id: row.decidedById } : null,
      answeredAt: (row.decidedAt ?? row.createdAt).toISOString(),
      connection: connections.find((connection) => connection.id === row.connectionId)?.name ?? null,
      savedLogin: login ? { name: login.name, sites: login.origins } : null,
      seenInBrowser: row.seenInBrowser,
      ...(row.status === "connected" && row.target && (verified || row.handoff?.ready) ? { verifiedResource: {
        ...row.target,
        resourceId: verified?.observed ?? row.target.resourceId,
        ...(identityId && { identityId }),
        ...(accountId && { accountId }),
      } } : {}),
    };
  });
}

export interface AccessRequestDeps extends TeamMemoryAccess, VaultResourceAccess {
  toolInvocations: Pick<ToolInvocationsService, "canUseObservation">;
  db: Database;
  governance: Pick<GovernanceBlockers, "recompute">;
  /** `addCommentInTx`, so the decision and the sentence about it land together or not at all. */
  tasks: Pick<TaskService, "addCommentInTx">;
  /** Opens the company's browser when it has none, by the same call the catalogue card makes. */
  connectorDirect: Pick<ConnectorDirectService, "ensureLocalBrowser">;
  connectorConnect: Pick<ConnectorConnectService, "connect" | "status" | "aggregatorConnection">;
  /** The saved logins, and the live browser a person signs in with. */
  browsers: Pick<
    BrowserService,
    "listIdentities" | "createIdentity" | "signIn" | "signInTaskForRequest"
  >;
  /** Part 3: the connect task an ask names closes with the answer, and the function may start. */
  setup: Pick<SetupService, "signInDecidedWithin">;
  /** The ways to connect the tool an ask names, or the tools of its kind. */
  waysToConnect: Pick<WaysToConnectService, "waysFor" | "toolsOfKind">;
  /** The answer to a request wakes the agent that asked. */
  wakes: Pick<WakeService, "enqueue">;
}

/** The account an ask is stored under, and the scope of its saved logins (`browser-scope`). */
interface Asked {
  functionId: string | null;
  account: string;
  legacyAccounts?: string[];
  /** What the boss reads, when it differs from `account`. */
  shownAs: string | null;
  scope: string | null;
  recipient?: string | null;
  requesterTeamId?: string | null;
}

/** An ask as a caller writes it. A solution's ask names no tool and no kind. */
type AskInput = Omit<AccessRequestCreate, "identity" | "kind" | "seenInBrowser"> & Partial<Pick<AccessRequestCreate, "identity" | "kind" | "seenInBrowser">>;

/** The legacy target remains readable by older clients. The scope distinguishes an account from any individual resource. */
function normalizeNeed(input: AskInput): AskInput {
  const need = input.need;
  if (!need) {
    if ((input.target?.requiredAccount || input.target?.scope === "account") && !declaredAccessNeed(input.identity, input.target))
      throw new ValidationError("Declare a service and operation for the requested scope");
    if (input.target?.scope === "account" && input.target.resourceId !== input.identity)
      throw new ValidationError("An account-wide target uses its service reference");
    return input;
  }
  const resourceId = need.resource.kind === "resource" ? need.resource.id : need.serviceRef;
  const target = input.target;
  if ((input.identity && input.identity !== need.serviceRef) || (target && (target.resourceId !== resourceId ||
    (target.serviceOrigin && target.serviceOrigin !== need.serviceOrigin) || (target.operation && target.operation !== need.operation) || (target.scope && target.scope !== need.resource.kind) ||
    (target.requiredAccount && !isDeepStrictEqual(target.requiredAccount, need.requiredAccount)))))
    throw new ValidationError("The supplied target and access need disagree");
  return { ...input, identity: need.serviceRef, target: { name: target?.name ?? input.account, resourceId, operation: need.operation,
    scope: need.resource.kind, ...(need.serviceOrigin && { serviceOrigin: need.serviceOrigin }), ...(need.requiredAccount && { requiredAccount: need.requiredAccount }) } };
}

/**
 * What an agent reads when it asks for an account that a saved login already signs in, and it does not say what the
 * browser showed. The agent looks first. A second ask that says what the page showed goes to the boss.
 */
function alreadyConnected(account: string, login: SavedLogin, connectionName: string): string {
  const sites = login.origins.join(", ");
  const when = login.lastSavedAt ? ` The last sign-in was saved at ${login.lastSavedAt.toISOString()}.` : "";
  return `${account} is already connected. The saved login "${login.name}" on the connection "${connectionName}" signs in at ${sites}.${when} Open the browser with that saved login and look at which account the page shows. One sign-in can reach more than one account, channel or workspace, so switch on the site to the one the work needs when the site lets you. If the sign-in reaches what the work needs, do the work. If it cannot reach it, call request_access again and give seenInBrowser: which page you opened and what the page showed. That request goes to the boss.`;
}

/** The last two labels of a host: `calendar.google.com` and `accounts.google.com` share `google.com`. */
function accountDomainOf(origin: string): string | null {
  try {
    return new URL(origin).hostname.split(".").slice(-2).join(".");
  } catch {
    return null;
  }
}

/** The most sites one saved login holds. `BrowserIdentityPatch` in the shared schema has the same limit. */
const MAX_LOGIN_SITES = 12;

type SavedLogin = { id: string; name: string; connectionId: string; origins: string[]; hasState: boolean; status: string; lastSavedAt: Date | null; teamId: string | null; profileQuarantined: boolean; allowedProfileIds: string[] | null };

/** The saved login a person finished a sign-in on. */
export interface SignedInLogin {
  id: string;
  connectionId: string;
  origins: readonly string[];
}

/**
 * A saved login whose sites share an account domain with an asked site, and that does not hold the asked site.
 * The match only offers a question. The person says whether the one sign-in covers the site.
 */
function sameLoginOf(origins: readonly string[], logins: readonly SavedLogin[]): SavedLogin | null {
  for (const asked of origins) {
    let origin: string;
    try {
      origin = new URL(asked).origin;
    } catch {
      continue;
    }
    const domain = accountDomainOf(origin);
    if (!domain) continue;
    const found = logins.find((login) => !login.origins.includes(origin) && login.origins.some((held) => accountDomainOf(held) === domain));
    if (found) return found;
  }
  return null;
}

/**
 * P10b D7: "connect this account for me" — an agent naming an account the work needs, and why.
 *
 * The sibling of `secret-proposals`, and deliberately not a mode of it. That one is about a *value*: the operator
 * types a key and it goes to the vault. This one is about an *account* — a YouTube Studio, a Stripe, an Ahrefs —
 * which the product already has two doors for: a connector, or a saved login on the company's browser connection.
 * So nothing here takes, stores or returns a credential, and the only thing an operator does with a row is say
 * which connection answered it.
 *
 * A decision wakes the agent that asked, on the task of the run that asked. The run there reads the answer.
 */
export function createAccessRequestService(deps: AccessRequestDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId)))
      throw new NotFoundError("Organization not found", { companyId });
  }

  /** The company's browser connection, by the same predicate the browser service uses — never a second copy of the two URLs. */
  async function browserConnectionId(
    companyId: string,
    localOnly = false,
  ): Promise<string | null> {
    const rows = await db
      .select({ id: toolConnections.id, config: toolConnections.config, enabled: toolConnections.enabled })
      .from(toolConnections)
      .where(eq(toolConnections.companyId, companyId));
    return rows.find((row) => row.enabled && (localOnly ? providerOf(row) === "self_hosted" : providerOf(row) !== null))?.id ?? null;
  }

  async function requireConnection(
    executor: Executor,
    companyId: string,
    connectionId: string,
  ) {
    const [row] = await executor
      .select({ id: toolConnections.id, name: toolConnections.name, enabled: toolConnections.enabled, config: toolConnections.config })
      .from(toolConnections)
      .where(
        and(
          eq(toolConnections.companyId, companyId),
          eq(toolConnections.id, connectionId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundError("Connection not found", { connectionId });
    return row;
  }

  // Keep the existing unique storage key bounded even for long service URLs. shownAs holds the human label.
  function resourceKey(asked: Asked, input: AskInput) {
    const need = declaredAccessNeed(input.identity, input.target);
    const key = need ? [asked.requesterTeamId ?? asked.scope, asked.recipient ?? null, accessNeedKey(need)] : [asked.scope, ...(asked.recipient ? [asked.recipient] : []), input.identity ?? null, input.identity ? null : originOf(input.origins[0]),
      input.target ? ["target", input.target.resourceId, input.kind ?? null, ...(input.target.operation ? [input.target.operation] : []), ...(input.checked ? [input.checked.connectionId, input.checked.accountId, input.checked.identityId] : [])] : ["account", input.account]];
    return "access-request-resource:" + createHash("sha256").update(JSON.stringify(key)).digest("hex");
  }

  /** One ask, written. The agent door and the solution both use this, so the row is shaped in one place. */
  async function insertWithin(
    executor: Executor,
    companyId: string,
    input: AskInput,
    by: Actor | null,
    answers: AnswersOf,
    asked: Asked,
    scoped: repo.AccessRequestRow[],
  ): Promise<AccessRequest> {
    const requester = actorPair(by);
    const disambiguate = !!input.target || scoped.some(row => row.account === asked.account);
    const checked = input.checked;
    if (checked) {
      if (!input.target || !answers.runId) throw new ValidationError("A resource observation needs a target and a reporting task");
      const [connection] = await executor.select({ id: toolConnections.id, provider: toolApplications.key }).from(toolConnections)
        .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
        .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, checked.connectionId)));
      if (!connection) throw new ValidationError("The checked connection is not in this organization");
      if (checked.identityId) {
        const login = (await savedLogins(executor, companyId)).find(login => login.id === checked.identityId && login.connectionId === checked.connectionId && loginInScope(login, asked.scope));
        if (!login || checked.accountId) throw new ValidationError("The checked login does not belong to this team and connection");
      } else if (checked.accountId) {
        const definition = (catalogue as { connectors: ConnectorDefinition[] }).connectors.find(row => row.identity === input.identity);
        const toolkit = definition?.toolkits[connection.provider];
        const observations = toolkit ? await executor.select({ accounts: connectorAppSnapshots.accounts }).from(connectorAppSnapshots)
          .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.connectionId, connection.id), eq(connectorAppSnapshots.toolkit, toolkit))) : [];
        if ((toolkit || !declaredAccessNeed(input.identity, input.target) || connection.provider === "composio") &&
          !observations.some(row => row.accounts.some(account => account.id === checked.accountId))) {
          throw new ValidationError("Name a provider account observed on this connection and service");
        }
      }
    }
    const row = await repo.insertAccessRequest(executor, {
      id: newId(),
      companyId,
      account: disambiguate ? resourceKey(asked, input) : asked.account,
      shownAs: disambiguate ? asked.shownAs ?? input.account : asked.shownAs,
      teamId: asked.scope,
      businessFunctionId: asked.functionId,
      ...(checked ? { lastCheck: { ...checked, status: "mismatch", checkedAt: new Date().toISOString(), ...(input.identity && checked.accountId ? { service: input.identity } : {}) } } : {}),
      purpose: input.purpose,
      target: input.target ?? null,
      origins: input.origins,
      identity: input.identity ?? null,
      kind: input.kind ?? null,
      seenInBrowser: input.seenInBrowser ?? null,
      requestedByKind: requester.kind,
      requestedById: requester.id,
      status: "pending",
      taskId: answers.taskId ?? null,
      sourceRunId: answers.runId ?? null,
    });
    return repo.toAccessRequest(row);
  }

  /**
   * The scope of an ask (`browser-scope`): the function of the connect task it answers, else of the task of the run
   * that asked. The account of an ask of a function with its own saved logins names the function, so the boss tells
   * its sign-in from the shared one, its saved login gets its own name, and one pending ask per account still holds.
   */
  async function askedOf(executor: Executor, companyId: string, account: string, answers: AnswersOf): Promise<Asked> {
    const run = !answers.taskId && answers.runId ? await findRun(executor, companyId, answers.runId) : null;
    const taskId = answers.taskId ?? run?.taskId ?? null;
    const functionId = taskId ? await functionIdOfTask(executor, companyId, taskId) : null;
    const [fn] = functionId
      ? await executor
          .select({ name: businessFunctions.name, slug: businessFunctions.slug, solutionKey: businessFunctions.solutionKey, signsInApart: businessFunctions.signsInApart })
          .from(businessFunctions)
          .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)))
          .limit(1)
      : [];
    const scope = await browserScopeOfCaller(executor, companyId, { taskId, agentId: run?.agentId });
    if (!scope) return { account, shownAs: null, scope, functionId };
    const scopedAccount = `${account} [${scope}]`;
    if (!fn || !functionId) return { functionId, account: scopedAccount, shownAs: account, scope, legacyAccounts: [account] };
    // Two functions of one entry ask for the same account. Each ask is keyed by its function's slug, so neither waits
    // on the other's, and the boss reads the function's name.
    const shared = fn.signsInApart || (await entryInstalledBefore(executor, companyId, fn.solutionKey, functionId));
    return { functionId, account: scopedAccount, shownAs: shared ? `${account} (${fn.name})` : account, scope, legacyAccounts: [account, `${account} (${fn.slug})`] };
  }

  /** The saved logins on the connections that are on. A saved login on a connection that is off signs nobody in. */
  async function savedLogins(executor: Executor, companyId: string): Promise<SavedLogin[]> {
    return executor
      .select({
        id: browserIdentities.id,
        name: browserIdentities.name,
        connectionId: browserIdentities.connectionId,
        origins: browserIdentities.origins,
        hasState: browserIdentities.hasState,
        status: browserIdentities.status,
        lastSavedAt: browserIdentities.lastSavedAt,
        teamId: browserIdentities.teamId, profileQuarantined: browserIdentities.profileQuarantined,
        allowedProfileIds: browserSettings.allowedProfileIds,
      })
      .from(browserIdentities)
      .innerJoin(toolConnections, eq(toolConnections.id, browserIdentities.connectionId))
      .leftJoin(browserSettings, eq(browserSettings.connectionId, browserIdentities.connectionId))
      .where(and(eq(browserIdentities.companyId, companyId), eq(toolConnections.enabled, true)));
  }

  const accessSource = (id: string) => ({ kind: "access_request" as const, id });

  // The first origin is the service. Remaining origins can be identity providers shared by several services.
  function sameAccount(row: repo.AccessRequestRow, input: AskInput, asked: Asked) {
    const requested = declaredAccessNeed(input.identity, input.target);
    const existing = declaredAccessNeed(row.identity, row.target);
    if (requested || existing) return !!requested && !!existing && accessNeedKey(requested) === accessNeedKey(existing);
    const site = originOf(input.origins[0]);
    const priorSite = originOf(row.origins[0]);
    const provider = row.identity && input.identity ? row.identity === input.identity :
      site && priorSite ? site === priorSite : undefined;
    if (provider === false) return false;
    if (input.target || row.target) {
      if (input.target?.operation !== row.target?.operation) return false;
      if (input.checked && (input.checked.accountId !== row.lastCheck?.accountId ||
        input.checked.connectionId !== row.lastCheck?.connectionId || input.checked.identityId !== row.lastCheck?.identityId)) return false;
      const sameKindOnly = !row.identity && !input.identity && !site && !priorSite && row.kind === (input.kind ?? null);
      return (provider === true || sameKindOnly) && !!input.target && input.target.resourceId === row.target?.resourceId;
    }
    return row.account === asked.account || row.account === resourceKey(asked, input) || !!asked.legacyAccounts?.includes(row.account) ||
      (row.account.startsWith("access-request-resource:") && row.shownAs === (asked.shownAs ?? input.account));
  }

  function receivedReply(row: repo.AccessRequestRow, context: Awaited<ReturnType<typeof requestContextForSource>>) {
    return row.status === "pending" && context?.attemptStatus === "answered" &&
      (context.attemptOutcome === "reply_received" || context.attemptOutcome === "answered" || context.attemptOutcome === "recheck_requested");
  }

  async function taskRecipient(tx: Executor, companyId: string, taskId: string | null) {
    if (!taskId) return null;
    const [task] = await tx.select({ recipient: mailRecipient }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
    return task?.recipient ?? null;
  }

  async function audienceOfRequest(tx: Executor, row: repo.AccessRequestRow) {
    const thread = await findRequestThreadBySource(tx, row.companyId, accessSource(row.id));
    const source = thread?.sourceTaskId ?? row.taskId ?? (row.sourceRunId ? (await findRun(tx, row.companyId, row.sourceRunId))?.taskId : null);
    return { thread, recipient: thread?.recipientUserId ?? await taskRecipient(tx, row.companyId, source ?? null) };
  }

  async function existingRequest(tx: Executor, row: repo.AccessRequestRow, taskId: string | null) {
    const { thread, recipient } = await audienceOfRequest(tx, row);
    if (recipient !== await taskRecipient(tx, row.companyId, taskId)) throw new ConflictError("An access request is already pending");
    return { accessRequestId: row.id, ...(thread ? { requestThreadId: thread.id } : {}) };
  }

  async function visibleTo(executor: Executor, row: repo.AccessRequestRow, userId: string, allowStopped = false) {
    const thread = await findRequestThreadBySource(executor, row.companyId, accessSource(row.id));
    if (thread?.recipientUserId && thread.recipientUserId !== userId) return false;
    const sourceTaskId = thread?.sourceTaskId ?? row.taskId ?? (row.sourceRunId ? (await findRun(executor, row.companyId, row.sourceRunId))?.taskId : null);
    if (!sourceTaskId) return true;
    const [visible] = await executor.select({ status: tasks.status }).from(tasks)
      .where(and(eq(tasks.companyId, row.companyId), eq(tasks.id, sourceTaskId), mailVisibleTo(userId)));
    return !!visible && (allowStopped || row.status !== "pending" || visible.status !== "cancelled");
  }

  function checkingAttempt(row: repo.AccessRequestRow, context: Awaited<ReturnType<typeof requestContextForSource>>) {
    return row.status === "pending" && context?.attemptStatus === "answered" &&
      (receivedReply(row, context) || (row.handoff?.ready && row.handoff.attemptId === context.attemptId));
  }

  async function actionContext(tx: Executor, row: repo.AccessRequestRow, expectedAttemptId?: string, userId?: string, decline = false) {
    if (userId && !await visibleTo(tx, row, userId, decline)) throw new NotFoundError("Access request not found");
    if (row.status !== "pending") throw new ConflictError(`This ask was already ${row.status}`);
    const context = await requestContextForSource(tx, row.companyId, accessSource(row.id));
    if (!(decline && expectedAttemptId && expectedAttemptId === context?.attemptId && checkingAttempt(row, context))) {
      await assertRequestAttemptOpenForSource(tx, row.companyId, accessSource(row.id));
    }
    if (((row.target || expectedAttemptId) && context?.attemptId !== expectedAttemptId) ||
      (row.target && !expectedAttemptId)) {
      throw new ConflictError("This access request has moved to another turn");
    }
    return context;
  }

  async function requireVerifier(executor: Executor, context: Awaited<ReturnType<typeof requestContextForSource>>,
    companyId: string, id: string, agentId: string, taskId: string | null, runId: string | null | undefined, handoffId: string) {
    if (!context || context.ownerAgentId !== agentId) throw new NotFoundError("Access request not found");
    const owner = await activeRequestOwner(executor, companyId, agentId);
    const thread = await findRequestThreadBySource(executor, companyId, accessSource(id));
    if (!owner || !thread || (thread.teamId && owner.teamId !== thread.teamId))
      throw new NotFoundError("Access request not found");
    if (context.sourceTaskId && (await findTask(executor, companyId, context.sourceTaskId))?.status === "cancelled")
      throw new ConflictError("The work was withdrawn");
    if (!taskId || context.sourceTaskId !== taskId) {
      const [wake] = runId ? await executor.select({ payload: agentWakeupRequests.payload }).from(runs)
        .innerJoin(agentWakeupRequests, eq(runs.wakeId, agentWakeupRequests.id))
        .where(and(eq(runs.companyId, companyId), eq(runs.id, runId), eq(runs.agentId, agentId),
          eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, agentId),
          eq(agentWakeupRequests.reason, "question_answered"))) : [];
      const checks = wake?.payload.accessVerifications;
      const replies = wake?.payload.requestThreadReplies;
      const assigned = Array.isArray(checks) && checks.some(check => check?.requestId === id &&
        check.threadId === context.threadId && check.handoffId === handoffId);
      const reply = Array.isArray(replies) && replies.some(r => r?.accessRequestId === id && r.threadId === context.threadId &&
        r.attemptId === context.attemptId && r.attemptId === handoffId);
      if (!assigned && !reply)
        throw new NotFoundError("Access request not found");
    }
  }

  async function readyForVerification(tx: Executor, row: repo.AccessRequestRow, handoff: NonNullable<repo.AccessRequestRow["handoff"]>, by: Actor) {
    const updated = await repo.updateAccessRequest(tx, row.id, { handoff: { ...handoff, ready: true } });
    await closeRequestAttemptForSource(tx, row.companyId, accessSource(row.id), "answered", "sign_in_finished");
    await wakeTheAskerWithin(tx, updated!, by);
    return repo.toAccessRequest(updated!);
  }

  async function noteSignedIn(companyId: string, login: SignedInLogin, by: Actor, browser?: { taskId: string; browserId: string }): Promise<AccessRequest[]> {
    const answered: AccessRequest[] = [];
    const held = (await savedLogins(db, companyId)).find((one) => one.id === login.id && one.connectionId === login.connectionId);
    if (!held) return answered;
    for (const row of await repo.listPendingAccessRequests(db, companyId)) {
      if (!loginInScope(held, row.teamId)) continue;
      try {
        if (row.target) {
          if (!browser || by.kind !== "user" || !loginHolds(held) || !held.allowedProfileIds?.includes(held.id)) continue;
          await db.transaction(async (tx) => {
            const current = await repo.lockAccessRequest(tx, companyId, row.id);
            const handoff = current?.handoff;
            if (!current || !handoff?.browser || handoff.ready || handoff.userId !== by.id ||
              handoff.connectionId !== login.connectionId || handoff.identityId !== login.id ||
              handoff.browser.taskId !== browser.taskId || handoff.browser.browserId !== browser.browserId) return;
            await actionContext(tx, current, handoff.attemptId, by.id);
            answered.push(await readyForVerification(tx, current, handoff, by));
          });
        } else if (loginAnswers(login, row)) {
          answered.push(await decideRequest(companyId, row.id, { status: "connected", connectionId: login.connectionId }, by));
        }
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
      }
    }
    return answered;
  }

  /** The person's read of one ask: the ways to connect what it names, and the saved login question. */
  async function withWays(row: repo.AccessRequestRow, logins: readonly SavedLogin[]): Promise<AccessRequest> {
    const request = repo.toAccessRequest(row);
    const available = request.identity
      ? await deps.waysToConnect.waysFor(row.companyId, request.identity, row.teamId).catch((error: unknown) => {
          // An identity the catalogue no longer has lists no ways. The ask still reads as today.
          if (error instanceof NotFoundError) return null;
          throw error;
        })
      : request.kind
        ? await deps.waysToConnect.toolsOfKind(row.companyId, request.kind, null, row.teamId)
        : null;
    const forTarget = (tool: ToolWays) => row.target ? {
      ...tool, connected: false,
      ways: tool.ways.flatMap((way): typeof tool.ways => {
        if (way.kind === "direct" && tool.identity === "elevenlabs" && way.methodKey === "api_key") return [way];
        if (way.kind === "browser" || (way.kind === "aggregator" && way.provider === "composio")) return [way];
        if (way.kind === "connected" && way.through === "composio") return [{ kind: "aggregator", provider: "composio", held: true }];
        return [];
      }),
    } : tool;
    const ways = !available ? null : "tools" in available
      ? { ...available, tools: available.tools.map(forTarget).filter((tool) => tool.ways.length) }
      : forTarget(available);
    const same = row.status === "pending" && !row.handoff?.ready ? savedChoice(row, logins) : null;
    const context = await requestContextForSource(db, row.companyId, accessSource(row.id));
    const open = context?.attemptStatus === "open";
    const connector = row.handoff?.connector;
    const bankSetup = context && row.status === "pending" && row.identity === "hindsight" && row.target?.resourceId
      ? await bankSetupHints(db, row.companyId, context.threadId, row.target.resourceId, context.attemptId) : undefined;
    const bankGrant = bankSetup && open && (await getOpenRequestAttempt(db, context.threadId))?.actions.some(action => action.key === "grant_bank_read");
    return { ...request, ways, ...(bankSetup && { bankSetup }), ...(bankGrant && { bankGrantRequired: true }),
      ...(row.status === "pending" && context && row.verificationBlock?.attemptId === context.attemptId && { verificationBlocked: true }),
      ...(open && context.attemptOutcome === "retry_required" ? { retryRequired: true } : {}),
      ...(receivedReply(row, context) ? { replyReceived: true } : {}),
      ...(row.status === "pending" && connector && !row.handoff?.ready && open && context?.attemptId === row.handoff?.attemptId
        ? { connectorPending: { identity: connector.identity, provider: connector.provider } } : {}),
      sameLogin: same ? { identityId: same.id, name: same.name } : null,
      ...(context ? { requestThreadId: context.threadId, ...(open || checkingAttempt(row, context) ? { expectedAttemptId: context.attemptId } : {}) } : {}) };
  }

  function savedChoice(row: repo.AccessRequestRow, logins: readonly SavedLogin[]) {
    const scoped = logins.filter((login) => loginInScope(login, row.teamId));
    if (row.target) return scoped.find((login) => login.id !== row.identityId && login.allowedProfileIds?.includes(login.id) && loginHolds(login) && loginAnswers(login, { ...row, identityId: null })) ?? null;
    return sameLoginOf(row.origins, scoped);
  }

  async function connectorAction(tx: Executor, companyId: string, userId: string, binding: AccessConnectBinding, identity: string, provider: AggregatorProvider) {
    const row = await repo.lockAccessRequest(tx, companyId, binding.requestId);
    if (!row?.target) throw new NotFoundError("Targeted access request not found");
    await actionContext(tx, row, binding.expectedAttemptId, userId);
    const { ways } = await withWays(row, []);
    const tools = ways ? ("tools" in ways ? ways.tools : [ways]) : [];
    if (!tools.some((tool) => tool.identity === identity && tool.ways.some((way) => way.kind === "aggregator" && way.provider === provider))) {
      throw new ValidationError("Use a connection method offered for this request");
    }
    return row;
  }

  async function noteConnectorConnected(companyId: string, userId: string, result: ConnectorConnectResult, binding?: AccessConnectBinding): Promise<boolean> {
    if (result.status !== "connected" || result.provider !== "composio") return false;
    const connection = await deps.connectorConnect.aggregatorConnection(companyId, result.provider);
    if (!connection) return false;
    const rows = binding
      ? [await repo.findAccessRequest(db, companyId, binding.requestId)]
      : await repo.listPendingAccessRequests(db, companyId);
    let matched = false;
    for (const row of rows) {
      const bound = row?.handoff;
      if (!row || !bound?.connector || bound.userId !== userId || bound.connectionId !== connection.id ||
        bound.connector.identity !== result.identity || (binding && bound.attemptId !== binding.expectedAttemptId)) continue;
      const account = result.accounts.find((entry) => entry.status === "ACTIVE" && entry.alias === bound.connector?.alias);
      if (!account?.id) continue;
      await db.transaction(async (tx) => {
        const current = await repo.lockAccessRequest(tx, companyId, row.id);
        if (!current?.handoff || current.handoff.id !== bound.id || current.status !== "pending") return;
        if (current.handoff.ready) {
          matched = true;
          return;
        }
        try {
          await actionContext(tx, current, bound.attemptId, userId);
        } catch (err) {
          if (err instanceof ConflictError) return;
          throw err;
        }
        await readyForVerification(tx, current, { ...bound, connector: { ...bound.connector!, accountId: account.id } }, { kind: "user", id: userId });
        matched = true;
      });
    }
    return matched;
  }

  const sharedReceipts = createAccessReceiptReuse(deps, async (tx, match, pending, browserRead) => {
    const check = match.lastCheck!;
    if (check.identityId) {
      const login = (await savedLogins(tx, match.companyId)).find(row => row.id === check.identityId);
      if (!login || login.connectionId !== check.connectionId || !login.allowedProfileIds?.includes(login.id) ||
        !loginHolds(login) || !loginInScope(login, match.teamId)) return false;
      if (browserRead && (!check.observedService || !login.origins.some(origin => originOf(origin) === check.observedService) ||
        !browserCheckOrigins(pending).some(origin => originOf(origin) === check.observedService) ||
        await providerOfConnection(tx, pending.companyId, login.connectionId) !== "self_hosted")) return false;
    }
    const bound = match.handoff;
    if (!bound?.connector?.accountId) return true;
    const { accountId, identity, provider } = bound.connector;
    if (accountId !== check.accountId || identity !== check.service || bound.connectionId !== check.connectionId) return false;
    // A provider outage defers this duplicate to its own check without undoing the original verified read.
    try {
      const connection = await deps.connectorConnect.aggregatorConnection(match.companyId, provider);
      if (connection?.id !== check.connectionId) return false;
      const status = await deps.connectorConnect.status(match.companyId, bound.userId, identity, provider);
      return status.accounts.some(account => account.id === accountId && account.status === "ACTIVE");
    } catch {
      return false;
    }
  }, async (tx, row, check, agentId, threadId, attemptId, sourceId) => {
    const by = { kind: "agent" as const, id: agentId };
    await repo.updateAccessRequest(tx, row.id, { lastCheck: { ...check, assignmentId: attemptId } });
    const decided = await repo.decideAccessRequest(tx, row.id, "connected", by, check.connectionId);
    if (row.taskId) await deps.setup.signInDecidedWithin(tx, row.companyId, row.taskId, `Connected ${repo.shownAccount(row)}.`, true, by);
    const original = await findRequestThreadBySource(tx, row.companyId, accessSource(sourceId));
    if (original && decided?.decidedAt) {
      // Keep each original transcript for audit. A later independent message or action
      // makes its own thread visible again. Only the canonical result notifies the owner.
      await tx.insert(requestThreadSources).values({ companyId: row.companyId, threadId: original.id,
        sourceKind: "verified_access_alias", sourceId: `${threadId}:${decided.decidedAt.getTime()}` }).onConflictDoNothing();
    }
    const origin = row.sourceRunId && await findRun(tx, row.companyId, row.sourceRunId);
    if (origin && origin.taskId) await tx.insert(accessRequestDependents).values({ requestId: row.id, taskId: origin.taskId }).onConflictDoNothing();
    await notifyDependents(tx, decided!, by, true);
  });

  return {
    reuseVerifiedAccessWithin: sharedReceipts.reuse,
    classify: classifyAccessRequest(db, sharedReceipts.reuse),
    /**
     * The agent door. An ask to read the web is refused, because no account answers it. One open ask per account:
     * a second pending ask for the same account is the same question twice, and the sentence names the account so the model reads a refusal rather than a constraint violation.
     * One open ask per sign-in site also. The site is the scheme and the host of a sign-in page. An install asks for
     * "Google" on a connect task, and a lead then asks for the same sign-in page under another name. The refusal
     * gives the request that waits and its task, so the agent waits for that request.
     * An ask that a saved login with a session already answers, and that says nothing seen in the browser, is refused
     * before those two. The refusal gives the saved login, and tells the agent to look in the browser and to ask again
     * with what the page showed. An ask that says what the agent saw goes to the boss.
     *
     * On 2026-11-30 a saved Google login closed a request for one YouTube channel that the login could not reach.
     */
    async raise(
      companyId: string,
      input: AskInput,
      by: Actor | null,
      runId: string | null,
    ): Promise<AccessRequest> {
      await requireCompany(companyId);
      input = normalizeNeed(input);
      if (asksToReadTheWeb(input)) throw new ConflictError(WEB_IS_A_TOOL, { account: input.account });
      return db.transaction(async (tx) => {
        await authorizeMutation(tx, by && { ...by, runId: runId ?? undefined }, { companyId, standing: true });
        await lockCompany(tx, companyId);
        const { draft, ...requestInput } = input;
        const taskId = runId ? (await findRun(tx, companyId, runId))?.taskId ?? null : null;
        const author = by?.kind === "agent" ? { companyId, agentId: by.id, taskId } : null;
        if (input.target && (!author?.taskId || !draft)) throw new ValidationError("A target needs a request message from the task asking for access");
        if (input.target && !input.origins.some((url) => /^https?:/i.test(url)) && !input.identity && !input.kind) {
          throw new ValidationError("Name the sign-in page or a supported service for the target");
        }
        if (author && input.draft) {
          const prior = await priorAuthoredRequest(tx, author, input.draft, "access_request", requestInput);
          if (prior?.sourceId) {
            const row = await repo.lockAccessRequest(tx, companyId, prior.sourceId);
            if (!row) throw new ConflictError("The original access request no longer exists");
            return { ...repo.toAccessRequest(row), requestThreadId: prior.threadId };
          }
        }
        const asked = await askedOf(tx, companyId, input.account, { runId });
        const scoped = await repo.listPendingInScope(tx, companyId, asked.scope);
        const [audience] = taskId ? await tx.select({ recipient: mailRecipient }).from(tasks).where(eq(tasks.id, taskId)) : [];
        asked.recipient = audience?.recipient ?? null;
        const typed = declaredAccessNeed(input.identity, input.target);
        if (typed && author) asked.requesterTeamId = (await activeRequestOwner(tx, companyId, author.agentId))?.teamId ?? null;
        if (typed?.requiredAccount?.connectionId) await requireConnection(tx, companyId, typed.requiredAccount.connectionId);
        let existing = typed ? await repo.findPendingAccessNeed(tx, companyId, asked.requesterTeamId ?? null, asked.recipient,
          typed, resourceKey(asked, input)) : undefined;
        if (!typed) {
          for (const row of scoped.filter(row => sameAccount(row, input, asked))) {
            const { recipient } = await audienceOfRequest(tx, row);
            if (recipient === asked.recipient) {
              existing = row;
              break;
            }
          }
        }
        if (existing && author && draft?.threadId) {
          const mapped = await findRequestThreadBySource(tx, companyId, { kind: "access_request", id: existing.id });
          if (mapped?.id === draft.threadId && mapped.ownerAgentId === author.agentId) {
            const pending = await repo.lockAccessRequest(tx, companyId, existing.id);
            if (pending?.status !== "pending" || pending.handoff?.ready || await getOpenRequestAttempt(tx, mapped.id) ||
              (!typed && !isDeepStrictEqual(pending.target, input.target ?? null)) ||
              pending.identity !== (input.identity ?? null) || pending.kind !== (input.kind ?? null) || !isDeepStrictEqual(pending.origins, input.origins)) {
              throw new ConflictError("This access request is already open or names different connection methods");
            }
            const [updated] = await tx.update(accessRequests).set({ purpose: input.purpose, seenInBrowser: input.seenInBrowser ?? null, handoff: null })
              .where(eq(accessRequests.id, pending.id)).returning();
            const request = repo.toAccessRequest(updated!);
            const { threadId } = await publishAuthoredRequest(tx, author, draft, {
              source: { kind: "access_request", id: request.id }, actions: accessRequestActions(request), input: requestInput,
            });
            return { ...request, requestThreadId: threadId };
          }
        }
        if (existing && input.target?.operation && taskId && !draft?.threadId) {
          const link = await existingRequest(tx, existing, taskId);
          await tx.insert(accessRequestDependents).values({ requestId: existing.id, taskId }).onConflictDoNothing();
          return { ...repo.toAccessRequest(existing), ...link };
        }
        if (existing)
          throw new ConflictError(
            `An access request for ${input.account} is already pending`,
            { account: input.account, ...await existingRequest(tx, existing, taskId) },
          );
        const site = originOf(input.origins[0]);
        const reply = !input.target ? await repo.accessReplyOfRun(tx, companyId, runId) : null;
        for (const pending of scoped) {
          if (input.target || pending.target || (pending.identity && input.identity && pending.identity !== input.identity)) continue;
          if ((await audienceOfRequest(tx, pending)).recipient !== asked.recipient) continue;
          if (site && site === originOf(pending.origins[0])) {
            const link = await existingRequest(tx, pending, taskId);
            const task = pending.taskId ? await findTask(tx, companyId, pending.taskId) : null;
            throw new ConflictError(
              `The request "${repo.shownAccount(pending)}" already asks the boss to sign in at ${site}.${task ? ` That request is on the task ${task.identifier}, "${task.title}".` : ""} Use that request for the same account. For a different account, supply its target resource ID.`,
              { account: input.account, ...link, taskId: pending.taskId },
            );
          }
          if (reply && (!site || !pending.origins.length) && reply === await repo.accessReplyOfRun(tx, companyId, pending.sourceRunId)) {
            throw new ConflictError("This reply already led to an access request. For a different account, supply its target resource ID.",
              await existingRequest(tx, pending, taskId));
          }
        }
        const logins = (await savedLogins(tx, companyId)).filter((login) => loginHolds(login) && loginInScope(login, asked.scope));
        const wanted = { identityId: null, origins: input.origins, identity: input.identity ?? null };
        const held = logins.find((login) => loginAnswers(login, wanted));
        if (held && !input.seenInBrowser && !input.target) {
          const connection = await requireConnection(tx, companyId, held.connectionId);
          throw new ConflictError(alreadyConnected(input.account, held, connection.name), { account: input.account, identityId: held.id, connectionId: held.connectionId });
        }
        const request = await insertWithin(tx, companyId, input, by, { runId }, asked, scoped);
        if (input.target?.operation && taskId) {
          await tx.insert(accessRequestDependents).values({ requestId: request.id, taskId }).onConflictDoNothing();
        }
        if (author && taskId && await withdrawBlockQuestion(tx, companyId, taskId, author.agentId)) {
          await deps.governance.recompute(tx, companyId, taskId);
        }
        const authored = author && input.draft ? await publishAuthoredRequest(tx, author, input.draft, {
          source: { kind: "access_request", id: request.id }, actions: accessRequestActions(request), input: requestInput,
        }) : null;
        return authored ? { ...request, requestThreadId: authored.threadId } : request;
      });
    },

    /**
     * P2.5: the same ask, on the caller's transaction, named by the connect task it answers.
     *
     * Picking a solution writes the tasks and these asks on one transaction, so the slot's task and
     * the ask that answers it either both exist or neither does. An account somebody is already waiting on
     * keeps the ask it has: the partial unique index allows one pending ask per account, and a second row for
     * the same account is the same question twice.
     */
    async raiseWithin(
      tx: Executor,
      companyId: string,
      input: AskInput,
      by: Actor | null,
      answers: AnswersOf,
    ): Promise<AccessRequest | null> {
      input = normalizeNeed(input);
      const asked = await askedOf(tx, companyId, input.account, answers);
      await lockCompany(tx, companyId);
      const scoped = await repo.listPendingInScope(tx, companyId, asked.scope);
      if (scoped.some(row => sameAccount(row, input, asked))) return null;
      return insertWithin(tx, companyId, input, by, answers, asked, scoped);
    },

    async acknowledge(companyId: string, id: string, caller: { agentId: string; taskId: string | null; runId: string | null },
      attemptId: string, message: string) {
      return db.transaction(async tx => {
        await authorizeMutation(tx, { kind: "agent", id: caller.agentId, runId: caller.runId ?? undefined }, { companyId, standing: true });
        const row = await repo.lockAccessRequest(tx, companyId, id);
        const context = row && await requestContextForSource(tx, companyId, accessSource(id));
        if (!row || !context) throw new NotFoundError("Access request not found");
        await requireVerifier(tx, context, companyId, id, caller.agentId, caller.taskId, caller.runId, attemptId);
        if (context.attemptId !== attemptId || row.target || row.taskId || row.handoff) {
          throw new ConflictError("This request requires an access decision");
        }
        if (row.informationAnswered) return repo.toAccessRequest(row);
        if (!receivedReply(row, context) || context.attemptOutcome === "recheck_requested") throw new ConflictError("No owner reply to acknowledge");
        const by = { kind: "agent" as const, id: caller.agentId };
        const updated = await repo.updateAccessRequest(tx, id, { status: "declined", informationAnswered: true, decidedAt: new Date(), decidedByKind: by.kind, decidedById: by.id });
        await publishAuthoredRequest(tx, { companyId, agentId: caller.agentId, taskId: caller.taskId }, {
          threadId: context.threadId, subject: context.subject, deliveryKey: attemptId, body: message,
        });
        await notifyDependents(tx, updated!, by, true);
        return repo.toAccessRequest(updated!);
      });
    },

    async dispatchCheck(companyId: string, id: string, caller: { agentId: string; taskId: string | null }) {
      return db.transaction(async tx => {
        await authorizeMutation(tx, { kind: "agent", id: caller.agentId }, { companyId, standing: true });
        await lockCompany(tx, companyId);
        const row = await repo.lockAccessRequest(tx, companyId, id);
        const scope = await browserScopeOfCaller(tx, companyId, caller);
        const thread = await findRequestThreadBySource(tx, companyId, accessSource(id));
        const context = await requestContextForSource(tx, companyId, accessSource(id));
        if (!row || !thread || !context || (row.teamId && row.teamId !== scope) ||
          (thread.teamId && thread.teamId !== scope) || (thread.recipientUserId && thread.sourceTaskId !== caller.taskId)) {
          throw new NotFoundError("Access request not found");
        }
        const owner = await activeRequestOwner(tx, companyId, context.ownerAgentId);
        if (!owner || (thread.teamId && owner.teamId !== thread.teamId)) throw new ConflictError("The responsible agent is unavailable");
        if (row.status !== "pending") return repo.toAccessRequest(row);
        const task = thread.sourceTaskId ? await findTask(tx, companyId, thread.sourceTaskId) : null;
        if (task?.status === "cancelled") throw new ConflictError("The work was withdrawn");
        if (row.verificationBlock?.attemptId === context.attemptId)
          return { ...repo.toAccessRequest(row), verificationBlocked: true };
        if (row.handoff?.ready || context.attemptOutcome === "recheck_requested") return { ...repo.toAccessRequest(row), verifying: true };
        if (context.attemptStatus !== "open" && !receivedReply(row, context)) throw new ConflictError("This request has changed");
        if (context.attemptStatus === "open") await closeRequestAttemptForSource(tx, companyId, accessSource(id), "answered", "recheck_requested");
        const delivery = await deps.wakes.enqueue(tx, {
          companyId, agentId: owner.id, taskId: null, requestedBy: { kind: "agent", id: caller.agentId },
          reason: "question_answered", detail: "access-dispatch:" + context.attemptId,
          payload: { accessVerifications: [{ requestId: id, threadId: thread.id, handoffId: context.attemptId,
            attemptId: context.attemptId, target: row.target, service: row.identity }] },
        });
        if (delivery.kind === "ignored" || (delivery.kind === "refused" && !delivery.wake)) throw new ConflictError("The responsible agent could not start the check");
        return { ...repo.toAccessRequest(row), verifying: true };
      });
    },

    async list(companyId: string, caller: { agentId: string; taskId: string | null }): Promise<AccessRequest[]> {
      await requireCompany(companyId);
      const scope = await browserScopeOfCaller(db, companyId, caller);
      const requests = (await repo.listAccessRequests(db, companyId)).filter(row => !row.teamId || row.teamId === scope);
      const bindings = await deps.secrets.listAgentResourceReads(companyId, caller.agentId);
      const visible = await Promise.all(requests.map(async row => {
        const thread = await findRequestThreadBySource(db, companyId, accessSource(row.id));
        if (thread?.teamId && thread.teamId !== scope) return null;
        const source = thread?.sourceTaskId ?? row.taskId ?? (row.sourceRunId ? (await findRun(db, companyId, row.sourceRunId))?.taskId : null);
        const [task] = source ? await db.select({ recipient: mailRecipient }).from(tasks)
          .where(and(eq(tasks.companyId, companyId), eq(tasks.id, source))) : [];
        if ((thread?.recipientUserId || task?.recipient) && (!source || source !== caller.taskId)) return null;
        const context = row.status === "pending" ? await requestContextForSource(db, companyId, accessSource(row.id)) : undefined;
        const vaultBindings = row.status === "pending" && row.target?.scope !== "account" && row.target?.operation === "read"
          ? bindings.filter(b => b.serviceRef === row.identity && b.resourceId === row.target?.resourceId &&
            matchesRequiredAccount(row.target.requiredAccount, { accountId: b.accountId, connectionId: null }))
            .map(({ bindingId, accountId }) => ({ bindingId, accountId })) : [];
        return { ...repo.toAccessRequest(row), ...(thread ? { requestThreadId: thread.id } : {}), ...(vaultBindings.length && { vaultBindings }),
          ...(context && row.verificationBlock?.attemptId === context.attemptId && { verificationBlocked: true }),
          ...(receivedReply(row, context) ? { replyReceived: true } : {}) };
      }));
      return visible.filter(row => row !== null);
    },

    /** What the inbox and the Chief's desk read: the asks nobody has answered. */
    async pending(companyId: string, userId?: string): Promise<AccessRequest[]> {
      const [rows, logins] = await Promise.all([repo.listPendingAccessRequests(db, companyId), savedLogins(db, companyId)]);
      const requests = await Promise.all(rows.filter((row) => !row.handoff?.ready).map(async (row) =>
        userId && !await visibleTo(db, row, userId) ? null : withWays(row, logins)));
      return requests.filter((row): row is AccessRequest => row !== null && accessRequestAttention(row) === "person");
    },

    /** The operator's read: the asks, and which connection is this company's browser. Null when it has none. */
    async view(companyId: string, userId?: string): Promise<AccessRequestView> {
      await requireCompany(companyId);
      const [items, browser, logins] = await Promise.all([
        repo.listAccessRequests(db, companyId),
        browserConnectionId(companyId),
        savedLogins(db, companyId),
      ]);
      const requests = await Promise.all(items.map(async (row) =>
        userId && !await visibleTo(db, row, userId) ? null : withWays(row, logins)));
      return {
        items: requests.filter((row) => row !== null),
        browserConnectionId: browser,
      };
    },

    /**
     * "Sign in once": a browser, open at the account's own sign-in page, for the Boss to sign in on.
     *
     * This is the whole answer to "connect my YouTube". The Boss signs in as himself, in a browser this instance
     * runs, and the page keeps the session under a saved login the team's browsers reuse. His password goes to the
     * site and nowhere else. No agent sees it, and nothing here reads it back.
     *
     * One call does every step, because each step alone is a page the Boss would have to understand: it opens the
     * company's browser if there is none, finds or makes the saved login for the site, and starts the browser on
     * the source task or a sign-in task in the request’s scope. The answer names the task holding the live view.
     */
    async signIn(
      companyId: string,
      id: string,
      input: AccessRequestSignIn,
      user: { id: string },
    ): Promise<AccessRequestSignInResult> {
      await requireCompany(companyId);
      const row = await repo.findAccessRequest(db, companyId, id);
      if (!row) throw new NotFoundError("Access request not found", { companyId, accessRequestId: id });
      await actionContext(db, row, input.expectedAttemptId, user.id);
      /*
       * The asker names the sign-in pages in `origins`, and the saved login takes all of them. One account often
       * signs in on a second host: a YouTube Studio login is made at accounts.google.com, and a login saved for
       * studio.youtube.com alone would lose the cookies that carry it. An ask that named none needs the Boss to
       * say the site once.
       * A site the person gives comes first, because the browser opens there. A connect task asks for the
       * suggested tool, so the person may give the site of another tool. Then the asked sites belong to the
       * other tool, and only the given site counts.
       */
      const ways = row.target ? (await withWays(row, [])).ways : null;
      const tools = ways ? ("tools" in ways ? ways.tools : [ways]) : [];
      const advertised = tools.flatMap((tool) => tool.ways.flatMap((way) => way.kind === "browser" ? [way.signInUrl] : []));
      const offered = [...new Set([...row.origins, ...advertised].filter((url) => /^https?:/i.test(url)))];
      const requestedUrl = input.url ?? offered[0];
      if (row.target && input.url && !offered.some((url) => new URL(url).href === new URL(input.url!).href)) {
        throw new ValidationError("Use an offered sign-in page");
      }
      const asked = row.origins.flatMap((origin) => originOf(origin) ?? []);
      const given = originOf(requestedUrl);
      const sites = !given
        ? [...new Set(asked)]
        : asked.includes(given) || row.target
          ? [...new Set([given, ...asked])]
          : [given];
      const site = sites[0];
      if (!site)
        throw new ValidationError(
          "Say which page you sign in on: this ask names no site",
          { accessRequestId: id },
        );
      const sourceTaskId = row.taskId ?? (row.sourceRunId ? (await findRun(db, companyId, row.sourceRunId))?.taskId : null);
      const taskId = await deps.browsers.signInTaskForRequest(companyId, user, row.teamId, sourceTaskId ?? null);
      const connectionId =
        (await browserConnectionId(companyId, !!row.target)) ??
        (await deps.connectorDirect.ensureLocalBrowser(companyId));
      // Only the saved logins of the ask's scope: a later install of an entry never signs in on another function's login.
      const ofScope = new Set(
        (
          await db
            .select({ id: browserIdentities.id })
            .from(browserIdentities)
            .where(and(eq(browserIdentities.companyId, companyId), eq(browserIdentities.connectionId, connectionId), row.teamId ? eq(browserIdentities.teamId, row.teamId) : isNull(browserIdentities.teamId)))
        ).map((login) => login.id),
      );
      const identities = (await deps.browsers.listIdentities(companyId, connectionId, row.teamId)).filter((identity) => ofScope.has(identity.id));
      /*
       * The saved login this ask used last time, by id. The overlap search is the fallback for the first visit
       * and for an ask raised before P2.5. A person who changed the sites of that login got a second login on
       * the next visit, because the overlap no longer matched.
       */
      const existing =
        identities.find((identity) => identity.id === (row.target ? row.handoff?.userId === user.id && row.handoff.browser ? row.handoff.identityId : null : row.identityId)) ??
        (row.target ? undefined : identities.find((identity) => loginAnswers(identity, { identityId: null, origins: sites, identity: null })));
      const identity =
        existing ??
        (await deps.browsers.createIdentity(
          companyId,
          connectionId,
          {
            name: repo.shownAccount(row),
            origins: sites,
            checkUrl: row.target ? requestedUrl ?? `${site}/` : `${site}/`,
          },
          row.teamId,
        ));

      const where = await deps.browsers.signIn(
        companyId,
        connectionId,
        identity.id,
        user,
        row.teamId,
        taskId,
      );
      // The native browser can create its own task and cannot run while this request holds a row lock.
      await db.transaction(async (tx) => {
        const current = await repo.lockAccessRequest(tx, companyId, id);
        if (!current) throw new NotFoundError("Access request not found");
        await actionContext(tx, current, input.expectedAttemptId, user.id);
        if (current.handoff?.id !== row.handoff?.id) throw new ConflictError("Another sign-in has started for this request");
        if (row.target && input.expectedAttemptId) {
          await repo.updateAccessRequest(tx, id, { identityId: identity.id, handoff: {
            id: newId(), attemptId: input.expectedAttemptId, userId: user.id, connectionId,
            identityId: identity.id, browser: { taskId: where.taskId, browserId: where.browserId }, ready: false,
          } });
        } else if (current.identityId !== identity.id) {
          await repo.updateAccessRequest(tx, id, { identityId: identity.id });
        }
      });
      return { ...where, connectionId, identityId: identity.id };
    },

    /**
     * The operator's answer, and the sentence that goes with it.
     *
     * `connected` records which connection answered the ask, so a `platform` measurement that was waiting on the
     * account has something to read from. Both answers wake the agent that asked, on the task of the run that asked.
     */
    decide: decideRequest,

    /**
     * The yes to "Use your saved login for this site too?". The saved login takes the asked sites, and the ask
     * closes as connected by the browser connection. One transaction does both.
     */
    async useSavedLogin(companyId: string, id: string, input: AccessRequestUseSavedLogin, by: Actor): Promise<AccessRequest> {
      await requireCompany(companyId);
      return db.transaction(async (tx) => {
        const row = await repo.lockAccessRequest(tx, companyId, id);
        if (!row) throw new NotFoundError("Access request not found", { companyId, accessRequestId: id });
        await actionContext(tx, row, input.expectedAttemptId, by.kind === "user" ? by.id : undefined);
        const login = savedChoice(row, await savedLogins(tx, companyId));
        if (!login || login.id !== input.identityId) throw new ValidationError("Use the saved login the question names", { field: "identityId" });
        if (row.target && input.expectedAttemptId) {
          return readyForVerification(tx, row, {
            id: newId(), attemptId: input.expectedAttemptId, userId: by.id, connectionId: login.connectionId, identityId: login.id, ready: true,
          }, by);
        }
        // The saved login takes only the http and https sites of its own account. A browser holds no more than
        // 12 sites on one login, the same limit as `patchIdentity`.
        const domains = new Set(login.origins.map(accountDomainOf));
        const asked = row.origins.flatMap((origin) => {
          const site = originOf(origin);
          return site && /^https?:/.test(site) && domains.has(accountDomainOf(site)) ? [site] : [];
        });
        const origins = [...new Set([...login.origins, ...asked])];
        if (origins.length > MAX_LOGIN_SITES)
          throw new ValidationError(`${login.name} already holds ${login.origins.length} sites. A saved login holds at most ${MAX_LOGIN_SITES} sites. Remove a site from ${login.name} first.`, { field: "identityId", origins: origins.length });
        await tx.update(browserIdentities).set({ origins, updatedAt: new Date() }).where(and(eq(browserIdentities.id, login.id), eq(browserIdentities.companyId, companyId)));
        const updated = await repo.decideAccessRequest(tx, id, "connected", by, login.connectionId);
        await closeRequestAttemptForSource(tx, companyId, { kind: "access_request", id }, "accepted", "connected");
        if (row.taskId) await deps.setup.signInDecidedWithin(tx, companyId, row.taskId, `Connected ${repo.shownAccount(row)}.`, true, by);
        await wakeTheAskerWithin(tx, row, by);
        await notifyDependents(tx, updated!, by);
        return repo.toAccessRequest(updated!);
      });
    },

    noteSignedIn,
    noteConnectorConnected,

    async noteDirectConnection(tx: Executor, companyId: string, userId: string, binding: AccessConnectBinding,
      identity: string, method: string, connectionId: string, accountVerified: boolean) {
      const row = await repo.lockAccessRequest(tx, companyId, binding.requestId);
      if (!row) throw new NotFoundError("Access request not found");
      if (row.handoff?.ready && row.handoff.connectionId === connectionId && row.handoff.attemptId === binding.expectedAttemptId &&
          row.handoff.userId === userId && row.handoff.registeredService === identity && await visibleTo(tx, row, userId)) return true;
      await actionContext(tx, row, binding.expectedAttemptId, userId);
      const { ways } = await withWays(row, []);
      const tools = ways ? ("tools" in ways ? ways.tools : [ways]) : [];
      if (!tools.some(tool => tool.identity === identity && tool.ways.some(way => way.kind === "direct" && way.methodKey === method)))
        throw new ValidationError("Use a direct connection offered for this request");
      const by = { kind: "user" as const, id: userId };
      if (row.target) {
        await readyForVerification(tx, row, { id: newId(), attemptId: binding.expectedAttemptId, connectionId, userId,
          ready: true, registeredService: identity }, by);
      } else if (accountVerified) {
        await decideRequest(companyId, row.id, { status: "connected", expectedAttemptId: binding.expectedAttemptId, connectionId }, by, tx);
      } else {
        return false;
      }
      return true;
    },

    async noteCustomConnection(companyId: string, userId: string, binding: AccessConnectBinding, connectionId: string, executor?: Executor) {
      const handoff = async (tx: Executor) => {
        await lockCompany(tx, companyId);
        const row = await repo.lockAccessRequest(tx, companyId, binding.requestId);
        if (!row || row.status !== "pending" || !await visibleTo(tx, row, userId)) return false;
        const context = await requestContextForSource(tx, companyId, accessSource(row.id));
        if (!context || context.attemptId !== binding.expectedAttemptId) return false;
        if (row.handoff?.ready && row.handoff.attemptId === binding.expectedAttemptId) {
          return row.handoff.connectionId === connectionId && row.handoff.userId === userId;
        }
        if (!receivedReply(row, context) && !(await getOpenRequestAttempt(tx, context.threadId))) return false;
        const connection = await requireConnection(tx, companyId, connectionId);
        if (!connection.enabled) return false;
        await readyForVerification(tx, row, { id: newId(), attemptId: binding.expectedAttemptId,
          connectionId, userId, ready: true, ...(row.identity && { registeredService: row.identity }) }, { kind: "user", id: userId });
        return true;
      };
      return executor ? handoff(executor) : db.transaction(handoff);
    },

    async checkConnectorAction(companyId: string, userId: string, binding: AccessConnectBinding, identity: string, provider: AggregatorProvider) {
      await db.transaction((tx) => connectorAction(tx, companyId, userId, binding, identity, provider));
    },

    async beginConnector(companyId: string, userId: string, binding: AccessConnectBinding, identity: string, provider: AggregatorProvider): Promise<ConnectorConnectResult> {
      const row = await db.transaction((tx) => connectorAction(tx, companyId, userId, binding, identity, provider));
      const connection = await deps.connectorConnect.aggregatorConnection(companyId, provider);
      if (!connection || provider !== "composio") throw new ConflictError("Set up Composio before connecting the account");
      const id = newId();
      const alias = `access-${id}`;
      const result = await deps.connectorConnect.connect(companyId, userId, identity, provider, { another: true, alias });
      if (result.status !== "not_connected") {
        await db.transaction(async (tx) => {
          const current = await connectorAction(tx, companyId, userId, binding, identity, provider);
          if (current.handoff?.id !== row.handoff?.id) throw new ConflictError("Another sign-in has started for this request");
          await repo.updateAccessRequest(tx, row.id, { handoff: {
            id, attemptId: binding.expectedAttemptId, userId, connectionId: connection.id,
            connector: { identity, provider, alias }, ready: false,
          } });
        });
      }
      if (result.status === "connected" && !await noteConnectorConnected(companyId, userId, result, binding)) {
        return { ...result, status: "not_connected", messageCode: "not_connected", accounts: result.accounts.filter((account) => account.alias === alias) };
      }
      return result;
    },

    async checkConnector(companyId: string, userId: string, binding: AccessConnectBinding, identity: string, provider: AggregatorProvider) {
      const row = await repo.findAccessRequest(db, companyId, binding.requestId);
      const handoff = row?.handoff;
      if (!handoff || handoff.attemptId !== binding.expectedAttemptId || handoff.userId !== userId ||
        handoff.connector?.provider !== provider || handoff.connector.identity !== identity) return false;
      if (handoff.ready || row.status === "connected") return true;
      return noteConnectorConnected(companyId, userId, await deps.connectorConnect.status(companyId, userId, identity, provider), binding);
    },

    async recheck(companyId: string, id: string, userId: string, input: RecheckAccessResource) {
      const row = await repo.findAccessRequest(db, companyId, id);
      if (!row?.target || !row.lastCheck) throw new NotFoundError("Resource check not found");
      await actionContext(db, row, input.expectedAttemptId, userId);
      const check = row.lastCheck;
      if (!check.connectionId) throw new ConflictError("This receipt has no sign-in connection");
      const selectedResource = check.resources?.find(resource => resource.resourceId === input.resourceId);
      if (input.resourceId && !selectedResource) throw new ValidationError("Select a resource returned by the last check");
      const handoff: NonNullable<typeof row.handoff> = {
        id: newId(), userId, connectionId: check.connectionId, attemptId: input.expectedAttemptId, ready: true,
        ...(selectedResource ? { selectedResource } : {}),
        ...(check.registeredService && { registeredService: check.registeredService }),
      };
      if (check.service && check.accountId && (check.provider === "composio" || await applicationKeyOf(db, companyId, check.connectionId) === "composio")) {
        const connection = await deps.connectorConnect.aggregatorConnection(companyId, "composio");
        if (connection?.id !== check.connectionId) throw new ConflictError("The checked connection has changed");
        const status = await deps.connectorConnect.status(companyId, userId, check.service, "composio");
        const account = status.accounts.find(account => account.id === check.accountId && account.status === "ACTIVE");
        if (!account) throw new ConflictError("The checked account is no longer authorized");
        handoff.connector = { identity: check.service, provider: "composio", accountId: account.id, alias: account.alias ?? "" };
      } else if (check.identityId) {
        handoff.identityId = check.identityId;
      } else {
        const [direct] = await db.select({ enabled: toolConnections.enabled }).from(toolConnections)
          .where(and(eq(toolConnections.id, check.connectionId), eq(toolConnections.companyId, companyId)));
        if (!direct?.enabled) throw new ConflictError("The checked connection is no longer enabled");
      }
      return db.transaction(async tx => {
        const current = await repo.lockAccessRequest(tx, companyId, id);
        if (!current || current.lastCheck?.checkedAt !== check.checkedAt || current.handoff?.id !== row.handoff?.id) throw new ConflictError("The resource check has changed");
        await actionContext(tx, current, input.expectedAttemptId, userId);
        if (handoff.identityId) {
          const login = (await savedLogins(tx, companyId)).find(login => login.id === handoff.identityId &&
            login.connectionId === check.connectionId && login.allowedProfileIds?.includes(login.id) && loginInScope(login, current.teamId) && loginHolds(login));
          if (!login) throw new ConflictError("The checked browser login is no longer available");
        }
        return readyForVerification(tx, current, handoff, { kind: "user", id: userId });
      });
    },

    async verify(companyId: string, id: string, agentId: string, taskId: string | null, input: AccessRequestVerification, runId?: string | null) {
      return db.transaction(async (tx) => {
        await authorizeMutation(tx, { kind: "agent", id: agentId, runId: runId ?? undefined }, { companyId, standing: true });
        await lockCompany(tx, companyId, "no key update");
        const row = await repo.lockAccessRequest(tx, companyId, id);
        const context = row && await requestContextForSource(tx, companyId, accessSource(id));
        if (!row?.target || !context) throw new NotFoundError("Access request not found");
        await requireVerifier(tx, context, companyId, id, agentId, taskId, runId, input.handoffId);
        const assignment = row.handoff;
        const replyAssignment = !assignment && context.attemptId === input.handoffId && receivedReply(row, context);
        if (row.status === "connected" && row.lastCheck?.assignmentId === input.handoffId && input.status === "verified" &&
          row.lastCheck?.status === "verified" && row.lastCheck.observationRef &&
          (!input.observationRef || input.observationRef === row.lastCheck.observationRef) && input.observed === row.lastCheck.observed) {
          return { ...repo.toAccessRequest(row), requestThreadId: context.threadId };
        }
        if (row.status !== "pending" || (!replyAssignment && (!assignment?.ready || assignment.id !== input.handoffId ||
          assignment.attemptId !== context.attemptId)) || await getOpenRequestAttempt(tx, context.threadId)) {
          throw new ConflictError("There is no matching sign-in to verify");
        }
        if (input.status === "verified" && row.target.operation && row.target.operation !== input.operation) {
          throw new ValidationError("Verify the operation the request requires");
        }
        const scope = row.target.scope ?? "resource";
        const requiredAccount = row.target.requiredAccount;
        const denied = input.status === "mismatch";
        if (denied && (!input.observationRef || !row.target.operation || input.observed !== row.target.resourceId ||
          (!assignment && !requiredAccount))) throw new ConflictError("An owner action requires a scoped denial from the requested access path");
        if (scope === "resource" && input.observed !== row.target.resourceId) {
          throw new ValidationError("Report whether the observed resource matches the requested resource");
        }
        const currentReply = receivedReply(row, context);
        // A reported credential is a hint. A completed sign-in is a specific handoff to verify.
        const allowAlternative = currentReply && !!row.identity && !!row.target.operation && !!(input.observationRef || input.source);
        const bound = allowAlternative && !denied ? null : assignment;
        if ((input.source === "vault") !== !!input.bindingId) throw new ValidationError("Name the approved binding for a vault read");
        if (input.source && (scope !== "resource" || !currentReply || input.status !== "verified" || input.observationRef ||
          row.target.operation !== "read" || input.operation !== "read" || !row.identity))
          throw new ConflictError("This request needs a different resource check");
        const suppliedBank = row.identity === "hindsight"
          ? await bankSetupHints(tx, companyId, context.threadId, row.target.resourceId, context.attemptId) : undefined;
        const expectedOrigin = suppliedBank?.endpoint ?? row.target.serviceOrigin;
        let observation;
        if (input.source === "vault" && input.bindingId && row.identity) {
          observation = await readAgentVaultResource(tx, deps, { companyId, agentId, runId, taskId, teamId: row.teamId,
            service: row.identity, resourceId: row.target.resourceId, bindingId: input.bindingId, requiredAccount, serviceOrigin: expectedOrigin });
        } else if (input.source === "team_memory") {
          if (requiredAccount || row.identity !== "hindsight") throw new ConflictError("This request needs a different resource check");
          observation = await readAssignedTeamBank(tx, deps, { companyId, agentId, runId, taskId, teamId: row.teamId, resourceId: row.target.resourceId, serviceOrigin: expectedOrigin });
        } else if (input.status === "verified" || input.observationRef) {
          observation = await observationForCheck(tx, {
            companyId, agentId, runId, attemptId: context.attemptId, observationRef: input.observationRef,
            connectionId: bound?.connectionId, identityId: bound?.identityId, accountId: bound?.connector?.accountId,
            scope, requiredAccount, denied, registeredService: bound?.registeredService, origins: browserCheckOrigins(row), service: row.identity,
            operation: row.target.operation ?? input.operation ?? "read", resourceId: input.observed,
          });
        }
        let serviceOrigin: string | undefined;
        if (observation && (row.identity === "hindsight" || expectedOrigin)) {
          if ("serviceOrigin" in observation) serviceOrigin = observation.serviceOrigin;
          else if (observation.connectionId) {
            const connection = await requireConnection(tx, companyId, observation.connectionId);
            if (observation.proof.identityId && observation.invocation.toolName.endsWith("__browser_read") &&
              await providerOfConnection(tx, companyId, connection.id) === "self_hosted") serviceOrigin = URL.parse(observation.proof.service)?.origin;
            else if (typeof connection.config.url === "string") serviceOrigin = URL.parse(connection.config.url)?.origin;
          }
          if (expectedOrigin && serviceOrigin !== expectedOrigin) throw new ConflictError("Check the requested resource on the server supplied by its owner");
        }
        const sameConnection = !!assignment && !!observation && observation.connectionId === assignment.connectionId;
        const handoff = bound ?? {
          id: input.handoffId, connectionId: observation?.connectionId ?? null, identityId: observation?.proof.identityId,
          connector: sameConnection && assignment.connector && observation?.proof.accountId
            ? { ...assignment.connector, accountId: observation.proof.accountId } : undefined,
        };
        if (input.status === "verified" && handoff.connector && assignment) {
          const { provider, identity, accountId } = handoff.connector;
          const connection = await deps.connectorConnect.aggregatorConnection(companyId, provider);
          if (connection?.id !== handoff.connectionId) throw new ConflictError("The checked connection has changed");
          const status = await deps.connectorConnect.status(companyId, assignment.userId, identity, provider);
          if (!status.accounts.some(account => account.id === accountId && account.status === "ACTIVE"))
            throw new ConflictError("The checked account is no longer authorized");
        }
        if (!bound && input.status === "verified" && !row.identity) {
          throw new ConflictError("Check the declared service using an authorized account");
        }
        const observedService = observation?.proof.service;
        const nativeBrowserRead = !!observation?.connectionId && !!observation.proof.identityId &&
          browserCheckOrigins(row).some(origin => URL.parse(origin)?.origin === observation.proof.service) &&
          observation.invocation.toolName.endsWith("__browser_read") &&
          await providerOfConnection(tx, companyId, observation.connectionId) === "self_hosted";
        if (!input.source && observation && !await deps.toolInvocations.canUseObservation({
          companyId, agentId, taskId: context.sourceTaskId, runId: runId ?? null, invocationId: observation.invocation.id, unboundService: bound || sameConnection || nativeBrowserRead ? null : row.identity,
          verifiedProviderAccount: !!handoff.connector,
        }, tx)) throw new ConflictError("The tool or credential used for this check is no longer authorized");
        const denial = observation && "denial" in observation.proof ? observation.proof.denial : undefined;
        const denialEvidence = denial === "reauthorization_required" ? "The service requires this account to sign in again." : "The service denied the requested permission for this resource.";
        const evidence = denied ? denialEvidence : observation ? `The ${observation.invocation.toolName} call demonstrated ${observation.proof.operation} access.` : input.evidence;
        const by: Actor = { kind: "agent", id: agentId };
        await repo.updateAccessRequest(tx, id, { lastCheck: {
          ...(input.operation ? { operation: input.operation } : {}),
          checkedAt: (observation?.checkedAt ?? new Date()).toISOString(), status: input.status, observed: input.observed, evidence,
          ...(bound?.registeredService && { registeredService: bound.registeredService }), ...(serviceOrigin && { serviceOrigin }),
          ...(observation && { assignmentId: input.handoffId, operation: observation.proof.operation, observationRef: observation.invocation.id,
            scope: "scope" in observation.proof ? observation.proof.scope ?? "resource" : "resource",
            service: bound?.registeredService ?? (nativeBrowserRead ? row.identity ?? observation.proof.service : observation.proof.service),
            ...((bound?.registeredService || nativeBrowserRead) && { observedService: observation.proof.service }),
            ...("bindingVersion" in observation && { bindingId: observation.bindingId, bindingVersion: observation.bindingVersion }),
            ...(observation.proof.accountId && { accountId: observation.proof.accountId }),
            ...(observation.proof.identityId && { identityId: observation.proof.identityId }) }),
          connectionId: handoff.connectionId,
          ...(handoff.identityId ? { identityId: handoff.identityId } : {}),
          ...(handoff.connector ? { service: handoff.connector.identity, provider: "composio", accountId: handoff.connector.accountId } : {}),
          ...(input.resources ? { resources: input.resources } : {}),
        } });
        if (input.status === "verified") {
          if (handoff.connectionId) {
            const [connection] = await tx.select({ enabled: toolConnections.enabled }).from(toolConnections)
              .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, handoff.connectionId)));
            if (!connection?.enabled) throw new ConflictError("The sign-in connection is no longer enabled");
          }
          if (handoff.identityId) {
            const login = (await savedLogins(tx, companyId)).find((one) => one.id === handoff.identityId && one.connectionId === handoff.connectionId);
            if (!login || !login.allowedProfileIds?.includes(login.id) || !loginHolds(login) || !loginInScope(login, row.teamId) ||
              (nativeBrowserRead && !login.origins.some(origin => originOf(origin) === observedService))) {
              throw new ConflictError("The saved sign-in is no longer available");
            }
          }
          const updated = await repo.decideAccessRequest(tx, id, "connected", by, handoff.connectionId);
          if (row.taskId) await deps.setup.signInDecidedWithin(tx, companyId, row.taskId, `Connected ${repo.shownAccount(row)}.`, true, by);
          await publishAuthoredRequest(tx, { companyId, agentId, taskId }, {
            threadId: context.threadId, deliveryKey: handoff.id, subject: context.subject,
            body: `I verified access to ${row.target.name} (${input.observed}). ${evidence}`,
          });
          await notifyDependents(tx, updated!, by, true);
          await sharedReceipts.share(tx, updated!);
          return { ...repo.toAccessRequest(updated!), requestThreadId: context.threadId };
        }
        const observed = denialEvidence;
        const updated = await repo.updateAccessRequest(tx, id, { handoff: null, identityId: handoff.identityId ?? null, seenInBrowser: observed.slice(0, 600) });
        const request = repo.toAccessRequest(updated!);
        await publishAuthoredRequest(tx, { companyId, agentId, taskId }, {
          threadId: context.threadId, deliveryKey: handoff.id, subject: context.subject,
          body: `${observed} ${denial === "reauthorization_required" ? "Reconnect the requested account" : "Grant the requested account access"} to ${row.target.name} (${row.target.resourceId}).`,
        }, { source: accessSource(id), actions: accessRequestActions(request), input });
        return { ...request, requestThreadId: context.threadId };
      });
    },

  };

  async function decideRequest(
    companyId: string,
    id: string,
    input: AccessRequestDecide,
    by: Actor,
    executor: Executor = db,
  ): Promise<AccessRequest> {
    await requireCompany(companyId);
    return executor.transaction(async (tx) => {
      const row = await repo.lockAccessRequest(tx, companyId, id);
      if (!row)
        throw new NotFoundError("Access request not found", {
          companyId,
          accessRequestId: id,
        });
      if (row.status !== "pending")
        throw new ConflictError(`This ask was already ${row.status}`, {
          status: row.status,
        });
      const context = await actionContext(tx, row, input.expectedAttemptId, by.kind === "user" ? by.id : undefined, input.status === "declined");
      if (row.target && input.status === "connected") throw new ConflictError("The requesting agent must verify the target");
      const connection =
        input.status === "connected" && input.connectionId
          ? await requireConnection(tx, companyId, input.connectionId)
          : null;
      const updated = await repo.decideAccessRequest(tx, id, input.status, by, connection?.id ?? null);
      await closeRequestAttemptForSource(tx, companyId, { kind: "access_request", id }, input.status === "connected" ? "accepted" : "refused", input.status);
      /*
       * The connect task the ask names closes with the answer, on this transaction.
       *
       * Both answers close it. A connection closes it because the account is connected. A decline closes it
       * because the team carries on without the account, and the function starts when nothing is owed. A task
       * somebody closed by hand is left as it is.
       */
      const resolution = input.status === "connected" ? `Connected ${repo.shownAccount(row)}.` : skippedResolution(`${repo.shownAccount(row)} is not connected.`);
      if (row.taskId) await deps.setup.signInDecidedWithin(tx, companyId, row.taskId, resolution, input.status === "connected", by);
      if (context && input.status === "declined" && checkingAttempt(row, context)) {
        await appendRequestMessage(tx, companyId, context.threadId, {
          deliveryKey: newId(), sender: { kind: "system", id: null, team: null, role: "System" },
          body: `Access request declined.${input.note ? " " + input.note : ""}`,
        });
        await wakeTheAskerWithin(tx, updated!, by, true);
      } else {
        await wakeTheAskerWithin(tx, row, by);
      }
      await notifyDependents(tx, updated!, by);
      if (input.status === "declined" && context && row.teamId) {
        const siblings = await tx.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId),
          eq(accessRequests.teamId, row.teamId), eq(accessRequests.status, "pending"),
          sql`${accessRequests.verificationBlock}->>'ownerGrantAttemptId' = ${context.attemptId}`)).orderBy(accessRequests.id).for("update");
        for (const sibling of siblings) {
          const assignment = await requestContextForSource(tx, companyId, accessSource(sibling.id));
          if (assignment?.attemptStatus !== "answered" || assignment.attemptId !== sibling.verificationBlock?.attemptId) continue;
          const declined = await repo.decideAccessRequest(tx, sibling.id, "declined", by, null);
          if (sibling.taskId) await deps.setup.signInDecidedWithin(tx, companyId, sibling.taskId, resolution, false, by);
          await wakeTheAskerWithin(tx, declined!, by, true);
          await notifyDependents(tx, declined!, by);
        }
      }
      return repo.toAccessRequest(updated!);
    });
  }

  async function notifyDependents(tx: Executor, row: repo.AccessRequestRow, by: Actor, includeOrigin = false) {
    const waiting = tx.select({ id: accessRequestDependents.taskId }).from(accessRequestDependents)
      .where(eq(accessRequestDependents.requestId, row.id));
    const dependents = await tx.select({ task: tasks }).from(tasks).where(and(eq(tasks.companyId, row.companyId),
      or(inArray(tasks.id, waiting), sql`${tasks.requiredSource}->>'requestId' = ${row.id}`)));
    const origin = row.sourceRunId ? await findRun(tx, row.companyId, row.sourceRunId) : null;
    for (const { task } of dependents) {
      if ((!includeOrigin && task.id === origin?.taskId) || task.assigneeKind !== "agent" || !task.assigneeId ||
        task.status === "done" || task.status === "cancelled") continue;
      await deps.wakes.enqueue(tx, { companyId: row.companyId, agentId: task.assigneeId, taskId: task.id,
        reason: "question_answered", detail: `access-decision:${row.lastCheck?.observationRef ?? row.id}:${task.id}`, requestedBy: by,
        payload: { accessRequestId: row.id, accessStatus: row.status } });
    }
  }

  /**
   * The answer wakes the agent that asked, on the task of the run that asked. The run there reads the answer under
   * "What the boss answered". A closed task wakes nobody, and so does a request that no run on a task made.
   *
   * On 2026-11-30 a lead asked for YouTube from its task. A saved login answered the request, and the lead was not told.
   */
  async function wakeTheAskerWithin(tx: Executor, row: repo.AccessRequestRow, by: Actor, withdrawn = false): Promise<void> {
    const requestThread = await requestContextForSource(tx, row.companyId, { kind: "access_request", id: row.id });
    const agentId = requestThread?.ownerAgentId ?? (row.requestedByKind === "agent" ? row.requestedById : null);
    if (!agentId) return;
    const run = row.sourceRunId ? await findRun(tx, row.companyId, row.sourceRunId) : null;
    const task = run?.taskId ? await findTask(tx, row.companyId, run.taskId) : null;
    if ((!task || task.status === "done" || task.status === "cancelled") && !requestThread) return;
    const taskContext = task?.assigneeKind === "agent" && task.assigneeId === agentId && task.status !== "done" && task.status !== "cancelled"
      ? task.id : null;
    await deps.wakes.enqueue(tx, {
      companyId: row.companyId,
      agentId,
      taskId: taskContext,
      reason: "question_answered",
      detail: withdrawn ? `access-decision:${row.id}:declined` : `access-request:${row.id}${row.handoff?.ready ? `:${row.handoff.id}` : ""}`,
      requestedBy: by,
      payload: {
        accessRequestId: row.id,
        ...(withdrawn ? { accessStatus: "declined" } : {}),
        ...(!withdrawn && row.handoff?.ready ? { accessVerifications: [{
          requestId: row.id,
          threadId: requestThread?.threadId,
          handoffId: row.handoff.id, target: row.target, ...(row.handoff.selectedResource ? { selectedResource: row.handoff.selectedResource } : {}), connectionId: row.handoff.connectionId,
          ...(row.handoff.identityId ? { identityId: row.handoff.identityId } : {}),
          ...(row.handoff.connector ? { connector: row.handoff.connector } : {}),
        }] } : {}),
        ...(requestThread ? { requestThread } : {}),
      },
    });
  }
}

export type AccessRequestService = ReturnType<
  typeof createAccessRequestService
>;
