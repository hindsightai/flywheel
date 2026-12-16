/**
 * The last team the person was inside, per organization. The rail shows it on a page outside a team.
 *
 * This is a convenience of one browser, so a read or a write that fails leaves the rail on the first team.
 */
const key = (organizationSlug: string) => `flywheel-last-team:${organizationSlug}`;

export function readLastTeam(organizationSlug: string): string | null {
  try {
    return window.localStorage.getItem(key(organizationSlug));
  } catch {
    return null;
  }
}

export function rememberLastTeam(organizationSlug: string, teamSlug: string): void {
  try {
    window.localStorage.setItem(key(organizationSlug), teamSlug);
  } catch {
    // The rail falls back to the first team.
  }
}
