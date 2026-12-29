import { AGENT_ROLE_TITLES, type Agent } from "@hindsightai/shared";

// A role default can describe several teammates. Preserve authored titles and historical senders.
export function agentLabel(agent: Agent | undefined, label: string) {
  return agent && label === AGENT_ROLE_TITLES[agent.role] ? agent.name : label;
}
