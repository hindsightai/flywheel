"use client";

import { companyReturnPath } from "@/lib/company-return-path";

import { Fragment, useState } from "react";
import { Bot, Compass, MessagesSquare, Plug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { AggregatorProvider } from "@hindsightai/shared";
import { Button, SubNav } from "@hindsightai/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useAggregators } from "@/lib/api/aggregators";
import { useToolConnections } from "@/lib/api/tool-access";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { AccessRequestsList } from "@/components/connectors/access-requests-list";
import { AggregatorAccounts } from "@/components/connectors/aggregator-accounts";
import { AssistantConnections } from "@/components/connectors/assistant-connections";
import { ChatChannels } from "@/components/connectors/chat-channels";
import { ConnectionCard } from "@/components/connectors/connection-card";
import { ConnectorBrowse } from "@/components/connectors/connector-browse";

import { CustomMcpSetup } from "./custom-mcp-dialog";
import { RequestedConnections } from "./requested-connections";
import { useCompany } from "@/components/company-context";
import { useInstalledAccounts } from "@/lib/api/connectors";
import { useCan } from "@/lib/api/me";
import { browserProviderOf } from "./browser-settings-section";
import { installedHref, SavedBrowserAccounts } from "./installed-accounts";
import { InstalledServiceCards, SERVICE_GRID } from "./service-cards";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

const SECTIONS = ["connections", "browse", "channels", "assistants"] as const;
type Section = (typeof SECTIONS)[number];
const ICONS = { connections: Plug, browse: Compass, channels: MessagesSquare, assistants: Bot } as const;

export function ConnectorsPage() {
  const company = useCompany();
  const t = useTranslations("connectors");
  const search = useSearchParams();
  const router = useRouter();
  const requested = search?.get("section") ?? null;
  const section: Section = search?.get("pending") ? "browse" : SECTIONS.includes(requested as Section) ? (requested as Section) : "connections";
  // R47: a link from the access card carries the account text, and browse opens filtered to it.
  const requestId = search?.get("requestId");
  const expectedAttemptId = search?.get("attempt");
  const requestIdentity = search?.get("identity");
  const query = search?.get("q") ?? "";
  // A connect task sent the person here to set an aggregator up. The accounts open its dialog and finish the connect.
  const pending = search?.get("pending") ?? null;
  const installed = useInstalledAccounts(company.id, section === "connections");
  const canConfigure = useCan(company.id, "connections:configure");
  const connections = useToolConnections(company.id);
  // While an operator is away signing in, this page is the only thing that will notice they came back.
  const [signingIn, setSigningIn] = useState(false);
  const aggregators = useAggregators(company.id, { poll: signingIn });
  const direct = connections.data?.filter(row => !AggregatorProvider.safeParse(row.applicationKey).success);
  const returnTo = companyReturnPath(search?.get("returnTo") ?? null, company.slug);
  const base = `/c/${company.slug}/connectors`;
  const accountIssues = [
    ...(direct ?? []).filter(row => ["failed", "degraded", "missing_secret"].includes(row.health)).map(row => ({
      href: `${base}/${row.id}`, label: `${row.name} · ${t(`health.${row.health}`)}`,
    })),
    ...(installed.data?.items ?? []).flatMap(row => row.account && ["EXPIRED", "REVOKED"].includes(row.account.status) ? [{
      href: installedHref(company.slug, row.connectionId, { service: row.identity, account: row.account.id }),
      label: `${row.name} · ${row.account.alias ?? row.account.id} · ${t("reconnect")}`,
    }] : []),
  ];
  const groups = [
    {
      key: "connectors",
      items: SECTIONS.map((name) => {
        const Icon = ICONS[name];
        return { key: name, href: name === "connections" ? base : `${base}?section=${name}`, label: t(`sections.${name}`), icon: <Icon />, active: name === section };
      }),
    },
  ];

  return (
    <PageContainer>
      <PageHeader title={t("title")} actions={section === "connections" && canConfigure ? (
        <Button asChild size="sm"><Link href={`${base}?section=browse`}>{t("addAccount")}</Link></Button>
      ) : undefined} />
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <select aria-label={t("title")} value={section} className="h-9 max-w-full rounded border bg-background px-2 md:hidden"
          onChange={event => router.push(event.target.value === "connections" ? base : `${base}?section=${event.target.value}`)}>
          {SECTIONS.map(key => <option key={key} value={key}>{t(`sections.${key}`)}</option>)}
        </select>
        <SubNav data-testid="connectors-nav" linkComponent={Link} groups={groups} className="hidden md:block md:w-[200px]" aria-label={t("title")} />
        <div className="flex min-w-0 flex-1 flex-col gap-6" data-section={section}>
          {section === "connections" ? (
            <>
              {returnTo?.startsWith(`/c/${company.slug}/teams/`) && <Link className="text-sm underline" href={returnTo}>{t("returnFromAccount")}</Link>}
              <AccessRequestsList companyId={company.id} slug={company.slug} compact accountIssues={accountIssues} />
              {connections.isPending || installed.isPending ? <TableSkeleton rows={3} /> : (
                <>
                  {installed.error && <ErrorState error={installed.error} onRetry={() => void installed.refetch()} />}
                  {connections.error && <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />}
                  <ul className={SERVICE_GRID}>
                    {installed.data && <InstalledServiceCards items={installed.data.items.filter(item => item.provider !== "direct" || !direct?.some(row => row.id === item.connectionId))} slug={company.slug} />}
                    {direct?.map(connection => (
                      <Fragment key={connection.id}>
                        <ConnectionCard connection={connection} slug={company.slug} />
                        {browserProviderOf(connection) === "self_hosted" && <SavedBrowserAccounts companyId={company.id} connectionId={connection.id} slug={company.slug} />}
                      </Fragment>
                    ))}
                  </ul>
                  {connections.data && installed.data && !installed.data.items.length &&
                    !direct?.length &&
                    <p className="text-sm text-muted-foreground">{t("empty")}</p>}
                </>
              )}
            </>
          ) : null}
          {/* Keyed on the query: this page stays mounted across a client navigation, and a new `q` must reach the box. */}
          {section === "browse" ? <>
            {canConfigure && <CustomMcpSetup companyId={company.id} />}
            <ConnectorBrowse key={query + expectedAttemptId} companyId={company.id} initialQuery={query} accessRequest={requestId && expectedAttemptId && requestIdentity ? { requestId, expectedAttemptId, identity: requestIdentity } : undefined} />
            {canConfigure && (aggregators.error ? <ErrorState error={aggregators.error} onRetry={() => void aggregators.refetch()} /> : aggregators.data && <AggregatorAccounts companyId={company.id} accounts={aggregators.data} onSigningInChange={setSigningIn} pending={pending} />)}
            <RequestedConnections companyId={company.id} slug={company.slug} />
          </> : null}
          {/* Channels answer the other half of this page's question: where the agents can be reached. */}
          {section === "channels" ? <ChatChannels companyId={company.id} /> : null}
          {section === "assistants" ? <AssistantConnections companyId={company.id} /> : null}
        </div>
      </div>
    </PageContainer>
  );
}
