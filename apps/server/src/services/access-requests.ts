import { and, eq } from "drizzle-orm";
import {
  browserIdentities,
  newId,
  toolConnections,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import {
  LOCAL_BROWSER_IDENTITY,
  LOCAL_BROWSER_METHOD,
  skippedResolution,
  type AccessRequest,
  type AccessRequestCreate,
  type AccessRequestDecide,
  type AccessRequestSignIn,
  type AccessRequestSignInResult,
  type AccessRequestView,
  type AccessRequestUseSavedLogin,
  type Actor,
} from "@hindsight-os/shared";
import type { AdapterRegistry } from "../adapters/registry";
import { actorPair } from "../db/actors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import * as repo from "../repos/access-requests";
import { lockAgent, updateAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import type { BrowserService } from "./browsers";
import { providerOf } from "./browsers";
import type { ConnectorDirectService } from "./connector-direct";
import type { SetupService } from "./setup";
import type { TaskService } from "./tasks";
import type { WaysToConnectService } from "./ways-to-connect";

/** What an ask answers: the connect task the install made, or nothing for an ask an agent raised. */
export interface AnswersOf {
  taskId?: string | null;
}

export interface AccessRequestDeps {
  db: Database;
  /** The Chief's conversation task, which is where a decision is said back to her. Null for a company with no Chief. */
  /** `addCommentInTx`, so the decision and the sentence about it land together or not at all. */
  tasks: Pick<TaskService, "addCommentInTx">;
  /** Opens the company's browser when it has none, by the same call the catalogue card makes. */
  connectorDirect: Pick<ConnectorDirectService, "connect">;
  /** Which harnesses this instance can run, so the web switch is only written where the adapter has one. */
  registry: AdapterRegistry;
  /** The saved logins, and the live browser a person signs in with. */
  browsers: Pick<
    BrowserService,
    "listIdentities" | "createIdentity" | "signIn"
  >;
  /** Part 3: the connect task an ask names closes with the answer, and the function may start. */
  setup: Pick<SetupService, "signInDecidedWithin">;
  /** The ways to connect the tool an ask names, or the tools of its kind. */
  waysToConnect: Pick<WaysToConnectService, "waysFor" | "toolsOfKind">;
}

/** An ask as a caller writes it. A solution's ask names no tool and no kind. */
type AskInput = Omit<AccessRequestCreate, "identity" | "kind"> & Partial<Pick<AccessRequestCreate, "identity" | "kind">>;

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

type SavedLogin = { id: string; name: string; connectionId: string; origins: string[] };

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
 * A decision is said back on the Chief's conversation as an operator comment, which wakes her `commented` like
 * anything else the Boss says. She asked in words; she is answered in words, and the thread stays the record.
 */
export function createAccessRequestService(deps: AccessRequestDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId)))
      throw new NotFoundError("Company not found", { companyId });
  }

  /** The company's browser connection, by the same predicate the browser service uses — never a second copy of the two URLs. */
  async function browserConnectionId(
    companyId: string,
  ): Promise<string | null> {
    const rows = await db
      .select({ id: toolConnections.id, config: toolConnections.config })
      .from(toolConnections)
      .where(eq(toolConnections.companyId, companyId));
    return rows.find((row) => providerOf(row) !== null)?.id ?? null;
  }

  async function requireConnection(
    executor: Executor,
    companyId: string,
    connectionId: string,
  ): Promise<{ id: string; name: string }> {
    const [row] = await executor
      .select({ id: toolConnections.id, name: toolConnections.name })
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

  /** A URL cut down to its origin, which is what a saved login is matched on. Null for anything that is not a URL. */
  function originOf(url: string | null | undefined): string | null {
    if (!url) return null;
    try {
      return new URL(url).origin;
    } catch {
      return null;
    }
  }

  /** One ask, written. The agent door and the solution both use this, so the row is shaped in one place. */
  async function insertWithin(
    executor: Executor,
    companyId: string,
    input: AskInput,
    by: Actor | null,
    answers: AnswersOf,
  ): Promise<AccessRequest> {
    const requester = actorPair(by);
    const row = await repo.insertAccessRequest(executor, {
      id: newId(),
      companyId,
      account: input.account,
      purpose: input.purpose,
      origins: input.origins,
      identity: input.identity ?? null,
      kind: input.kind ?? null,
      requestedByKind: requester.kind,
      requestedById: requester.id,
      status: "pending",
      taskId: answers.taskId ?? null,
    });
    return repo.toAccessRequest(row);
  }

  /** The company has no browser yet, so open one: the same connection the catalogue's own card makes. */
  async function openBrowser(companyId: string): Promise<string> {
    await deps.connectorDirect.connect(companyId, LOCAL_BROWSER_IDENTITY, {
      method: LOCAL_BROWSER_METHOD,
      values: {},
    });
    const made = await browserConnectionId(companyId);
    if (!made)
      throw new ConflictError("The browser did not open", { companyId });
    return made;
  }

  async function savedLogins(executor: Executor, companyId: string): Promise<SavedLogin[]> {
    return executor
      .select({ id: browserIdentities.id, name: browserIdentities.name, connectionId: browserIdentities.connectionId, origins: browserIdentities.origins })
      .from(browserIdentities)
      .where(eq(browserIdentities.companyId, companyId));
  }

  /** The person's read of one ask: the ways to connect what it names, and the saved login question. */
  async function withWays(row: repo.AccessRequestRow, logins: readonly SavedLogin[]): Promise<AccessRequest> {
    const request = repo.toAccessRequest(row);
    const ways = request.identity
      ? await deps.waysToConnect.waysFor(row.companyId, request.identity).catch((error: unknown) => {
          // An identity the catalogue no longer has lists no ways. The ask still reads as today.
          if (error instanceof NotFoundError) return null;
          throw error;
        })
      : request.kind
        ? await deps.waysToConnect.toolsOfKind(row.companyId, request.kind, null)
        : null;
    const same = row.status === "pending" ? sameLoginOf(row.origins, logins) : null;
    return { ...request, ways, sameLogin: same ? { identityId: same.id, name: same.name } : null };
  }

  return {
    /**
     * The agent door. One open ask per account: a second pending ask for the same account is the same question
     * twice, and the sentence names the account so the model reads a refusal rather than a constraint violation.
     */
    async raise(
      companyId: string,
      input: AskInput,
      by: Actor | null,
    ): Promise<AccessRequest> {
      await requireCompany(companyId);
      const existing = await repo.findPendingByAccount(
        db,
        companyId,
        input.account,
      );
      if (existing)
        throw new ConflictError(
          `You have already asked for ${input.account} and nobody has answered yet`,
          { account: input.account, accessRequestId: existing.id },
        );
      return insertWithin(db, companyId, input, by, {});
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
      if (await repo.findPendingByAccount(tx, companyId, input.account)) return null;
      return insertWithin(tx, companyId, input, by, answers);
    },

    /** Everything this company has asked for and where each stands, oldest first. */
    async list(companyId: string): Promise<AccessRequest[]> {
      await requireCompany(companyId);
      return (await repo.listAccessRequests(db, companyId)).map(
        repo.toAccessRequest,
      );
    },

    /** What the inbox and the Chief's desk read: the asks nobody has answered. */
    async pending(companyId: string): Promise<AccessRequest[]> {
      return (await repo.listPendingAccessRequests(db, companyId)).map(
        repo.toAccessRequest,
      );
    },

    /** The operator's read: the asks, and which connection is this company's browser. Null when it has none. */
    async view(companyId: string): Promise<AccessRequestView> {
      await requireCompany(companyId);
      const [items, browser, logins] = await Promise.all([
        repo.listAccessRequests(db, companyId),
        browserConnectionId(companyId),
        savedLogins(db, companyId),
      ]);
      return {
        items: await Promise.all(items.map((row) => withWays(row, logins))),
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
     * the company's sign-in task. The answer says which task, so the web can go straight to the live view.
     */
    async signIn(
      companyId: string,
      id: string,
      input: AccessRequestSignIn,
      user: { id: string },
    ): Promise<AccessRequestSignInResult> {
      await requireCompany(companyId);
      const row = await repo.findAccessRequest(db, companyId, id);
      if (!row)
        throw new NotFoundError("Access request not found", {
          companyId,
          accessRequestId: id,
        });
      if (row.status !== "pending")
        throw new ConflictError(`This ask was already ${row.status}`, {
          status: row.status,
        });
      /*
       * The asker names the sign-in pages in `origins`, and the saved login takes all of them. One account often
       * signs in on a second host: a YouTube Studio login is made at accounts.google.com, and a login saved for
       * studio.youtube.com alone would lose the cookies that carry it. An ask that named none needs the Boss to
       * say the site once.
       * A site the person gives comes first, because the browser opens there. A connect task asks for the
       * suggested tool, so the person may give the site of another tool. Then the asked sites belong to the
       * other tool, and only the given site counts.
       */
      const asked = row.origins.flatMap((origin) => originOf(origin) ?? []);
      const given = input.url ? originOf(input.url) : null;
      const sites = !given
        ? [...new Set(asked)]
        : asked.includes(given)
          ? [...new Set([given, ...asked])]
          : [given];
      const site = sites[0];
      if (!site)
        throw new ValidationError(
          "Say which page you sign in on: this ask names no site",
          { accessRequestId: id },
        );
      const connectionId =
        (await browserConnectionId(companyId)) ??
        (await openBrowser(companyId));
      const identities = await deps.browsers.listIdentities(
        companyId,
        connectionId,
      );
      /*
       * The saved login this ask used last time, by id. The overlap search is the fallback for the first visit
       * and for an ask raised before P2.5. A person who changed the sites of that login got a second login on
       * the next visit, because the overlap no longer matched.
       */
      const existing =
        identities.find((identity) => identity.id === row.identityId) ??
        identities.find((identity) =>
          identity.origins.some((origin) => sites.includes(origin)),
        );
      const identity =
        existing ??
        (await deps.browsers.createIdentity(companyId, connectionId, {
          name: row.account,
          origins: sites,
          checkUrl: `${site}/`,
        }));
      if (row.identityId !== identity.id)
        await repo.updateAccessRequest(db, id, { identityId: identity.id });
      const where = await deps.browsers.signIn(
        companyId,
        connectionId,
        identity.id,
        user,
      );
      return { ...where, connectionId, identityId: identity.id };
    },

    /**
     * "Let it read the web": the whole answer to an ask for web reading, in one request.
     *
     * No connector grants `WebSearch` and `WebFetch`. The asking agent's harness switch does, so this turns that
     * switch on and closes the ask together. Before this the inbox offered only the connector catalogue, and the
     * Boss who pressed it arrived at a marketplace that could not answer the ask he had just read.
     *
     * It answers for the agent that asked and for nobody else. `webAccess` is off by default on purpose — a
     * fetched URL is a way out for anything the agent has read — and an answer that turned it on for the whole
     * company would decide for agents nobody asked about. A second agent that needs it asks, or the Boss turns it
     * on at its own Harness page.
     *
     * The ask closes as `connected` with no connection. The status enum holds the three answers an account ask
     * has, and this one is answered by a switch rather than by a connection, so the column stays null.
     */
    async allowWeb(companyId: string, id: string, by: Actor): Promise<AccessRequest> {
      await requireCompany(companyId);
      return db.transaction(async (tx) => {
        const row = await repo.lockAccessRequest(tx, companyId, id);
        if (!row) throw new NotFoundError("Access request not found", { companyId, accessRequestId: id });
        if (row.status !== "pending") throw new ConflictError(`This ask was already ${row.status}`, { status: row.status });
        if (row.requestedByKind !== "agent" || !row.requestedById)
          throw new ConflictError("Only an agent's ask names an agent to turn web reading on for", { accessRequestId: id });
        const agent = await lockAgent(tx, companyId, row.requestedById);
        if (!agent) throw new NotFoundError("The agent that asked is gone", { agentId: row.requestedById });
        // Only a harness that advertises the switch has one. Writing the key into one that does not would leave a
        // stray key, which the executor cannot tell from an agent having configured something. An agent with no
        // harness at all runs nothing, so it has no switch either.
        const harness = agent.harness;
        const supported = harness ? (deps.registry.get(harness.kind)?.getConfigSchema() ?? []).map((field) => field.key) : [];
        if (!harness || !supported.includes("webAccess"))
          throw new ConflictError(`${agent.name} runs on ${harness?.kind ?? "no harness"}, which has no web switch`, { agentId: agent.id, harness: harness?.kind ?? null });
        await updateAgent(tx, companyId, agent.id, { harness: { kind: harness.kind, config: { ...harness.config, webAccess: true } } });
        const updated = await repo.decideAccessRequest(tx, id, "connected", by, null);
        return repo.toAccessRequest(updated!);
      });
    },

    /**
     * The operator's answer, and the sentence that goes with it.
     *
     * `connected` records which connection answered the ask, so a `platform` measurement that was waiting on the
     * account has something to read from. Both ways end on the Chief's conversation: an unanswered ask she cannot
     * see the answer to is the state this whole table exists to leave.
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
        if (row.status !== "pending") throw new ConflictError(`This ask was already ${row.status}`, { status: row.status });
        const login = sameLoginOf(row.origins, await savedLogins(tx, companyId));
        if (!login || login.id !== input.identityId) throw new ValidationError("Use the saved login the question names", { field: "identityId" });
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
        if (row.taskId) await deps.setup.signInDecidedWithin(tx, companyId, row.taskId, `Connected ${row.account}.`, true, by);
        return repo.toAccessRequest(updated!);
      });
    },

    /**
     * A person signed in through a live browser, and the login covers these sites.
     *
     * Every pending ask for one of those sites is answered by that connection, in the same words as the button:
     * the Chief reads "Connected X as Y" on her conversation and stops waiting. Without this the Boss signs in,
     * sees it work, and the team still believes it has no account.
     *
     * A race loses to whoever decided first, which is the right answer: that ask already has one.
     */
    async noteSignedIn(
      companyId: string,
      connectionId: string,
      origins: readonly string[],
      by: Actor,
    ): Promise<AccessRequest[]> {
      const sites = new Set(
        origins.flatMap((origin) => originOf(origin) ?? []),
      );
      if (sites.size === 0) return [];
      const answered: AccessRequest[] = [];
      for (const row of await repo.listPendingAccessRequests(db, companyId)) {
        if (!row.origins.some((origin) => sites.has(originOf(origin) ?? "")))
          continue;
        try {
          answered.push(
            await decideRequest(
              companyId,
              row.id,
              { status: "connected", connectionId },
              by,
            ),
          );
        } catch (err) {
          if (!(err instanceof ConflictError)) throw err;
        }
      }
      return answered;
    },
  };

  async function decideRequest(
    companyId: string,
    id: string,
    input: AccessRequestDecide,
    by: Actor,
  ): Promise<AccessRequest> {
    await requireCompany(companyId);
    return db.transaction(async (tx) => {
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
      const connection =
        input.status === "connected" && input.connectionId
          ? await requireConnection(tx, companyId, input.connectionId)
          : null;
      const updated = await repo.decideAccessRequest(tx, id, input.status, by, connection?.id ?? null);
      /*
       * The connect task the ask names closes with the answer, on this transaction.
       *
       * Both answers close it. A connection closes it because the account is connected. A decline closes it
       * because the team carries on without the account, and the function starts when nothing is owed. A task
       * somebody closed by hand is left as it is.
       */
      const resolution = input.status === "connected" ? `Connected ${row.account}.` : skippedResolution(`${row.account} is not connected.`);
      if (row.taskId) await deps.setup.signInDecidedWithin(tx, companyId, row.taskId, resolution, input.status === "connected", by);
      // Nothing to say it on: the row is decided, and the asker reads it back through
      // `GET /api/v1/agents/me/access-requests`.
      return repo.toAccessRequest(updated!);
    });
  }
}

export type AccessRequestService = ReturnType<
  typeof createAccessRequestService
>;
