/**
 * The rail row the person opened a task or a work product from, per organization.
 *
 * A task page sits under no rail row. The rail marks the row the person came from, so the person sees where they
 * are. The value lives for one browser tab, so a new tab falls back to the team's Work row.
 */
const key = (organizationSlug: string) => `flywheel-rail-origin:${organizationSlug}`;

export function readRailOrigin(organizationSlug: string): string | null {
  try {
    return window.sessionStorage.getItem(key(organizationSlug));
  } catch {
    return null;
  }
}

export function rememberRailOrigin(organizationSlug: string, pathname: string): void {
  try {
    window.sessionStorage.setItem(key(organizationSlug), pathname);
  } catch {
    // The rail falls back to the team's Work row.
  }
}
