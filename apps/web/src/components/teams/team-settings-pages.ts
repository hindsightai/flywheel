/**
 * The pages of one team's settings, in menu order. A plain module, not the client component: the route reads this
 * list to decide whether an address exists. The team's agents are not here; the team's Agents page manages them.
 */
export const TEAM_SETTINGS_PAGES = [
  "general",
  "functions",
  "instructions",
  "rules",
  "plans",
  "routines",
  "skills",
  "tools",
  "spend",
  "delete",
] as const;
export type TeamSettingsPage = (typeof TEAM_SETTINGS_PAGES)[number];

export function isTeamSettingsPage(value: string): value is TeamSettingsPage {
  return (TEAM_SETTINGS_PAGES as readonly string[]).includes(value);
}
