"use client";

import { useTranslations } from "next-intl";
import type { AccessRequestSignInResult,AccessRequest, ConnectWay, ToolWays } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useAccessRequests, useDeclineAccessRequest, useSignInForAccessRequest, useUseSavedLogin } from "@/lib/api/access-requests";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { useConnectWay } from "@/components/connectors/use-connect-way";
import { WaysList } from "@/components/connectors/ways-list";

/**
 * What the agents asked for: each pending access request, with the ways to answer it.
 *
 * A request that names a tool shows the tool's ways. A request that names a kind shows every tool of the kind.
 * When a saved login of the same account exists, the person is asked once whether that sign-in covers the site.
 * A request that names neither keeps the link to the connector browse. The person can say no to any request.
 */
export function AccessRequestsList({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("connectors.asked");
  const requests = useAccessRequests(companyId);
  const pending = (requests.data?.items ?? []).filter((request) => request.status === "pending");
  if (pending.length === 0) return null;

  return (
    <section className="flex flex-col gap-3" data-testid="access-requests">
      <div>
        <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {pending.map((request) => (
          <RequestRow key={request.id} companyId={companyId} slug={slug} request={request} />
        ))}
      </ul>
    </section>
  );
}

export function RequestRow({ companyId, slug, request,onBrowser,returnTo }: {onBrowser?:(where:AccessRequestSignInResult)=>void;returnTo?:string; companyId: string; slug: string; request: AccessRequest }) {
  const t = useTranslations("connectors.asked");
  const router = useRouter();
  const useSaved = useUseSavedLogin(companyId);
  const decline = useDeclineAccessRequest(companyId);
  const signIn = useSignInForAccessRequest(companyId);
  const connectWay = useConnectWay(companyId, slug,returnTo??`/c/${slug}/connectors`);

  const onConnect = (tool: ToolWays) => (way: ConnectWay) => {
    // The browser way: the organization's browser opens at the sign-in page, and the person signs in there.
    if (way.kind === "browser")
      signIn.mutate({ id: request.id, url: way.signInUrl }, { onSuccess: (where) => onBrowser?onBrowser(where):router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`) });
    else connectWay.run(tool, way);
  };
  const ways = request.ways;
  const busy = useSaved.isPending || decline.isPending;

  return (
    <li id={`access-request-${request.id}`} data-testid={`access-request-${request.id}`} className="flex flex-col gap-3 rounded-[12px] border border-border/60 bg-card px-4 py-3">
      <div className="min-w-0">
        <span className="text-[14px] font-medium text-foreground">{request.account}</span>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{request.purpose}</p>
        {request.seenInBrowser ? <p className="mt-1 text-[13px] leading-[19px] text-foreground">{t("seen", { seen: request.seenInBrowser })}</p> : null}
      </div>
      {request.sameLogin ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px] text-foreground">{t("sameLogin", { login: request.sameLogin.name, account: request.account })}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => decline.mutate(request.id)}>
            {t("no")}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => useSaved.mutate({ id: request.id, identityId: request.sameLogin!.identityId })}>
            {t("yes")}
          </Button>
        </div>
      ) : ways === null && request.origins.length > 0 ? (
        // The ask names its sign-in page. The person signs in there, in the organization's browser.
        <Button
          size="sm"
          className="self-start"
          disabled={busy || signIn.isPending}
          onClick={() => signIn.mutate({ id: request.id }, { onSuccess: (where) => onBrowser?onBrowser(where):router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`) })}
        >
          {t("signIn", { site: hostOf(request.origins[0]!) })}
        </Button>
      ) : ways === null ? (
        <Link href={`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(request.account)}`} className="self-start text-[13px] font-medium text-primary hover:underline">
          {t("connect", { account: request.account })}
        </Link>
      ) : "tools" in ways ? (
        <ul className="flex flex-col gap-4">
          {ways.tools.map((tool) => (
            <li key={tool.identity} className="flex flex-col gap-2">
              <ToolName tool={tool} />
              <WaysList tool={tool} onConnect={onConnect(tool)} busy={connectWay.busy || signIn.isPending} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-2">
          {ways.name !== request.account ? <ToolName tool={ways} /> : null}
          <WaysList tool={ways} onConnect={onConnect(ways)} busy={connectWay.busy || signIn.isPending} />
        </div>
      )}
      {/* The same-login question has its own No. Every other request gets one Say no, which declines it. */}
      {request.sameLogin ? null : (
        <Button size="sm" variant="ghost" className="self-start" disabled={busy} onClick={() => decline.mutate(request.id)}>
          {t("decline")}
        </Button>
      )}
    </li>
  );
}

/** The host of a sign-in page, as a person reads it: "accounts.google.com". */
function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function ToolName({ tool }: { tool: ToolWays }) {
  return (
    <div className="flex items-center gap-2.5">
      <ConnectorLogo slug={tool.identity} name={tool.name} logo={tool.logo} size={24} />
      <span className="text-[13.5px] font-medium text-foreground">{tool.name}</span>
    </div>
  );
}
