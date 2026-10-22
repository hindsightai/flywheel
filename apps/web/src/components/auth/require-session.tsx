"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useSession } from "@/lib/api/auth";
import { CardSkeleton } from "@/components/page-skeleton";

/**
 * The door in front of the application.
 *
 * Three states, and the difference matters: while the session is still being fetched it renders a skeleton
 * rather than the sign-in screen, because flashing a login form at somebody who is signed in is the worst of
 * the three; on an unclaimed instance it renders the children, because local mode has no door; and signed out
 * on a claimed instance it sends them to sign in, carrying where they were going.
 *
 * The redirect is in an effect rather than during render: Next's router cannot be called while rendering, and
 * a redirect thrown from a client component would lose the `next` parameter.
 */
export function RequireSession({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const needsSignIn = session.data?.claimed === true && session.data.user === null;

  useEffect(() => {
    if (needsSignIn) router.replace(`/auth?next=${encodeURIComponent(pathname)}`);
  }, [needsSignIn, pathname, router]);

  if (session.isPending) return <CardSkeleton />;
  if (needsSignIn) return null;
  return <>{children}</>;
}
