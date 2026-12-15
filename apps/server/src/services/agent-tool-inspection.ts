import { and, eq, inArray } from "drizzle-orm";
import { businessFunctions, teams, type Database } from "@hindsight-os/db";
import { ConnectAggregator, type AgentToolAccessInspection } from "@hindsight-os/shared";
import { findAgent } from "../repos/agents";
import { scopeOfCall, type CallScope } from "../repos/function-of-task";
import { listEntriesWithApplication } from "../repos/tool-catalog-entries";
import { identityOfTool, isComposioExecute, type ConnectionReachService } from "./connection-reach";
import type { ToolInvocationsService } from "./tool-invocations";
import type { ToolPermissionService } from "./tool-permissions";

type Group = AgentToolAccessInspection["groups"][number];
type Action = Group["actions"][number];
type Assessment = Awaited<ReturnType<ReturnType<ToolInvocationsService["inspector"]>>>;

function explain(result: Assessment, agentName: string, teamName: string | null): Pick<Action, "source" | "reason"> {
  if (result.refusal === "off") return { source: "agent", reason: `Switched off for ${agentName}` };
  if (result.refusal === "scope") return { source: "scope", reason: "Outside this agent’s account access" };
  if (result.rule) return { source: "rule", reason: result.rule.text };
  const { reason, decision } = result.verdict;
  if ((decision === "deny" && reason !== "permission_off") || decision === "rate_limited" || reason === "policy_approval") {
    const explanations: Partial<Record<typeof reason, string>> = {
      policy_approval: "Approval required by policy", no_profile: "No access profile grants this action",
      tool_changed: "The action changed since it was approved", tool_quarantined: "This action is quarantined",
      tool_class_not_allowed: "Restricted by the agent’s trust settings", profile: "Restricted by the agent’s access profile",
      rate_limited: "Rate limit reached", policy_block: "Blocked by policy", unreadable_call: "The call must identify its target action",
    };
    return { source: "policy", reason: explanations[reason] ?? "Restricted by the agent’s access policy" };
  }
  if (result.origin?.kind === "team") return { source: "team", reason: teamName ? `Set by ${teamName}` : "Set in team permissions" };
  if (result.origin?.kind === "organization") return { source: "organization", reason: "Set for every team" };
  if (result.origin?.kind === "agent") return { source: "policy", reason: "Allowed by agent policy" };
  return { source: "default", reason: "Default permission" };
}

export function createAgentToolInspection(deps: {
  db: Database;
  connectionReach: ConnectionReachService;
  toolInvocations: ToolInvocationsService;
  toolPermissions: ToolPermissionService;
}) {
  return async (companyId: string, agentId: string): Promise<AgentToolAccessInspection> => {
    const [switches, catalog, scope, agent] = await Promise.all([
      deps.connectionReach.agentSwitches(companyId, agentId),
      listEntriesWithApplication(deps.db, companyId, { status: "active" }),
      scopeOfCall(deps.db, companyId, { agentId, taskId: null }),
      findAgent(deps.db, companyId, agentId),
    ]);
    const functions = scope.functionIds.length ? await deps.db
      .select({ id: businessFunctions.id, name: businessFunctions.name, teamSlug: teams.slug, teamName: teams.name })
      .from(businessFunctions).leftJoin(teams, eq(teams.id, businessFunctions.teamId))
      .where(and(eq(businessFunctions.companyId, companyId), inArray(businessFunctions.id, scope.functionIds))) : [];
    const inspect = deps.toolInvocations.inspector(companyId, agentId);
    const groups = new Map<string, Group>();
    const accountProviders = new Map<string, ConnectAggregator>();
    const key = (connectionId: string, identity: string) => connectionId + ":" + identity;
    for (const item of switches) groups.set(key(item.connectionId, item.identity), { ...item, switchable: true, actions: [] });
    const scopes: CallScope[] = functions.length > 1
      ? [scope, ...functions.map(({ id }) => ({ functionIds: [id], businessFunctionId: id, key: "function:" + id }))]
      : [scope];
    for (const context of scopes) {
      const fn = functions.find((one) => one.id === context.businessFunctionId);
      const permissions = await deps.toolPermissions.list(companyId, context.businessFunctionId, { functionIds: context.functionIds });
      for (const connection of permissions.items.filter((item) => item.enabled)) {
        const provider = ConnectAggregator.safeParse(connection.applicationKey);
        if (provider.success) accountProviders.set(connection.connectionId, provider.data);
        const entries = catalog.filter((item) => item.row.connectionId === connection.connectionId);
        const composio = connection.applicationKey === "composio";
        const byName = new Map(entries.map((item) => [composio ? item.row.toolName.toUpperCase() : item.row.toolName, item]));
        const dispatcher = composio ? entries.find((item) => isComposioExecute(item.row.toolName)) : undefined;
        for (const setting of connection.tools) {
          if (setting.toolName === "*") continue;
          const exact = byName.get(setting.toolName);
          const entry = exact ?? dispatcher;
          if (!entry) continue;
          const identity = setting.serviceIdentity ?? identityOfTool(connection.applicationKey, setting.toolName);
          const id = key(connection.connectionId, identity ?? connection.applicationKey);
          let group = groups.get(id);
          if (!group) {
            group = {
              connectionId: connection.connectionId,
              connectionName: connection.name,
              identity: identity ?? connection.applicationKey,
              name: setting.serviceName ?? connection.name,
              on: !identity,
              switchable: false,
              actions: [],
            };
            groups.set(id, group);
          }
          const args = exact ? {} : { tools: [{ tool_slug: setting.toolName, arguments: {} }] };
          const result = await inspect(entry, args, context);
          const permission = result.verdict.decision === "allow" ? "allow" : result.verdict.decision === "require_approval" ? "ask" : "off";
          const governingFunction = functions.find((one) => one.id === result.origin?.functionId);
          const explanation = explain(result, agent?.name ?? "this agent", governingFunction?.teamName ?? null);
          group.actions.push({
            toolName: setting.toolName,
            label: setting.phrase.charAt(0).toUpperCase() + setting.phrase.slice(1),
            permission,
            ...explanation,
            ...(result.origin?.toolName ? { governingToolName: result.origin.toolName } : {}),
            ...(governingFunction ? { governingFunctionId: governingFunction.id } : {}),
            businessFunctionId: fn?.id ?? null,
            businessFunctionName: fn?.name ?? (functions.length > 1 ? "Without a task" : null),
            teamSlug: governingFunction?.teamSlug ?? fn?.teamSlug ?? null,
          });
        }
      }
    }
    for (const group of groups.values()) {
      const provider = accountProviders.get(group.connectionId);
      if (provider) group.provider = provider;
    }
    return { groups: [...groups.values()] };
  };
}
