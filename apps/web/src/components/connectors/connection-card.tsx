"use client";

import { useTranslations } from "next-intl";
import type { ToolConnection } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { browserProviderOf } from "@/components/connectors/browser-settings-section";
import { companyHref } from "@/components/nav-items";

const HEALTH_TONE = { healthy: "success", degraded: "warning", failed: "destructive", missing_secret: "warning", unchecked: "neutral" } as const;

/**
 * One connected tool. The three things an operator needs at a glance: what it is called, whether it is working,
 * and how much it can reach. A connection that is missing its credential says which key, and the way to fix it
 * is one link away rather than a support question.
 */
export function ConnectionCard({ connection, slug }: { connection: ToolConnection; slug: string }) {
  const t = useTranslations("connectors");
  const missingKey = connection.health === "missing_secret" ? connection.credentialKeys[0] : undefined;
  // The company's browser has its own page; everything else opens the connection. `apps/{id}` was a 404: no such route.
  const href = companyHref(slug, browserProviderOf(connection) ? "browser" : `connectors/${connection.id}`);

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <Link href={href} className="truncate text-[14px] font-semibold tracking-tight text-foreground hover:underline">
            {connection.name}
          </Link>
          <p className="text-xs text-muted-foreground">{t("directMethod")} · {t(`auth.${connection.authKind}`)}</p>
          {connection.description ? <p className="text-[12px] leading-[17px] text-muted-foreground">{connection.description}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={HEALTH_TONE[connection.health]}>{t(`health.${connection.health}`)}</Badge>
          <span className="text-[12px] text-muted-foreground">{connection.toolCount === 1 ? t("toolCountOne") : t("toolCount", { count: connection.toolCount })}</span>
        </div>
      </div>
      {missingKey ? (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px] leading-[19px] text-muted-foreground">
          <span className="text-danger-text">{t("missingSecret", { key: missingKey })}</span>
          <Link href={companyHref(slug, "secrets")} className="text-primary underline-offset-4 hover:underline">
            {t("addSecret")}
          </Link>
        </p>
      ) : null}
    </li>
  );
}
