"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { LOCAL_BROWSER_IDENTITY, LOCAL_BROWSER_METHOD, type AccessRequest } from "@hindsight-os/shared";
import { Badge, Button, Card, Label, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useAccessRequests, useMarkAccessRequestConnected } from "@/lib/api/access-requests";
import { useConnectConnector } from "@/lib/api/connectors";
import { useErrorToast } from "@/lib/api/errors";
import { useToolConnections } from "@/lib/api/tool-access";

export interface AccessCardProps {
  /** The accounts the team is waiting on: pending only, as the Chief's one read carries them. */
  requests: readonly AccessRequest[];
  companyId: string;
  /** The company slug: both doors are pages of this company's Connectors. */
  slug: string;
}

/**
 * P10b D7, R45 to R48: the accounts the work needs, asked for in the conversation.
 *
 * The browser leads. An agent reaches an account the same way a person does, so the first action signs in once,
 * in the company's browser, and the team reuses that session. No credential passes through this card.
 *
 * A company with no browser connection gets the action that creates one (R46), because the sign-in page cannot
 * exist before the browser does. The connector catalogue stays as the second way in, and its link carries the
 * account text as the browse filter (R48), so it opens on the matches instead of on fifteen hundred entries.
 *
 * Once the account exists the Boss says which connection answered the ask, which is what lets a key result
 * measured on that platform stop reading as *unmeasured*.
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
      {/* How this works, said once: the Boss signs in, the team reuses the session, nobody hands over a password. */}
      <p className="text-[13px] leading-[19px] text-muted-foreground">{t("signInHint")}</p>
      {browserConnectionId === null ? <SetUpBrowser companyId={companyId} slug={slug} /> : null}
      <ul aria-label={t("requests")} className="flex flex-col divide-y divide-border/40">
        {requests.map((request) => (
          <li key={request.id} data-testid="access-request" className="flex flex-col gap-2 py-2 first:pt-0 last:pb-0">
            <div className="flex flex-col gap-1">
              <span className="text-[13px] font-medium leading-[19px] text-foreground">{request.account}</span>
              {/* Why the work needs it, in the asker's own words: it is the whole of what the Boss decides from. */}
              <p className="text-[13px] leading-[19px] text-muted-foreground">{request.purpose}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {browserConnectionId === null ? null : (
                <Button size="sm" asChild>
                  <Link href={`/c/${slug}/connectors/${browserConnectionId}`}>{t("signIn")}</Link>
                </Button>
              )}
              <Button variant="outline" size="sm" asChild>
                <Link href={`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(request.account)}`}>{t("connect")}</Link>
              </Button>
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
 * R46: the company has no browser, so the first thing the card offers is one.
 *
 * The connect call answers with a status and not an id, so this reads the asks again to learn which connection the
 * new browser is, then opens its page — the page where a saved login is added. A refetch that answers with no
 * browser leaves the Boss on the card with the button still there, which is the honest outcome of a failed write.
 */
function SetUpBrowser({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("chief.access");
  const router = useRouter();
  const view = useAccessRequests(companyId);
  const connect = useConnectConnector(companyId);
  const toastError = useErrorToast();
  const [working, setWorking] = useState(false);

  const setUp = () => {
    setWorking(true);
    connect.mutate(
      { identity: LOCAL_BROWSER_IDENTITY, method: LOCAL_BROWSER_METHOD, values: {} },
      {
        onSuccess: async () => {
          const next = await view.refetch();
          const id = next.data?.browserConnectionId ?? null;
          if (id) router.push(`/c/${slug}/connectors/${id}`);
          setWorking(false);
        },
        onError: (error) => {
          toastError(error);
          setWorking(false);
        },
      },
    );
  };

  return (
    <div>
      <Button size="sm" data-testid="access-set-up-browser" disabled={working} onClick={setUp}>
        {working ? t("settingUpBrowser") : t("setUpBrowser")}
      </Button>
    </div>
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
