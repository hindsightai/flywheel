"use client";

import { usePathname } from "@/i18n/navigation";

/**
 * P10a-ui: the company's home (`/c/[slug]` exactly) is a game screen, not a page in the app. It gets the viewport to
 * itself: no sidebar, no header, no palette. Every other route under the company keeps the shell. The decision is
 * made here, on the client, because the layout that owns the shell is a server component and only the browser
 * knows which of its routes is on screen.
 */
export function BareOnRoot({ slug, bare, shell }: { slug: string; bare: React.ReactNode; shell: React.ReactNode }) {
  const pathname = usePathname();
  return isCompanyRoot(pathname, slug) ? <>{bare}</> : <>{shell}</>;
}

/** The locale-stripped path is the company root with or without a trailing slash, and nothing deeper. */
export function isCompanyRoot(pathname: string, slug: string): boolean {
  return pathname.replace(/\/+$/, "") === `/c/${slug}`;
}
