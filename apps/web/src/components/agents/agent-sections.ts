/**
 * The sections an agent page has. Kept in a plain module, not the client component: the server route reads this
 * list to decide whether an address exists, and a constant exported from a "use client" module reaches the server
 * as a client reference, not an array.
 */
export const AGENT_SECTIONS = ["overview", "charter", "skills", "harness", "tools", "trust", "keys", "tasks", "runs", "documents", "budget"] as const;
export type AgentSection = (typeof AGENT_SECTIONS)[number];

export function isAgentSection(value: string): value is AgentSection {
  return (AGENT_SECTIONS as readonly string[]).includes(value);
}
