import type { AgentScope, AgentStatus } from "../api/agents";

/** The slice of an agent row the derivation needs; the server maps its rows to this. */
export interface OrgAgentRef {
  id: string;
  slug: string;
  reportsToAgentId: string | null;
  status: AgentStatus;
}

/**
 * Spec §7a. Read scope = agent:self ∪ team:self (when the agent has direct reports)
 * ∪ team:<each ancestor> ∪ company. Write targets are the same set; the default write
 * target is agent:self. Never persisted: derived from the org chart on every read.
 * Retired agents have no manager and no reports (retire re-parents them), so they
 * neither lead a team nor appear as an ancestor.
 */
export function deriveAgentScope(agentId: string, agents: readonly OrgAgentRef[]): AgentScope {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const self = byId.get(agentId);
  if (!self) throw new Error(`Agent ${agentId} is not in the org chart`);

  const tags = [`agent:${self.slug}`];
  const leadsTeam = agents.some((agent) => agent.reportsToAgentId === self.id && agent.status !== "retired");
  if (leadsTeam) tags.push(`team:${self.slug}`);

  const seen = new Set<string>([self.id]);
  let managerId = self.reportsToAgentId;
  while (managerId && !seen.has(managerId)) {
    seen.add(managerId);
    const manager = byId.get(managerId);
    if (!manager || manager.status === "retired") break;
    tags.push(`team:${manager.slug}`);
    managerId = manager.reportsToAgentId;
  }

  tags.push("company");
  return { readTags: tags, writeTargets: [...tags], defaultWriteTag: `agent:${self.slug}` };
}
