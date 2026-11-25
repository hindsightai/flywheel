import { planSections } from "@/lib/plan-sections";

/**
 * Part F: the headings of the plan that name agents to hire. "Agents to hire" names the agents the team does not have
 * yet. "The team" is the heading of an older plan.
 */
const HIRE_HEADINGS = ["agents to hire", "the team"];

/**
 * The roles the plan names under "Agents to hire", else under "The team", in order. With neither heading, none.
 *
 * The plan names each role as a top-level list item that starts with the role's name in bold. A lead that
 * rewrites the section in another form names no role this can read, so the caller says less.
 */
export function rolesInPlan(body: string): string[] {
  const sections = planSections(body);
  const team = HIRE_HEADINGS.map((heading) => sections.find((section) => section.heading?.trim().toLowerCase() === heading)).find(Boolean);
  if (!team) return [];
  const roles: string[] = [];
  for (const line of team.text.split("\n")) {
    const name = /^[-*+]\s+\*\*(.+?)\*\*/.exec(line)?.[1]?.trim();
    if (name && !roles.includes(name)) roles.push(name);
  }
  return roles;
}
