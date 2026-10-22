"use client";

import { useState } from "react";
import { Plug } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useAggregators } from "@/lib/api/aggregators";
import { useToolConnections } from "@/lib/api/tool-access";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { AggregatorAccounts } from "@/components/connectors/aggregator-accounts";
import { AssistantConnections } from "@/components/connectors/assistant-connections";
import { ChatChannels } from "@/components/connectors/chat-channels";
import { ConnectionCard } from "@/components/connectors/connection-card";
import { ConnectorBrowse } from "@/components/connectors/connector-browse";
import { NewConnectionDialog } from "@/components/connectors/new-connection-dialog";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * What your agents can reach, and whether it is working. One primary action — Connect a tool — in the header,
 * so the empty state can say what a connection is for without offering a second copy of the same button.
 */
export function ConnectorsPage() {
  const company = useCompany();
  const t = useTranslations("connectors");
  const connections = useToolConnections(company.id);
  // While an operator is away signing in, this page is the only thing that will notice they came back.
  const [signingIn, setSigningIn] = useState(false);
  const aggregators = useAggregators(company.id, { poll: signingIn });
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="gradient" size="sm" onClick={() => setDialogOpen(true)}>
            {t("connect")}
          </Button>
        }
      />
      {/*
        The aggregator accounts come first and never wait on the connection list: nothing below them can be
        connected until one of them is, so a slow or failed connections query must not hide them.
      */}
      {aggregators.data ? <AggregatorAccounts companyId={company.id} accounts={aggregators.data} onSigningInChange={setSigningIn} /> : null}
      {/*
        Channels answer the other half of this page's question. The accounts above say what the agents can reach;
        this says where they can be reached, and which one of them answers when somebody knocks.
      */}
      <ChatChannels companyId={company.id} />
      <AssistantConnections companyId={company.id} />
      <ConnectorBrowse companyId={company.id} />
      {connections.isPending ? (
        <TableSkeleton rows={3} />
      ) : connections.error ? (
        <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
      ) : connections.data.length === 0 ? (
        <EmptyState icon={Plug} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {connections.data.map((connection) => (
            <ConnectionCard key={connection.id} connection={connection} slug={company.slug} />
          ))}
        </ul>
      )}
      {/* Mounted only while open: the form reads the vault's key list, and a closed dialog should ask nothing. */}
      {dialogOpen ? <NewConnectionDialog companyId={company.id} open onOpenChange={setDialogOpen} /> : null}
    </PageContainer>
  );
}
