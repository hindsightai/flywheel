"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AccessRequest } from "@hindsight-os/shared";
import { Badge, Button, Card, Input, Label, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useMarkAccessRequestConnected, useSignInForAccessRequest } from "@/lib/api/access-requests";
import { useToolConnections } from "@/lib/api/tool-access";

export interface AccessCardProps {
  /** The accounts the team is waiting on: pending only, as the Chief's one read carries them. */
  requests: readonly AccessRequest[];
  companyId: string;
  /** The company slug: the live view is a task of this company, and the catalogue is one of its pages. */
  slug: string;
}

/**
 * P10b D7, R45 to R48: the accounts the work needs, asked for in the conversation.
 *
 * "Sign in once" opens a browser at the account's own sign-in page and takes the Boss to it. He signs in there as
 * himself. The page keeps the session as a saved login, and the team's browsers reuse it. His password goes to the
 * site and nowhere else. One click, because every step under it is a page he would otherwise have to understand:
 * the company's browser, a saved login, a live view.
 *
 * The connector catalogue is the second way in, for an account that answers to an API key. Its link carries the
 * account text as the browse filter, so it opens on the matches instead of on fifteen hundred entries.
 *
 * Saving the login answers the ask by itself. "Mark connected" stays for the other way in: an account the Boss
 * connected as a tool, which is what lets a key result measured on that platform stop reading as *unmeasured*.
 */
export function AccessCard({ requests, companyId, slug }: AccessCardProps) {
  const t = useTranslations("chief.access");
  const [choosing, setChoosing] = useState<string | null>(null);

  return (
    <Card aria-labelledby="access-card" data-testid="access-card" className="flex flex-col gap-3 p-[17px]">
      <SectionLabel id="access-card" action={<Badge variant="warning">{t("count", { count: requests.length })}</Badge>}>
        {t("heading")}
      </SectionLabel>
      {/* How this works, said once: the Boss signs in, the team reuses the session, nobody hands over a password. */}
      <p className="text-[13px] leading-[19px] text-muted-foreground">{t("signInHint")}</p>
      <ul aria-label={t("requests")} className="flex flex-col divide-y divide-border/40">
        {requests.map((request) => (
          <li key={request.id} data-testid="access-request" className="flex flex-col gap-2 py-2 first:pt-0 last:pb-0">
            <div className="flex flex-col gap-1">
              <span className="text-[13px] font-medium leading-[19px] text-foreground">{request.account}</span>
              {/* Why the work needs it, in the asker's own words: it is the whole of what the Boss decides from. */}
              <p className="text-[13px] leading-[19px] text-muted-foreground">{request.purpose}</p>
            </div>
            <SignInRow request={request} companyId={companyId} slug={slug}>
              <Button variant="outline" size="sm" asChild>
                <Link href={`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(request.account)}`}>{t("connect")}</Link>
              </Button>
              {choosing === request.id ? null : (
                <Button variant="ghost" size="sm" onClick={() => setChoosing(request.id)}>
                  {t("markConnected")}
                </Button>
              )}
            </SignInRow>
            {choosing === request.id ? <MarkConnected companyId={companyId} requestId={request.id} onDone={() => setChoosing(null)} /> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * The sign-in button, and the one field it sometimes needs.
 *
 * The asker names the sign-in pages in `origins`, and most asks carry one. An ask that carries none cannot say
 * where to open, so the Boss types the address once. The field is shown only in that case: a field nobody needs
 * is a question nobody asked.
 */
function SignInRow({ request, companyId, slug, children }: { request: AccessRequest; companyId: string; slug: string; children: React.ReactNode }) {
  const t = useTranslations("chief.access");
  const router = useRouter();
  const signIn = useSignInForAccessRequest(companyId);
  const [url, setUrl] = useState("");
  const needsUrl = request.origins.length === 0;
  const urlOk = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/\S*)?$/.test(url.trim());

  const goSignIn = () =>
    signIn.mutate(
      { id: request.id, ...(needsUrl ? { url: url.trim() } : {}) },
      // The browser is already open at the site by the time this answers, and the live view is told which one it
      // is: the sign-in task holds every browser ever opened on it, and the newest row is not always this one.
      { onSuccess: (where) => router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`) },
    );

  return (
    <div className="flex flex-col gap-2">
      {needsUrl ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`access-url-${request.id}`}>{t("whichPage")}</Label>
          <Input id={`access-url-${request.id}`} value={url} onChange={(event) => setUrl(event.target.value)} placeholder={t("whichPagePlaceholder")} inputMode="url" />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" data-testid="access-sign-in" disabled={signIn.isPending || (needsUrl && !urlOk)} onClick={goSignIn}>
          {signIn.isPending ? t("openingBrowser") : t("signIn")}
        </Button>
        {children}
      </div>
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
