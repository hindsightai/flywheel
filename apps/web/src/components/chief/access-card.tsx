"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AccessRequest } from "@hindsight-os/shared";
import { Badge, Button, Card, Label, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAccessRequests, useMarkAccessRequestConnected } from "@/lib/api/access-requests";
import { useToolConnections } from "@/lib/api/tool-access";

export interface AccessCardProps {
  /** The accounts she is waiting on — pending only, as the Chief's one read carries them. */
  requests: readonly AccessRequest[];
  companyId: string;
  /** The company slug: both doors are pages of this company's Connectors. */
  slug: string;
}

/**
 * P10b D7: the accounts the work needs, asked for in the conversation and answered through the two doors the
 * product already has.
 *
 * She never asks for a credential here, and this card cannot carry one. "Connect it" goes to the connector
 * catalogue; "Sign in once" goes to the company's browser connection, where a saved login the team's browsers
 * reuse is added — and it is shown only when the company has a browser connection, because a door to nowhere is
 * worse than no door. Once the account exists the operator says which connection answered the ask, which is what
 * lets a key result measured on that platform stop reading as *unmeasured*.
 */
export function AccessCard({ requests, companyId, slug }: AccessCardProps) {
  const t = useTranslations("chief.access");
  const view = useAccessRequests(companyId);
  const browserConnectionId = view.data?.browserConnectionId ?? null;
  const [choosing, setChoosing] = useState<string | null>(null);

  return (
    <Card aria-labelledby="access-card" data-testid="access-card" className="flex flex-col gap-3 p-[17px]">
      <SectionLabel id="access-card" action={<Badge variant="warning">{t("count", { count: requests.length })}</Badge>}>
        {t("heading")}
      </SectionLabel>
      <ul aria-label={t("requests")} className="flex flex-col divide-y divide-border/40">
        {requests.map((request) => (
          <li key={request.id} data-testid="access-request" className="flex flex-col gap-2 py-2 first:pt-0 last:pb-0">
            <div className="flex flex-col gap-1">
              <span className="text-[13px] font-medium leading-[19px] text-foreground">{request.account}</span>
              {/* Why the work needs it, in the asker's own words: it is the whole of what the Boss decides from. */}
              <p className="text-[13px] leading-[19px] text-muted-foreground">{request.purpose}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link href={`/c/${slug}/connectors?section=browse`}>{t("connect")}</Link>
              </Button>
              {browserConnectionId ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/c/${slug}/connectors/${browserConnectionId}`}>{t("signIn")}</Link>
                </Button>
              ) : null}
              {choosing === request.id ? null : (
                <Button variant="ghost" size="sm" onClick={() => setChoosing(request.id)}>
                  {t("markConnected")}
                </Button>
              )}
            </div>
            {choosing === request.id ? <MarkConnected companyId={companyId} requestId={request.id} onDone={() => setChoosing(null)} /> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * Which connection answered the ask. Mounted only once the operator asks for it, so the card itself never reads
 * the company's connections — a list nobody has asked to see is a request nobody asked for.
 */
function MarkConnected({ companyId, requestId, onDone }: { companyId: string; requestId: string; onDone: () => void }) {
  const t = useTranslations("chief.access");
  const connections = useToolConnections(companyId);
  const mark = useMarkAccessRequestConnected(companyId);
  const [connectionId, setConnectionId] = useState<string>("");
  const items = connections.data ?? [];

  if (!connections.isPending && items.length === 0) {
    return (
      <p data-testid="access-no-connections" className="text-[12px] leading-[17px] text-muted-foreground">
        {t("noConnections")}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-end gap-2" data-testid="access-chooser">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Label htmlFor={`access-connection-${requestId}`}>{t("chooseConnection")}</Label>
        <Select value={connectionId} onValueChange={setConnectionId}>
          <SelectTrigger id={`access-connection-${requestId}`} aria-label={t("chooseConnection")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((connection) => (
              <SelectItem key={connection.id} value={connection.id}>
                {connection.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button variant="ghost" size="sm" disabled={mark.isPending} onClick={onDone}>
        {t("cancel")}
      </Button>
      <Button size="sm" disabled={mark.isPending || connectionId === ""} onClick={() => mark.mutate({ id: requestId, connectionId }, { onSuccess: onDone })}>
        {t("confirmConnected")}
      </Button>
    </div>
  );
}
