/**
 * The 403 messages and the one 400 message the API answers with — the count is left out of this comment on
 * purpose, because it went stale twice. Everything else the operator reads is an `en.json` key rendered from a
 * code and params by the web (standing rule: the server never composes copy). These are the documented
 * exception: a `ForbiddenError` / `ValidationError` body has no `{code, params}` renderer on the other side, and
 * the reader of a 403 here is an agent, which needs the sentence itself.
 */
import type { ReachRefusal } from "./connection-reach";

export const sentences = {
  /** A missing claim. `verb` comes from CLAIM_VERBS below, so one claim always reads the same way. */
  notAllowed: (agent: string, verb: string) => `${agent} is not allowed to ${verb}.`,
  outsideBoundary: (agent: string) => `${agent} is only allowed to work on the tasks you listed for it.`,
  /** The reader is an agent, so the sentence gives it the rule. The lead attaches; a teammate reports. */
  notProjectLead: () => "Only the agent that leads this project can attach its deliverable.",
  /** The operator surface: an agent key reached a route that is not on its allowlist. The reader is a machine, so the sentence names exactly what was refused. */
  operatorOnly: (method: string, path: string) => `${method} ${path} is the boss's: an agent key cannot call it.`,
  /** 400 from the agent surface guard: the route is on the allowlist, but one slot holds a value it cannot take. */
  badSlot: (slot: string, value: string) =>
    `${value} is not ${slot === "#" ? "a positive whole number" : "an id"}.`,
  assignmentBlocked: (agent: string) => `${agent} does not take work assigned from outside.`,
  notRequester: () => "Only whoever asked for this can send it back for a decision.",
  notTheAsker: (agent: string) => `Only ${agent} can take its own question back.`,
  /** The agent tried to withdraw a question that is closed. The reader is the agent, so say what to do instead. */
  notOpenAnyMore: (status: string) =>
    status === "withdrawn"
      ? "This question is already withdrawn. Nothing waits on it."
      : "The boss already answered this question, so it cannot be withdrawn. Read the answer and work from it.",
  /** A reviewed agent reached for a credential its boundary does not list. The reader is an agent, so name the key. */
  secretNotBound: (agent: string, key: string) => `${agent} is not allowed to use ${key}.`,
  /** One plain sentence, no sandbox mentioned: the operator is told what is refused, not what does not exist yet. */
  lowTrustWriteTool: (connection: string) => `An agent under review cannot be given a tool that writes: ${connection} can change things outside this organization.`,
  /** The one 400: a reviewed agent with no boundary would be a free agent, so the patch is refused rather than guessed at. */
  boundaryRequired: () => "An agent under review needs a boundary: the projects or tasks it may work on.",
  /** The agent is the reader: it needs to know it was refused and that asking the operator is the next move. */
  toolDenied: (tool: string) => `${tool} is not allowed for you. Ask the boss if you need it.`,
  /** The tool's permission is Off for the agent's team. The agent is the reader. */
  toolTurnedOff: (tool: string) => `The boss turned this tool off for your team, so ${tool} was refused. Do the work another way, or ask the boss to turn the tool on.`,
  /** §5.3: the person turned the agent off for the tool, the tool is for other teams, or the server cannot tell what the call reaches. */
  connectionOutOfScope: (tool: string, cause: ReachRefusal) =>
    cause === "off"
      ? `${tool} reaches a tool that the boss turned you off for. Ask the boss to turn it on for you.`
      : cause === "scope"
        ? `${tool} reaches a tool that only other teams can use. Ask the boss to let your team use it.`
        : `The server cannot tell which tools ${tool} reaches, so it refused the call. Send the tools as valid JSON: a list of objects, each with tool_slug and arguments. Use only tools you can reach.`,
  toolClassNotAllowed: (tool: string) => `${tool} is not one of the tools you may use while your work is being reviewed.`,
  argumentsChanged: () => "What was approved is not what was about to be sent, so nothing was sent.",
  /** 422 from PATCH /agents/{id}: the operator picked an environment this agent's coding tool cannot run in. */
  harnessCannotUseDriver: (harness: string, driver: string) => `${harness} cannot run in a ${driver} environment yet.`,
  /** 422 from create/patch/probe-config: the provider itself said the configuration will not work. */
  environmentConfigInvalid: (provider: string, problems: string) => `${provider} cannot use this configuration: ${problems}`,
  /** 502: the provider was reachable or not, and either way there is no place for the work to run. */
  environmentLeaseUnavailable: (environment: string) => `${environment} could not give this run a place to work.`,
};

/** One verb per claim, used by `notAllowed`. A claim with no verb reads as its own name, which is a bug worth seeing. */
export const CLAIM_VERBS: Readonly<Record<string, string>> = Object.freeze({
  "api:call": "call the API",
  "api:discover": "browse the API",
  "company:admin": "administer the organization",
  "delegation:agents:create": "hire agents",
  "delegation:tasks:assign": "hand tasks to other agents",
  "delegation:tasks:create": "create tasks",
  "dependencies:write": "change what blocks a task",
  "discovery:agents:read": "see the other agents",
  "discovery:goals:read": "see the goals",
  "discovery:projects:read": "see the projects",
  "discovery:tasks:read": "see the tasks",
  "evidence:write": "record what the organization has found out",
  "governance:approvals:decide": "decide approvals",
  "governance:approvals:request": "ask for approval",
  "objectives:write": "set objectives and key results",
  "org:propose": "propose a team",
  "portability:export": "export the organization",
  "routines:read": "see the routines",
  "routines:write": "change the routines",
  "secrets:metadata:read": "see which secrets exist",
  "secrets:values:read": "read secret values",
  "tools:read": "see the tools it has",
  "tools:request": "ask for a credential",
  "tools:use": "use a tool",
  "workspace:control": "control the workspace",
  "workspace:read": "read the workspace",
});
