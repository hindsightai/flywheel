"use client";

import { useState } from "react";
import { Bot, Compass, MessagesSquare, Plug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Button, SubNav } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAggregators } from "@/lib/api/aggregators";
import { useToolConnections } from "@/lib/api/tool-access";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { AccessRequestsList } from "@/components/connectors/access-requests-list";
import { AggregatorAccounts } from "@/components/connectors/aggregator-accounts";
import { AssistantConnections } from "@/components/connectors/assistant-connections";
import { ChatChannels } from "@/components/connectors/chat-channels";
import { ConnectionCard } from "@/components/connectors/connection-card";
import { ConnectorBrowse } from "@/components/connectors/connector-browse";
import { RequestedConnections } from "@/components/connectors/requested-connections";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

const SECTIONS = ["connections", "browse", "channels", "assistants"] as const;
type Section = (typeof SECTIONS)[number];
const ICONS = { connections: Plug, browse: Compass, channels: MessagesSquare, assistants: Bot } as const;

/**
 * What your agents can reach, and whether it is working. P9 W6: four sections on a left nav — the accounts and
 * connections that are live, the catalogue to browse, the channels agents can be reached on, the assistants
 * connected to the company — instead of one long page.
 *
 * There is no "connect a tool" button. It was a form from before the catalogue existed: it asked for a transport,
 * an address and a credential, and three of its four transports could not produce a connection that works. Browse
 * is how a service is connected, and it knows each one's address, auth and key placement from its definition.
 */
export function ConnectorsPage() {
  const company = useCompany();
  const t = useTranslations("connectors");
  const search = useSearchParams();
  const requested = search?.get("section") ?? null;
  const section: Section = SECTIONS.includes(requested as Section) ? (requested as Section) : "connections";
  // R47: a link from the access card carries the account text, and browse opens filtered to it.
  const query = search?.get("q") ?? "";
  // A connect task sent the person here to set an aggregator up. The accounts open its dialog and finish the connect.
  const pending = search?.get("pending") ?? null;
  const connections = useToolConnections(company.id);
  // While an operator is away signing in, this page is the only thing that will notice they came back.
  const [signingIn, setSigningIn] = useState(false);
  const aggregators = useAggregators(company.id, { poll: signingIn });
  const base = `/c/${company.slug}/connectors`;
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
      <PageHeader title={t("title")} />
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <SubNav data-testid="connectors-nav" linkComponent={Link} groups={groups} className="w-full md:w-[200px]" aria-label={t("title")} />
        <div className="flex min-w-0 flex-1 flex-col gap-6" data-section={section}>
          {section === "connections" ? (
            <>
              {/* P20: what the teams asked for comes first. */}
              <RequestedConnections companyId={company.id} slug={company.slug} />
              {/* What the agents asked for while they worked, with the ways to connect each tool. */}
              <AccessRequestsList companyId={company.id} slug={company.slug} />
              {/*
                The aggregator accounts come next and never wait on the connection list: nothing below them can be
                connected until one of them is, so a slow or failed connections query must not hide them.
              */}
              {aggregators.data ? <AggregatorAccounts companyId={company.id} accounts={aggregators.data} onSigningInChange={setSigningIn} pending={pending} /> : null}
              {connections.isPending ? (
                <TableSkeleton rows={3} />
              ) : connections.error ? (
                <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
              ) : connections.data.length === 0 ? (
                <EmptyState
                  icon={Plug}
                  title={t("empty")}
                  description={t("emptyHint")}
                  action={
                    <Button asChild variant="gradient" size="sm">
                      <Link href={`${base}?section=browse`}>{t("browseAction")}</Link>
                    </Button>
                  }
                />
              ) : (
                <ul className="flex flex-col gap-3">
                  {connections.data.map((connection) => (
                    <ConnectionCard key={connection.id} connection={connection} slug={company.slug} />
                  ))}
                </ul>
              )}
            </>
          ) : null}
          {/* Keyed on the query: this page stays mounted across a client navigation, and a new `q` must reach the box. */}
          {section === "browse" ? <ConnectorBrowse key={query} companyId={company.id} initialQuery={query} /> : null}
          {/* Channels answer the other half of this page's question: where the agents can be reached. */}
          {section === "channels" ? <ChatChannels companyId={company.id} /> : null}
          {section === "assistants" ? <AssistantConnections companyId={company.id} /> : null}
        </div>
      </div>
    </PageContainer>
  );
}
