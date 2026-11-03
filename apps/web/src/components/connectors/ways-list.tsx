"use client";

import { useTranslations } from "next-intl";
import type { ConnectWay, ToolWays } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { ConnectorLogo } from "@/components/connectors/connector-logo";

const PROVIDER_NAMES = { composio: "Composio", arcade: "Arcade" } as const;

/** The data-testid of one way. The connect task finds a way by it. */
export const wayTestId = (way: ConnectWay) => (way.kind === "aggregator" ? `way-aggregator-${way.provider}` : `way-${way.kind}`);

/** The host of a sign-in page, for the line "Sign in at analytics.google.com". */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * The ways to connect one tool, in the order the server gives. The server puts the best way first.
 *
 * With no `onConnect`, the list draws no buttons. The setup page uses it so: nothing is installed yet.
 * `extra` draws more controls beside one way. The connect task puts "I connected it" beside the browser way.
 * `busy` disables every button while a connect runs, so a second click makes no second connect. `canConnect`
 * disables the button of a way the caller cannot start.
 */
export function WaysList({
  tool,
  onConnect,
  extra,
  busy = false,
  canConnect,
}: {
  tool: ToolWays;
  onConnect?: ((way: ConnectWay) => void) | undefined;
  extra?: ((way: ConnectWay) => React.ReactNode) | undefined;
  busy?: boolean | undefined;
  canConnect?: ((way: ConnectWay) => boolean) | undefined;
}) {
  const t = useTranslations("connectors.ways");
  return (
    <ul className="flex flex-col gap-2">
      {tool.ways.map((way, at) => (
        <li key={`${way.kind}-${at}`} data-testid={wayTestId(way)} className="flex flex-wrap items-center gap-3 rounded-[10px] border border-border/60 bg-card px-3 py-2">
          <WayBody way={way} t={t} />
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {onConnect && way.kind !== "connected" ? (
              <Button size="sm" variant={at === 0 ? "default" : "outline"} disabled={busy || (canConnect ? !canConnect(way) : false)} onClick={() => onConnect(way)}>
                {way.kind === "browser" ? t("signInButton") : t("connect")}
              </Button>
            ) : null}
            {extra?.(way)}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function WayBody({ way, t }: { way: ConnectWay; t: ReturnType<typeof useTranslations<"connectors.ways">> }) {
  switch (way.kind) {
    case "connected":
      return <span className="text-[13px] font-medium text-foreground">{t("connected", { through: way.through })}</span>;
    case "aggregator":
      return (
        <div className="flex min-w-0 items-center gap-2.5">
          {/* The mark shows whether or not the organization holds the aggregator. */}
          <span role="img" aria-label={PROVIDER_NAMES[way.provider]} className="inline-flex">
            <ConnectorLogo slug={way.provider} name={PROVIDER_NAMES[way.provider]} logo={way.provider === "composio" ? "/brands/composio.svg" : null} size={24} />
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-foreground">{t("through", { provider: way.provider })}</div>
            {way.held ? null : <div className="text-[12px] text-muted-foreground">{t("setUpFirst", { provider: way.provider })}</div>}
          </div>
        </div>
      );
    case "direct":
      return <span className="text-[13px] font-medium text-foreground">{way.label}</span>;
    case "browser":
      return (
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-foreground">{t("signIn", { host: hostOf(way.signInUrl) })}</div>
          <div className="text-[12px] text-muted-foreground">{t("browserHint")}</div>
        </div>
      );
  }
}
