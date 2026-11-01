import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../env";
import { DomainError, ForbiddenError } from "../errors";
import { sentences } from "../services/sentences";
import { parseBearer } from "./agent-keys";
import type { PrincipalResolver } from "./current-actor";
import { CASE_IDENTIFIER } from "../routes/params";

/**
 * The operator surface is everything under `/api/v1` that is not on this list. An agent principal is refused there
 * by default, so a route added later is closed to agents the moment it exists and nobody has to remember to guard it.
 *
 * The list is derived from the MCP catalog (`packages/agent-mcp/src/catalog.ts`), which is the whole of what an agent
 * can ask for: every catalog call is here, and the only two entries that are not a catalog call are the reads P2
 * documents with a test (the agent's own company row, and one revision of a document it may already read whole).
 * `:id` matches one uuid and `#` one positive integer — never a static segment like `tree` or `by-identifier`, and
 * never a traversal — and a trailing `*` matches zero or more segments.
 *
 * The instance routes (`/api/v1/instance/*`: harness detection and the Claude sign-in) are the operator's machine, not
 * a company's, and the catalog never names one — so they are simply absent here and refused like everything else.
 */
export const AGENT_ALLOWLIST: readonly string[] = Object.freeze([
  // The agent's own door. Every route under it already resolves an agent principal (`requireAgentPrincipal`), checks
  // the run binding where one is needed, and asks `trust` for the claim and the boundary. The catalog's me, inbox,
  // create_task, checkout_task, release_task, request_review, block_task, set_dependencies, schedule_wake,
  // reassign_task, upsert_document, hire_agent, request_approval, get_approval_context, raise_decision and
  // get_decisions all arrive here.
  "ALL /api/v1/agents/me/*",

  // ---- Reads the catalog's discovery tools make against the company ----
  "GET /api/v1/companies/:companyId/agents", // list_agents
  "GET /api/v1/companies/:companyId/agents/:id", // get_agent
  "GET /api/v1/companies/:companyId/tasks", // list_tasks
  "GET /api/v1/companies/:companyId/tasks/:id", // get_task, get_task_context
  "GET /api/v1/companies/:companyId/tasks/:id/thread", // list_comments, get_task_context (redacted for agents)
  "GET /api/v1/companies/:companyId/documents", // list_documents, get_task_context
  "GET /api/v1/companies/:companyId/documents/:id", // get_document
  "GET /api/v1/companies/:companyId/documents/:id/revisions", // list_document_revisions
  "GET /api/v1/companies/:companyId/projects", // list_projects
  "GET /api/v1/companies/:companyId/projects/:id", // get_project

  // ---- The writes the catalog makes against the company. Each one checks the boundary for an agent ----
  "PATCH /api/v1/companies/:companyId/tasks/:id", // update_task
  "POST /api/v1/companies/:companyId/tasks/:id/move", // move_task
  "POST /api/v1/companies/:companyId/tasks/:id/comments", // add_comment, report_progress, suggest_tasks

  /**
   * P3: the one number an agent writes.
   *
   * An agent reads the number and posts it; the route resolves an agent principal and decides the source from
   * who called, so an agent cannot claim a connector read what it typed. A person is refused here by the route
   * itself: no web form writes a fact. The catalog tool an agent calls it through is P3.3's work.
   */
  "POST /api/v1/companies/:companyId/facts",

  /**
   * P4.1: the five verbs that work a case.
   *
   * One read and four writes, the same five the `working-a-case` skill teaches. Each one is a case route whose
   * rules live in `services/pipelines.ts`: the claim is refused when somebody holds it, the move is refused
   * along an edge nobody drew, and the close is refused twice. The company guard has already refused an agent
   * from another company. The operator's own review queue and the answer route stay off this list: both call
   * `requireUser`, because a question put to a person is not answered by the team.
   */
  "GET /api/v1/companies/:companyId/cases/:caseId/context-pack", // read_case_context
  "POST /api/v1/companies/:companyId/cases/:caseId/claim", // claim_case
  "POST /api/v1/companies/:companyId/cases/:caseId/transition", // move_case
  "POST /api/v1/companies/:companyId/cases/:caseId/blockers", // block_case
  "POST /api/v1/companies/:companyId/cases/:caseId/resolve", // resolve_case
  "POST /api/v1/companies/:companyId/cases", // file_case: a deliverable is a work item the agent files

  // ---- Not a catalog call, but a read P2 documents with a test, kept exactly as it was ----
  "GET /api/v1/companies/:companyId", // the agent's own company (the company guard allows no other)
  "GET /api/v1/companies/:companyId/documents/:id/revisions/#", // one revision of a document list_document_revisions already hands over
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER = /^[1-9][0-9]*$/;

interface Entry {
  method: string;
  segments: readonly string[];
  /** The entry ended in `*`: the segments before it must match and anything may follow. */
  prefix: boolean;
}

const ENTRIES: readonly Entry[] = AGENT_ALLOWLIST.map((line) => {
  const [method, pattern] = line.split(" ");
  if (!method || !pattern?.startsWith("/")) throw new Error(`Malformed agent allowlist entry: ${line}`);
  const segments = pattern.slice(1).split("/");
  const prefix = segments.at(-1) === "*";
  return { method, segments: prefix ? segments.slice(0, -1) : segments, prefix };
});

const isSlot = (want: string): boolean => want.startsWith(":") || want === "#";

function slotHolds(want: string, got: string): boolean {
  // Run three: an agent names a work item by its identifier (`CASE-7`). Only the `:caseId` slot takes one.
  if (want === ":caseId") return UUID.test(got) || CASE_IDENTIFIER.test(got);
  if (want === "#") return NUMBER.test(got);
  return UUID.test(got);
}

/** With `anySlot`, every slot matches any segment: the entry's shape alone decides. */
function matches(entry: Entry, method: string, segments: readonly string[], anySlot = false): boolean {
  if (entry.method !== "ALL" && entry.method !== method) return false;
  if (entry.prefix ? segments.length < entry.segments.length : segments.length !== entry.segments.length) return false;
  return entry.segments.every((want, i) => {
    const got = segments[i] ?? "";
    if (isSlot(want)) return anySlot || slotHolds(want, got);
    return want === got;
  });
}

const segmentsOf = (path: string): string[] => path.replace(/\/+$/, "").replace(/^\//, "").split("/");

/** Whether an agent key may call this method and path at all. Everything under `/api/v1` that is not matched is the operator's. */
export function isAgentAllowed(method: string, path: string): boolean {
  const segments = segmentsOf(path);
  return ENTRIES.some((entry) => matches(entry, method.toUpperCase(), segments));
}

/**
 * The first slot that does not hold its value, on an entry whose shape the path matches. Null when no entry has the
 * shape, or when the path is allowed. The guard uses it to tell a bad argument from a route that is the operator's.
 */
export function badSlot(method: string, path: string): { slot: string; value: string } | null {
  const segments = segmentsOf(path);
  const upper = method.toUpperCase();
  if (ENTRIES.some((entry) => matches(entry, upper, segments))) return null;
  for (const entry of ENTRIES) {
    if (!matches(entry, upper, segments, true)) continue;
    const i = entry.segments.findIndex((want, n) => isSlot(want) && !slotHolds(want, segments[n] ?? ""));
    if (i >= 0) return { slot: entry.segments[i]!, value: segments[i] ?? "" };
  }
  return null;
}

/**
 * The paths under `/api/v1` that are not an API at all, and so are neither the operator's nor an agent's.
 *
 * Two shapes. A channel's inbound door, `/api/v1/chat/<provider>/events/<public id>`: a chat provider posts to it
 * from the open internet and it authenticates every byte itself, before the body is read — a shared secret, a
 * signature, or a bearer token the provider signed. And a routine's public trigger,
 * `/api/v1/routine-triggers/public/<public id>/fire`, which compares a secret of its own in constant time.
 *
 * Neither an operator session nor an agent key means anything at either, and letting this guard look at the
 * request would be actively wrong rather than merely redundant: Microsoft proves a Teams activity with a bearer
 * token in the `Authorization` header, and a routine's caller may present its secret the same way, so the guard
 * would read either as an agent key, fail to find one behind it, and answer 401 before the door it was addressed
 * to ever saw it.
 *
 * Written as a shape rather than a list because the segment in the middle is the provider name and the one at the
 * end is an address: both are matched loosely on purpose, since the handler itself refuses an unknown provider and
 * an unknown address with exactly the refusal it gives a forged signature. Nothing is softened by matching widely
 * here — a path that reaches the door and proves nothing is still refused.
 */
export const isSelfAuthenticatingPath = (path: string): boolean =>
  /^\/api\/v1\/chat\/[^/]+\/events\/[^/]+$/.test(path) || /^\/api\/v1\/routine-triggers\/public\/[^/]+\/fire$/.test(path) || /^\/api\/v1\/plugin-webhooks\/[^/]+\/[^/]+$/.test(path);

/**
 * Default deny on the operator surface. Mounted on all of `/api/v1` ahead of every route, so the question "may an
 * agent call this?" is answered in one place from one list rather than route by route.
 *
 * With no bearer the caller is the operator (local mode), and the guard steps aside without resolving anything — the
 * principal resolver stays as lazy as it was. With a bearer, the key is resolved (an invalid one is 401 here, as
 * before) and an agent is refused with 403 `operator_only`, shaped exactly like `trust.requireClaims`'s refusal: a
 * machine-readable code, and one sentence naming what was refused.
 *
 * The exception is a channel's inbound door, which is nobody's API and authenticates itself; see above.
 */
export function agentSurfaceGuard(principal: PrincipalResolver): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (isSelfAuthenticatingPath(new URL(c.req.url).pathname)) return next();
    if (parseBearer(c.req.header("authorization")) === null) return next();
    const p = await principal(c);
    if (p.kind === "agent") {
      const path = new URL(c.req.url).pathname;
      const method = c.req.method.toUpperCase();
      if (!isAgentAllowed(method, path)) {
        // The route is on the list and one slot holds a bad value: the fault is the argument, and the agent can fix it.
        const bad = badSlot(method, path);
        if (bad) throw new DomainError("bad_argument", 400, sentences.badSlot(bad.slot, bad.value), { method, path, slot: bad.slot });
        throw new ForbiddenError(sentences.operatorOnly(method, path), { code: "operator_only", method, path });
      }
    }
    return next();
  };
}
