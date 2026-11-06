import { PLAN_HEADINGS } from "@hindsight-os/shared";
import { planSections } from "@/lib/plan-sections";

/** The heading of the plan that names the team. */
const TEAM_HEADING = PLAN_HEADINGS[3].toLowerCase();

/**
 * The roles the plan names under "The team", in order.
 *
 * The draft plan names each role as a top-level list item that starts with the role's name in bold. A lead that
 * rewrites the section in another form names no role this can read, so the caller says less.
 */
export function rolesInPlan(body: string): string[] {
  const team = planSections(body).find((section) => section.heading?.trim().toLowerCase() === TEAM_HEADING);
  if (!team) return [];
  const roles: string[] = [];
  for (const line of team.text.split("\n")) {
    const name = /^[-*+]\s+\*\*(.+?)\*\*/.exec(line)?.[1]?.trim();
    if (name && !roles.includes(name)) roles.push(name);
  }
  return roles;
}
