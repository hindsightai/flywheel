/**
 * The last company the operator opened, as a cookie so the root page can redirect on the
 * server (see "Decisions": localStorage would force a client-side redirect after first paint).
 * Written by the client only: CompanyProvider on resolve, the switcher on change, delete clears it.
 */
export const LAST_COMPANY_COOKIE = "hos-last-company";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function rememberLastCompany(slug: string): void {
  document.cookie = `${LAST_COMPANY_COOKIE}=${encodeURIComponent(slug)}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
}

export function forgetLastCompany(): void {
  document.cookie = `${LAST_COMPANY_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** The cookie read back on the client, for pages outside a company that want a way back to the one just left. */
export function readLastCompany(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.split("; ").find((part) => part.startsWith(`${LAST_COMPANY_COOKIE}=`));
  if (!match) return null;
  const value = decodeURIComponent(match.slice(LAST_COMPANY_COOKIE.length + 1));
  return value.length > 0 ? value : null;
}
