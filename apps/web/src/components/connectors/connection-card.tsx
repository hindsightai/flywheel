"use client";

import { useTranslations } from "next-intl";
import type { ToolConnection } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { browserProviderOf } from "@/components/connectors/browser-settings-section";
import { companyHref } from "@/components/nav-items";
import { useCan } from "@/lib/api/me";
import { CustomMcpSetup } from "./custom-mcp-dialog";
import { ServiceCard } from "@/components/connectors/service-cards";

const HEALTH_TONE = { healthy: "success", degraded: "warning", failed: "destructive", missing_secret: "warning", unchecked: "neutral" } as const;

/**
 * One connected tool. The three things an operator needs at a glance: what it is called, whether it is working,
 * and how much it can reach. A connection that is missing its credential says which key, and the way to fix it
 * is one link away rather than a support question.
 */
export function ConnectionCard({ connection, slug }: { connection: ToolConnection; slug: string }) {
  const t = useTranslations("connectors");
  const canConfigure = useCan(connection.companyId, "connections:configure");
  const missingKey = connection.health === "missing_secret" ? connection.credentialKeys[0] : undefined;
  // The company's browser has its own page; everything else opens the connection. `apps/{id}` was a 404: no such route.
  const href = companyHref(slug, browserProviderOf(connection) ? "browser" : `connectors/${connection.id}`);

  return (
    <ServiceCard logoSlug={connection.name} name={
      <Link href={href} className="hover:underline">{connection.name}</Link>
    } badge={<Badge variant={HEALTH_TONE[connection.health]}>{t(`health.${connection.health}`)}</Badge>}>
      {connection.description ? <p className="line-clamp-2 text-[12px] leading-[17px] text-muted-foreground">{connection.description}</p> : null}
      <p className="text-[11.5px] text-muted-foreground">
        {t("directMethod")} · {t(`auth.${connection.authKind}`)} · <span>{connection.toolCount === 1 ? t("toolCountOne") : t("toolCount", { count: connection.toolCount })}</span>
      </p>
      {canConfigure && connection.config.customMcp === true && connection.authKind === "oauth" &&
        <CustomMcpSetup companyId={connection.companyId} reconnect={{ id: connection.id, name: connection.name }} />}
      {missingKey ? (
        <p className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[17px] text-muted-foreground">
          <span className="text-danger-text">{t("missingSecret", { key: missingKey })}</span>
          <Link href={companyHref(slug, "secrets")} className="text-primary underline-offset-4 hover:underline">
            {t("addSecret")}
          </Link>
        </p>
      ) : null}
    </ServiceCard>
  );
}
